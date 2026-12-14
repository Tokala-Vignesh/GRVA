"""Real Supabase database, SQL, connection, API, and storage telemetry collector.

Collects live metrics strictly from:
1. Project Prometheus endpoint (`/customer/v1/privileged/metrics`)
2. Supabase Management API (`/v1/projects/{ref}/analytics/...`, `/storage/buckets`, `/advisors/...`, `/database/query`)

Never fabricates missing metrics. Any unavailable endpoint or disabled extension
(e.g. `pg_stat_statements`) leaves its field None / False gracefully.
"""

from __future__ import annotations

import logging
import re
import time
from datetime import datetime, timezone
from typing import Any, Callable, Dict, List, Optional, Tuple

import httpx

from app.schemas.projects import (
    SupabaseActivityStateCount,
    SupabaseApiCountBucket,
    SupabaseDeepTelemetry,
    SupabaseSlowQueryItem,
    SupabaseStorageBucketItem,
)

logger = logging.getLogger("cloudsentinel.supabase.telemetry")

_PROM_LINE_RE = re.compile(
    r'^([a-zA-Z_:][a-zA-Z0-9_:]*)(?:\{([^}]*)\})?\s+([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|NaN|[+-]?Inf)'
)
_LABEL_RE = re.compile(r'([a-zA-Z_][a-zA-Z0-9_]*)="([^"]*)"')

_TELEMETRY_CACHE: Dict[str, Tuple[float, SupabaseDeepTelemetry]] = {}
_CACHE_TTL_SECONDS = 20.0


def clear_telemetry_cache(project_ref: Optional[str] = None) -> None:
    if project_ref:
        _TELEMETRY_CACHE.pop(project_ref, None)
    else:
        _TELEMETRY_CACHE.clear()


def _parse_labels(raw: Optional[str]) -> Dict[str, str]:
    if not raw:
        return {}
    return dict(_LABEL_RE.findall(raw))


def parse_supabase_prometheus_db_metrics(prom_text: str) -> Dict[str, Any]:
    """Parse PostgreSQL, pg_stat_statements, pgbouncer, and DB size metrics from Prometheus text."""
    extracted: Dict[str, Any] = {}
    if not prom_text:
        return extracted

    num_backends_by_db: Dict[str, float] = {}
    commit_by_db: Dict[str, float] = {}
    rollback_by_db: Dict[str, float] = {}
    deadlocks_by_db: Dict[str, float] = {}
    conflicts_by_db: Dict[str, float] = {}
    blks_hit_by_db: Dict[str, float] = {}
    blks_read_by_db: Dict[str, float] = {}
    db_size_mb_by_db: Dict[str, float] = {}
    pg_wal_size_mb: Optional[float] = None

    total_queries: Optional[float] = None
    total_time_seconds: Optional[float] = None
    active_xact_runtime: Optional[float] = None

    pgb_active = 0.0
    pgb_active_seen = False
    pgb_waiting = 0.0
    pgb_waiting_seen = False
    pgb_max: Optional[float] = None
    pgb_current: Optional[float] = None

    for raw_line in prom_text.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        m = _PROM_LINE_RE.match(line)
        if not m:
            continue

        metric_name, raw_labels, val_str = m.group(1), m.group(2), m.group(3)
        try:
            val = float(val_str)
        except ValueError:
            continue
        if val != val:  # NaN check
            continue

        labels = _parse_labels(raw_labels)
        datname = labels.get("datname", "")
        database = labels.get("database", "")

        def _is_user_db(name: str) -> bool:
            return name not in ("template0", "template1")

        if metric_name == "pg_stat_database_num_backends" and _is_user_db(datname):
            num_backends_by_db[datname or "default"] = val
        elif metric_name == "pg_stat_database_xact_commit_total" and _is_user_db(datname):
            commit_by_db[datname or "default"] = val
        elif metric_name == "pg_stat_database_xact_rollback_total" and _is_user_db(datname):
            rollback_by_db[datname or "default"] = val
        elif metric_name == "pg_stat_database_deadlocks_total" and _is_user_db(datname):
            deadlocks_by_db[datname or "default"] = val
        elif metric_name == "pg_stat_database_conflicts_total" and _is_user_db(datname):
            conflicts_by_db[datname or "default"] = val
        elif metric_name == "pg_stat_database_blks_hit_total" and _is_user_db(datname):
            blks_hit_by_db[datname or "default"] = val
        elif metric_name == "pg_stat_database_blks_read_total" and _is_user_db(datname):
            blks_read_by_db[datname or "default"] = val
        elif metric_name == "pg_database_size_mb" and datname != "template0":
            db_size_mb_by_db[datname or "default"] = val
        elif metric_name == "pg_database_size_bytes" and datname != "template0" and (datname or "default") not in db_size_mb_by_db:
            db_size_mb_by_db[datname or "default"] = val / (1024.0 * 1024.0)
        elif metric_name == "pg_wal_size_mb":
            pg_wal_size_mb = val
        elif metric_name == "pg_stat_statements_total_queries":
            total_queries = (total_queries or 0.0) + val
        elif metric_name == "pg_stat_statements_total_time_seconds":
            total_time_seconds = (total_time_seconds or 0.0) + val
        elif metric_name == "pg_stat_activity_xact_runtime":
            active_xact_runtime = max(active_xact_runtime or 0.0, val)
        elif metric_name == "pgbouncer_pools_client_active_connections":
            pgb_active += val
            pgb_active_seen = True
        elif metric_name == "pgbouncer_pools_client_waiting_connections":
            pgb_waiting += val
            pgb_waiting_seen = True
        elif metric_name == "pgbouncer_databases_max_connections":
            if database == "postgres" or pgb_max is None:
                pgb_max = val
        elif metric_name == "pgbouncer_databases_current_connections":
            if database == "postgres":
                pgb_current = val
            else:
                pgb_current = (pgb_current or 0.0) + val

    def _prefer_postgres_or_sum(bucket: Dict[str, float]) -> Optional[float]:
        if not bucket:
            return None
        if "postgres" in bucket:
            return bucket["postgres"]
        return sum(bucket.values())

    if num_backends_by_db:
        extracted["active_backends"] = int(round(sum(num_backends_by_db.values())))
    if commit_by_db:
        extracted["xact_commit_total"] = round(_prefer_postgres_or_sum(commit_by_db) or 0.0, 2)
    if rollback_by_db:
        extracted["xact_rollback_total"] = round(_prefer_postgres_or_sum(rollback_by_db) or 0.0, 2)
    if deadlocks_by_db:
        extracted["deadlocks_total"] = round(sum(deadlocks_by_db.values()), 2)
    if conflicts_by_db:
        extracted["conflicts_total"] = round(sum(conflicts_by_db.values()), 2)

    hits = _prefer_postgres_or_sum(blks_hit_by_db)
    reads = _prefer_postgres_or_sum(blks_read_by_db)
    if hits is not None and reads is not None:
        extracted["blks_hit_total"] = round(hits, 2)
        extracted["blks_read_total"] = round(reads, 2)
        if (hits + reads) > 0:
            extracted["cache_hit_ratio_percent"] = round((hits / (hits + reads)) * 100.0, 2)

    if total_queries is not None:
        extracted["pg_stat_statements_available"] = True
        extracted["total_queries"] = round(total_queries, 2)
    if total_time_seconds is not None:
        extracted["pg_stat_statements_available"] = True
        extracted["total_query_time_seconds"] = round(total_time_seconds, 4)
    if total_queries and total_queries > 0 and total_time_seconds is not None:
        extracted["mean_query_exec_time_ms"] = round((total_time_seconds / total_queries) * 1000.0, 3)
    if active_xact_runtime is not None:
        extracted["active_xact_runtime_seconds"] = round(active_xact_runtime, 3)

    if db_size_mb_by_db:
        extracted["database_size_mb"] = round(sum(db_size_mb_by_db.values()), 2)
    if pg_wal_size_mb is not None:
        extracted["wal_size_mb"] = round(pg_wal_size_mb, 2)

    if pgb_active_seen:
        extracted["pgbouncer_active_connections"] = int(round(pgb_active))
    if pgb_waiting_seen:
        extracted["pgbouncer_waiting_connections"] = int(round(pgb_waiting))
    if pgb_max is not None:
        extracted["pgbouncer_max_connections"] = int(round(pgb_max))
    if pgb_current is not None:
        extracted["pgbouncer_current_connections"] = int(round(pgb_current))

    return extracted


def collect_supabase_deep_telemetry(
    access_token: str,
    project_ref: str,
    resolve_secret_fn: Optional[Callable[[httpx.Client, str], Optional[str]]] = None,
    force_refresh: bool = False,
) -> SupabaseDeepTelemetry:
    """Collect real live Supabase PostgreSQL, SQL, connection, API & storage telemetry."""
    if not force_refresh and project_ref in _TELEMETRY_CACHE:
        cached_at, cached_payload = _TELEMETRY_CACHE[project_ref]
        if (time.monotonic() - cached_at) < _CACHE_TTL_SECONDS:
            return cached_payload

    if not access_token or not project_ref:
        return SupabaseDeepTelemetry(
            available=False,
            project_ref=project_ref or "",
            error="Missing Supabase access token or project reference.",
        )

    headers = {
        "Authorization": f"Bearer {access_token}",
        "Accept": "application/json",
    }
    base_url = "https://api.supabase.com/v1"
    data: Dict[str, Any] = {
        "available": False,
        "project_ref": project_ref,
        "collected_at": datetime.now(timezone.utc),
    }

    try:
        with httpx.Client(timeout=httpx.Timeout(connect=3.0, read=6.0, write=4.0, pool=4.0)) as client:
            # Quick fail-fast when offline / unreachable host
            try:
                api_cnt_resp = client.get(
                    f"{base_url}/projects/{project_ref}/analytics/endpoints/usage.api-requests-count",
                    headers=headers,
                )
                if api_cnt_resp.status_code == 200:
                    res_list = (api_cnt_resp.json() or {}).get("result") or []
                    if res_list and isinstance(res_list, list) and "count" in res_list[0]:
                        data["api_requests_total"] = int(res_list[0]["count"])
                        data["available"] = True
                    elif isinstance(res_list, list):
                        data["api_requests_total"] = 0
                        data["available"] = True
            except (httpx.ConnectError, httpx.ConnectTimeout) as exc:
                data["error"] = f"Supabase API unreachable: {exc}"
                return SupabaseDeepTelemetry(**data)
            except Exception as exc:
                logger.debug(f"[SupabaseTelemetry] usage.api-requests-count skipped for {project_ref}: {exc}")

            # 1. Prometheus DB metrics
            secret_key: Optional[str] = None
            if resolve_secret_fn is not None:
                try:
                    secret_key = resolve_secret_fn(client, project_ref)
                except Exception as exc:
                    logger.debug(f"[SupabaseTelemetry] Secret resolution skipped for {project_ref}: {exc}")

            if secret_key:
                try:
                    prom_url = f"https://{project_ref}.supabase.co/customer/v1/privileged/metrics"
                    prom_resp = client.get(prom_url, auth=("service_role", secret_key))
                    if prom_resp.status_code == 200 and prom_resp.text:
                        prom_metrics = parse_supabase_prometheus_db_metrics(prom_resp.text)
                        data.update(prom_metrics)
                        data["available"] = True
                except Exception as exc:
                    logger.debug(f"[SupabaseTelemetry] Prometheus scrape skipped for {project_ref}: {exc}")

            try:
                api_series_resp = client.get(
                    f"{base_url}/projects/{project_ref}/analytics/endpoints/usage.api-counts",
                    headers=headers,
                )
                if api_series_resp.status_code == 200:
                    raw_series = (api_series_resp.json() or {}).get("result") or []
                    buckets: List[SupabaseApiCountBucket] = []
                    for item in raw_series[-24:]:
                        if isinstance(item, dict):
                            buckets.append(
                                SupabaseApiCountBucket(
                                    timestamp=str(item.get("timestamp")) if item.get("timestamp") else None,
                                    total_rest_requests=int(item.get("total_rest_requests") or 0),
                                    total_auth_requests=int(item.get("total_auth_requests") or 0),
                                    total_realtime_requests=int(item.get("total_realtime_requests") or 0),
                                    total_storage_requests=int(item.get("total_storage_requests") or 0),
                                )
                            )
                    data["api_counts_series"] = buckets
                    if buckets:
                        data["available"] = True
                        if not data.get("api_requests_total"):
                            data["api_requests_total"] = sum(
                                b.total_rest_requests
                                + b.total_auth_requests
                                + b.total_realtime_requests
                                + b.total_storage_requests
                                for b in buckets
                            )
            except Exception as exc:
                logger.debug(f"[SupabaseTelemetry] usage.api-counts skipped for {project_ref}: {exc}")

            # 3. Storage buckets
            try:
                buckets_resp = client.get(
                    f"{base_url}/projects/{project_ref}/storage/buckets",
                    headers=headers,
                )
                if buckets_resp.status_code == 200:
                    raw_buckets = buckets_resp.json() or []
                    if isinstance(raw_buckets, list):
                        data["storage_buckets"] = [
                            SupabaseStorageBucketItem(
                                id=str(b.get("id") or b.get("name") or ""),
                                name=str(b.get("name") or b.get("id") or "bucket"),
                                public=bool(b.get("public", False)),
                                created_at=b.get("created_at"),
                            )
                            for b in raw_buckets
                            if isinstance(b, dict)
                        ]
                        data["available"] = True
            except Exception as exc:
                logger.debug(f"[SupabaseTelemetry] storage buckets skipped for {project_ref}: {exc}")

            # 4. Advisors (security & performance counts)
            for advisor_kind, field_name in (
                ("security", "security_advisor_count"),
                ("performance", "performance_advisor_count"),
            ):
                try:
                    adv_resp = client.get(
                        f"{base_url}/projects/{project_ref}/advisors/{advisor_kind}",
                        headers=headers,
                    )
                    if adv_resp.status_code == 200:
                        lints = (adv_resp.json() or {}).get("lints") or []
                        if isinstance(lints, list):
                            data[field_name] = len(lints)
                            data["available"] = True
                except Exception as exc:
                    logger.debug(f"[SupabaseTelemetry] advisor {advisor_kind} skipped for {project_ref}: {exc}")

            # 5. Live PostgreSQL pg_stat_activity & pg_stat_statements (read-only)
            try:
                act_resp = client.post(
                    f"{base_url}/projects/{project_ref}/database/query",
                    headers=headers,
                    json={
                        "query": (
                            "SELECT coalesce(state, 'background') AS state, count(*)::int AS count "
                            "FROM pg_stat_activity GROUP BY state ORDER BY count DESC;"
                        )
                    },
                )
                if act_resp.status_code in (200, 201):
                    rows = act_resp.json() or []
                    if isinstance(rows, list):
                        data["activity_by_state"] = [
                            SupabaseActivityStateCount(
                                state=str(r.get("state") or "unknown"),
                                count=int(r.get("count") or 0),
                            )
                            for r in rows
                            if isinstance(r, dict)
                        ]
                        data["available"] = True
            except Exception as exc:
                logger.debug(f"[SupabaseTelemetry] pg_stat_activity query skipped for {project_ref}: {exc}")

            try:
                slow_resp = client.post(
                    f"{base_url}/projects/{project_ref}/database/query",
                    headers=headers,
                    json={
                        "query": (
                            "SELECT left(query, 180) AS query, calls::int, "
                            "round(mean_exec_time::numeric, 2)::float AS mean_exec_time_ms, "
                            "round(total_exec_time::numeric, 2)::float AS total_exec_time_ms, "
                            "rows::int "
                            "FROM pg_stat_statements "
                            "WHERE calls > 0 "
                            "ORDER BY mean_exec_time DESC LIMIT 10;"
                        )
                    },
                )
                if slow_resp.status_code in (200, 201):
                    rows = slow_resp.json() or []
                    if isinstance(rows, list):
                        data["pg_stat_statements_available"] = True
                        data["slow_queries"] = [
                            SupabaseSlowQueryItem(
                                query=str(r.get("query") or ""),
                                calls=int(r.get("calls") or 0),
                                mean_exec_time_ms=float(r.get("mean_exec_time_ms") or 0.0),
                                total_exec_time_ms=float(r.get("total_exec_time_ms") or 0.0),
                                rows=int(r["rows"]) if r.get("rows") is not None else None,
                            )
                            for r in rows
                            if isinstance(r, dict) and r.get("query")
                        ]
                        data["available"] = True
            except Exception as exc:
                logger.debug(f"[SupabaseTelemetry] pg_stat_statements query skipped for {project_ref}: {exc}")

            # 6. Fallback read-only SQL queries when Prometheus lacks DB activity/size/stat totals
            needs_pg_stat_db = any(
                data.get(k) is None
                for k in (
                    "active_backends",
                    "cache_hit_ratio_percent",
                    "xact_commit_total",
                    "xact_rollback_total",
                    "deadlocks_total",
                    "database_size_mb",
                )
            )
            if needs_pg_stat_db:
                try:
                    db_stats_resp = client.post(
                        f"{base_url}/projects/{project_ref}/database/query",
                        headers=headers,
                        json={
                            "query": (
                                "SELECT "
                                "coalesce(sum(numbackends), 0)::int AS active_backends, "
                                "coalesce(sum(xact_commit), 0)::float AS xact_commit_total, "
                                "coalesce(sum(xact_rollback), 0)::float AS xact_rollback_total, "
                                "coalesce(sum(deadlocks), 0)::float AS deadlocks_total, "
                                "coalesce(sum(conflicts), 0)::float AS conflicts_total, "
                                "coalesce(sum(blks_hit), 0)::float AS blks_hit_total, "
                                "coalesce(sum(blks_read), 0)::float AS blks_read_total, "
                                "round(((SELECT coalesce(sum(pg_database_size(oid)), 0) FROM pg_database WHERE datname <> 'template0')::numeric / (1024.0 * 1024.0)), 2)::float AS database_size_mb "
                                "FROM pg_stat_database "
                                "WHERE datname NOT IN ('template0', 'template1');"
                            )
                        },
                    )
                    if db_stats_resp.status_code in (200, 201):
                        rows = db_stats_resp.json() or []
                        if isinstance(rows, list) and rows and isinstance(rows[0], dict):
                            row = rows[0]
                            if data.get("active_backends") is None and row.get("active_backends") is not None:
                                data["active_backends"] = int(row["active_backends"])
                            for key in ("xact_commit_total", "xact_rollback_total", "deadlocks_total", "conflicts_total", "database_size_mb"):
                                if data.get(key) is None and row.get(key) is not None:
                                    data[key] = round(float(row[key]), 2)
                            hits = row.get("blks_hit_total")
                            reads = row.get("blks_read_total")
                            if data.get("cache_hit_ratio_percent") is None and hits is not None and reads is not None:
                                h_val, r_val = float(hits), float(reads)
                                data.setdefault("blks_hit_total", round(h_val, 2))
                                data.setdefault("blks_read_total", round(r_val, 2))
                                if (h_val + r_val) > 0:
                                    data["cache_hit_ratio_percent"] = round((h_val / (h_val + r_val)) * 100.0, 2)
                            data["available"] = True
                except Exception as exc:
                    logger.debug(f"[SupabaseTelemetry] pg_stat_database fallback query skipped for {project_ref}: {exc}")

            if data.get("active_backends") is None and data.get("activity_by_state"):
                data["active_backends"] = sum(item.count for item in data["activity_by_state"])

            if data.get("pg_stat_statements_available") and data.get("mean_query_exec_time_ms") is None:
                try:
                    stmt_tot_resp = client.post(
                        f"{base_url}/projects/{project_ref}/database/query",
                        headers=headers,
                        json={
                            "query": (
                                "SELECT "
                                "coalesce(sum(calls), 0)::float AS total_queries, "
                                "round((coalesce(sum(total_exec_time), 0) / 1000.0)::numeric, 4)::float AS total_query_time_seconds "
                                "FROM pg_stat_statements;"
                            )
                        },
                    )
                    if stmt_tot_resp.status_code in (200, 201):
                        rows = stmt_tot_resp.json() or []
                        if isinstance(rows, list) and rows and isinstance(rows[0], dict):
                            tq = rows[0].get("total_queries")
                            tt = rows[0].get("total_query_time_seconds")
                            if tq is not None:
                                tq_f = float(tq)
                                data["total_queries"] = round(tq_f, 2)
                                if tt is not None:
                                    tt_f = float(tt)
                                    data["total_query_time_seconds"] = round(tt_f, 4)
                                    if tq_f > 0:
                                        data["mean_query_exec_time_ms"] = round((tt_f / tq_f) * 1000.0, 3)
                except Exception as exc:
                    logger.debug(f"[SupabaseTelemetry] pg_stat_statements totals fallback skipped for {project_ref}: {exc}")

    except Exception as exc:
        logger.warning(f"[SupabaseTelemetry] Failed collecting deep telemetry for {project_ref}: {exc}")
        data["error"] = str(exc)

    result = SupabaseDeepTelemetry(**data)
    if result.available:
        _TELEMETRY_CACHE[project_ref] = (time.monotonic(), result)
    return result
