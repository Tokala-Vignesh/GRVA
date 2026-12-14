"""Tests for Projects Explorer, multi-project reconciliation, strict isolation, and Supabase telemetry."""

from __future__ import annotations

import json
import sqlite3
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from app.cloud.supabase.telemetry import parse_supabase_prometheus_db_metrics
from app.core.config import settings
from app.database.init_db import init_database
from app.database.session import SyncSessionLocal
from app.main import app
from app.models.entities import (
    Alert,
    CloudConnection,
    CloudResource,
    Incident,
    InfrastructureMetric,
    SecurityEvent,
)
from app.schemas.projects import SupabaseDeepTelemetry

client = TestClient(app)
HEADERS = {"X-CloudSentinel-Token": settings.API_TOKEN}


def _seed_multi_cloud_fixture():
    init_database()
    now = datetime.now(timezone.utc)
    prefix = uuid.uuid4().hex[:8]

    with SyncSessionLocal() as session:
        aws_prod = CloudConnection(
            name=f"AWS Production {prefix}",
            provider="aws",
            account_id=f"11111111{prefix[:4]}",
            credential_ref=f"ref-aws-prod-{prefix}",
            region="us-east-1",
            status="connected",
            last_sync_at=now,
        )
        aws_dev = CloudConnection(
            name=f"AWS Development {prefix}",
            provider="aws",
            account_id=f"22222222{prefix[:4]}",
            credential_ref=f"ref-aws-dev-{prefix}",
            region="us-west-2",
            status="connected",
            last_sync_at=now,
        )
        aws_test = CloudConnection(
            name=f"AWS Testing {prefix}",
            provider="aws",
            account_id=f"33333333{prefix[:4]}",
            credential_ref=f"ref-aws-test-{prefix}",
            region="eu-west-1",
            status="disconnected",
        )
        azure_prod = CloudConnection(
            name=f"Azure Production {prefix}",
            provider="azure",
            account_id=f"sub-az-{prefix}",
            credential_ref=f"ref-az-{prefix}",
            region="eastus",
            status="connected",
            last_sync_at=now,
        )
        gcp_dev = CloudConnection(
            name=f"GCP Development {prefix}",
            provider="gcp",
            account_id=f"gcp-proj-{prefix}",
            credential_ref=f"ref-gcp-{prefix}",
            region="us-central1",
            status="connected",
            last_sync_at=now,
        )
        supa_conn = CloudConnection(
            name=f"Supabase Org {prefix}",
            provider="supabase",
            account_id=f"supa-org-{prefix}",
            credential_ref=f"ref-supa-{prefix}",
            region="ap-northeast-1",
            status="connected",
            last_sync_at=now,
        )
        session.add_all([aws_prod, aws_dev, aws_test, azure_prod, gcp_dev, supa_conn])
        session.flush()

        r_aws_prod = CloudResource(
            connection_id=aws_prod.id,
            provider="aws",
            resource_id=f"i-prod-{prefix}",
            resource_name="prod-api-node",
            resource_type="ec2_instance",
            region="us-east-1",
            status="running",
            last_collected_at=now,
        )
        r_aws_dev = CloudResource(
            connection_id=aws_dev.id,
            provider="aws",
            resource_id=f"i-dev-{prefix}",
            resource_name="dev-worker-node",
            resource_type="ec2_instance",
            region="us-west-2",
            status="warning",
            last_collected_at=now,
        )
        r_az = CloudResource(
            connection_id=azure_prod.id,
            provider="azure",
            resource_id=f"vm-az-{prefix}",
            resource_name="az-app-vm",
            resource_type="virtual_machine",
            region="eastus",
            status="running",
            last_collected_at=now,
        )
        r_gcp = CloudResource(
            connection_id=gcp_dev.id,
            provider="gcp",
            resource_id=f"gce-{prefix}",
            resource_name="gcp-compute-1",
            resource_type="compute_instance",
            region="us-central1",
            status="running",
            last_collected_at=now,
        )
        r_supa_grva = CloudResource(
            connection_id=supa_conn.id,
            provider="supabase",
            resource_id=f"supabase-grva{prefix}",
            resource_name=f"GRVA-AI {prefix}",
            resource_type="supabase_project",
            region="ap-northeast-1",
            status="running",
            last_collected_at=now,
        )
        r_supa_ana = CloudResource(
            connection_id=supa_conn.id,
            provider="supabase",
            resource_id=f"supabase-ana{prefix}",
            resource_name=f"Analytics {prefix}",
            resource_type="supabase_project",
            region="us-east-1",
            status="running",
            last_collected_at=now,
        )
        session.add_all([r_aws_prod, r_aws_dev, r_az, r_gcp, r_supa_grva, r_supa_ana])
        session.flush()

        # Recent metrics inside 15m window + older metric inside 6h window (testing time windows!)
        session.add_all(
            [
                InfrastructureMetric(
                    resource_id=r_aws_prod.id,
                    timestamp=now - timedelta(minutes=3),
                    cpu_usage_percent=42.5,
                    memory_usage_percent=None,  # No CloudWatch host agent -> must stay None
                    disk_usage_percent=None,
                    network_in_bytes=1200.0,
                    network_out_bytes=800.0,
                    source="cloudwatch",
                ),
                InfrastructureMetric(
                    resource_id=r_aws_prod.id,
                    timestamp=now - timedelta(hours=3),
                    cpu_usage_percent=11.0,
                    network_in_bytes=300.0,
                    source="cloudwatch",
                ),
                InfrastructureMetric(
                    resource_id=r_aws_dev.id,
                    timestamp=now - timedelta(minutes=2),
                    cpu_usage_percent=88.0,
                    memory_usage_percent=74.0,
                    disk_usage_percent=55.0,
                    source="cloudwatch",
                ),
                InfrastructureMetric(
                    resource_id=r_supa_grva.id,
                    timestamp=now - timedelta(minutes=1),
                    cpu_usage_percent=3.7,
                    memory_usage_percent=61.2,
                    disk_usage_percent=28.4,
                    network_in_bytes=5400.0,
                    network_out_bytes=4200.0,
                    source="supabase_prometheus",
                ),
                InfrastructureMetric(
                    resource_id=r_supa_ana.id,
                    timestamp=now - timedelta(minutes=1),
                    cpu_usage_percent=19.2,
                    memory_usage_percent=44.0,
                    disk_usage_percent=12.0,
                    source="supabase_prometheus",
                ),
            ]
        )

        # Project-isolated Alerts & Incidents
        session.add_all(
            [
                Alert(
                    resource_id=r_aws_prod.id,
                    rule_name=f"Prod CPU Watch {prefix}",
                    metric_name="cpu_usage_percent",
                    threshold=80.0,
                    observed_value=42.5,
                    severity="low",
                    status="resolved",
                    triggered_at=now - timedelta(minutes=10),
                ),
                Alert(
                    resource_id=r_aws_dev.id,
                    rule_name=f"Dev Spike Alert {prefix}",
                    metric_name="cpu_usage_percent",
                    threshold=85.0,
                    observed_value=88.0,
                    severity="critical",
                    status="firing",
                    triggered_at=now - timedelta(minutes=2),
                ),
                Incident(
                    incident_number=f"INC-{prefix}-1",
                    title=f"Dev Spike Incident {prefix}",
                    description="Dev worker saturated CPU",
                    provider="aws",
                    resource_id=r_aws_dev.id,
                    severity="critical",
                    status="open",
                ),
            ]
        )

        # Project-isolated Security Events / Logs
        session.add_all(
            [
                SecurityEvent(
                    provider="supabase",
                    event_name=f"GRVA Security Lint {prefix}",
                    resource_arn=f"grva{prefix}",
                    severity="medium",
                    risk_score=4.5,
                    details=json.dumps({"project_ref": f"grva{prefix}", "lint": "rls_disabled"}),
                    occurred_at=now - timedelta(minutes=5),
                ),
                SecurityEvent(
                    provider="supabase",
                    event_name=f"Analytics Advisor Event {prefix}",
                    resource_arn=f"ana{prefix}",
                    severity="low",
                    risk_score=1.5,
                    details=json.dumps({"project_ref": f"ana{prefix}", "lint": "unused_index"}),
                    occurred_at=now - timedelta(minutes=4),
                ),
            ]
        )

        session.commit()
        return prefix, {
            "aws_prod_conn": aws_prod.id,
            "aws_dev_conn": aws_dev.id,
            "aws_test_conn": aws_test.id,
            "azure_prod_conn": azure_prod.id,
            "gcp_dev_conn": gcp_dev.id,
            "supa_conn": supa_conn.id,
        }


def test_multi_provider_discovery_and_strict_project_isolation():
    unauth = client.get("/api/v1/projects")
    assert unauth.status_code == 401

    prefix, conn_ids = _seed_multi_cloud_fixture()

    resp = client.get("/api/v1/projects", headers=HEADERS)
    assert resp.status_code == 200
    all_projects = resp.json()
    seeded = [p for p in all_projects if prefix in p["name"]]

    # 3 AWS + 1 Azure + 1 GCP + 2 Supabase projects under 1 Supabase token = 7 projects
    assert len(seeded) == 7

    # Deterministic IDs on repeat call
    resp2 = client.get("/api/v1/projects", headers=HEADERS)
    assert resp2.status_code == 200
    ids1 = {p["name"]: p["id"] for p in seeded}
    ids2 = {p["name"]: p["id"] for p in resp2.json() if prefix in p["name"]}
    assert ids1 == ids2

    # Check status mappings
    aws_test_proj = next(p for p in seeded if p["name"] == f"AWS Testing {prefix}")
    assert aws_test_proj["connection_status"] == "disconnected"
    aws_dev_proj = next(p for p in seeded if p["name"] == f"AWS Development {prefix}")
    assert aws_dev_proj["health_status"] == "critical"
    assert aws_dev_proj["active_alert_count"] == 1
    assert aws_dev_proj["open_incident_count"] == 1

    # Provider filter query param
    supa_filter = client.get(f"/api/v1/projects?provider=supabase&search={prefix}", headers=HEADERS).json()
    assert len(supa_filter) == 2
    assert {p["external_project_id"] for p in supa_filter} == {f"grva{prefix}", f"ana{prefix}"}

    aws_prod_id = ids1[f"AWS Production {prefix}"]
    aws_dev_id = ids1[f"AWS Development {prefix}"]
    supa_grva_id = ids1[f"GRVA-AI {prefix}"]
    supa_ana_id = ids1[f"Analytics {prefix}"]

    # Verify AWS Production metrics strictly isolated from AWS Development & time-range filtering works
    m_15m = client.get(f"/api/v1/projects/{aws_prod_id}/metrics?minutes=15", headers=HEADERS).json()
    assert m_15m["project"]["id"] == aws_prod_id
    assert m_15m["sample_count"] == 1
    assert m_15m["summary"]["cpu_latest"] == 42.5
    assert m_15m["summary"]["memory_latest"] is None
    assert m_15m["metric_availability"]["memory"] is False
    assert len(m_15m["alarms"]) == 1
    assert m_15m["alarms"][0]["rule_name"] == f"Prod CPU Watch {prefix}"

    m_6h = client.get(f"/api/v1/projects/{aws_prod_id}/metrics?minutes=360", headers=HEADERS).json()
    assert m_6h["sample_count"] == 2

    # Verify AWS Development gets ONLY its 88.0% CPU & Dev Spike Alert/Incident
    m_dev = client.get(f"/api/v1/projects/{aws_dev_id}/metrics?minutes=60", headers=HEADERS).json()
    assert m_dev["summary"]["cpu_latest"] == 88.0
    a_dev = client.get(f"/api/v1/projects/{aws_dev_id}/alerts", headers=HEADERS).json()
    assert len(a_dev["alerts"]) == 1 and a_dev["alerts"][0]["rule_name"] == f"Dev Spike Alert {prefix}"
    assert len(a_dev["incidents"]) == 1 and a_dev["incidents"][0]["title"] == f"Dev Spike Incident {prefix}"

    # Verify two Supabase projects under one token remain 100% isolated across metrics & logs
    fake_tele = SupabaseDeepTelemetry(available=False, project_ref=f"grva{prefix}")
    with patch("app.api.v1.routes_projects.collect_supabase_deep_telemetry", return_value=fake_tele):
        m_grva = client.get(f"/api/v1/projects/{supa_grva_id}/metrics?minutes=60", headers=HEADERS).json()
        assert m_grva["summary"]["cpu_latest"] == 3.7

    logs_grva = client.get(f"/api/v1/projects/{supa_grva_id}/logs", headers=HEADERS).json()
    logs_ana = client.get(f"/api/v1/projects/{supa_ana_id}/logs", headers=HEADERS).json()
    assert [l["event_name"] for l in logs_grva["logs"]] == [f"GRVA Security Lint {prefix}"]
    assert [l["event_name"] for l in logs_ana["logs"]] == [f"Analytics Advisor Event {prefix}"]

    # Cleanup seeded connections cleanly
    for cid in conn_ids.values():
        client.delete(f"/api/v1/connections/{cid}", headers=HEADERS)


def test_parse_supabase_prometheus_db_metrics_without_fabrication():
    sample_prom = """
# HELP pg_stat_database_num_backends Number of backends currently connected
pg_stat_database_num_backends{datname="postgres"} 14
pg_stat_database_num_backends{datname="template1"} 0
pg_stat_database_xact_commit_total{datname="postgres"} 105420
pg_stat_database_xact_rollback_total{datname="postgres"} 12
pg_stat_database_deadlocks_total{datname="postgres"} 1
pg_stat_database_conflicts_total{datname="postgres"} 0
pg_stat_database_blks_hit_total{datname="postgres"} 9900
pg_stat_database_blks_read_total{datname="postgres"} 100
pg_stat_statements_total_queries 2500
pg_stat_statements_total_time_seconds 12.5
pg_database_size_mb{datname="postgres"} 64.25
pg_wal_size_mb 16
pgbouncer_pools_client_active_connections{database="postgres",user="postgres"} 3
pgbouncer_pools_client_waiting_connections{database="postgres",user="postgres"} 1
pgbouncer_databases_max_connections{database="postgres"} 60
pgbouncer_databases_current_connections{database="postgres"} 8
"""
    parsed = parse_supabase_prometheus_db_metrics(sample_prom)
    assert parsed["active_backends"] == 14
    assert parsed["xact_commit_total"] == 105420.0
    assert parsed["xact_rollback_total"] == 12.0
    assert parsed["deadlocks_total"] == 1.0
    assert parsed["cache_hit_ratio_percent"] == 99.0
    assert parsed["pg_stat_statements_available"] is True
    assert parsed["total_queries"] == 2500.0
    assert parsed["mean_query_exec_time_ms"] == 5.0
    assert parsed["database_size_mb"] == 64.25
    assert parsed["wal_size_mb"] == 16.0
    assert parsed["pgbouncer_active_connections"] == 3
    assert parsed["pgbouncer_waiting_connections"] == 1
    assert parsed["pgbouncer_max_connections"] == 60
    assert parsed["pgbouncer_current_connections"] == 8

    # Missing extension fields must NOT be fabricated
    minimal_prom = 'pg_stat_database_num_backends{datname="postgres"} 4\n'
    minimal = parse_supabase_prometheus_db_metrics(minimal_prom)
    assert minimal["active_backends"] == 4
    assert "pg_stat_statements_available" not in minimal
    assert "mean_query_exec_time_ms" not in minimal
    assert "api_requests_total" not in minimal

    # Database size sums across all non-template0 databases (matching Supabase Dashboard DATABASE metric)
    multi_db_prom = (
        'pg_database_size_mb{datname="postgres"} 10.6\n'
        'pg_database_size_mb{datname="_supabase"} 7.1\n'
        'pg_database_size_mb{datname="template1"} 7.5\n'
        'pg_database_size_mb{datname="template0"} 7.4\n'
    )
    multi_db = parse_supabase_prometheus_db_metrics(multi_db_prom)
    assert multi_db["database_size_mb"] == 25.2


def test_legacy_sqlite_migration_preserves_existing_rows(tmp_path: Path):
    legacy_db = tmp_path / "legacy_cloudsentinel.db"
    conn = sqlite3.connect(legacy_db)
    conn.executescript(
        """
        CREATE TABLE cloud_connections (
            id VARCHAR(36) PRIMARY KEY,
            name VARCHAR(100) UNIQUE NOT NULL,
            provider VARCHAR(20) NOT NULL,
            account_id VARCHAR(100) NOT NULL,
            credential_ref VARCHAR(100) NOT NULL,
            region VARCHAR(50) NOT NULL,
            status VARCHAR(20) NOT NULL,
            last_verified_at DATETIME,
            last_sync_at DATETIME,
            created_at DATETIME NOT NULL,
            updated_at DATETIME NOT NULL
        );
        CREATE TABLE cloud_resources (
            id VARCHAR(36) PRIMARY KEY,
            connection_id VARCHAR(36) NOT NULL,
            provider VARCHAR(20) NOT NULL,
            resource_id VARCHAR(100) NOT NULL,
            resource_name VARCHAR(150) NOT NULL,
            resource_type VARCHAR(50) NOT NULL,
            region VARCHAR(50) NOT NULL,
            zone VARCHAR(50),
            status VARCHAR(30) NOT NULL,
            ip_address VARCHAR(45),
            private_ip VARCHAR(45),
            instance_type VARCHAR(50),
            last_collected_at DATETIME,
            created_at DATETIME NOT NULL,
            updated_at DATETIME NOT NULL
        );
        CREATE TABLE alerts (id VARCHAR(36) PRIMARY KEY, resource_id VARCHAR(36));
        CREATE TABLE incidents (id VARCHAR(36) PRIMARY KEY, resource_id VARCHAR(36));
        CREATE TABLE security_events (id VARCHAR(36) PRIMARY KEY, provider VARCHAR(20));
        CREATE TABLE collection_jobs (id VARCHAR(36) PRIMARY KEY, connection_id VARCHAR(36));
        INSERT INTO cloud_connections VALUES ('c1','GRVA Legacy','supabase','supa-1','ref1','ap-northeast-1','connected',NULL,NULL,'2026-01-01','2026-01-01');
        INSERT INTO cloud_resources VALUES ('r1','c1','supabase','supabase-vsqw','GRVA-AI','supabase_project','ap-northeast-1',NULL,'running',NULL,NULL,NULL,NULL,'2026-01-01','2026-01-01');
        """
    )
    conn.commit()
    conn.close()

    # Apply the same non-destructive migration logic as init_db.py
    from sqlalchemy import create_engine

    eng = create_engine(f"sqlite:///{legacy_db}")
    with eng.connect() as sa_conn:
        for tbl in ("cloud_resources", "alerts", "incidents", "security_events", "collection_jobs"):
            cols = {row[1] for row in sa_conn.execute(text(f"PRAGMA table_info({tbl})")).fetchall()}
            if cols and "project_id" not in cols:
                sa_conn.execute(text(f"ALTER TABLE {tbl} ADD COLUMN project_id VARCHAR(36)"))
            if cols:
                sa_conn.execute(text(f"CREATE INDEX IF NOT EXISTS idx_{tbl}_project_id ON {tbl} (project_id)"))
        sa_conn.commit()

        cols_after = {row[1] for row in sa_conn.execute(text("PRAGMA table_info(cloud_resources)")).fetchall()}
        assert "project_id" in cols_after
        count_res = sa_conn.execute(text("SELECT count(*) FROM cloud_resources")).scalar()
        assert count_res == 1
    eng.dispose()


def test_supabase_project_metrics_reads_api_token_from_vault():
    init_database()
    prefix = uuid.uuid4().hex[:8]
    now = datetime.now(timezone.utc)
    with SyncSessionLocal() as session:
        supa_conn = CloudConnection(
            name=f"Supabase Vault Test {prefix}",
            provider="supabase",
            account_id=f"sb-{prefix}",
            credential_ref=f"ref-sb-vault-{prefix}",
            region="ap-northeast-1",
            status="connected",
            last_sync_at=now,
        )
        session.add(supa_conn)
        session.flush()
        res = CloudResource(
            connection_id=supa_conn.id,
            provider="supabase",
            resource_id=f"supabase-proj{prefix}",
            resource_name=f"VaultProj {prefix}",
            resource_type="managed_postgres",
            region="ap-northeast-1",
            status="running",
            last_collected_at=now,
        )
        session.add(res)
        session.commit()
        conn_id = supa_conn.id

    try:
        projects = client.get(f"/api/v1/projects?provider=supabase&search={prefix}", headers=HEADERS).json()
        assert len(projects) == 1
        proj_id = projects[0]["id"]

        captured_tokens = []

        def fake_collect(token, project_ref, resolve_fn, refresh):
            captured_tokens.append(token)
            return SupabaseDeepTelemetry(
                available=True,
                project_ref=project_ref,
                active_backends=7,
                database_size_mb=42.5,
                api_requests_total=128,
            )

        with patch("app.api.v1.routes_projects.vault.get_credentials", return_value={"api_token": "sbp_secret_test"}), patch(
            "app.api.v1.routes_projects.collect_supabase_deep_telemetry", side_effect=fake_collect
        ):
            resp = client.get(f"/api/v1/projects/{proj_id}/metrics?minutes=60", headers=HEADERS)
            assert resp.status_code == 200
            body = resp.json()
            assert captured_tokens == ["sbp_secret_test"]
            assert body["supabase_telemetry"]["available"] is True
            assert body["supabase_telemetry"]["active_backends"] == 7
            assert body["supabase_telemetry"]["database_size_mb"] == 42.5
            assert body["supabase_telemetry"]["api_requests_total"] == 128
    finally:
        client.delete(f"/api/v1/connections/{conn_id}", headers=HEADERS)


def test_collect_supabase_deep_telemetry_sql_fallback():
    from unittest.mock import MagicMock
    from app.cloud.supabase.telemetry import collect_supabase_deep_telemetry, clear_telemetry_cache

    ref = f"testref{uuid.uuid4().hex[:6]}"
    clear_telemetry_cache(ref)

    def _resp(status_code: int, payload):
        r = MagicMock()
        r.status_code = status_code
        r.json.return_value = payload
        r.text = ""
        return r

    def _get(url, **kwargs):
        if url.endswith("usage.api-requests-count"):
            return _resp(200, {"result": [{"count": 0}]})
        if url.endswith("usage.api-counts"):
            return _resp(
                200,
                {
                    "result": [
                        {
                            "timestamp": "2026-12-14T05:00:00Z",
                            "total_rest_requests": 15,
                            "total_auth_requests": 3,
                            "total_realtime_requests": 2,
                            "total_storage_requests": 1,
                        }
                    ]
                },
            )
        if url.endswith("/storage/buckets"):
            return _resp(200, [])
        if "/advisors/" in url:
            return _resp(200, {"lints": []})
        return _resp(404, {})

    def _post(url, **kwargs):
        q = (kwargs.get("json") or {}).get("query", "")
        if "pg_stat_activity" in q:
            return _resp(200, [{"state": "active", "count": 2}, {"state": "idle", "count": 4}])
        if "FROM pg_stat_statements WHERE" in q or "WHERE calls > 0" in q:
            return _resp(200, [{"query": "SELECT 1", "calls": 10, "mean_exec_time_ms": 1.5, "total_exec_time_ms": 15.0, "rows": 10}])
        if "pg_stat_database" in q:
            return _resp(
                200,
                [
                    {
                        "active_backends": 6,
                        "xact_commit_total": 500.0,
                        "xact_rollback_total": 1.0,
                        "deadlocks_total": 0.0,
                        "conflicts_total": 0.0,
                        "blks_hit_total": 990.0,
                        "blks_read_total": 10.0,
                        "database_size_mb": 31.45,
                    }
                ],
            )
        if "sum(calls)" in q:
            return _resp(200, [{"total_queries": 100.0, "total_query_time_seconds": 0.25}])
        return _resp(404, {})

    with patch("app.cloud.supabase.telemetry.httpx.Client") as mock_client_cls:
        mock_http = MagicMock()
        mock_http.get.side_effect = _get
        mock_http.post.side_effect = _post
        mock_client_cls.return_value.__enter__.return_value = mock_http

        tele = collect_supabase_deep_telemetry("sbp_test_token", ref, resolve_secret_fn=None, force_refresh=True)
        assert tele.available is True
        assert tele.active_backends == 6
        assert tele.cache_hit_ratio_percent == 99.0
        assert tele.database_size_mb == 31.45
        assert tele.api_requests_total == 21
        assert tele.pg_stat_statements_available is True
        assert tele.total_queries == 100.0
        assert tele.mean_query_exec_time_ms == 2.5


def test_project_metrics_optional_resource_id_scoping():
    init_database()
    prefix = uuid.uuid4().hex[:8]
    now = datetime.now(timezone.utc)
    with SyncSessionLocal() as session:
        conn = CloudConnection(
            name=f"Render Multi {prefix}",
            provider="render",
            account_id=f"rnd-{prefix}",
            credential_ref=f"ref-rnd-{prefix}",
            region="oregon",
            status="connected",
            last_sync_at=now,
        )
        session.add(conn)
        session.flush()

        r1 = CloudResource(
            connection_id=conn.id,
            provider="render",
            resource_id=f"srv-one-{prefix}",
            resource_name="api-one",
            resource_type="web_service",
            region="oregon",
            status="running",
            ip_address="https://api-one.onrender.com",
            last_collected_at=now,
        )
        r2 = CloudResource(
            connection_id=conn.id,
            provider="render",
            resource_id=f"srv-two-{prefix}",
            resource_name="worker-two",
            resource_type="background_worker",
            region="oregon",
            status="stopped",
            last_collected_at=now,
        )
        session.add_all([r1, r2])
        session.flush()

        session.add_all(
            [
                InfrastructureMetric(
                    resource_id=r1.id,
                    timestamp=now - timedelta(minutes=5),
                    cpu_usage_percent=22.5,
                    memory_usage_percent=40.0,
                    source="render_metrics_api",
                ),
                InfrastructureMetric(
                    resource_id=r2.id,
                    timestamp=now - timedelta(minutes=4),
                    cpu_usage_percent=77.5,
                    memory_usage_percent=80.0,
                    source="render_metrics_api",
                ),
            ]
        )
        session.add(
            Alert(
                resource_id=r2.id,
                rule_name=f"Worker High CPU {prefix}",
                metric_name="cpu_usage_percent",
                threshold=70.0,
                observed_value=77.5,
                severity="warning",
                status="firing",
                triggered_at=now - timedelta(minutes=2),
            )
        )
        session.commit()
        conn_id, r1_id = conn.id, r1.id

    try:
        projects = client.get(f"/api/v1/projects?provider=render&search={prefix}", headers=HEADERS).json()
        assert len(projects) == 1
        proj_id = projects[0]["id"]

        scoped = client.get(f"/api/v1/projects/{proj_id}/metrics?minutes=60&resource_id={r1_id}", headers=HEADERS).json()
        assert len(scoped["resources"]) == 2
        assert scoped["resources"][0]["ip_address"] == "https://api-one.onrender.com"
        assert scoped["sample_count"] == 1
        assert scoped["summary"]["cpu_latest"] == 22.5
        assert scoped["alarms"] == []
    finally:
        client.delete(f"/api/v1/connections/{conn_id}", headers=HEADERS)
