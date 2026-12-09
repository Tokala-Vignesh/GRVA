from datetime import datetime, timezone
from typing import Optional
from fastapi import APIRouter, Depends, Query
from fastapi.concurrency import run_in_threadpool
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func, desc
from app.database.session import get_db
from app.security.auth import verify_token
from app.models.entities import CloudConnection, CloudResource, InfrastructureMetric, Alert, Incident, SecurityEvent, CostRecord
from app.credentials.vault import vault
from app.services.ollama_service import ollama_service
from app.workers.scheduler import worker

router = APIRouter(prefix="/monitoring", tags=["Monitoring & Telemetry"], dependencies=[Depends(verify_token)])

@router.get("/overview")
async def get_monitoring_overview(db: AsyncSession = Depends(get_db)):
    # Total connections
    conns_res = await db.execute(select(CloudConnection))
    connections = conns_res.scalars().all()
    
    # Total resources & status
    res_query = await db.execute(select(CloudResource))
    resources = res_query.scalars().all()

    by_provider = {
        "aws": 0, "gcp": 0, "azure": 0, "oci": 0,
        "digitalocean": 0, "hetzner": 0, "render": 0,
        "cloudflare": 0, "vercel": 0, "supabase": 0,
        "flyio": 0, "docker": 0, "kubernetes": 0, "private": 0,
    }
    by_status = {"healthy": 0, "warning": 0, "critical": 0, "stopped": 0}

    for r in resources:
        p = r.provider.lower()
        by_provider[p] = by_provider.get(p, 0) + 1
        st = r.status.lower()
        if st in ("running", "ready"):
            by_status["healthy"] += 1
        elif st in ("warning", "degraded"):
            by_status["warning"] += 1
        elif st in ("critical", "failed", "error"):
            by_status["critical"] += 1
        else:
            by_status["stopped"] += 1

    # Active Incidents
    inc_query = await db.execute(
        select(Incident).filter(Incident.status.in_(["open", "investigating", "awaiting_approval"]))
    )
    active_incidents = len(inc_query.scalars().all())

    # Recent Security Events
    sec_query = await db.execute(select(SecurityEvent).order_by(SecurityEvent.occurred_at.desc()).limit(5))
    recent_security = [
        {"name": s.event_name, "provider": s.provider, "severity": s.severity, "time": s.occurred_at.isoformat()}
        for s in sec_query.scalars().all()
    ]

    # Total telemetry count stored in SQLite
    metrics_count_res = await db.execute(select(func.count(InfrastructureMetric.id)))
    total_metrics_count = int(metrics_count_res.scalar() or 0)

    # Real-time aggregate telemetry across discovered resources
    metrics_query = await db.execute(
        select(InfrastructureMetric)
        .order_by(InfrastructureMetric.timestamp.desc())
        .limit(60)
    )
    raw_metrics = metrics_query.scalars().all()
    time_series_map = {}
    for m in reversed(raw_metrics):
        t_str = m.timestamp.strftime("%H:%M") if m.timestamp else ""
        if t_str not in time_series_map:
            time_series_map[t_str] = {
                "time": t_str,
                "cpu_sum": 0.0,
                "cpu_count": 0,
                "mem_sum": 0.0,
                "mem_count": 0,
            }
        if m.cpu_usage_percent is not None:
            time_series_map[t_str]["cpu_sum"] += m.cpu_usage_percent
            time_series_map[t_str]["cpu_count"] += 1
        if m.memory_usage_percent is not None:
            time_series_map[t_str]["mem_sum"] += m.memory_usage_percent
            time_series_map[t_str]["mem_count"] += 1

    real_telemetry = []
    for k, v in time_series_map.items():
        real_telemetry.append({
            "time": v["time"],
            "cpu": round(v["cpu_sum"] / v["cpu_count"], 1) if v["cpu_count"] > 0 else None,
            "mem": round(v["mem_sum"] / v["mem_count"], 1) if v["mem_count"] > 0 else None,
        })

    # Provider connection summary (so newly connected platforms show even with 0 resources)
    conn_summary: dict = {}
    for c in connections:
        p = c.provider.lower()
        if p not in conn_summary:
            conn_summary[p] = {
                "provider": p,
                "connections": 0,
                "connected": 0,
                "error": 0,
                "resources": by_provider.get(p, 0),
            }
        conn_summary[p]["connections"] += 1
        if c.status == "connected":
            conn_summary[p]["connected"] += 1
        elif c.status == "error":
            conn_summary[p]["error"] += 1

    return {
        "total_connections": len(connections),
        "total_resources": len(resources),
        "healthy_resources": by_status["healthy"],
        "warning_resources": by_status["warning"],
        "critical_resources": by_status["critical"],
        "stopped_resources": by_status["stopped"],
        "active_incidents": active_incidents,
        "provider_distribution": by_provider,
        "connected_platforms": list(conn_summary.values()),
        "recent_security_events": recent_security,
        "vault_backend": vault.backend_name,
        "total_metrics_count": total_metrics_count,
        "telemetry_series": real_telemetry,
    }

@router.get("/health")
async def get_system_health():
    ollama_info = ollama_service.check_health()
    return {
        "status": "healthy",
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "database": "sqlite_wal_active",
        "keyring_vault": vault.backend_name,
        "ollama": ollama_info,
    }


@router.post("/collect")
async def collect_live_metrics(resource_id: Optional[str] = Query(default=None)):
    """Trigger immediate metric collection across active cloud resources (or one resource)."""
    return await run_in_threadpool(worker.collect_metrics_now, resource_id)


@router.get("/security/events")
async def get_security_events(limit: int = Query(default=50, ge=1, le=200), db: AsyncSession = Depends(get_db)):
    res = await db.execute(select(SecurityEvent).order_by(desc(SecurityEvent.occurred_at)).limit(limit))
    events = res.scalars().all()
    severity_counts = {"critical": 0, "high": 0, "medium": 0, "low": 0}
    items = []
    for ev in events:
        sev = (ev.severity or "low").lower()
        if sev in severity_counts:
            severity_counts[sev] += 1
        items.append({
            "id": ev.id,
            "provider": ev.provider,
            "event_name": ev.event_name,
            "source_ip": ev.source_ip,
            "actor": ev.actor,
            "resource_arn": ev.resource_arn,
            "risk_score": ev.risk_score,
            "severity": ev.severity,
            "occurred_at": ev.occurred_at.isoformat() if ev.occurred_at else None,
        })
    return {"total": len(items), "severity_counts": severity_counts, "events": items}


@router.post("/security/sync")
async def sync_security_events():
    """Scan connected clouds for real security/advisor/audit events."""
    return await run_in_threadpool(worker.sync_security_events)


@router.get("/costs")
async def get_cost_records(db: AsyncSession = Depends(get_db)):
    res = await db.execute(select(CostRecord).order_by(desc(CostRecord.billing_period_start)))
    records = res.scalars().all()
    by_provider = {}
    total_spend = 0.0
    items = []
    for rec in records:
        amt = float(rec.amount or 0.0)
        total_spend += amt
        prov = (rec.provider or "unknown").lower()
        by_provider[prov] = round(by_provider.get(prov, 0.0) + amt, 4)
        items.append({
            "id": rec.id,
            "connection_id": rec.connection_id,
            "provider": rec.provider,
            "service_name": rec.service_name,
            "region": rec.region,
            "amount": round(amt, 4),
            "currency": rec.currency,
            "billing_period_start": rec.billing_period_start.isoformat() if rec.billing_period_start else None,
            "billing_period_end": rec.billing_period_end.isoformat() if rec.billing_period_end else None,
        })
    return {
        "total_spend": round(total_spend, 2),
        "currency": records[0].currency if records else "USD",
        "by_provider": by_provider,
        "records": items,
    }


@router.post("/costs/sync")
async def sync_cost_records():
    """On-demand billing sync calling connector.collect_costs without continuous polling."""
    return await run_in_threadpool(worker.sync_costs)
