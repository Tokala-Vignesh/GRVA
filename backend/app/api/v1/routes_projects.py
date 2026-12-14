"""API endpoints for Projects Explorer and individual project observability workspaces."""

from __future__ import annotations

import asyncio
import json
import logging
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from starlette.concurrency import run_in_threadpool
from sqlalchemy import desc, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.cloud.factory import get_cloud_connector
from app.cloud.supabase.telemetry import (
    clear_telemetry_cache,
    collect_supabase_deep_telemetry,
)
from app.database.session import get_db
from app.ml.forecaster import ResourceForecaster
from app.models.entities import (
    Alert,
    CloudConnection,
    CloudProject,
    CloudResource,
    CollectionJob,
    Incident,
    InfrastructureMetric,
    SecurityEvent,
)
from app.schemas.projects import (
    ProjectAlertItem,
    ProjectIncidentItem,
    ProjectLogItem,
    ProjectMetricSeriesItem,
    ProjectMetricsResponse,
    ProjectResourceSummary,
    ProjectResponse,
    SupabaseDeepTelemetry,
)
from app.credentials.vault import vault
from app.security.auth import verify_token
from app.services.project_reconciler import (
    _compute_connection_status,
    _compute_health_status,
    _deterministic_project_id,
    _extract_external_project,
    _is_active_running_job,
    _max_utc,
)
from app.services.provider_catalog import get_provider_capability
from app.workers.scheduler import worker

logger = logging.getLogger("cloudsentinel.api.projects")

router = APIRouter(prefix="/projects", tags=["Projects"], dependencies=[Depends(verify_token)])


async def _async_reconcile_projects(db: AsyncSession) -> None:
    """Keep cloud_projects and child project_id links synchronized on AsyncSession."""
    conns = (
        await db.execute(select(CloudConnection).order_by(CloudConnection.created_at.asc()))
    ).scalars().all()
    if not conns:
        return

    all_projects = (await db.execute(select(CloudProject))).scalars().all()
    all_resources = (
        await db.execute(select(CloudResource).order_by(CloudResource.created_at.asc()))
    ).scalars().all()
    all_alerts = (await db.execute(select(Alert))).scalars().all()
    all_incidents = (await db.execute(select(Incident))).scalars().all()
    all_jobs = (
        await db.execute(select(CollectionJob).order_by(CollectionJob.started_at.desc()))
    ).scalars().all()
    unassigned_events = (
        await db.execute(select(SecurityEvent).filter(SecurityEvent.project_id.is_(None)))
    ).scalars().all()

    projects_by_conn: Dict[str, Dict[str, CloudProject]] = {}
    for p in all_projects:
        projects_by_conn.setdefault(p.connection_id, {})[p.external_project_id] = p

    resources_by_conn: Dict[str, List[CloudResource]] = {}
    for r in all_resources:
        resources_by_conn.setdefault(r.connection_id, []).append(r)

    alerts_by_res: Dict[str, List[Alert]] = {}
    for a in all_alerts:
        if a.resource_id:
            alerts_by_res.setdefault(a.resource_id, []).append(a)

    incidents_by_res: Dict[str, List[Incident]] = {}
    for inc in all_incidents:
        if inc.resource_id:
            incidents_by_res.setdefault(inc.resource_id, []).append(inc)

    jobs_by_conn: Dict[str, List[CollectionJob]] = {}
    for j in all_jobs:
        if j.connection_id:
            jobs_by_conn.setdefault(j.connection_id, []).append(j)

    changed = False
    reconciled_projects: List[CloudProject] = []
    resources_by_proj: Dict[str, List[CloudResource]] = {}

    for conn in conns:
        provider = (conn.provider or "").lower()
        cap = get_provider_capability(provider)
        conn_resources = resources_by_conn.get(conn.id, [])
        existing_by_ext = projects_by_conn.get(conn.id, {})
        conn_jobs = jobs_by_conn.get(conn.id, [])
        now_utc = datetime.now(timezone.utc)
        running_jobs = sum(1 for j in conn_jobs if _is_active_running_job(j, now_utc))
        non_running = [j for j in conn_jobs if j.status != "running"]
        recent_failed = 1 if (non_running and non_running[0].status == "failed") else 0

        if cap.supports_multi_project:
            grouped: Dict[str, tuple[str, str, List[CloudResource]]] = {}
            for r in conn_resources:
                ext_id, proj_name, region = _extract_external_project(conn, r)
                if ext_id not in grouped:
                    grouped[ext_id] = (proj_name, region, [])
                grouped[ext_id][2].append(r)

            if grouped:
                fallback_ext = conn.account_id or conn.id
                if fallback_ext in existing_by_ext and fallback_ext not in grouped:
                    await db.delete(existing_by_ext.pop(fallback_ext))
                    changed = True

                targets = list(grouped.items())
            else:
                targets = [
                    (
                        conn.account_id or conn.id,
                        (conn.name, conn.region or "global", []),
                    )
                ]
        else:
            ext_id = conn.account_id or conn.id
            region = conn.region or (conn_resources[0].region if conn_resources else "global")
            targets = [(ext_id, (conn.name, region, conn_resources))]

        for ext_id, (proj_name, region, proj_res) in targets:
            proj = existing_by_ext.get(ext_id)
            if proj is None:
                proj = CloudProject(
                    id=_deterministic_project_id(conn.id, ext_id),
                    connection_id=conn.id,
                    provider=provider,
                    external_project_id=ext_id,
                    name=proj_name,
                    region=region or "global",
                )
                db.add(proj)
                existing_by_ext[ext_id] = proj
                changed = True
            else:
                if proj.name != proj_name:
                    proj.name = proj_name
                    changed = True
                if (region or "global") != proj.region:
                    proj.region = region or "global"
                    changed = True
                if proj.provider != provider:
                    proj.provider = provider
                    changed = True

            conn_status = _compute_connection_status(conn, proj_res, running_jobs, recent_failed)
            latest_sync = conn.last_sync_at
            proj_alerts: List[Alert] = []
            proj_incidents: List[Incident] = []
            for r in proj_res:
                if r.project_id != proj.id:
                    r.project_id = proj.id
                    changed = True
                latest_sync = _max_utc(latest_sync, r.last_collected_at)
                for a in alerts_by_res.get(r.id, []):
                    if a.project_id != proj.id:
                        a.project_id = proj.id
                        changed = True
                    if a.status == "firing":
                        proj_alerts.append(a)
                for inc in incidents_by_res.get(r.id, []):
                    if inc.project_id != proj.id:
                        inc.project_id = proj.id
                        changed = True
                    if inc.status not in ("resolved", "closed"):
                        proj_incidents.append(inc)

            health_status = _compute_health_status(conn_status, proj_res, proj_alerts, proj_incidents)
            if proj.connection_status != conn_status:
                proj.connection_status = conn_status
                changed = True
            if proj.health_status != health_status:
                proj.health_status = health_status
                changed = True
            if proj.last_sync_at != latest_sync:
                proj.last_sync_at = latest_sync
                changed = True

            reconciled_projects.append(proj)
            resources_by_proj[proj.id] = proj_res

        if not cap.supports_multi_project and len(targets) == 1:
            sole_proj_id = existing_by_ext[targets[0][0]].id
            for j in conn_jobs:
                if j.project_id is None:
                    j.project_id = sole_proj_id
                    changed = True

    if unassigned_events and reconciled_projects:
        ext_map_by_provider: Dict[str, Dict[str, str]] = {}
        res_map_by_provider: Dict[str, Dict[str, str]] = {}
        projs_by_provider: Dict[str, List[CloudProject]] = {}
        for p in reconciled_projects:
            ext_map_by_provider.setdefault(p.provider, {})[p.external_project_id] = p.id
            projs_by_provider.setdefault(p.provider, []).append(p)
            for r in resources_by_proj.get(p.id, []):
                res_map_by_provider.setdefault(p.provider, {})[r.resource_id] = p.id
                if r.resource_name:
                    res_map_by_provider[p.provider][r.resource_name] = p.id

        for ev in unassigned_events:
            prov = (ev.provider or "").lower()
            ext_map = ext_map_by_provider.get(prov, {})
            res_map = res_map_by_provider.get(prov, {})
            prov_projs = projs_by_provider.get(prov, [])
            matched_pid: Optional[str] = None
            if ev.resource_arn and ev.resource_arn in res_map:
                matched_pid = res_map[ev.resource_arn]
            elif ev.resource_arn:
                for ext_id, p_id in ext_map.items():
                    if ext_id and ext_id in ev.resource_arn:
                        matched_pid = p_id
                        break
            if matched_pid is None and ev.details:
                try:
                    details_obj = json.loads(ev.details)
                    if isinstance(details_obj, dict):
                        for key in ("project_id", "project_ref", "account_id"):
                            val = details_obj.get(key)
                            if isinstance(val, str) and val in ext_map:
                                matched_pid = ext_map[val]
                                break
                        if matched_pid is None and details_obj.get("connection_id"):
                            cid = details_obj["connection_id"]
                            matching = [p for p in prov_projs if p.connection_id == cid]
                            if len(matching) == 1:
                                matched_pid = matching[0].id
                except Exception:
                    pass
            if matched_pid is None and len(prov_projs) == 1:
                matched_pid = prov_projs[0].id
            if matched_pid:
                ev.project_id = matched_pid
                changed = True

    if changed:
        await db.commit()


async def _build_project_response(db: AsyncSession, proj: CloudProject) -> ProjectResponse:
    conn = await db.get(CloudConnection, proj.connection_id)
    res_count = (
        await db.execute(select(func.count(CloudResource.id)).filter(CloudResource.project_id == proj.id))
    ).scalar() or 0
    alert_count = (
        await db.execute(
            select(func.count(Alert.id)).filter(Alert.project_id == proj.id, Alert.status == "firing")
        )
    ).scalar() or 0
    inc_count = (
        await db.execute(
            select(func.count(Incident.id)).filter(
                Incident.project_id == proj.id,
                Incident.status.notin_(["resolved", "closed"]),
            )
        )
    ).scalar() or 0

    cap = get_provider_capability(proj.provider)
    return ProjectResponse(
        id=proj.id,
        connection_id=proj.connection_id,
        connection_name=conn.name if conn else proj.name,
        provider=proj.provider,
        provider_display_name=cap.display_name,
        external_project_id=proj.external_project_id,
        name=proj.name,
        region=proj.region,
        connection_status=proj.connection_status,
        health_status=proj.health_status,
        resource_count=int(res_count),
        active_alert_count=int(alert_count),
        open_incident_count=int(inc_count),
        last_sync_at=proj.last_sync_at,
        supported_metrics=cap.supported_metrics,
        alert_source_label=cap.alert_source_label,
        created_at=proj.created_at,
        updated_at=proj.updated_at,
    )


async def _get_project_or_404(db: AsyncSession, project_id: str) -> CloudProject:
    stmt = select(CloudProject).filter(
        (CloudProject.id == project_id) | (CloudProject.external_project_id == project_id)
    )
    proj = (await db.execute(stmt)).scalar_one_or_none()
    if not proj:
        await _async_reconcile_projects(db)
        proj = (await db.execute(stmt)).scalar_one_or_none()
    if not proj:
        raise HTTPException(status_code=404, detail="Project not found")
    return proj


@router.get("", response_model=List[ProjectResponse])
async def list_projects(
    provider: Optional[str] = Query(default=None),
    search: Optional[str] = Query(default=None),
    db: AsyncSession = Depends(get_db),
):
    """List every discovered and connected cloud project independently."""
    await _async_reconcile_projects(db)

    query = select(CloudProject).order_by(CloudProject.provider.asc(), CloudProject.name.asc())
    if provider and provider.lower() != "all":
        query = query.filter(CloudProject.provider == provider.lower())

    projects = (await db.execute(query)).scalars().all()
    if search:
        needle = search.strip().lower()
        projects = [
            p
            for p in projects
            if needle in p.name.lower()
            or needle in p.external_project_id.lower()
            or needle in p.provider.lower()
            or needle in p.region.lower()
        ]

    # Pre-fetch counts & connection names efficiently
    conns = {
        c.id: c.name
        for c in (await db.execute(select(CloudConnection))).scalars().all()
    }
    res_counts = dict(
        (
            await db.execute(
                select(CloudResource.project_id, func.count(CloudResource.id))
                .filter(CloudResource.project_id.isnot(None))
                .group_by(CloudResource.project_id)
            )
        ).all()
    )
    alert_counts = dict(
        (
            await db.execute(
                select(Alert.project_id, func.count(Alert.id))
                .filter(Alert.project_id.isnot(None), Alert.status == "firing")
                .group_by(Alert.project_id)
            )
        ).all()
    )
    inc_counts = dict(
        (
            await db.execute(
                select(Incident.project_id, func.count(Incident.id))
                .filter(
                    Incident.project_id.isnot(None),
                    Incident.status.notin_(["resolved", "closed"]),
                )
                .group_by(Incident.project_id)
            )
        ).all()
    )

    items: List[ProjectResponse] = []
    for proj in projects:
        cap = get_provider_capability(proj.provider)
        items.append(
            ProjectResponse(
                id=proj.id,
                connection_id=proj.connection_id,
                connection_name=conns.get(proj.connection_id, proj.name),
                provider=proj.provider,
                provider_display_name=cap.display_name,
                external_project_id=proj.external_project_id,
                name=proj.name,
                region=proj.region,
                connection_status=proj.connection_status,
                health_status=proj.health_status,
                resource_count=int(res_counts.get(proj.id, 0)),
                active_alert_count=int(alert_counts.get(proj.id, 0)),
                open_incident_count=int(inc_counts.get(proj.id, 0)),
                last_sync_at=proj.last_sync_at,
                supported_metrics=cap.supported_metrics,
                alert_source_label=cap.alert_source_label,
                created_at=proj.created_at,
                updated_at=proj.updated_at,
            )
        )
    return items


@router.get("/{project_id}", response_model=ProjectResponse)
async def get_project_detail(project_id: str, db: AsyncSession = Depends(get_db)):
    proj = await _get_project_or_404(db, project_id)
    return await _build_project_response(db, proj)


@router.post("/{project_id}/collect")
async def collect_project_metrics(project_id: str, db: AsyncSession = Depends(get_db)):
    """Trigger immediate live metric collection strictly for resources inside this project."""
    proj = await _get_project_or_404(db, project_id)
    resources = (
        await db.execute(select(CloudResource).filter(CloudResource.project_id == proj.id))
    ).scalars().all()

    total_ingested = 0
    for res in resources:
        result = await run_in_threadpool(worker.collect_metrics_now, res.id)
        if isinstance(result, dict):
            total_ingested += int(result.get("metrics_ingested", 0))

    if proj.provider == "supabase":
        clear_telemetry_cache(proj.external_project_id)

    await _async_reconcile_projects(db)
    updated_proj = await _build_project_response(db, await _get_project_or_404(db, proj.id))
    return {
        "status": "success",
        "project_id": proj.id,
        "collected_samples": total_ingested,
        "project": updated_proj,
    }


def _safe_mean(values: List[float]) -> Optional[float]:
    if not values:
        return None
    return round(sum(values) / len(values), 2)


@router.get("/{project_id}/metrics", response_model=ProjectMetricsResponse)
async def get_project_metrics(
    project_id: str,
    minutes: int = Query(default=60, ge=5, le=1440),
    metric: str = Query(default="cpu_usage_percent"),
    refresh: bool = Query(default=False),
    resource_id: Optional[str] = Query(default=None),
    db: AsyncSession = Depends(get_db),
):
    """Return strictly project-isolated historical metrics, forecasts, and provider telemetry."""
    proj = await _get_project_or_404(db, project_id)
    project_dto = await _build_project_response(db, proj)
    cap = get_provider_capability(proj.provider)

    resources = (
        await db.execute(
            select(CloudResource)
            .filter(CloudResource.project_id == proj.id)
            .order_by(CloudResource.resource_name.asc())
        )
    ).scalars().all()
    resource_map = {r.id: r for r in resources}
    resource_ids = list(resource_map.keys())
    scoped_ids = resource_ids
    if resource_id:
        matched = [r.id for r in resources if r.id == resource_id or r.resource_id == resource_id]
        if matched:
            scoped_ids = matched

    cutoff = datetime.now(timezone.utc) - timedelta(minutes=minutes)
    metrics_rows: List[InfrastructureMetric] = []
    if scoped_ids:
        metrics_rows = (
            await db.execute(
                select(InfrastructureMetric)
                .filter(
                    InfrastructureMetric.resource_id.in_(scoped_ids),
                    InfrastructureMetric.timestamp >= cutoff,
                )
                .order_by(InfrastructureMetric.timestamp.asc())
                .limit(2000)
            )
        ).scalars().all()

    series: List[ProjectMetricSeriesItem] = []
    cpu_vals: List[float] = []
    mem_vals: List[float] = []
    disk_vals: List[float] = []
    net_in_vals: List[float] = []
    net_out_vals: List[float] = []

    for m in metrics_rows:
        res_obj = resource_map.get(m.resource_id)
        if m.cpu_usage_percent is not None:
            cpu_vals.append(float(m.cpu_usage_percent))
        if m.memory_usage_percent is not None:
            mem_vals.append(float(m.memory_usage_percent))
        if m.disk_usage_percent is not None:
            disk_vals.append(float(m.disk_usage_percent))
        if m.network_in_bytes is not None:
            net_in_vals.append(float(m.network_in_bytes))
        if m.network_out_bytes is not None:
            net_out_vals.append(float(m.network_out_bytes))

        series.append(
            ProjectMetricSeriesItem(
                timestamp=m.timestamp,
                resource_id=m.resource_id,
                resource_name=res_obj.resource_name if res_obj else m.resource_id,
                cpu_usage_percent=m.cpu_usage_percent if "cpu" in cap.supported_metrics else None,
                memory_usage_percent=m.memory_usage_percent if "memory" in cap.supported_metrics else None,
                disk_usage_percent=m.disk_usage_percent if "disk" in cap.supported_metrics else None,
                network_in_bytes=m.network_in_bytes if "network_in" in cap.supported_metrics else None,
                network_out_bytes=m.network_out_bytes if "network_out" in cap.supported_metrics else None,
                disk_read_bytes=m.disk_read_bytes,
                disk_write_bytes=m.disk_write_bytes,
                source=m.source,
                freshness=m.freshness,
            )
        )

    latest_by_res: Dict[str, InfrastructureMetric] = {}
    if resource_ids:
        for r_id in resource_ids:
            lm = (
                await db.execute(
                    select(InfrastructureMetric)
                    .filter(InfrastructureMetric.resource_id == r_id)
                    .order_by(desc(InfrastructureMetric.timestamp))
                    .limit(1)
                )
            ).scalar_one_or_none()
            if lm:
                latest_by_res[r_id] = lm

    resource_summaries: List[ProjectResourceSummary] = []
    for r in resources:
        lm = latest_by_res.get(r.id)
        resource_summaries.append(
            ProjectResourceSummary(
                id=r.id,
                resource_id=r.resource_id,
                resource_name=r.resource_name,
                resource_type=r.resource_type,
                region=r.region,
                status=r.status,
                instance_type=r.instance_type,
                ip_address=r.ip_address,
                private_ip=r.private_ip,
                last_collected_at=r.last_collected_at,
                latest_cpu=lm.cpu_usage_percent if (lm and "cpu" in cap.supported_metrics) else None,
                latest_memory=lm.memory_usage_percent if (lm and "memory" in cap.supported_metrics) else None,
                latest_disk=lm.disk_usage_percent if (lm and "disk" in cap.supported_metrics) else None,
                latest_network_in=lm.network_in_bytes if (lm and "network_in" in cap.supported_metrics) else None,
                latest_network_out=lm.network_out_bytes if (lm and "network_out" in cap.supported_metrics) else None,
            )
        )

    metric_availability = {
        "cpu": ("cpu" in cap.supported_metrics) and len(cpu_vals) > 0,
        "memory": ("memory" in cap.supported_metrics) and len(mem_vals) > 0,
        "disk": ("disk" in cap.supported_metrics) and len(disk_vals) > 0,
        "network_in": ("network_in" in cap.supported_metrics) and len(net_in_vals) > 0,
        "network_out": ("network_out" in cap.supported_metrics) and len(net_out_vals) > 0,
    }

    summary: Dict[str, Optional[float]] = {
        "cpu_avg": _safe_mean(cpu_vals),
        "cpu_latest": round(cpu_vals[-1], 2) if cpu_vals else None,
        "memory_avg": _safe_mean(mem_vals),
        "memory_latest": round(mem_vals[-1], 2) if mem_vals else None,
        "disk_avg": _safe_mean(disk_vals),
        "disk_latest": round(disk_vals[-1], 2) if disk_vals else None,
        "network_in_latest": round(net_in_vals[-1], 2) if net_in_vals else None,
        "network_out_latest": round(net_out_vals[-1], 2) if net_out_vals else None,
    }

    # Project-scoped Alarms (optionally filtered to selected resource)
    alarm_stmt = select(Alert).filter(Alert.project_id == proj.id)
    if resource_id and scoped_ids != resource_ids:
        alarm_stmt = alarm_stmt.filter(Alert.resource_id.in_(scoped_ids))
    alarms_rows = (
        await db.execute(
            alarm_stmt.order_by(desc(Alert.triggered_at)).limit(50)
        )
    ).scalars().all()
    alarms = [
        ProjectAlertItem(
            id=a.id,
            resource_id=a.resource_id,
            resource_name=resource_map[a.resource_id].resource_name if a.resource_id in resource_map else None,
            rule_name=a.rule_name,
            metric_name=a.metric_name,
            threshold=a.threshold,
            observed_value=a.observed_value,
            severity=a.severity,
            status=a.status,
            triggered_at=a.triggered_at,
            resolved_at=a.resolved_at,
        )
        for a in alarms_rows
    ]

    # Forecast over project telemetry (use up to 7 days of historical samples for forecast accuracy)
    allowed_forecast_metrics = {"cpu_usage_percent", "memory_usage_percent", "disk_usage_percent"}
    forecast_metric_name = metric if metric in allowed_forecast_metrics else "cpu_usage_percent"
    forecast_payload: Optional[Dict[str, Any]] = None
    if scoped_ids:
        hist_cutoff = datetime.now(timezone.utc) - timedelta(days=7)
        forecast_rows = (
            await db.execute(
                select(InfrastructureMetric)
                .filter(
                    InfrastructureMetric.resource_id.in_(scoped_ids),
                    InfrastructureMetric.timestamp >= hist_cutoff,
                )
                .order_by(InfrastructureMetric.timestamp.asc())
                .limit(2000)
            )
        ).scalars().all()
        forecast_payload = ResourceForecaster.forecast_metric(forecast_rows, forecast_metric_name)

    # Provider-specific Supabase telemetry
    supabase_telemetry: Optional[SupabaseDeepTelemetry] = None
    if proj.provider == "supabase":
        conn = await db.get(CloudConnection, proj.connection_id)
        creds = vault.get_credentials(conn.credential_ref) if conn else None
        token = (creds.get("api_token") or creds.get("access_token")) if creds else None
        if token:
            try:
                connector = get_cloud_connector(
                    provider="supabase",
                    connection_id=conn.id,
                    connection_name=conn.name,
                    credentials=creds,
                )
                resolve_fn = getattr(connector, "_resolve_project_secret_key", None)
                supabase_telemetry = await asyncio.wait_for(
                    run_in_threadpool(
                        collect_supabase_deep_telemetry,
                        token,
                        proj.external_project_id,
                        resolve_fn,
                        refresh,
                    ),
                    timeout=12.0,
                )
            except asyncio.TimeoutError:
                logger.warning(f"[ProjectsAPI] Supabase telemetry timed out for {proj.external_project_id}")
                supabase_telemetry = SupabaseDeepTelemetry(
                    available=False,
                    project_ref=proj.external_project_id,
                    error="Live Supabase database introspection timed out.",
                )
            except Exception as exc:
                logger.warning(f"[ProjectsAPI] Supabase telemetry failed for {proj.external_project_id}: {exc}")
                supabase_telemetry = SupabaseDeepTelemetry(
                    available=False,
                    project_ref=proj.external_project_id,
                    error=str(exc),
                )
        else:
            supabase_telemetry = SupabaseDeepTelemetry(
                available=False,
                project_ref=proj.external_project_id,
                error="Credentials not found in vault for this connection.",
            )

    return ProjectMetricsResponse(
        project=project_dto,
        window_minutes=minutes,
        sample_count=len(series),
        metric_availability=metric_availability,
        summary=summary,
        series=series,
        resources=resource_summaries,
        alarms=alarms,
        forecast=forecast_payload,
        supabase_telemetry=supabase_telemetry,
    )


@router.get("/{project_id}/resources", response_model=List[ProjectResourceSummary])
async def get_project_resources(project_id: str, db: AsyncSession = Depends(get_db)):
    proj = await _get_project_or_404(db, project_id)
    cap = get_provider_capability(proj.provider)
    resources = (
        await db.execute(
            select(CloudResource)
            .filter(CloudResource.project_id == proj.id)
            .order_by(CloudResource.resource_name.asc())
        )
    ).scalars().all()

    items: List[ProjectResourceSummary] = []
    for r in resources:
        lm = (
            await db.execute(
                select(InfrastructureMetric)
                .filter(InfrastructureMetric.resource_id == r.id)
                .order_by(desc(InfrastructureMetric.timestamp))
                .limit(1)
            )
        ).scalar_one_or_none()
        items.append(
            ProjectResourceSummary(
                id=r.id,
                resource_id=r.resource_id,
                resource_name=r.resource_name,
                resource_type=r.resource_type,
                region=r.region,
                status=r.status,
                instance_type=r.instance_type,
                ip_address=r.ip_address,
                private_ip=r.private_ip,
                last_collected_at=r.last_collected_at,
                latest_cpu=lm.cpu_usage_percent if (lm and "cpu" in cap.supported_metrics) else None,
                latest_memory=lm.memory_usage_percent if (lm and "memory" in cap.supported_metrics) else None,
                latest_disk=lm.disk_usage_percent if (lm and "disk" in cap.supported_metrics) else None,
                latest_network_in=lm.network_in_bytes if (lm and "network_in" in cap.supported_metrics) else None,
                latest_network_out=lm.network_out_bytes if (lm and "network_out" in cap.supported_metrics) else None,
            )
        )
    return items


@router.get("/{project_id}/alerts")
async def get_project_alerts(project_id: str, db: AsyncSession = Depends(get_db)):
    proj = await _get_project_or_404(db, project_id)
    project_dto = await _build_project_response(db, proj)

    resources = (
        await db.execute(select(CloudResource).filter(CloudResource.project_id == proj.id))
    ).scalars().all()
    resource_names = {r.id: r.resource_name for r in resources}

    alerts = (
        await db.execute(
            select(Alert).filter(Alert.project_id == proj.id).order_by(desc(Alert.triggered_at))
        )
    ).scalars().all()
    incidents = (
        await db.execute(
            select(Incident).filter(Incident.project_id == proj.id).order_by(desc(Incident.created_at))
        )
    ).scalars().all()

    alert_items = [
        ProjectAlertItem(
            id=a.id,
            resource_id=a.resource_id,
            resource_name=resource_names.get(a.resource_id or ""),
            rule_name=a.rule_name,
            metric_name=a.metric_name,
            threshold=a.threshold,
            observed_value=a.observed_value,
            severity=a.severity,
            status=a.status,
            triggered_at=a.triggered_at,
            resolved_at=a.resolved_at,
        )
        for a in alerts
    ]
    incident_items = [ProjectIncidentItem.model_validate(i) for i in incidents]

    return {
        "project": project_dto,
        "alerts": alert_items,
        "incidents": incident_items,
    }


@router.get("/{project_id}/logs")
async def get_project_logs(
    project_id: str,
    limit: int = Query(default=100, ge=1, le=500),
    db: AsyncSession = Depends(get_db),
):
    proj = await _get_project_or_404(db, project_id)
    project_dto = await _build_project_response(db, proj)

    events = (
        await db.execute(
            select(SecurityEvent)
            .filter(SecurityEvent.project_id == proj.id)
            .order_by(desc(SecurityEvent.occurred_at))
            .limit(limit)
        )
    ).scalars().all()

    parsed_logs: List[ProjectLogItem] = []
    for ev in events:
        details_obj: Optional[Dict[str, Any]] = None
        if ev.details:
            try:
                loaded = json.loads(ev.details)
                details_obj = loaded if isinstance(loaded, dict) else {"raw": ev.details}
            except Exception:
                details_obj = {"raw": ev.details}
        parsed_logs.append(
            ProjectLogItem(
                id=ev.id,
                provider=ev.provider,
                event_name=ev.event_name,
                source_ip=ev.source_ip,
                actor=ev.actor,
                resource_arn=ev.resource_arn,
                risk_score=ev.risk_score,
                severity=ev.severity,
                details=details_obj,
                occurred_at=ev.occurred_at,
            )
        )

    return {
        "project": project_dto,
        "logs": parsed_logs,
        "total": len(parsed_logs),
    }
