import json
import time
import uuid
import logging
import sqlite3
from typing import Dict, Any, List, Optional, Generator
from datetime import datetime, timezone
from langgraph.graph import StateGraph, END
from langgraph.checkpoint.sqlite import SqliteSaver
from app.core.config import settings
from app.database.session import SyncSessionLocal
from app.models.entities import (
    AuditLog,
    SecurityEvent,
    CloudResource,
    CloudConnection,
    Incident,
    IncidentInvestigation,
    RemediationAction,
)
from app.agents.state import MultiAgentState, AgentFinding, AgentExecutionRecord, ProposedRemediation
from app.agents.tools import AgentTools

logger = logging.getLogger("cloudsentinel.agents.workflow")

# Ordered specification of the 7 domain agents displayed in Context Panel & AI Team
AGENT_CATALOG = [
    {
        "id": "monitoring_agent",
        "agent_name": "InfrastructureMonitoringAgent",
        "label": "Monitoring Agent",
        "role": "Telemetry Ingestion & Filtering",
        "tools": ["SQLite Telemetry Store", "Cloud Resource Inventory", "Metric Aggregator"],
        "limits": ["Read-only telemetry queries", "Evaluates active cloud connections & nodes"],
    },
    {
        "id": "anomaly_agent",
        "agent_name": "AnomalyDetectionAgent",
        "label": "Anomaly Detection Agent",
        "role": "Multivariate Isolation Forest",
        "tools": ["Scikit-Learn IsolationForest", "Rolling Feature Extractor", "ML Model Cache"],
        "limits": ["Requires >=15 historical metric samples", "Contamination factor = 0.05"],
    },
    {
        "id": "log_agent",
        "agent_name": "LogAnalysisAgent",
        "label": "Log Analysis Agent",
        "role": "Audit & Event Pattern Analyzer",
        "tools": ["SQLite AuditLog Reader", "SecurityEvent Scanner"],
        "limits": ["Inspects up to 20 audit logs & 10 security events per pass"],
    },
    {
        "id": "security_agent",
        "agent_name": "SecurityIntelligenceAgent",
        "label": "Security Agent",
        "role": "Privilege Review & Audit Triage",
        "tools": ["Security Audit Store", "Severity Classifier"],
        "limits": ["Read-only event inspection", "Never exposes OS Keyring secrets"],
    },
    {
        "id": "root_cause_agent",
        "agent_name": "RootCauseAnalysisAgent",
        "label": "Root Cause Analysis Agent",
        "role": "Multi-Signal Correlation Engine",
        "tools": ["LangGraph State Synthesis", "Telemetry/ML/Log Correlator"],
        "limits": ["Grounded strictly in verified specialist findings"],
    },
    {
        "id": "recommendation_agent",
        "agent_name": "RecommendationAgent",
        "label": "Recommendation Agent",
        "role": "Advisory & Safe Gate Preparation",
        "tools": ["Policy Validator", "Remediation Proposal Queue"],
        "limits": ["Queues low-risk actions only", "Destructive cloud actions prohibited"],
    },
    {
        "id": "remediation_agent",
        "agent_name": "RemediationAgent",
        "label": "Remediation Agent",
        "role": "Safe Controlled Approval Gate",
        "tools": ["LangGraph Interrupt Gate", "Remediation Executor Allowlist"],
        "limits": ["Interrupted before execution", "Requires explicit human operator approval"],
    },
]

# Full LangGraph execution order for timeline skeleton
TIMELINE_CATALOG = [
    {"id": "monitoring_agent", "agent_name": "InfrastructureMonitoringAgent", "label": "Monitoring Agent"},
    {"id": "anomaly_agent", "agent_name": "AnomalyDetectionAgent", "label": "Anomaly Detection Agent"},
    {"id": "prediction_agent", "agent_name": "PredictiveAnalysisAgent", "label": "Predictive Analysis Agent"},
    {"id": "log_agent", "agent_name": "LogAnalysisAgent", "label": "Log Analysis Agent"},
    {"id": "security_agent", "agent_name": "SecurityIntelligenceAgent", "label": "Security Agent"},
    {"id": "root_cause_agent", "agent_name": "RootCauseAnalysisAgent", "label": "Root Cause Analysis Agent"},
    {"id": "recommendation_agent", "agent_name": "RecommendationAgent", "label": "Recommendation Agent"},
    {"id": "remediation_agent", "agent_name": "RemediationAgent", "label": "Remediation Agent"},
]


def _utc_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


class CloudSentinelMultiAgentSystem:
    """
    Supervisor-Coordinated LangGraph Multi-Agent Architecture with Domain Agents,
    SQLite Checkpoint Persistence, and Real-Time Execution Telemetry.
    """

    def __init__(self):
        self.active_run: Optional[Dict[str, Any]] = None
        self.last_executions: Dict[str, Dict[str, Any]] = {}
        self.execution_counts_today: Dict[str, int] = {}
        self.adhoc_counts_today: Dict[str, int] = {}
        self.adhoc_counts_total: Dict[str, int] = {}
        self.execution_counts_date: str = datetime.now(timezone.utc).date().isoformat()
        self.latest_run_timeline: List[Dict[str, Any]] = []
        self.activity_log: List[Dict[str, Any]] = []
        self.graph = self._build_graph()

    def _build_graph(self):
        workflow = StateGraph(MultiAgentState)

        # Register Agent Nodes
        workflow.add_node("supervisor", self.node_supervisor)
        workflow.add_node("monitoring_agent", self.node_monitoring_agent)
        workflow.add_node("anomaly_agent", self.node_anomaly_agent)
        workflow.add_node("prediction_agent", self.node_prediction_agent)
        workflow.add_node("log_agent", self.node_log_agent)
        workflow.add_node("security_agent", self.node_security_agent)
        workflow.add_node("root_cause_agent", self.node_root_cause_agent)
        workflow.add_node("recommendation_agent", self.node_recommendation_agent)
        workflow.add_node("remediation_agent", self.node_remediation_agent)

        # Set Entry Point
        workflow.set_entry_point("supervisor")

        # Supervisor conditional routing
        workflow.add_conditional_edges(
            "supervisor",
            lambda state: state.get("next_agent", END),
            {
                "monitoring_agent": "monitoring_agent",
                "anomaly_agent": "anomaly_agent",
                "prediction_agent": "prediction_agent",
                "log_agent": "log_agent",
                "security_agent": "security_agent",
                "root_cause_agent": "root_cause_agent",
                "recommendation_agent": "recommendation_agent",
                "remediation_agent": "remediation_agent",
                END: END,
            },
        )

        # Each specialist node returns to supervisor
        workflow.add_edge("monitoring_agent", "supervisor")
        workflow.add_edge("anomaly_agent", "supervisor")
        workflow.add_edge("prediction_agent", "supervisor")
        workflow.add_edge("log_agent", "supervisor")
        workflow.add_edge("security_agent", "supervisor")
        workflow.add_edge("root_cause_agent", "supervisor")
        workflow.add_edge("recommendation_agent", "supervisor")
        workflow.add_edge("remediation_agent", "supervisor")

        # SQLite Checkpointer
        settings.LANGGRAPH_DB_FILE.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(str(settings.LANGGRAPH_DB_FILE), check_same_thread=False)
        checkpointer = SqliteSaver(conn)

        # Compile graph with human-in-the-loop gate before remediation execution
        return workflow.compile(
            checkpointer=checkpointer,
            interrupt_before=["remediation_agent"],
        )

    def _reset_daily_counters_if_needed(self) -> None:
        today = datetime.now(timezone.utc).date().isoformat()
        if self.execution_counts_date != today:
            self.execution_counts_today = {}
            self.adhoc_counts_today = {}
            self.execution_counts_date = today

    def _record_agent_state(self, agent_id: str, record: Dict[str, Any]) -> None:
        self.last_executions[agent_id] = record

    def _append_activity(self, agent_id: str, agent_name: str, summary: str, status: str) -> None:
        self.activity_log.insert(
            0,
            {
                "timestamp": _utc_iso(),
                "agent_id": agent_id,
                "agent_name": agent_name,
                "summary": summary,
                "status": status,
            },
        )
        self.activity_log = self.activity_log[:50]

    def _run_node_timed(
        self,
        agent_id: str,
        agent_name: str,
        fn,
    ) -> tuple[Dict[str, Any], AgentExecutionRecord]:
        self._reset_daily_counters_if_needed()
        started_at = _utc_iso()
        t0 = time.perf_counter()
        self._record_agent_state(
            agent_id,
            {
                "agent_id": agent_id,
                "agent_name": agent_name,
                "status": "running",
                "started_at": started_at,
                "completed_at": None,
                "duration_ms": None,
                "summary": None,
                "confidence": None,
                "error": None,
            },
        )
        try:
            payload = fn()
            duration_ms = max(1, int((time.perf_counter() - t0) * 1000))
            completed_at = _utc_iso()
            findings = payload.get("agent_findings") or []
            summary = findings[0]["summary"] if findings else "Completed"
            confidence = findings[0].get("confidence") if findings else None
            exec_rec: AgentExecutionRecord = {
                "agent_id": agent_id,
                "agent_name": agent_name,
                "status": "completed",
                "started_at": started_at,
                "completed_at": completed_at,
                "duration_ms": duration_ms,
                "summary": summary,
                "confidence": confidence,
                "error": None,
            }
            self._record_agent_state(agent_id, dict(exec_rec))
            self.execution_counts_today[agent_id] = self.execution_counts_today.get(agent_id, 0) + 1
            self._append_activity(agent_id, agent_name, summary, "completed")
            return payload, exec_rec
        except Exception as exc:
            duration_ms = max(1, int((time.perf_counter() - t0) * 1000))
            completed_at = _utc_iso()
            err_msg = str(exc)
            logger.exception(f"Agent {agent_name} failed: {err_msg}")
            exec_rec: AgentExecutionRecord = {
                "agent_id": agent_id,
                "agent_name": agent_name,
                "status": "failed",
                "started_at": started_at,
                "completed_at": completed_at,
                "duration_ms": duration_ms,
                "summary": f"Execution failed: {err_msg}",
                "confidence": 0.0,
                "error": err_msg,
            }
            self._record_agent_state(agent_id, dict(exec_rec))
            self._append_activity(agent_id, agent_name, f"Execution failed: {err_msg}", "failed")
            fallback_finding: AgentFinding = {
                "agent_name": agent_name,
                "summary": f"Execution error: {err_msg}",
                "details": {"error": err_msg},
                "confidence": 0.0,
            }
            return {"agent_findings": [fallback_finding]}, exec_rec

    # ================= Node Implementations =================

    def node_supervisor(self, state: MultiAgentState) -> Dict[str, Any]:
        """Supervisor coordinating specialists and routing next actions."""
        findings = state.get("agent_findings", [])
        completed_agents = [f["agent_name"] for f in findings]

        if "InfrastructureMonitoringAgent" not in completed_agents:
            return {"next_agent": "monitoring_agent"}
        elif "AnomalyDetectionAgent" not in completed_agents:
            return {"next_agent": "anomaly_agent"}
        elif "PredictiveAnalysisAgent" not in completed_agents:
            return {"next_agent": "prediction_agent"}
        elif "LogAnalysisAgent" not in completed_agents:
            return {"next_agent": "log_agent"}
        elif "SecurityIntelligenceAgent" not in completed_agents:
            return {"next_agent": "security_agent"}
        elif "RootCauseAnalysisAgent" not in completed_agents:
            return {"next_agent": "root_cause_agent"}
        elif "RecommendationAgent" not in completed_agents:
            return {"next_agent": "recommendation_agent"}
        elif "RemediationAgent" not in completed_agents and state.get("proposed_remediations"):
            return {"next_agent": "remediation_agent"}
        else:
            return {"next_agent": END, "is_complete": True}

    def node_monitoring_agent(self, state: MultiAgentState) -> Dict[str, Any]:
        """Agent 1: Infrastructure Monitoring Specialist."""

        def _work():
            resource_id = state.get("resource_id")
            if resource_id and resource_id != "system":
                telemetry = AgentTools.query_resource_telemetry(resource_id)
                if telemetry.get("error"):
                    summary = f"No resource match for '{resource_id}'; checked aggregate fleet telemetry."
                    telemetry = AgentTools.query_infrastructure_status()
                    conf = 0.70
                else:
                    summary = (
                        f"Collected {telemetry.get('metrics_sample_count', 0)} telemetry samples "
                        f"for {telemetry.get('resource_name', resource_id)} ({telemetry.get('provider', 'unknown').upper()})."
                    )
                    conf = 0.95
            else:
                infra = AgentTools.query_infrastructure_status()
                utilization = AgentTools.query_top_utilized_resources(limit=5)
                all_res = utilization.get("all_resources") or utilization.get("resources", [])
                user_query = (state.get("user_query") or "").strip().lower()
                running_statuses = {"running", "healthy", "active", "available", "live", "online", "ready"}
                stopped_statuses = {"stopped", "inactive", "offline", "down", "terminated", "suspended", "paused"}

                known_providers = ("render", "aws", "supabase", "docker", "kubernetes", "cloudflare", "vercel", "flyio", "hetzner", "digitalocean", "oci", "gcp", "azure", "private")
                requested_provs = [p for p in known_providers if p in user_query]
                matching_res = list(all_res)
                if requested_provs:
                    matching_res = [r for r in matching_res if str(r.get("provider", "")).lower() in requested_provs]
                if "running" in user_query and "stopped" not in user_query:
                    matching_res = [r for r in matching_res if str(r.get("status", "")).lower() in running_statuses]
                elif "stopped" in user_query and "running" not in user_query:
                    matching_res = [r for r in matching_res if str(r.get("status", "")).lower() in stopped_statuses]
                else:
                    matching_res.sort(key=lambda r: (0 if str(r.get("status", "")).lower() in running_statuses else 1, str(r.get("provider", "")), str(r.get("resource_name", "")).lower()))

                run_cnt = sum(1 for r in all_res if str(r.get("status", "")).lower() in running_statuses)
                stop_cnt = len(all_res) - run_cnt
                telemetry = {
                    **infra,
                    "utilization": utilization,
                    "all_resources": all_res,
                    "matching_resources": matching_res,
                }
                summary = (
                    f"Evaluated fleet telemetry: {infra.get('total_resources', 0)} resource(s) "
                    f"({run_cnt} running, {stop_cnt} stopped/other) "
                    f"across {infra.get('total_connections', 0)} connection(s), "
                    f"{infra.get('active_incidents', 0)} active incident(s)."
                )
                conf = 0.95

            finding: AgentFinding = {
                "agent_name": "InfrastructureMonitoringAgent",
                "summary": summary,
                "details": telemetry,
                "confidence": conf,
            }
            return {"telemetry_data": telemetry, "agent_findings": [finding]}

        payload, exec_rec = self._run_node_timed(
            "monitoring_agent", "InfrastructureMonitoringAgent", _work
        )
        payload["agent_executions"] = [exec_rec]
        return payload

    def node_anomaly_agent(self, state: MultiAgentState) -> Dict[str, Any]:
        """Agent 2: Machine Learning Anomaly Detection Specialist."""

        def _work():
            resource_id = state.get("resource_id")
            if resource_id and resource_id != "system":
                result = AgentTools.invoke_ml_anomaly_detector(resource_id)
                if result.get("error") or result.get("status") not in ("analyzed",):
                    summary = result.get("message") or result.get("error") or "Insufficient historical telemetry samples for Isolation Forest scoring."
                    conf = 0.50
                else:
                    is_anomaly = result.get("is_anomaly", False)
                    score = result.get("anomaly_score", 0.0)
                    summary = (
                        f"Isolation Forest Analysis: {'ANOMALY DETECTED' if is_anomaly else 'Nominal baseline'}. "
                        f"Score: {score:.3f}, Severity: {result.get('severity', 'normal')}"
                    )
                    conf = 0.90
            else:
                utilization = AgentTools.query_top_utilized_resources(limit=100)
                all_res = utilization.get("all_resources") or utilization.get("resources") or utilization.get("top_cpu") or []
                anomalies_found = []
                checked = 0
                providers_scanned = sorted({str(r.get("provider", "unknown")).upper() for r in all_res if r.get("provider")})
                for r in all_res:
                    res_eval = AgentTools.invoke_ml_anomaly_detector(r["id"])
                    if res_eval.get("status") == "analyzed":
                        checked += 1
                        if res_eval.get("is_anomaly"):
                            anomalies_found.append({
                                "resource_name": r["resource_name"],
                                "resource_id": r["id"],
                                "provider": r.get("provider"),
                                **res_eval,
                            })
                if checked == 0:
                    result = {
                        "status": "insufficient_data",
                        "checked_resources": 0,
                        "total_scanned": len(all_res),
                        "providers_scanned": providers_scanned,
                        "anomalies": [],
                    }
                    summary = (
                        f"Scanned {len(all_res)} resource(s) across {', '.join(providers_scanned) or 'fleet'}; insufficient samples (<15) to fit Isolation Forest."
                        if all_res
                        else "No monitored resources available in SQLite for anomaly scoring."
                    )
                    conf = 0.50
                else:
                    result = {
                        "status": "analyzed",
                        "checked_resources": checked,
                        "total_scanned": len(all_res),
                        "providers_scanned": providers_scanned,
                        "is_anomaly": len(anomalies_found) > 0,
                        "anomalies": anomalies_found,
                        "severity": anomalies_found[0].get("severity", "high") if anomalies_found else "normal",
                        "anomaly_score": anomalies_found[0].get("anomaly_score", 0.0) if anomalies_found else 0.0,
                    }
                    summary = (
                        f"Isolation Forest scanned {checked}/{len(all_res)} resource(s) across {', '.join(providers_scanned) or 'fleet'}: "
                        f"{len(anomalies_found)} anomaly/anomalies detected."
                    )
                    conf = 0.88

            finding: AgentFinding = {
                "agent_name": "AnomalyDetectionAgent",
                "summary": summary,
                "details": result,
                "confidence": conf,
            }
            return {"agent_findings": [finding]}

        payload, exec_rec = self._run_node_timed(
            "anomaly_agent", "AnomalyDetectionAgent", _work
        )
        payload["agent_executions"] = [exec_rec]
        return payload

    def node_prediction_agent(self, state: MultiAgentState) -> Dict[str, Any]:
        """Agent 3: Predictive Forecasting Specialist."""

        def _work():
            resource_id = state.get("resource_id")
            if resource_id and resource_id != "system":
                forecast = AgentTools.invoke_predictive_forecaster(resource_id, "cpu_usage_percent")
                trend = forecast.get("trend_direction", "unknown")
                exhaustion = forecast.get("exhaustion_threshold_hours")
                if forecast.get("status") == "forecasted":
                    summary = f"Forecaster trend: {trend.upper()} ({forecast.get('hourly_rate_of_change', 0):+.3f}%/hr)."
                    if exhaustion:
                        summary += f" Critical threshold reached in ~{exhaustion} hours."
                    conf = 0.85
                else:
                    summary = forecast.get("message") or "Insufficient time-series history (<20 samples) for exhaustion forecasting."
                    conf = 0.45
            else:
                utilization = AgentTools.query_top_utilized_resources(limit=100)
                all_res = utilization.get("all_resources") or utilization.get("resources") or []
                forecasted_items = []
                at_risk_items = []
                for r in all_res:
                    fc = AgentTools.invoke_predictive_forecaster(r["id"], "cpu_usage_percent")
                    if fc.get("status") == "forecasted":
                        item = {
                            "resource_id": r["id"],
                            "resource_name": r["resource_name"],
                            "provider": r.get("provider"),
                            "trend_direction": fc.get("trend_direction", "stable"),
                            "hourly_rate_of_change": fc.get("hourly_rate_of_change", 0.0),
                            "exhaustion_threshold_hours": fc.get("exhaustion_threshold_hours"),
                        }
                        forecasted_items.append(item)
                        if item["exhaustion_threshold_hours"] is not None:
                            at_risk_items.append(item)
                if forecasted_items:
                    soonest = min((x["exhaustion_threshold_hours"] for x in at_risk_items), default=None)
                    names_preview = ", ".join(
                        f"{x['resource_name']} ({str(x.get('provider') or '').upper()}: {x['hourly_rate_of_change']:+.2f}%/hr)"
                        for x in forecasted_items[:4]
                    )
                    forecast = {
                        "status": "fleet_forecasted",
                        "trend_direction": "increasing" if at_risk_items else "stable",
                        "forecasted_count": len(forecasted_items),
                        "at_risk_count": len(at_risk_items),
                        "exhaustion_threshold_hours": soonest,
                        "resources": forecasted_items,
                    }
                    summary = (
                        f"24h linear forecaster analyzed {len(forecasted_items)} resource(s) across fleet: {names_preview}."
                        + (f" Earliest threshold projection: ~{soonest}h." if soonest is not None else " All forecasted trends nominal.")
                    )
                    conf = 0.84
                else:
                    forecast = {
                        "status": "fleet_scope",
                        "trend_direction": "stable",
                        "evaluated_resources": len(all_res),
                        "message": "Evaluated fleet resources; >=20 telemetry samples needed per resource for linear exhaustion forecasting.",
                    }
                    summary = (
                        f"Evaluated {len(all_res)} fleet resource(s); >=20 samples needed per resource for 24h capacity exhaustion projection."
                        if all_res
                        else "No monitored resources available in SQLite for fleet capacity forecasting."
                    )
                    conf = 0.60

            finding: AgentFinding = {
                "agent_name": "PredictiveAnalysisAgent",
                "summary": summary,
                "details": forecast,
                "confidence": conf,
            }
            return {"agent_findings": [finding]}

        payload, exec_rec = self._run_node_timed(
            "prediction_agent", "PredictiveAnalysisAgent", _work
        )
        payload["agent_executions"] = [exec_rec]
        return payload

    def node_log_agent(self, state: MultiAgentState) -> Dict[str, Any]:
        """Agent 4: Log Analysis Specialist."""

        def _work():
            with SyncSessionLocal() as session:
                audit_logs = session.query(AuditLog).order_by(AuditLog.timestamp.desc()).limit(20).all()
                security_events = session.query(SecurityEvent).order_by(SecurityEvent.occurred_at.desc()).limit(10).all()

                error_count = sum(1 for e in security_events if e.severity in ("critical", "high"))
                summary = (
                    f"Evaluated {len(audit_logs)} local audit records and {len(security_events)} "
                    f"security event streams. High-severity events: {error_count}."
                )
                details = {
                    "audit_records_analyzed": len(audit_logs),
                    "security_events_analyzed": len(security_events),
                    "high_severity_events": error_count,
                    "recent_actions": [log.action for log in audit_logs[:5]],
                }
                conf = 0.88 if (audit_logs or security_events) else 0.70

            finding: AgentFinding = {
                "agent_name": "LogAnalysisAgent",
                "summary": summary,
                "details": details,
                "confidence": conf,
            }
            return {"agent_findings": [finding]}

        payload, exec_rec = self._run_node_timed(
            "log_agent", "LogAnalysisAgent", _work
        )
        payload["agent_executions"] = [exec_rec]
        return payload

    def node_security_agent(self, state: MultiAgentState) -> Dict[str, Any]:
        """Agent 5: Security Intelligence Specialist."""

        def _work():
            events = AgentTools.query_security_audit_events(limit=10)
            high_sev = [e for e in events if e.get("severity") in ("critical", "high")]
            summary = (
                f"Security Intelligence evaluated {len(events)} cloud audit event(s); "
                f"{len(high_sev)} high/critical finding(s)."
            )
            conf = 0.90

            finding: AgentFinding = {
                "agent_name": "SecurityIntelligenceAgent",
                "summary": summary,
                "details": {"events": events},
                "confidence": conf,
            }
            return {"agent_findings": [finding]}

        payload, exec_rec = self._run_node_timed(
            "security_agent", "SecurityIntelligenceAgent", _work
        )
        payload["agent_executions"] = [exec_rec]
        return payload

    def node_root_cause_agent(self, state: MultiAgentState) -> Dict[str, Any]:
        """Agent 6: Root Cause Synthesis Specialist."""

        def _work():
            findings = state.get("agent_findings", [])
            resource_id = state.get("resource_id") or "Fleet Scope"

            anomaly_finding = next((f for f in findings if f.get("agent_name") == "AnomalyDetectionAgent"), None)
            monitoring_finding = next((f for f in findings if f.get("agent_name") == "InfrastructureMonitoringAgent"), None)
            security_finding = next((f for f in findings if f.get("agent_name") == "SecurityIntelligenceAgent"), None)
            log_finding = next((f for f in findings if f.get("agent_name") == "LogAnalysisAgent"), None)
            prediction_finding = next((f for f in findings if f.get("agent_name") == "PredictiveAnalysisAgent"), None)

            anom_details = anomaly_finding.get("details", {}) if anomaly_finding else {}
            is_anomaly = bool(anom_details.get("is_anomaly", False))
            sec_events = security_finding.get("details", {}).get("events", []) if security_finding else []
            high_sec = [e for e in sec_events if e.get("severity") in ("critical", "high")]
            mon_details = monitoring_finding.get("details", {}) if monitoring_finding else {}
            user_query = (state.get("user_query") or "").strip()
            q_lower = user_query.lower()

            target_label = mon_details.get("resource_name") or resource_id
            running_statuses = {"running", "healthy", "active", "available", "live", "online", "ready"}
            matching_res = mon_details.get("matching_resources") or mon_details.get("all_resources") or []
            all_res = mon_details.get("all_resources") or matching_res

            # Inspect any firing alerts and latest metrics for accurate severity diagnosis
            firing_alerts = []
            if resource_id and resource_id != "Fleet Scope":
                try:
                    from app.models.entities import Alert

                    with SyncSessionLocal() as s_al:
                        firing_alerts = [
                            f"{a.rule_name} (observed {a.observed_value:.1f}, threshold {a.threshold:.1f})"
                            for a in s_al.query(Alert).filter_by(resource_id=resource_id, status="firing").all()
                        ]
                except Exception:
                    firing_alerts = []

            metric_series = mon_details.get("metrics") or []
            latest_m = metric_series[-1] if metric_series else {}
            latest_cpu = latest_m.get("cpu_usage_percent")
            latest_mem = latest_m.get("memory_usage_percent")
            threshold_breached = (
                (latest_cpu is not None and float(latest_cpu) > 85.0)
                or (latest_mem is not None and float(latest_mem) > 90.0)
            )

            synthesis_parts = []
            if is_anomaly:
                score = anom_details.get("anomaly_score", 0.0)
                synthesis_parts.append(
                    f"Root Cause Synthesis for {target_label}: "
                    f"Isolation Forest detected a statistically significant telemetry anomaly (Score: {score:.3f}). "
                    f"Resource metrics deviate from historical baseline."
                )
                confidence = 0.90
            elif firing_alerts or threshold_breached:
                metric_parts = []
                if latest_cpu is not None:
                    metric_parts.append(f"CPU={float(latest_cpu):.1f}%")
                if latest_mem is not None:
                    metric_parts.append(f"Memory={float(latest_mem):.1f}%")
                alert_desc = "; ".join(firing_alerts[:3]) if firing_alerts else "Resource threshold exceeded"
                metric_desc = f" ({', '.join(metric_parts)})" if metric_parts else ""
                synthesis_parts.append(
                    f"Root Cause Synthesis for {target_label}: "
                    f"Active alert condition(s) detected: {alert_desc}{metric_desc}. "
                    f"Resource operating parameters exceed configured safe bounds."
                )
                confidence = 0.91
            elif mon_details.get("total_resources", 1) == 0:
                synthesis_parts.append(
                    "No cloud resources or telemetry samples are currently ingested in SQLite. "
                    "Connect a cloud account in Cloud Connections to enable automated root-cause correlation."
                )
                confidence = 0.65
            else:
                synthesis_parts.append(
                    f"Health Assessment for {target_label}: "
                    "Telemetry metrics remain within nominal operating baselines; no multivariate ML anomalies detected."
                )
                confidence = 0.88

            if user_query and resource_id == "Fleet Scope" and mon_details.get("total_resources", 0) > 0:
                display_list = matching_res if matching_res else all_res
                running_items = [r for r in display_list if str(r.get("status", "")).lower() in running_statuses]
                other_items = [r for r in display_list if str(r.get("status", "")).lower() not in running_statuses]
                if running_items:
                    preview = ", ".join(f"{r['resource_name']} ({str(r.get('provider', '')).upper()})" for r in running_items[:12])
                    if len(running_items) > 12:
                        preview += f" (+{len(running_items) - 12} more)"
                    synthesis_parts.append(f"Matched Running Services ({len(running_items)}): {preview}.")
                if other_items and "running" not in q_lower:
                    other_preview = ", ".join(f"{r['resource_name']} [{r.get('status', 'stopped')}]" for r in other_items[:8])
                    synthesis_parts.append(f"Stopped / Inactive Resources ({len(other_items)}): {other_preview}.")

            if prediction_finding and prediction_finding.get("details", {}).get("exhaustion_threshold_hours"):
                hrs = prediction_finding["details"]["exhaustion_threshold_hours"]
                synthesis_parts.append(f"Forecast predicts capacity threshold breach in ~{hrs} hours if current trend continues.")

            if high_sec:
                synthesis_parts.append(f"Correlated {len(high_sec)} high/critical security audit event(s) in recent telemetry.")
            elif sec_events:
                synthesis_parts.append(f"Evaluated {len(sec_events)} routine security audit event(s) with no critical policy breach.")
            else:
                synthesis_parts.append("No unauthorized security events or privilege escalations observed in SQLite audit logs.")

            if log_finding:
                log_det = log_finding.get("details", {})
                if log_det.get("high_severity_events", 0) > 0:
                    synthesis_parts.append(f"Log analysis identified {log_det['high_severity_events']} high-severity audit alerts.")

            # Enrich Root Cause Assessment with live local/cloud Ollama synthesis when an issue or incident is active
            if is_anomaly or state.get("incident_id"):
                try:
                    from app.models.entities import ApplicationSetting
                    from app.services.ollama_service import ollama_service

                    if ollama_service.check_health().get("available"):
                        configured_model = settings.OLLAMA_MODEL
                        with SyncSessionLocal() as s_set:
                            row = s_set.query(ApplicationSetting).filter_by(key="ollama_model").first()
                            if row and row.value:
                                configured_model = row.value
                        prompt = (
                            f"Target: {target_label}\n"
                            f"Query: {user_query or 'Autonomous incident root-cause analysis'}\n"
                            f"Grounded Telemetry Findings:\n" + "\n".join(synthesis_parts) + "\n\n"
                            "Provide a concise 2-sentence technical root cause explanation grounded strictly in these findings, plus immediate operator verification advice."
                        )
                        ai_text = ollama_service.generate_sync(
                            prompt=prompt,
                            model=configured_model,
                            system_prompt="You are CloudSentinel RootCauseAnalysisAgent. Only cite observed facts provided above.",
                            timeout=25.0,
                        )
                        if ai_text:
                            synthesis_parts.append(f"AI Copilot Reasoning ({configured_model}): {ai_text}")
                except Exception as llm_exc:
                    logger.debug(f"Ollama RCA enrichment skipped: {llm_exc}")

            analysis_text = "\n".join(synthesis_parts)

            finding: AgentFinding = {
                "agent_name": "RootCauseAnalysisAgent",
                "summary": "Synthesized monitoring telemetry, ML anomaly scores, forecast trends, logs, and security events.",
                "details": {"synthesis": analysis_text, "correlated_anomaly": is_anomaly},
                "confidence": confidence,
            }
            return {
                "root_cause_analysis": analysis_text,
                "root_cause_confidence": confidence,
                "agent_findings": [finding],
            }

        payload, exec_rec = self._run_node_timed(
            "root_cause_agent", "RootCauseAnalysisAgent", _work
        )
        payload["agent_executions"] = [exec_rec]
        return payload

    def node_recommendation_agent(self, state: MultiAgentState) -> Dict[str, Any]:
        """Agent 7: Actionable Recommendation & Safe Gate Preparation Specialist."""

        def _work():
            findings = state.get("agent_findings", [])
            resource_id = state.get("resource_id")
            incident_id = state.get("incident_id")
            telemetry = state.get("telemetry_data", {})

            anomaly_finding = next((f for f in findings if f.get("agent_name") == "AnomalyDetectionAgent"), None)
            anom_details = anomaly_finding.get("details", {}) if anomaly_finding else {}
            is_anomaly = bool(anom_details.get("is_anomaly", False))

            recommendations: List[str] = []
            proposed_remediations: List[ProposedRemediation] = []

            total_res = telemetry.get("total_resources", 1)
            if total_res == 0 and (not resource_id or resource_id == "system"):
                recommendations = [
                    "Add at least one cloud or private server connection in Cloud Connections (/connections).",
                    "Verify read-only IAM / API permissions so resource discovery can populate SQLite.",
                    "Once metrics accumulate (>=15 samples), re-run investigation for ML anomaly & forecast insights.",
                ]
            else:
                if is_anomaly:
                    recommendations.append("Investigate top CPU/memory processes on the affected node and evaluate instance right-sizing.")
                    recommendations.append("Review recent deployments or traffic surges correlating with the Isolation Forest anomaly score.")
                else:
                    recommendations.append("Maintain current resource allocation; continue automated metric polling.")
                    recommendations.append("Ensure alert thresholds align with production SLA targets in Incident Center.")

                # Determine target DB resource for safe remediation gating if warranted
                target_res_id = resource_id if (resource_id and resource_id != "system") else None
                if not target_res_id and is_anomaly and anom_details.get("anomalies"):
                    target_res_id = anom_details["anomalies"][0].get("resource_id")

                if target_res_id and (is_anomaly or incident_id):
                    with SyncSessionLocal() as session:
                        res = session.query(CloudResource).filter(
                            (CloudResource.id == target_res_id) | (CloudResource.resource_id == target_res_id)
                        ).first()
                        # Resolve incident UUID if incident_number was passed
                        resolved_incident_uuid = None
                        if incident_id:
                            inc_obj = session.query(Incident).filter(
                                (Incident.id == incident_id) | (Incident.incident_number == incident_id)
                            ).first()
                            if inc_obj:
                                resolved_incident_uuid = inc_obj.id

                        if res:
                            prov_low = (res.provider or "").lower()
                            if prov_low == "docker" or (res.resource_type or "").lower() == "container":
                                action_type = "restart_container"
                                cid = (res.resource_id or "").replace("docker-", "")
                                params = {
                                    "container_id": cid,
                                    "container_name": res.resource_name,
                                    "connection_id": res.connection_id,
                                    "command_preview": f"docker restart {res.resource_name or cid}",
                                    "instruction": f"Restart Docker container '{res.resource_name}' via Docker Engine API",
                                }
                            elif prov_low == "private":
                                action_type = "restart_service"
                                params = {"service_name": "node_exporter", "instruction": "Restart systemd monitoring agent"}
                            else:
                                action_type = "recommend_resize"
                                params = {"suggested_action": f"Evaluate compute resize or auto-scaling policy on {res.provider.upper()}"}

                            existing_pending = (
                                session.query(RemediationAction)
                                .filter_by(
                                    incident_id=resolved_incident_uuid,
                                    resource_id=res.id,
                                    action_type=action_type,
                                    status="pending_approval",
                                )
                                .first()
                            )
                            if existing_pending:
                                proposal = {
                                    "action_id": existing_pending.id,
                                    "action_type": existing_pending.action_type,
                                    "target": existing_pending.target,
                                    "status": existing_pending.status,
                                    "risk_level": existing_pending.risk_level,
                                    "requires_human_approval": True,
                                }
                            else:
                                proposal = AgentTools.propose_remediation_action(
                                    incident_id=resolved_incident_uuid,
                                    resource_id=res.id,
                                    action_type=action_type,
                                    target=res.resource_name or res.resource_id,
                                    parameters=params,
                                    risk_level="low",
                                )
                            proposed_remediations.append({
                                "action_type": action_type,
                                "target_resource_id": res.id,
                                "target_name": res.resource_name or res.resource_id,
                                "parameters": {"proposal": proposal, "action_id": proposal.get("action_id")},
                                "risk_level": "low",
                                "approved": False,
                                "executed": False,
                                "execution_result": None,
                            })
                            recommendations.append(f"Safe remediation proposal ({action_type}) queued for explicit human approval.")

            summary = f"Formulated {len(recommendations)} recommendation(s)" + (
                f" and queued {len(proposed_remediations)} remediation proposal(s) awaiting approval."
                if proposed_remediations
                else "."
            )
            finding: AgentFinding = {
                "agent_name": "RecommendationAgent",
                "summary": summary,
                "details": {"recommendations": recommendations, "proposed_count": len(proposed_remediations)},
                "confidence": 0.90,
            }
            return {
                "recommendations": recommendations,
                "proposed_remediations": proposed_remediations,
                "agent_findings": [finding],
            }

        payload, exec_rec = self._run_node_timed(
            "recommendation_agent", "RecommendationAgent", _work
        )
        payload["agent_executions"] = [exec_rec]
        return payload

    def node_remediation_agent(self, state: MultiAgentState) -> Dict[str, Any]:
        """Agent 8: Safe Controlled Remediation Specialist (Requires Human Approval)."""

        def _work():
            proposed = state.get("proposed_remediations", [])
            finding: AgentFinding = {
                "agent_name": "RemediationAgent",
                "summary": (
                    f"Verified {len(proposed)} remediation gate(s). Safe execution policy enforced."
                    if proposed
                    else "No remediation actions required."
                ),
                "details": {"proposed": proposed},
                "confidence": 0.95,
            }
            return {
                "agent_findings": [finding],
                "final_response": "Investigation complete. Root cause identified and remediation workflow verified.",
                "is_complete": True,
            }

        payload, exec_rec = self._run_node_timed(
            "remediation_agent", "RemediationAgent", _work
        )
        payload["agent_executions"] = [exec_rec]
        return payload

    def _build_initial_state(
        self,
        incident_id: Optional[str] = None,
        resource_id: Optional[str] = None,
        user_query: Optional[str] = None,
        thread_id: Optional[str] = None,
    ) -> tuple[MultiAgentState, str]:
        active_thread = thread_id or f"{incident_id or 'inv'}-{uuid.uuid4().hex[:8]}"

        initial_state: MultiAgentState = {
            "incident_id": incident_id,
            "resource_id": resource_id,
            "user_query": user_query,
            "thread_id": active_thread,
            "telemetry_data": {},
            "agent_findings": [],
            "agent_executions": [],
            "root_cause_analysis": None,
            "root_cause_confidence": 0.0,
            "recommendations": [],
            "proposed_remediations": [],
            "next_agent": None,
            "is_complete": False,
            "error": None,
            "final_response": None,
        }
        return initial_state, active_thread

    def build_structured_report(self, state: Dict[str, Any]) -> Dict[str, Any]:
        """Assemble structured enterprise investigation sections from actual LangGraph state."""
        findings = state.get("agent_findings", [])
        telemetry = state.get("telemetry_data") or {}
        proposed = state.get("proposed_remediations") or []

        mon_f = next((f for f in findings if f.get("agent_name") == "InfrastructureMonitoringAgent"), {})
        anom_f = next((f for f in findings if f.get("agent_name") == "AnomalyDetectionAgent"), {})
        pred_f = next((f for f in findings if f.get("agent_name") == "PredictiveAnalysisAgent"), {})
        log_f = next((f for f in findings if f.get("agent_name") == "LogAnalysisAgent"), {})
        sec_f = next((f for f in findings if f.get("agent_name") == "SecurityIntelligenceAgent"), {})

        mon_det = mon_f.get("details") or telemetry
        anom_det = anom_f.get("details") or {}
        pred_det = pred_f.get("details") or {}
        log_det = log_f.get("details") or {}
        sec_det = sec_f.get("details") or {}

        # Real incident details if incident_id was targeted
        incident_meta = None
        inc_id = state.get("incident_id")
        if inc_id:
            with SyncSessionLocal() as session:
                inc = session.query(Incident).filter(
                    (Incident.id == inc_id) | (Incident.incident_number == inc_id)
                ).first()
                if inc:
                    incident_meta = {
                        "incident_number": inc.incident_number,
                        "title": inc.title,
                        "severity": inc.severity,
                        "status": inc.status,
                        "provider": inc.provider,
                    }

        metric_series = mon_det.get("metrics") or []
        latest_sample = metric_series[-1] if metric_series else {}

        return {
            "thread_id": state.get("thread_id"),
            "incident_summary": incident_meta
            or {
                "incident_number": None,
                "title": state.get("user_query") or "Infrastructure Investigation",
                "severity": "high" if anom_det.get("is_anomaly") else "info",
                "status": "awaiting_approval" if proposed else "completed",
                "summary": mon_f.get("summary") or "Investigation evaluated across telemetry, logs, ML anomalies, and security.",
            },
            "resource_context": {
                "resource_id": mon_det.get("resource_id") or state.get("resource_id") or "fleet",
                "resource_name": mon_det.get("resource_name") or (
                    "All Connected Infrastructure" if not state.get("resource_id") else state.get("resource_id")
                ),
                "provider": mon_det.get("provider"),
                "region": mon_det.get("region"),
                "status": mon_det.get("status"),
                "total_resources": mon_det.get("total_resources"),
                "total_connections": mon_det.get("total_connections"),
                "inventory": mon_det.get("matching_resources") or mon_det.get("all_resources") or (mon_det.get("utilization") or {}).get("all_resources", []),
            },
            "metrics": {
                "sample_count": mon_det.get("metrics_sample_count", len(metric_series)),
                "latest_cpu": latest_sample.get("cpu_usage_percent"),
                "latest_mem": latest_sample.get("memory_usage_percent"),
                "latest_disk": latest_sample.get("disk_usage_percent"),
                "series": metric_series,
                "top_cpu": (mon_det.get("utilization") or {}).get("top_cpu", []),
                "forecast": pred_det,
            },
            "anomalies": {
                "is_anomaly": bool(anom_det.get("is_anomaly", False)),
                "anomaly_score": anom_det.get("anomaly_score"),
                "severity": anom_det.get("severity", "normal"),
                "status": anom_det.get("status"),
                "summary": anom_f.get("summary"),
                "details": anom_det,
            },
            "log_findings": {
                "audit_records_analyzed": log_det.get("audit_records_analyzed", 0),
                "security_events_analyzed": log_det.get("security_events_analyzed", 0),
                "high_severity_events": log_det.get("high_severity_events", 0),
                "recent_actions": log_det.get("recent_actions", []),
                "summary": log_f.get("summary"),
            },
            "security_findings": {
                "events_evaluated": len(sec_det.get("events", [])),
                "events": sec_det.get("events", []),
                "summary": sec_f.get("summary"),
            },
            "root_cause": state.get("root_cause_analysis"),
            "confidence": state.get("root_cause_confidence", 0.0),
            "recommendations": state.get("recommendations", []),
            "action_approval": {
                "required": len(proposed) > 0,
                "status": "pending_approval" if proposed else "not_required",
                "actions": proposed,
            },
            "verification_results": {
                "verified": len(proposed) == 0,
                "status": "awaiting_human_approval" if proposed else "verified_no_changes_needed",
                "output": (
                    "Safe remediation gate active. Approve or reject the proposed action before execution."
                    if proposed
                    else "Read-only diagnostic verification complete; no system mutations executed."
                ),
                "checked_at": _utc_iso(),
            },
        }

    def run_investigation(
        self,
        incident_id: Optional[str] = None,
        resource_id: Optional[str] = None,
        user_query: Optional[str] = None,
        thread_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Execute the multi-agent investigation workflow synchronously."""
        initial_state, active_thread = self._build_initial_state(
            incident_id=incident_id,
            resource_id=resource_id,
            user_query=user_query,
            thread_id=thread_id,
        )
        config = {"configurable": {"thread_id": active_thread}}
        self.active_run = {"thread_id": active_thread, "started_at": _utc_iso()}

        try:
            final_state = dict(self.graph.invoke(initial_state, config=config))
        finally:
            self.active_run = None

        executions = list(final_state.get("agent_executions") or [])
        if not any(e["agent_id"] == "remediation_agent" for e in executions):
            has_proposals = bool(final_state.get("proposed_remediations"))
            rem_exec = {
                "agent_id": "remediation_agent",
                "agent_name": "RemediationAgent",
                "status": "waiting" if has_proposals else "skipped",
                "started_at": None,
                "completed_at": None if has_proposals else _utc_iso(),
                "duration_ms": 0,
                "summary": (
                    "Paused at human-in-the-loop safety gate awaiting approval."
                    if has_proposals
                    else "No remediation actions required."
                ),
                "confidence": 1.0,
                "error": None,
            }
            executions.append(rem_exec)
            self._record_agent_state("remediation_agent", rem_exec)
            final_state["agent_executions"] = executions

        self.latest_run_timeline = list(executions)
        if not incident_id:
            for ex in executions:
                if ex.get("status") in ("completed", "waiting"):
                    aid = ex.get("agent_id")
                    if aid:
                        self.adhoc_counts_today[aid] = self.adhoc_counts_today.get(aid, 0) + 1
                        self.adhoc_counts_total[aid] = self.adhoc_counts_total.get(aid, 0) + 1
        final_state["thread_id"] = active_thread
        final_state["structured_report"] = self.build_structured_report(final_state)
        return final_state

    def run_single_agent(
        self,
        agent_id: str,
        incident_id: Optional[str] = None,
        resource_id: Optional[str] = None,
        user_query: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Execute ONE specialist agent manually without triggering the remaining agents."""
        initial_state, active_thread = self._build_initial_state(
            incident_id=incident_id,
            resource_id=resource_id,
            user_query=user_query or f"Manual single-agent diagnostic run ({agent_id})",
        )
        # Populate lightweight real DB context silently for downstream synthesis/advisory agents
        if agent_id in ("root_cause_agent", "recommendation_agent", "remediation_agent"):
            infra = AgentTools.query_infrastructure_status()
            util = AgentTools.query_top_utilized_resources(limit=100)
            all_res = util.get("all_resources") or util.get("resources") or []
            sec_events = AgentTools.query_security_audit_events(limit=10)
            if resource_id:
                tel = AgentTools.query_resource_telemetry(resource_id)
                anom = AgentTools.invoke_ml_anomaly_detector(resource_id)
                initial_state["telemetry_data"] = tel if not tel.get("error") else {**infra, "utilization": util, "all_resources": all_res}
                initial_state["agent_findings"] = [
                    {"agent_name": "InfrastructureMonitoringAgent", "summary": f"Loaded {tel.get('metrics_sample_count', 0)} sample(s).", "details": initial_state["telemetry_data"], "confidence": 0.9},
                    {"agent_name": "AnomalyDetectionAgent", "summary": anom.get("message") or "ML checked.", "details": anom, "confidence": 0.8},
                    {"agent_name": "SecurityIntelligenceAgent", "summary": f"Evaluated {len(sec_events)} security event(s).", "details": {"events": sec_events}, "confidence": 0.9},
                ]
            else:
                anomalies_found = []
                checked = 0
                for r in all_res:
                    res_eval = AgentTools.invoke_ml_anomaly_detector(r["id"])
                    if res_eval.get("status") == "analyzed":
                        checked += 1
                        if res_eval.get("is_anomaly"):
                            anomalies_found.append({
                                "resource_name": r["resource_name"],
                                "resource_id": r["id"],
                                "provider": r.get("provider"),
                                **res_eval,
                            })
                initial_state["telemetry_data"] = {**infra, "utilization": util, "all_resources": all_res}
                initial_state["agent_findings"] = [
                    {"agent_name": "InfrastructureMonitoringAgent", "summary": f"Loaded {infra.get('total_resources', 0)} fleet resource(s).", "details": initial_state["telemetry_data"], "confidence": 0.9},
                    {"agent_name": "AnomalyDetectionAgent", "summary": f"Scanned {checked} resource(s): {len(anomalies_found)} anomalies.", "details": {"is_anomaly": len(anomalies_found) > 0, "status": "analyzed", "anomalies": anomalies_found}, "confidence": 0.88},
                    {"agent_name": "SecurityIntelligenceAgent", "summary": f"Evaluated {len(sec_events)} security event(s).", "details": {"events": sec_events}, "confidence": 0.9},
                ]
            if agent_id == "remediation_agent":
                with SyncSessionLocal() as session:
                    pending = session.query(RemediationAction).filter_by(status="pending_approval").limit(10).all()
                    initial_state["proposed_remediations"] = [
                        {
                            "action_type": p.action_type,
                            "target_resource_id": p.resource_id or "",
                            "target_name": p.target,
                            "parameters": p.parameters or {},
                            "risk_level": p.risk_level,
                            "approved": False,
                            "executed": False,
                            "execution_result": None,
                        }
                        for p in pending
                    ]

        handlers = {
            "monitoring_agent": self.node_monitoring_agent,
            "anomaly_agent": self.node_anomaly_agent,
            "prediction_agent": self.node_prediction_agent,
            "log_agent": self.node_log_agent,
            "security_agent": self.node_security_agent,
            "root_cause_agent": self.node_root_cause_agent,
            "recommendation_agent": self.node_recommendation_agent,
            "remediation_agent": self.node_remediation_agent,
        }
        node_fn = handlers.get(agent_id)
        if not node_fn:
            raise ValueError(f"Unknown agent_id: {agent_id}")

        self.active_run = {"thread_id": active_thread, "started_at": _utc_iso()}
        try:
            out = node_fn(initial_state)
        finally:
            self.active_run = None

        execs = list(out.get("agent_executions") or [])
        exec_rec = execs[-1] if execs else None
        if exec_rec:
            spec = next((a for a in TIMELINE_CATALOG if a["id"] == agent_id), None)
            if spec and not exec_rec.get("label"):
                exec_rec["label"] = spec["label"]
            self.latest_run_timeline = [exec_rec]
            if exec_rec.get("status") in ("completed", "waiting"):
                self.adhoc_counts_today[agent_id] = self.adhoc_counts_today.get(agent_id, 0) + 1
                self.adhoc_counts_total[agent_id] = self.adhoc_counts_total.get(agent_id, 0) + 1
        findings = list(out.get("agent_findings") or [])
        return {
            "agent_id": agent_id,
            "agent_name": exec_rec["agent_name"] if exec_rec else agent_id,
            "thread_id": active_thread,
            "execution": exec_rec,
            "finding": findings[-1] if findings else None,
            "root_cause_analysis": out.get("root_cause_analysis"),
            "recommendations": out.get("recommendations", []),
            "proposed_remediations": out.get("proposed_remediations", []),
        }

    def stream_investigation(
        self,
        incident_id: Optional[str] = None,
        resource_id: Optional[str] = None,
        user_query: Optional[str] = None,
        thread_id: Optional[str] = None,
    ) -> Generator[Dict[str, Any], None, None]:
        """Stream LangGraph node updates step-by-step for live execution timeline."""
        initial_state, active_thread = self._build_initial_state(
            incident_id=incident_id,
            resource_id=resource_id,
            user_query=user_query,
            thread_id=thread_id,
        )
        config = {"configurable": {"thread_id": active_thread}}
        self.active_run = {"thread_id": active_thread, "started_at": _utc_iso()}

        # Emit initial timeline skeleton
        yield {
            "event": "run_started",
            "thread_id": active_thread,
            "agents": [
                {
                    "agent_id": a["id"],
                    "agent_name": a["agent_name"],
                    "label": a["label"],
                    "status": "waiting",
                }
                for a in TIMELINE_CATALOG
            ],
        }

        try:
            for chunk in self.graph.stream(initial_state, config=config, stream_mode="updates"):
                for node_name, update in chunk.items():
                    if node_name == "__interrupt__" or not isinstance(update, dict):
                        continue
                    if node_name == "supervisor":
                        next_ag = update.get("next_agent")
                        if next_ag and next_ag != END:
                            yield {"event": "agent_started", "agent_id": next_ag, "started_at": _utc_iso()}
                    else:
                        execs = update.get("agent_executions") or []
                        if execs:
                            yield {"event": "agent_completed", "execution": execs[-1]}

            # Retrieve final checkpointed state
            snapshot = self.graph.get_state(config)
            final_state = dict(snapshot.values)
            executions = list(final_state.get("agent_executions") or [])
            if not any(e["agent_id"] == "remediation_agent" for e in executions):
                has_proposals = bool(final_state.get("proposed_remediations"))
                rem_exec = {
                    "agent_id": "remediation_agent",
                    "agent_name": "RemediationAgent",
                    "label": "Remediation Agent",
                    "status": "waiting" if has_proposals else "skipped",
                    "started_at": None,
                    "completed_at": None if has_proposals else _utc_iso(),
                    "duration_ms": 0,
                    "summary": (
                        "Paused at human-in-the-loop safety gate awaiting operator approval."
                        if has_proposals
                        else "No remediation actions required."
                    ),
                    "confidence": 1.0,
                    "error": None,
                }
                executions.append(rem_exec)
                self._record_agent_state("remediation_agent", rem_exec)
                final_state["agent_executions"] = executions
                yield {"event": "agent_completed", "execution": rem_exec}

            self.latest_run_timeline = list(executions)
            if not incident_id:
                for ex in executions:
                    if ex.get("status") in ("completed", "waiting"):
                        aid = ex.get("agent_id")
                        if aid:
                            self.adhoc_counts_today[aid] = self.adhoc_counts_today.get(aid, 0) + 1
                            self.adhoc_counts_total[aid] = self.adhoc_counts_total.get(aid, 0) + 1
            final_state["thread_id"] = active_thread
            report = self.build_structured_report(final_state)
            yield {
                "event": "investigation_completed",
                "thread_id": active_thread,
                "result": {
                    "thread_id": active_thread,
                    "agent_findings": final_state.get("agent_findings", []),
                    "agent_executions": executions,
                    "root_cause_analysis": final_state.get("root_cause_analysis"),
                    "root_cause_confidence": final_state.get("root_cause_confidence", 0.0),
                    "recommendations": final_state.get("recommendations", []),
                    "proposed_remediations": final_state.get("proposed_remediations", []),
                    "structured_report": report,
                },
            }
        except Exception as exc:
            logger.exception(f"Streaming investigation error: {exc}")
            yield {"event": "error", "error": str(exc)}
        finally:
            self.active_run = None

    def get_agents_status(self) -> Dict[str, Any]:
        """
        Return actual backend status for each of the 7 domain agents.
        Never fabricates activity: defaults to 'idle' or 'not_configured' based on real DB state.
        """
        self._reset_daily_counters_if_needed()
        today_start = datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)

        with SyncSessionLocal() as session:
            conn_count = session.query(CloudConnection).count()
            res_count = session.query(CloudResource).count()
            all_invs = (
                session.query(IncidentInvestigation)
                .order_by(IncidentInvestigation.created_at.desc())
                .limit(200)
                .all()
            )
            audit_logs = (
                session.query(AuditLog)
                .order_by(AuditLog.timestamp.desc())
                .limit(20)
                .all()
            )

            inv_by_name: Dict[str, IncidentInvestigation] = {}
            db_total_by_name: Dict[str, int] = {}
            db_today_by_name: Dict[str, int] = {}
            for rec in all_invs:
                db_total_by_name[rec.agent_name] = db_total_by_name.get(rec.agent_name, 0) + 1
                created_at = rec.created_at
                if created_at and created_at.tzinfo is None:
                    created_at = created_at.replace(tzinfo=timezone.utc)
                if created_at and created_at >= today_start:
                    db_today_by_name[rec.agent_name] = db_today_by_name.get(rec.agent_name, 0) + 1
                if rec.agent_name not in inv_by_name:
                    inv_by_name[rec.agent_name] = rec

        has_telemetry = res_count > 0
        has_connections = conn_count > 0

        agents_out = []
        for spec in AGENT_CATALOG:
            ag_id = spec["id"]
            ag_name = spec["agent_name"]
            live = self.last_executions.get(ag_id)
            db_rec = inv_by_name.get(ag_name)

            tasks_today = db_today_by_name.get(ag_name, 0) + self.adhoc_counts_today.get(ag_id, 0)
            total_tasks = db_total_by_name.get(ag_name, 0) + self.adhoc_counts_total.get(ag_id, 0)

            if self.active_run and live and live.get("status") == "running":
                status = "running"
                last_run_at = live.get("started_at")
                summary = live.get("summary")
                duration_ms = None
                confidence = live.get("confidence")
            elif live:
                live_st = live.get("status") or "idle"
                status = live_st if live_st in ("running", "waiting", "completed", "skipped", "failed") else "idle"
                last_run_at = live.get("completed_at") or live.get("started_at")
                summary = live.get("summary")
                duration_ms = live.get("duration_ms")
                confidence = live.get("confidence")
            elif db_rec:
                status = "completed"
                last_run_at = db_rec.created_at.isoformat() if db_rec.created_at else None
                summary = db_rec.reasoning_trace
                duration_ms = None
                confidence = db_rec.confidence_score
            else:
                if ag_id in ("monitoring_agent", "anomaly_agent") and not has_telemetry:
                    status = "not_configured"
                elif ag_id in ("log_agent", "security_agent") and not has_connections:
                    status = "not_configured"
                else:
                    status = "idle"
                last_run_at = None
                summary = None
                duration_ms = None
                confidence = None

            agents_out.append({
                "agent_id": ag_id,
                "agent_name": ag_name,
                "label": spec["label"],
                "role": spec["role"],
                "tools": spec["tools"],
                "limits": spec["limits"],
                "status": status,
                "last_run_at": last_run_at,
                "duration_ms": duration_ms,
                "summary": summary,
                "confidence": confidence,
                "tasks_today": tasks_today,
                "total_tasks": total_tasks,
            })

        # Combine real in-session activity with DB audit/investigation logs (newest first)
        recent_activity: List[Dict[str, Any]] = list(self.activity_log)
        if not recent_activity:
            for rec in all_invs[:10]:
                recent_activity.append({
                    "timestamp": rec.created_at.isoformat() if rec.created_at else None,
                    "agent_id": rec.agent_name,
                    "agent_name": rec.agent_name,
                    "summary": rec.reasoning_trace,
                    "status": "completed",
                })
            for alog in audit_logs[:10]:
                recent_activity.append({
                    "timestamp": alog.timestamp.isoformat() if alog.timestamp else None,
                    "agent_id": "remediation_agent",
                    "agent_name": alog.actor or "system",
                    "summary": f"{alog.action} ({alog.entity_type} {alog.entity_id})",
                    "status": "completed",
                })
            recent_activity.sort(key=lambda x: x.get("timestamp") or "", reverse=True)
            recent_activity = recent_activity[:20]

        return {
            "active_run": self.active_run is not None,
            "total_connections": conn_count,
            "total_resources": res_count,
            "agents": agents_out,
            "latest_run_timeline": self.latest_run_timeline,
            "recent_activity": recent_activity,
        }


multi_agent_system = CloudSentinelMultiAgentSystem()
