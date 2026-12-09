"""Deterministic connection-to-project reconciliation & cross-entity linking.

Ensures every CloudConnection and discovered CloudResource belongs to a
stable CloudProject record, supports multiple projects under a single
connection (e.g., Supabase, Vercel) as well as multiple connections per
provider (e.g., AWS Production, AWS Development, GCP Development, Azure Prod),
and backfills project_id foreign keys safely without data loss.
"""

from __future__ import annotations

import json
import uuid
from datetime import datetime, timedelta, timezone
from typing import Dict, List, Optional, Tuple

from sqlalchemy.orm import Session

from app.models.entities import (
    Alert,
    CloudConnection,
    CloudProject,
    CloudResource,
    CollectionJob,
    Incident,
    SecurityEvent,
)
from app.services.provider_catalog import get_provider_capability


def _deterministic_project_id(connection_id: str, external_project_id: str) -> str:
    return str(
        uuid.uuid5(
            uuid.NAMESPACE_URL,
            f"cloudsentinel-project:{connection_id}:{external_project_id}",
        )
    )


def _extract_external_project(conn: CloudConnection, res: CloudResource) -> Tuple[str, str, str]:
    """Returns (external_project_id, project_name, region) for a resource under conn."""
    provider = (conn.provider or "").lower()
    cap = get_provider_capability(provider)

    if cap.supports_multi_project:
        raw_id = res.resource_id or res.id
        if provider == "supabase" and raw_id.startswith("supabase-"):
            ext_id = raw_id[len("supabase-") :]
        elif provider == "vercel" and raw_id.startswith("vercel-"):
            ext_id = raw_id[len("vercel-") :]
        else:
            ext_id = raw_id
        proj_name = res.resource_name or f"{cap.display_name} ({ext_id})"
        region = res.region or conn.region or "global"
        return ext_id, proj_name, region

    ext_id = conn.account_id or conn.id
    proj_name = conn.name
    region = conn.region or res.region or "global"
    return ext_id, proj_name, region


def _max_utc(dt1: Optional[datetime], dt2: Optional[datetime]) -> Optional[datetime]:
    def _norm(d: Optional[datetime]) -> Optional[datetime]:
        if d is None:
            return None
        return d if d.tzinfo is not None else d.replace(tzinfo=timezone.utc)

    a, b = _norm(dt1), _norm(dt2)
    if a is None:
        return b
    if b is None:
        return a
    return a if a >= b else b


def _compute_connection_status(
    conn: CloudConnection,
    resources: List[CloudResource],
    running_jobs: int,
    recent_failed_jobs: int,
) -> str:
    if running_jobs > 0:
        return "syncing"
    status = (conn.status or "unverified").lower()
    if status == "disconnected":
        return "disconnected"
    if status == "error":
        return "error"
    if status == "unverified":
        return "disconnected"

    # Connection is connected; evaluate partial telemetry availability
    if resources:
        active_resources = [
            r
            for r in resources
            if (r.status or "").lower() not in ("unknown", "error", "paused", "stopped", "inactive")
        ]
        collected_active = sum(1 for r in active_resources if r.last_collected_at is not None)
        collected_total = sum(1 for r in resources if r.last_collected_at is not None)
        if active_resources and collected_active == 0 and recent_failed_jobs > 0:
            return "partial"
        if active_resources and 0 < collected_active < len(active_resources):
            return "partial"
        if not active_resources and collected_total == 0:
            return "partial"
    elif recent_failed_jobs > 0:
        return "partial"

    return "connected"


def _compute_health_status(
    connection_status: str,
    resources: List[CloudResource],
    active_alerts: List[Alert],
    open_incidents: List[Incident],
) -> str:
    if any((a.severity or "").lower() == "critical" for a in active_alerts) or any(
        (i.severity or "").lower() == "critical" for i in open_incidents
    ):
        return "critical"
    if any((r.status or "").lower() == "critical" for r in resources):
        return "critical"

    if (
        active_alerts
        or open_incidents
        or any((r.status or "").lower() in ("warning", "degraded", "paused") for r in resources)
    ):
        return "warning"

    if connection_status == "error":
        return "critical"
    if connection_status == "disconnected":
        return "unknown"
    if connection_status == "partial":
        return "degraded"

    return "healthy"


def _upsert_project(
    session: Session,
    conn: CloudConnection,
    ext_id: str,
    name: str,
    region: str,
    project_resources: List[CloudResource],
    running_jobs: int,
    recent_failed_jobs: int,
    existing_by_ext: Dict[str, CloudProject],
) -> CloudProject:
    proj = existing_by_ext.get(ext_id)
    if proj is None:
        proj = CloudProject(
            id=_deterministic_project_id(conn.id, ext_id),
            connection_id=conn.id,
            provider=(conn.provider or "").lower(),
            external_project_id=ext_id,
            name=name,
            region=region or "global",
        )
        session.add(proj)
        session.flush()
        existing_by_ext[ext_id] = proj
    else:
        proj.name = name
        proj.region = region or proj.region or "global"
        proj.provider = (conn.provider or "").lower()

    conn_status = _compute_connection_status(conn, project_resources, running_jobs, recent_failed_jobs)
    proj.connection_status = conn_status

    latest_sync = conn.last_sync_at
    for r in project_resources:
        if r.project_id != proj.id:
            r.project_id = proj.id
        latest_sync = _max_utc(latest_sync, r.last_collected_at)
    proj.last_sync_at = latest_sync

    resource_ids = [r.id for r in project_resources]
    active_alerts = (
        session.query(Alert)
        .filter(Alert.resource_id.in_(resource_ids), Alert.status == "firing")
        .all()
        if resource_ids
        else []
    )
    open_incidents = (
        session.query(Incident)
        .filter(
            Incident.resource_id.in_(resource_ids),
            Incident.status.notin_(["resolved", "closed"]),
        )
        .all()
        if resource_ids
        else []
    )
    proj.health_status = _compute_health_status(conn_status, project_resources, active_alerts, open_incidents)

    # Link alerts & incidents tied to these resources
    for al in session.query(Alert).filter(Alert.resource_id.in_(resource_ids)).all() if resource_ids else []:
        if al.project_id != proj.id:
            al.project_id = proj.id
    for inc in session.query(Incident).filter(Incident.resource_id.in_(resource_ids)).all() if resource_ids else []:
        if inc.project_id != proj.id:
            inc.project_id = proj.id

    return proj


def _link_security_events_for_projects(session: Session, projects: List[CloudProject], resources_by_proj: Dict[str, List[CloudResource]]) -> None:
    if not projects:
        return

    provider = projects[0].provider
    ext_map = {p.external_project_id: p.id for p in projects}
    res_map: Dict[str, str] = {}
    for p_id, res_list in resources_by_proj.items():
        for r in res_list:
            res_map[r.resource_id] = p_id
            if r.resource_name:
                res_map[r.resource_name] = p_id

    # Count total projects across the entire provider to know whether unassigned provider events are unambiguous
    provider_projects = session.query(CloudProject).filter(CloudProject.provider == provider).all()
    unassigned_events = (
        session.query(SecurityEvent)
        .filter(SecurityEvent.provider == provider, SecurityEvent.project_id.is_(None))
        .all()
    )

    for ev in unassigned_events:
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
                        conn_projs = [p for p in projects if p.connection_id == cid]
                        if len(conn_projs) == 1:
                            matched_pid = conn_projs[0].id
            except Exception:
                pass

        if matched_pid is None and len(provider_projects) == 1:
            matched_pid = provider_projects[0].id

        if matched_pid:
            ev.project_id = matched_pid


def _is_active_running_job(job: CollectionJob, now_utc: datetime) -> bool:
    if job.status != "running" or not job.started_at:
        return False
    started = job.started_at if job.started_at.tzinfo is not None else job.started_at.replace(tzinfo=timezone.utc)
    return (now_utc - started) < timedelta(minutes=5)


def reconcile_projects_for_connection(session: Session, conn: CloudConnection) -> List[CloudProject]:
    """Create/update CloudProject rows for a single CloudConnection and link child records."""
    provider = (conn.provider or "").lower()
    cap = get_provider_capability(provider)

    resources = (
        session.query(CloudResource)
        .filter(CloudResource.connection_id == conn.id)
        .order_by(CloudResource.created_at.asc())
        .all()
    )
    existing_projects = (
        session.query(CloudProject)
        .filter(CloudProject.connection_id == conn.id)
        .all()
    )
    existing_by_ext = {p.external_project_id: p for p in existing_projects}

    now_utc = datetime.now(timezone.utc)
    running_jobs = sum(
        1
        for j in session.query(CollectionJob)
        .filter(CollectionJob.connection_id == conn.id, CollectionJob.status == "running")
        .all()
        if _is_active_running_job(j, now_utc)
    )
    latest_job = (
        session.query(CollectionJob)
        .filter(CollectionJob.connection_id == conn.id, CollectionJob.status != "running")
        .order_by(CollectionJob.started_at.desc())
        .first()
    )
    recent_failed = 1 if (latest_job and latest_job.status == "failed") else 0

    upserted: List[CloudProject] = []
    resources_by_proj: Dict[str, List[CloudResource]] = {}

    if cap.supports_multi_project:
        grouped: Dict[str, Tuple[str, str, List[CloudResource]]] = {}
        for r in resources:
            ext_id, proj_name, region = _extract_external_project(conn, r)
            if ext_id not in grouped:
                grouped[ext_id] = (proj_name, region, [])
            grouped[ext_id][2].append(r)

        if grouped:
            # Remove any fallback connection-level placeholder if real discovered projects exist
            fallback_ext = conn.account_id or conn.id
            if fallback_ext in existing_by_ext and fallback_ext not in grouped:
                placeholder = existing_by_ext.pop(fallback_ext)
                session.delete(placeholder)
                session.flush()

            for ext_id, (proj_name, region, res_list) in grouped.items():
                proj = _upsert_project(
                    session, conn, ext_id, proj_name, region, res_list, running_jobs, recent_failed, existing_by_ext
                )
                upserted.append(proj)
                resources_by_proj[proj.id] = res_list
        else:
            ext_id = conn.account_id or conn.id
            proj = _upsert_project(
                session, conn, ext_id, conn.name, conn.region or "global", [], running_jobs, recent_failed, existing_by_ext
            )
            upserted.append(proj)
            resources_by_proj[proj.id] = []
    else:
        ext_id = conn.account_id or conn.id
        region = conn.region or (resources[0].region if resources else "global")
        proj = _upsert_project(
            session, conn, ext_id, conn.name, region, resources, running_jobs, recent_failed, existing_by_ext
        )
        upserted.append(proj)
        resources_by_proj[proj.id] = resources

        # Link connection jobs when 1 connection == 1 project
        for job in session.query(CollectionJob).filter(CollectionJob.connection_id == conn.id, CollectionJob.project_id.is_(None)).all():
            job.project_id = proj.id

    session.flush()
    _link_security_events_for_projects(session, upserted, resources_by_proj)
    return upserted


def reconcile_all_projects(session: Session) -> List[CloudProject]:
    """Reconcile projects across every CloudConnection in the database."""
    connections = session.query(CloudConnection).order_by(CloudConnection.created_at.asc()).all()
    all_projects: List[CloudProject] = []
    for conn in connections:
        all_projects.extend(reconcile_projects_for_connection(session, conn))
    session.commit()
    return all_projects
