import json
import logging
import asyncio
from datetime import datetime, timezone, timedelta
from typing import List, Optional, Tuple
from apscheduler.schedulers.background import BackgroundScheduler
from apscheduler.triggers.interval import IntervalTrigger
from sqlalchemy import text
from app.core.config import settings
from app.database.session import SyncSessionLocal
from app.models.entities import (
    CloudConnection,
    CloudResource,
    InfrastructureMetric,
    Alert,
    Incident,
    IncidentInvestigation,
    CollectionJob,
    AuditLog,
    SecurityEvent,
    CostRecord,
)
from app.credentials.vault import vault
from app.cloud.factory import get_cloud_connector
from app.ml.anomaly import AnomalyDetector

logger = logging.getLogger("cloudsentinel.worker")

class MonitoringWorker:
    """
    Independent Scheduled Background Monitoring Engine.
    Executes discovery, metric collection, alert evaluation, ML anomaly detection,
    and retention maintenance independently of frontend UI state.
    """

    def __init__(self):
        self.scheduler = BackgroundScheduler(
            daemon=True,
            timezone="UTC",
            job_defaults={
                "coalesce": True, # Coalesce missed runs
                "max_instances": 1, # Prevent overlapping execution of the same job
            }
        )
        self.anomaly_detector = AnomalyDetector()

    def start(self):
        logger.info("[MonitoringWorker] Starting background scheduler...")
        now = datetime.now(timezone.utc)

        # 1. Resource Discovery Job (Runs immediately 2s after start, then every interval)
        self.scheduler.add_job(
            self.job_resource_discovery,
            trigger=IntervalTrigger(seconds=settings.DISCOVERY_INTERVAL_SECONDS),
            next_run_time=now + timedelta(seconds=2),
            id="job_resource_discovery",
            name="Cloud Resource Discovery",
            replace_existing=True,
        )

        # 2. Metric Collection Job (Runs 10s after start, then every interval)
        self.scheduler.add_job(
            self.job_metric_collection,
            trigger=IntervalTrigger(seconds=settings.METRICS_INTERVAL_SECONDS),
            next_run_time=now + timedelta(seconds=10),
            id="job_metric_collection",
            name="Infrastructure Metric Ingestion",
            replace_existing=True,
        )

        # 3. Alert Rule Evaluation (Runs 20s after start, then every interval)
        self.scheduler.add_job(
            self.job_alert_evaluation,
            trigger=IntervalTrigger(seconds=settings.ALERT_INTERVAL_SECONDS),
            next_run_time=now + timedelta(seconds=20),
            id="job_alert_evaluation",
            name="Threshold Alert Evaluation",
            replace_existing=True,
        )

        # 4. Data Retention Cleanup (Daily)
        self.scheduler.add_job(
            self.job_data_retention,
            trigger=IntervalTrigger(hours=24),
            id="job_data_retention",
            name="Historical Data Retention Cleanup",
            replace_existing=True,
        )

        self.scheduler.start()
        logger.info("[MonitoringWorker] Background scheduler started successfully.")

    def stop(self):
        logger.info("[MonitoringWorker] Shutting down background scheduler...")
        if self.scheduler.running:
            self.scheduler.shutdown(wait=False)
        logger.info("[MonitoringWorker] Scheduler shut down cleanly.")

    def reschedule_jobs(self) -> None:
        """Apply updated runtime polling intervals immediately without restarting the server."""
        if not self.scheduler.running:
            return
        try:
            self.scheduler.reschedule_job(
                "job_resource_discovery",
                trigger=IntervalTrigger(seconds=max(30, int(settings.DISCOVERY_INTERVAL_SECONDS))),
            )
            self.scheduler.reschedule_job(
                "job_metric_collection",
                trigger=IntervalTrigger(seconds=max(15, int(settings.METRICS_INTERVAL_SECONDS))),
            )
            self.scheduler.reschedule_job(
                "job_alert_evaluation",
                trigger=IntervalTrigger(seconds=max(15, int(settings.ALERT_INTERVAL_SECONDS))),
            )
            logger.info(
                f"[Worker] Rescheduled jobs (discovery={settings.DISCOVERY_INTERVAL_SECONDS}s, "
                f"metrics={settings.METRICS_INTERVAL_SECONDS}s, alerts={settings.ALERT_INTERVAL_SECONDS}s)."
            )
        except Exception as e:
            logger.warning(f"[Worker] Reschedule warning: {e}")

    def _ingest_resource_metrics(
        self,
        session,
        connector,
        res_row: CloudResource,
        start_time: datetime,
        end_time: datetime,
        period_seconds: int,
    ) -> int:
        """Shared metric persistence helper avoiding duplicate ingestion logic."""
        from app.metrics.normalizer import DiscoveredResource

        disc_res = DiscoveredResource(
            resource_id=res_row.resource_id,
            resource_name=res_row.resource_name,
            provider=res_row.provider,
            resource_type=res_row.resource_type,
            region=res_row.region,
            status=res_row.status,
        )
        samples = connector.collect_metrics(
            disc_res,
            start_time=start_time,
            end_time=end_time,
            period_seconds=period_seconds,
        )
        added = 0
        for s in samples:
            existing_metric = session.query(InfrastructureMetric).filter_by(
                resource_id=res_row.id,
                timestamp=s.event_timestamp,
            ).first()
            if not existing_metric:
                session.add(
                    InfrastructureMetric(
                        resource_id=res_row.id,
                        timestamp=s.event_timestamp,
                        cpu_usage_percent=s.cpu_usage_percent,
                        memory_usage_percent=s.memory_usage_percent,
                        disk_usage_percent=s.disk_usage_percent,
                        network_in_bytes=s.network_in_bytes,
                        network_out_bytes=s.network_out_bytes,
                        disk_read_bytes=s.disk_read_bytes,
                        disk_write_bytes=s.disk_write_bytes,
                        source=s.source,
                        freshness=s.freshness,
                    )
                )
                added += 1
        res_row.last_collected_at = end_time
        session.commit()
        return added

    def collect_metrics_now(self, resource_id: Optional[str] = None) -> dict:
        """
        Collect real metrics on-demand for one resource (or all active resources).
        """
        with SyncSessionLocal() as session:
            query = session.query(CloudResource).filter(
                CloudResource.status.in_(["running", "ready", "warning", "degraded"])
            )
            if resource_id:
                query = session.query(CloudResource).filter(
                    (CloudResource.id == resource_id) | (CloudResource.resource_id == resource_id)
                )
            resources = query.all()
            if not resources:
                return {"status": "success", "resources_polled": 0, "metrics_ingested": 0}

            now = datetime.now(timezone.utc)
            start_window = now - timedelta(hours=1)
            ingested = 0
            polled = 0
            for res_row in resources:
                conn = res_row.connection
                if not conn:
                    continue
                creds = vault.get_credentials(conn.credential_ref)
                if not creds:
                    continue
                try:
                    connector = get_cloud_connector(
                        provider=conn.provider,
                        connection_id=conn.id,
                        connection_name=conn.name,
                        credentials=creds,
                    )
                    polled += 1
                    ingested += self._ingest_resource_metrics(
                        session,
                        connector,
                        res_row,
                        start_window,
                        now,
                        settings.METRICS_INTERVAL_SECONDS,
                    )
                    self.anomaly_detector.evaluate_resource(res_row.id, session)
                except Exception as exc:
                    logger.warning(f"[Worker] On-demand metrics skipped for {res_row.resource_name}: {exc}")

            eval_res = {}
            if polled > 0:
                try:
                    eval_res = self.job_alert_evaluation() or {}
                except Exception as eval_exc:
                    logger.warning(f"[Worker] Post-collect alert evaluation skipped: {eval_exc}")

            return {
                "status": "success",
                "resources_polled": polled,
                "metrics_ingested": ingested,
                "alerts_evaluated": eval_res,
            }

    def sync_security_events(self) -> dict:
        """Pull real security/advisor/audit events from connected cloud connectors into SecurityEvent."""
        with SyncSessionLocal() as session:
            conns = session.query(CloudConnection).filter(CloudConnection.status != "disconnected").all()
            now = datetime.now(timezone.utc)
            start_window = now - timedelta(hours=24)
            ingested = 0
            diagnostics = []

            for conn in conns:
                creds = vault.get_credentials(conn.credential_ref)
                if not creds:
                    continue
                try:
                    connector = get_cloud_connector(conn.provider, conn.id, conn.name, creds)
                    res_list = session.query(CloudResource).filter_by(connection_id=conn.id).all()
                    raw_events: list = []
                    for r in res_list[:10]:
                        try:
                            raw_events.extend(connector.collect_logs(r.resource_id, start_window, now, limit=20))
                        except Exception:
                            continue

                    # Optional AWS CloudTrail lookup for real API security events
                    if conn.provider == "aws" and hasattr(connector, "_session"):
                        try:
                            ct = connector._session.client("cloudtrail")
                            ct_resp = ct.lookup_events(StartTime=start_window, EndTime=now, MaxResults=15)
                            for ev in ct_resp.get("Events", []):
                                raw_events.append({
                                    "provider": "aws",
                                    "event_name": ev.get("EventName", "AWS API Event"),
                                    "severity": "medium" if "Delete" in str(ev.get("EventName", "")) else "low",
                                    "actor": ev.get("Username") or "iam-principal",
                                    "resource_arn": None,
                                    "source_ip": None,
                                    "timestamp": ev.get("EventTime").isoformat() if ev.get("EventTime") else now.isoformat(),
                                    "details": {"event_source": ev.get("EventSource")},
                                })
                        except Exception as ct_err:
                            diagnostics.append(f"AWS CloudTrail skipped ({conn.name}): {str(ct_err)[:120]}")

                    for ev in raw_events:
                        ev_name = str(ev.get("event_name") or ev.get("message") or "Security Event")[:100]
                        ts_raw = ev.get("timestamp")
                        try:
                            ev_dt = datetime.fromisoformat(str(ts_raw).replace("Z", "+00:00")) if ts_raw else now
                        except Exception:
                            ev_dt = now
                        exists = session.query(SecurityEvent).filter_by(
                            provider=ev.get("provider", conn.provider),
                            event_name=ev_name,
                            resource_arn=ev.get("resource_arn"),
                        ).first()
                        if not exists:
                            sev = str(ev.get("severity", "low")).lower()
                            risk = 0.85 if sev in ("critical", "high") else (0.5 if sev == "medium" else 0.15)
                            session.add(
                                SecurityEvent(
                                    provider=str(ev.get("provider", conn.provider)).lower(),
                                    event_name=ev_name,
                                    source_ip=ev.get("source_ip"),
                                    actor=ev.get("actor"),
                                    resource_arn=ev.get("resource_arn"),
                                    risk_score=risk,
                                    severity=sev,
                                    details=None,
                                    occurred_at=ev_dt,
                                )
                            )
                            ingested += 1
                    session.commit()
                except Exception as exc:
                    diagnostics.append(f"{conn.name}: {str(exc)[:140]}")

            total = session.query(SecurityEvent).count()
            return {"status": "success", "events_ingested": ingested, "total_events": total, "diagnostics": diagnostics}

    def sync_costs(self) -> dict:
        """On-demand billing sync calling connector.collect_costs (never run passively)."""
        with SyncSessionLocal() as session:
            conns = session.query(CloudConnection).filter(CloudConnection.status != "disconnected").all()
            now = datetime.now(timezone.utc)
            end_str = now.strftime("%Y-%m-%d")
            start_str = (now - timedelta(days=30)).strftime("%Y-%m-%d")
            ingested = 0
            diagnostics = []

            for conn in conns:
                creds = vault.get_credentials(conn.credential_ref)
                if not creds:
                    continue
                try:
                    connector = get_cloud_connector(conn.provider, conn.id, conn.name, creds)
                    rows = connector.collect_costs(start_str, end_str)
                    if not rows:
                        diagnostics.append(
                            f"{conn.name} ({conn.provider.upper()}): 0 billing records returned (API unavailable or permissions required)."
                        )
                        continue
                    for rec in rows:
                        p_start = datetime.fromisoformat(f"{rec['billing_period_start']}T00:00:00+00:00") if rec.get("billing_period_start") else now
                        p_end = datetime.fromisoformat(f"{rec['billing_period_end']}T23:59:59+00:00") if rec.get("billing_period_end") else now
                        existing = session.query(CostRecord).filter_by(
                            connection_id=conn.id,
                            service_name=rec.get("service_name", "Unknown"),
                            billing_period_start=p_start,
                        ).first()
                        if not existing:
                            session.add(
                                CostRecord(
                                    connection_id=conn.id,
                                    provider=rec.get("provider", conn.provider),
                                    service_name=rec.get("service_name", "Unknown"),
                                    region=rec.get("region", conn.region),
                                    amount=float(rec.get("amount", 0.0)),
                                    currency=rec.get("currency", "USD"),
                                    billing_period_start=p_start,
                                    billing_period_end=p_end,
                                )
                            )
                            ingested += 1
                    session.commit()
                except Exception as exc:
                    diagnostics.append(f"{conn.name} ({conn.provider.upper()}): {str(exc)[:180]}")

            return {"status": "success", "records_ingested": ingested, "diagnostics": diagnostics}

    def sync_connection_by_id(self, conn_id: str) -> dict:
        """
        Synchronously discover resources and collect initial metrics for a single connection.
        Returns status, discovered_count, metrics_ingested, and error (if any).
        """
        logger.info(f"[Worker] Running targeted discovery for connection {conn_id}...")
        with SyncSessionLocal() as session:
            conn = session.query(CloudConnection).filter_by(id=conn_id).first()
            if not conn:
                return {"status": "error", "connection_id": conn_id, "discovered_count": 0, "metrics_ingested": 0, "error": "Connection not found"}

            job = CollectionJob(
                job_type="discovery",
                connection_id=conn.id,
                status="running",
                records_ingested=0,
            )
            session.add(job)
            session.commit()

            try:
                creds = vault.get_credentials(conn.credential_ref)
                if not creds:
                    conn.status = "error"
                    job.status = "failed"
                    job.error_message = "Missing credentials in secure vault"
                    job.finished_at = datetime.now(timezone.utc)
                    session.commit()
                    return {
                        "status": "error",
                        "connection_id": conn.id,
                        "discovered_count": 0,
                        "metrics_ingested": 0,
                        "error": job.error_message,
                    }

                connector = get_cloud_connector(
                    provider=conn.provider,
                    connection_id=conn.id,
                    connection_name=conn.name,
                    credentials=creds,
                )
                discovered_list = connector.discover_resources()

                now_utc = datetime.now(timezone.utc)
                discovered_models = []
                for r in discovered_list:
                    existing = session.query(CloudResource).filter_by(
                        connection_id=conn.id,
                        resource_id=r.resource_id,
                    ).first()

                    if existing:
                        existing.resource_name = r.resource_name
                        existing.resource_type = r.resource_type
                        existing.status = r.status
                        existing.ip_address = r.ip_address
                        existing.private_ip = r.private_ip
                        existing.instance_type = r.instance_type
                        existing.zone = r.zone
                        existing.updated_at = now_utc
                        discovered_models.append(existing)
                    else:
                        new_r = CloudResource(
                            connection_id=conn.id,
                            provider=r.provider,
                            resource_id=r.resource_id,
                            resource_name=r.resource_name,
                            resource_type=r.resource_type,
                            region=r.region,
                            zone=r.zone,
                            status=r.status,
                            ip_address=r.ip_address,
                            private_ip=r.private_ip,
                            instance_type=r.instance_type,
                            created_at=now_utc,
                            updated_at=now_utc,
                        )
                        session.add(new_r)
                        discovered_models.append(new_r)

                conn.last_sync_at = now_utc
                conn.status = "connected"
                job.status = "success"
                job.records_ingested = len(discovered_list)
                job.finished_at = now_utc
                from app.services.project_reconciler import reconcile_projects_for_connection

                reconcile_projects_for_connection(session, conn)
                session.commit()

                # Collect initial metrics for active discovered resources across a 1-hour window
                metrics_ingested = 0
                start_window = now_utc - timedelta(hours=1)
                for res_row in discovered_models:
                    if (res_row.status or "").lower() not in ("running", "ready", "warning", "degraded"):
                        continue
                    try:
                        metrics_ingested += self._ingest_resource_metrics(
                            session,
                            connector,
                            res_row,
                            start_window,
                            now_utc,
                            settings.METRICS_INTERVAL_SECONDS,
                        )
                    except Exception as me:
                        logger.debug(f"[Worker] Initial metrics skip for {res_row.resource_name}: {me}")

                reconcile_projects_for_connection(session, conn)
                session.commit()

                logger.info(
                    f"[Worker] Synced connection '{conn.name}': {len(discovered_list)} resources, {metrics_ingested} metrics."
                )
                sync_summary = {
                    "status": "success",
                    "connection_id": conn.id,
                    "discovered_count": len(discovered_list),
                    "metrics_ingested": metrics_ingested,
                    "error": None,
                }
            except Exception as e:
                err_str = str(e)
                logger.error(f"[Worker] Targeted sync failed for {conn.name}: {err_str}")
                conn.status = "error"
                job.status = "failed"
                job.error_message = err_str
                job.finished_at = datetime.now(timezone.utc)
                from app.services.project_reconciler import reconcile_projects_for_connection

                reconcile_projects_for_connection(session, conn)
                session.commit()
                return {
                    "status": "error",
                    "connection_id": conn.id,
                    "discovered_count": 0,
                    "metrics_ingested": 0,
                    "error": err_str,
                }

        try:
            sync_summary["alerts_evaluated"] = self.job_alert_evaluation()
        except Exception as eval_exc:
            logger.debug(f"[Worker] Post-sync alert evaluation skipped: {eval_exc}")
        return sync_summary

    def job_resource_discovery(self):
        """
        Scan all active cloud connections and discover virtual machines and compute assets.
        """
        logger.info("[Worker] Running scheduled resource discovery...")
        with SyncSessionLocal() as session:
            connections = session.query(CloudConnection).filter(CloudConnection.status != "disconnected").all()
            for conn in connections:
                job = CollectionJob(
                    job_type="discovery",
                    connection_id=conn.id,
                    status="running",
                    records_ingested=0,
                )
                session.add(job)
                session.commit()

                try:
                    creds = vault.get_credentials(conn.credential_ref)
                    if not creds:
                        logger.warning(f"No credentials found in vault for connection {conn.name} ({conn.id})")
                        conn.status = "error"
                        job.status = "failed"
                        job.error_message = "Missing credentials in secure vault"
                        session.commit()
                        continue

                    connector = get_cloud_connector(
                        provider=conn.provider,
                        connection_id=conn.id,
                        connection_name=conn.name,
                        credentials=creds,
                    )
                    discovered_list = connector.discover_resources()

                    for r in discovered_list:
                        existing = session.query(CloudResource).filter_by(
                            connection_id=conn.id,
                            resource_id=r.resource_id,
                        ).first()

                        now_utc = datetime.now(timezone.utc)
                        if existing:
                            existing.resource_name = r.resource_name
                            existing.status = r.status
                            existing.ip_address = r.ip_address
                            existing.private_ip = r.private_ip
                            existing.instance_type = r.instance_type
                            existing.zone = r.zone
                            existing.updated_at = now_utc
                        else:
                            new_r = CloudResource(
                                connection_id=conn.id,
                                provider=r.provider,
                                resource_id=r.resource_id,
                                resource_name=r.resource_name,
                                resource_type=r.resource_type,
                                region=r.region,
                                zone=r.zone,
                                status=r.status,
                                ip_address=r.ip_address,
                                private_ip=r.private_ip,
                                instance_type=r.instance_type,
                                created_at=now_utc,
                                updated_at=now_utc,
                            )
                            session.add(new_r)

                    conn.last_sync_at = datetime.now(timezone.utc)
                    conn.status = "connected"
                    job.status = "success"
                    job.records_ingested = len(discovered_list)
                    job.finished_at = datetime.now(timezone.utc)
                    from app.services.project_reconciler import reconcile_projects_for_connection

                    reconcile_projects_for_connection(session, conn)
                    session.commit()
                    logger.info(f"[Worker] Discovered {len(discovered_list)} resources for connection '{conn.name}'")
                except Exception as e:
                    logger.error(f"[Worker] Resource discovery failed for connection {conn.name}: {e}")
                    conn.status = "error"
                    job.status = "failed"
                    job.error_message = str(e)
                    job.finished_at = datetime.now(timezone.utc)
                    from app.services.project_reconciler import reconcile_projects_for_connection

                    reconcile_projects_for_connection(session, conn)
                    session.commit()

    def job_metric_collection(self):
        """
        Query real monitoring APIs for recent metrics on all active discovered resources.
        """
        logger.info("[Worker] Running scheduled metric collection...")
        with SyncSessionLocal() as session:
            resources = session.query(CloudResource).filter(
                CloudResource.status.in_(["running", "ready", "warning", "degraded"])
            ).all()
            if not resources:
                logger.debug("[Worker] No active resources to collect metrics for.")
                return

            now = datetime.now(timezone.utc)
            start_window = now - timedelta(minutes=30)

            total_samples = 0
            for resource in resources:
                conn = resource.connection
                if not conn:
                    continue

                creds = vault.get_credentials(conn.credential_ref)
                if not creds:
                    continue

                try:
                    connector = get_cloud_connector(
                        provider=conn.provider,
                        connection_id=conn.id,
                        connection_name=conn.name,
                        credentials=creds,
                    )
                    total_samples += self._ingest_resource_metrics(
                        session,
                        connector,
                        resource,
                        start_window,
                        now,
                        settings.METRICS_INTERVAL_SECONDS,
                    )

                    # Run ML anomaly scoring on this resource's metric history
                    self.anomaly_detector.evaluate_resource(resource.id, session)

                except Exception as e:
                    logger.error(f"[Worker] Metric collection error for {resource.resource_name} ({resource.id}): {e}")

            from app.services.project_reconciler import reconcile_all_projects

            reconcile_all_projects(session)
            logger.info(f"[Worker] Ingested {total_samples} normalized metric records across resources.")

        try:
            self.job_alert_evaluation()
        except Exception as eval_exc:
            logger.debug(f"[Worker] Post-collection alert evaluation warning: {eval_exc}")

    @staticmethod
    def _is_autonomous_remediation_enabled(session) -> bool:
        """Check whether autonomous safe remediation execution is enabled (defaults to True)."""
        from app.models.entities import ApplicationSetting

        row = session.query(ApplicationSetting).filter_by(key="autonomous_remediation").first()
        if row and row.value is not None:
            return str(row.value).strip().lower() not in ("false", "0", "no", "off", "manual")
        return True

    def run_autonomous_triage(
        self,
        inc_id: str,
        inc_number: str,
        resource_id: Optional[str],
        title: str,
    ) -> Optional[dict]:
        """
        Autonomously invoke the LangGraph 7-agent pipeline for an incident, and when autonomous
        remediation mode is active, execute safe allowlisted remediations without manual intervention.
        """
        try:
            from app.agents.workflow import multi_agent_system
            from app.models.entities import RemediationAction
            from app.remediation.executor import RemediationExecutor

            with SyncSessionLocal() as session:
                inc = session.query(Incident).filter_by(id=inc_id).first()
                if not inc:
                    return None
                auto_exec = self._is_autonomous_remediation_enabled(session)
                inc.ai_investigation_status = "running"
                inc.updated_at = datetime.now(timezone.utc)
                session.commit()

            investigation_res = multi_agent_system.run_investigation(
                incident_id=inc_number,
                resource_id=resource_id,
                user_query=f"Autonomous multi-agent root cause & remediation triage for {title}",
            )

            root_cause = investigation_res.get("root_cause_analysis")
            proposed = investigation_res.get("proposed_remediations", [])
            findings = investigation_res.get("agent_findings", [])

            with SyncSessionLocal() as session:
                inc = session.query(Incident).filter_by(id=inc_id).first()
                if inc:
                    inc.root_cause = root_cause
                    inc.ai_investigation_status = "completed"
                    inc.status = "awaiting_approval" if proposed else "investigating"
                    inc.updated_at = datetime.now(timezone.utc)
                    for finding in findings:
                        session.add(
                            IncidentInvestigation(
                                incident_id=inc.id,
                                agent_name=finding["agent_name"],
                                reasoning_trace=finding["summary"],
                                findings=json.dumps(finding.get("details", {})),
                                confidence_score=finding.get("confidence", 0.8),
                                created_at=datetime.now(timezone.utc),
                            )
                        )
                    session.add(
                        AuditLog(
                            action="AUTONOMOUS_AGENT_TRIAGE",
                            actor="multi_agent_supervisor",
                            entity_type="Incident",
                            entity_id=inc.id,
                            details=json.dumps(
                                {
                                    "incident_number": inc_number,
                                    "findings_count": len(findings),
                                    "proposed_remediations": len(proposed),
                                    "autonomous_mode": auto_exec,
                                }
                            ),
                            timestamp=datetime.now(timezone.utc),
                        )
                    )
                    session.commit()

            # Autonomous remediation phase: execute queued low-risk allowlisted actions directly
            executed_actions = []
            if auto_exec and proposed:
                with SyncSessionLocal() as session:
                    pending_rows = (
                        session.query(RemediationAction)
                        .filter_by(incident_id=inc_id, status="pending_approval")
                        .all()
                    )
                    pending_ids = [
                        (row.id, row.action_type, row.target, row.risk_level)
                        for row in pending_rows
                        if (row.risk_level or "low").lower() in ("low", "medium")
                    ]

                for action_id, action_type, target, _risk in pending_ids:
                    try:
                        RemediationExecutor.approve_action(action_id, approver="autonomous_ai_agent")
                        exec_out = RemediationExecutor.execute_action(action_id)
                        executed_actions.append(exec_out)
                        now_iso = datetime.now(timezone.utc).isoformat()
                        summary_msg = (
                            f"Autonomously approved and executed '{action_type}' on '{target}': "
                            f"{exec_out.get('output', 'Completed')}"
                        )
                        multi_agent_system._record_agent_state(
                            "remediation_agent",
                            {
                                "agent_id": "remediation_agent",
                                "agent_name": "RemediationAgent",
                                "status": "completed",
                                "started_at": now_iso,
                                "completed_at": now_iso,
                                "duration_ms": 1,
                                "summary": summary_msg,
                                "confidence": 0.96,
                                "error": None,
                            },
                        )
                        multi_agent_system.execution_counts_today["remediation_agent"] = (
                            multi_agent_system.execution_counts_today.get("remediation_agent", 0) + 1
                        )
                        multi_agent_system._append_activity(
                            "remediation_agent", "RemediationAgent", summary_msg, "completed"
                        )
                    except Exception as rem_exc:
                        logger.warning(
                            f"[AgenticAI] Autonomous remediation execution failed for {action_id}: {rem_exc}"
                        )

            investigation_res["autonomous_executions"] = executed_actions
            logger.info(
                f"[AgenticAI] Autonomous triage completed for {inc_number}: "
                f"{len(findings)} agent findings, {len(proposed)} proposed, {len(executed_actions)} auto-executed."
            )
            return investigation_res
        except Exception as exc:
            logger.error(f"[AgenticAI] Autonomous triage failed for {inc_number}: {exc}")
            return None

    def job_alert_evaluation(self) -> dict:
        """
        Evaluate threshold rules, Isolation Forest ML anomalies, and Docker container exit crashes,
        then autonomously dispatch the LangGraph multi-agent system for any new incidents.
        """
        newly_created: List[Tuple[str, str, Optional[str], str]] = []
        alerts_triggered = 0

        with SyncSessionLocal() as session:
            # 1. Threshold & ML anomaly checks on active resources
            active_resources = (
                session.query(CloudResource)
                .filter(CloudResource.status.in_(["running", "ready", "warning", "degraded"]))
                .all()
            )
            for r in active_resources:
                latest_metric = (
                    session.query(InfrastructureMetric)
                    .filter_by(resource_id=r.id)
                    .order_by(InfrastructureMetric.timestamp.desc())
                    .first()
                )
                if not latest_metric:
                    continue

                if latest_metric.cpu_usage_percent is not None and latest_metric.cpu_usage_percent > 85.0:
                    inc_meta = self._trigger_alert(
                        session=session,
                        resource=r,
                        rule_name="High CPU Utilization",
                        metric_name="cpu_usage_percent",
                        threshold=85.0,
                        observed=latest_metric.cpu_usage_percent,
                        severity="critical",
                    )
                    alerts_triggered += 1
                    if inc_meta:
                        newly_created.append(inc_meta)

                if latest_metric.memory_usage_percent is not None and latest_metric.memory_usage_percent > 90.0:
                    inc_meta = self._trigger_alert(
                        session=session,
                        resource=r,
                        rule_name="High Memory Utilization",
                        metric_name="memory_usage_percent",
                        threshold=90.0,
                        observed=latest_metric.memory_usage_percent,
                        severity="high",
                    )
                    alerts_triggered += 1
                    if inc_meta:
                        newly_created.append(inc_meta)

                # Isolation Forest multivariate anomaly trigger (guarded against benign idle fluctuations)
                from app.ml.anomaly import is_significant_anomaly

                anom = self.anomaly_detector.evaluate_resource(r.id, session)
                cpu_val = latest_metric.cpu_usage_percent
                cpu_roc = float((anom.get("evidence") or {}).get("cpu_rate_of_change") or 0.0)
                meaningful_anomaly = is_significant_anomaly(
                    cpu=cpu_val,
                    cpu_roc=cpu_roc,
                    mem=latest_metric.memory_usage_percent,
                    disk=latest_metric.disk_usage_percent,
                )
                if anom.get("status") == "analyzed" and anom.get("is_anomaly") and meaningful_anomaly:
                    observed_val = (
                        float(cpu_val)
                        if cpu_val is not None
                        else float(anom.get("anomaly_score", -0.1))
                    )
                    inc_meta = self._trigger_alert(
                        session=session,
                        resource=r,
                        rule_name="ML Anomaly Detected (Isolation Forest)",
                        metric_name="cpu_usage_percent",
                        threshold=65.0,
                        observed=observed_val,
                        severity=str(anom.get("severity") or "high"),
                    )
                    alerts_triggered += 1
                    if inc_meta:
                        newly_created.append(inc_meta)

            # 2. Unexpected Docker container crash / non-zero exit check via Docker Engine API
            docker_stopped = (
                session.query(CloudResource)
                .filter(
                    CloudResource.provider == "docker",
                    CloudResource.status.in_(["stopped", "critical", "error"]),
                )
                .all()
            )
            for dr in docker_stopped:
                conn = dr.connection
                creds = vault.get_credentials(conn.credential_ref) if conn else None
                if not (conn and creds is not None):
                    continue
                try:
                    from app.cloud.docker.connector import DockerConnector

                    docker_conn = DockerConnector(conn.id, conn.name, creds)
                    insp = docker_conn.inspect_container(dr.resource_id)
                    exit_code = int(insp.get("exit_code") or 0)
                    oom_killed = bool(insp.get("oom_killed", False))
                    if oom_killed or exit_code != 0:
                        rule = "Container OOMKilled" if oom_killed else "Docker Container Crashed"
                        inc_meta = self._trigger_alert(
                            session=session,
                            resource=dr,
                            rule_name=rule,
                            metric_name="container_exit_code",
                            threshold=0.0,
                            observed=float(exit_code or 1),
                            severity="critical" if oom_killed else "high",
                        )
                        alerts_triggered += 1
                        if inc_meta:
                            newly_created.append(inc_meta)
                except Exception:
                    continue

            # Also pick up any pending open incidents created before triage ran
            pending_open = (
                session.query(Incident)
                .filter(Incident.status == "open", Incident.ai_investigation_status == "pending")
                .all()
            )
            existing_ids = {item[0] for item in newly_created}
            for pinc in pending_open:
                if pinc.id not in existing_ids:
                    newly_created.append((pinc.id, pinc.incident_number, pinc.resource_id, pinc.title))

            session.commit()

        triaged_count = 0
        for inc_id, inc_num, res_id, title in newly_created:
            res = self.run_autonomous_triage(inc_id, inc_num, res_id, title)
            if res is not None:
                triaged_count += 1

        return {
            "alerts_evaluated": alerts_triggered,
            "incidents_triaged": triaged_count,
        }

    def _trigger_alert(
        self,
        session,
        resource: CloudResource,
        rule_name: str,
        metric_name: str,
        threshold: float,
        observed: float,
        severity: str,
    ) -> Optional[Tuple[str, str, Optional[str], str]]:
        """Deduplicate and register alert, creating an Incident if none is open."""
        existing_alert = (
            session.query(Alert)
            .filter_by(
                resource_id=resource.id,
                rule_name=rule_name,
                status="firing",
            )
            .first()
        )
        now_utc = datetime.now(timezone.utc)
        if not existing_alert:
            alert = Alert(
                resource_id=resource.id,
                project_id=resource.project_id,
                rule_name=rule_name,
                metric_name=metric_name,
                threshold=threshold,
                observed_value=observed,
                severity=severity,
                status="firing",
                triggered_at=now_utc,
            )
            session.add(alert)
            logger.warning(f"[Alert] Firing {severity.upper()}: {rule_name} on {resource.resource_name} (Val: {observed:.1f}, Threshold: {threshold})")

            # Check if an incident already exists for this resource
            existing_inc = (
                session.query(Incident)
                .filter(
                    Incident.resource_id == resource.id,
                    Incident.status.in_(["open", "investigating", "awaiting_approval", "acknowledged"]),
                )
                .first()
            )
            if not existing_inc:
                # Count total incidents to generate sequential INC-XXXX number
                total_incidents = session.query(Incident).count()
                inc_num = f"INC-{1000 + total_incidents + 1}"
                new_incident = Incident(
                    incident_number=inc_num,
                    title=f"{rule_name} on {resource.resource_name}",
                    description=f"{rule_name} triggered with observed value {observed:.1f} (threshold {threshold}) on {resource.provider.upper()} resource {resource.resource_id}.",
                    provider=resource.provider,
                    resource_id=resource.id,
                    project_id=resource.project_id,
                    severity=severity,
                    status="open",
                    ai_investigation_status="pending",
                    created_at=now_utc,
                    updated_at=now_utc,
                )
                session.add(new_incident)
                session.flush()
                logger.info(f"[Incident] Auto-created incident {inc_num} for resource {resource.resource_name}")
                return (new_incident.id, inc_num, resource.id, new_incident.title)
        return None

    def job_data_retention(self):
        """
        Prune historical metric samples older than the retention window.
        """
        logger.info("[Worker] Running data retention maintenance...")
        cutoff = datetime.now(timezone.utc) - timedelta(days=settings.METRIC_RETENTION_DAYS)
        with SyncSessionLocal() as session:
            deleted_count = session.query(InfrastructureMetric).filter(
                InfrastructureMetric.timestamp < cutoff
            ).delete()
            session.commit()
            logger.info(f"[Worker] Retention cleanup deleted {deleted_count} metrics older than {settings.METRIC_RETENTION_DAYS} days.")


worker = MonitoringWorker()
