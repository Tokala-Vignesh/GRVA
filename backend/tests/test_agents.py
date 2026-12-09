import json
import uuid
from datetime import datetime, timezone, timedelta
from fastapi.testclient import TestClient

from app.main import app
from app.core.config import settings
from app.database.init_db import init_database
from app.database.session import SyncSessionLocal
from app.models.entities import (
    CloudConnection,
    CloudResource,
    InfrastructureMetric,
    SecurityEvent,
    AuditLog,
    Incident,
    IncidentInvestigation,
    RemediationAction,
)
from app.agents.tools import AgentTools
from app.agents.workflow import multi_agent_system
from app.remediation.executor import RemediationExecutor


def test_agent_tools_and_empty_workflow():
    init_database()
    status = AgentTools.query_infrastructure_status()
    assert "total_connections" in status
    assert "total_resources" in status
    assert "resources_by_provider" in status

    events = AgentTools.query_security_audit_events(limit=5)
    assert isinstance(events, list)

    status_info = multi_agent_system.get_agents_status()
    assert "agents" in status_info
    assert len(status_info["agents"]) == 7

    # Run workflow safely against empty/current DB without synthetic dummy branches
    result = multi_agent_system.run_investigation(
        user_query="Check fleet telemetry baseline",
    )
    assert result is not None
    assert "structured_report" in result
    assert "is_simulated" not in result["structured_report"]
    findings = result.get("agent_findings", [])
    assert len(findings) == 7
    agent_names = [f["agent_name"] for f in findings]
    assert agent_names == [
        "InfrastructureMonitoringAgent",
        "AnomalyDetectionAgent",
        "PredictiveAnalysisAgent",
        "LogAnalysisAgent",
        "SecurityIntelligenceAgent",
        "RootCauseAnalysisAgent",
        "RecommendationAgent",
    ]


def test_multi_agent_real_anomaly_forecast_and_remediation_gate():
    init_database()
    conn_id = str(uuid.uuid4())
    res_id = str(uuid.uuid4())
    inc_id = str(uuid.uuid4())
    now = datetime.now(timezone.utc)

    with SyncSessionLocal() as session:
        conn = CloudConnection(
            id=conn_id,
            name=f"test-private-conn-{conn_id[:6]}",
            provider="private",
            account_id="local-host",
            credential_ref=f"priv_{conn_id[:8]}",
            region="us-east-1",
            status="connected",
        )
        res = CloudResource(
            id=res_id,
            connection_id=conn_id,
            provider="private",
            resource_id="host-worker-01",
            resource_name="host-worker-01",
            resource_type="bare_metal",
            region="us-east-1",
            status="running",
            ip_address="10.0.1.25",
        )
        session.add(conn)
        session.add(res)

        # 24 steadily increasing samples + extreme outlier on sample 25 to trigger both Forecaster & IsolationForest
        for i in range(25):
            cpu_val = 20.0 + (i * 1.5) if i < 24 else 98.5
            mem_val = 40.0 + (i * 1.0) if i < 24 else 94.0
            session.add(
                InfrastructureMetric(
                    resource_id=res_id,
                    timestamp=now - timedelta(hours=25 - i),
                    cpu_usage_percent=cpu_val,
                    memory_usage_percent=mem_val,
                    disk_usage_percent=52.0,
                    network_in_bytes=1024.0 + (i * 50.0),
                    network_out_bytes=512.0 + (i * 20.0),
                    source="prometheus",
                )
            )

        session.add(
            SecurityEvent(
                provider="aws",
                event_name="ConsoleLoginWithoutMFA",
                source_ip="203.0.113.10",
                actor="ops-admin",
                severity="high",
                occurred_at=now - timedelta(minutes=10),
            )
        )
        session.add(
            AuditLog(
                action="SYNC_METRICS",
                actor="scheduler",
                entity_type="CloudResource",
                entity_id=res_id,
                details=json.dumps({"samples": 25}),
                timestamp=now - timedelta(minutes=5),
            )
        )
        inc = Incident(
            id=inc_id,
            incident_number=f"INC-AG-{inc_id[:4].upper()}",
            title="Sustained CPU Spike on host-worker-01",
            description="CPU reached 98.5%",
            provider="private",
            resource_id=res_id,
            severity="critical",
            status="open",
            ai_investigation_status="pending",
            created_at=now,
            updated_at=now,
        )
        session.add(inc)
        session.commit()

    # Run full LangGraph investigation targeting the real DB resource & incident
    result = multi_agent_system.run_investigation(
        incident_id=inc.incident_number,
        resource_id=res_id,
        user_query="Investigate CPU spike and propose safe remediation",
    )

    findings_by_name = {f["agent_name"]: f for f in result["agent_findings"]}
    assert "15 telemetry samples" in findings_by_name["InfrastructureMonitoringAgent"]["summary"]

    anom = findings_by_name["AnomalyDetectionAgent"]["details"]
    assert anom["status"] == "analyzed"
    assert anom["is_anomaly"] is True

    pred = findings_by_name["PredictiveAnalysisAgent"]["details"]
    assert pred["status"] == "forecasted"
    assert pred["trend_direction"] == "increasing"

    assert findings_by_name["LogAnalysisAgent"]["details"]["audit_records_analyzed"] >= 1
    assert len(findings_by_name["SecurityIntelligenceAgent"]["details"]["events"]) >= 1
    assert "Isolation Forest detected" in (result.get("root_cause_analysis") or "")

    # Safe Remediation Gate: LangGraph interrupted before remediation_agent and queued proposal in SQLite
    proposals = result.get("proposed_remediations") or []
    assert len(proposals) == 1
    assert proposals[0]["action_type"] == "restart_service"
    action_id = proposals[0]["parameters"]["action_id"]

    rem_exec = next(e for e in result["agent_executions"] if e["agent_id"] == "remediation_agent")
    assert rem_exec["status"] == "waiting"

    # Approve & execute via RemediationExecutor
    appr = RemediationExecutor.approve_action(action_id, approver="test_operator")
    assert appr["status"] == "approved"
    exec_res = RemediationExecutor.execute_action(action_id)
    assert exec_res["status"] == "executed"


def test_ai_routes_streaming_chat_and_incident_investigation():
    init_database()
    client = TestClient(app)
    headers = {"X-CloudSentinel-Token": settings.API_TOKEN}

    # 1. Agent Status Endpoint
    st_resp = client.get("/api/v1/ai/agents/status", headers=headers)
    assert st_resp.status_code == 200
    st_data = st_resp.json()
    assert len(st_data["agents"]) == 7
    assert "recent_activity" in st_data

    # 2. Grounded Chat Endpoint (works deterministically even without local LLM model pulled)
    chat_resp = client.post(
        "/api/v1/ai/chat",
        json={"query": "Summarize active incidents and cloud discovery"},
        headers=headers,
    )
    assert chat_resp.status_code == 200
    chat_data = chat_resp.json()
    assert "response" in chat_data and len(chat_data["response"]) > 0
    assert "returned 404" not in chat_data["response"]
    assert "grounding_data" in chat_data

    # 3. Streaming Investigation Endpoint (/ai/investigate/stream)
    events = []
    with client.stream(
        "POST",
        "/api/v1/ai/investigate/stream",
        json={"query": "Run end-to-end streaming verification"},
        headers=headers,
    ) as stream_resp:
        assert stream_resp.status_code == 200
        for line in stream_resp.iter_lines():
            if line.startswith("data: "):
                events.append(json.loads(line[6:]))

    event_types = [e["event"] for e in events]
    assert "run_started" in event_types
    assert "agent_started" in event_types
    assert "agent_completed" in event_types
    assert event_types[-1] == "investigation_completed"

    completed_payload = events[-1]["result"]
    assert len(completed_payload["agent_executions"]) == 8
    assert completed_payload["structured_report"]["verification_results"] is not None

    # 4. Incident-specific /incidents/{id}/investigate route
    inc_create = client.post(
        "/api/v1/incidents",
        json={
            "title": "API Agent Route Test Incident",
            "description": "Verifying incident RCA persistence",
            "provider": "aws",
            "severity": "medium",
        },
        headers=headers,
    )
    assert inc_create.status_code == 200
    inc_id = inc_create.json()["id"]

    inv_resp = client.post(f"/api/v1/incidents/{inc_id}/investigate", headers=headers)
    assert inv_resp.status_code == 200
    inv_data = inv_resp.json()
    assert inv_data["status"] == "completed"
    assert len(inv_data["agent_findings"]) == 7

    with SyncSessionLocal() as session:
        persisted = session.query(IncidentInvestigation).filter_by(incident_id=inc_id).all()
        assert len(persisted) == 7


def test_ollama_cloud_model_detection_and_402_handling():
    from unittest.mock import patch, MagicMock, AsyncMock
    from app.services.ollama_service import OllamaService, OllamaInferenceError

    svc = OllamaService(base_url="http://127.0.0.1:11434")

    mock_tags = {
        "models": [
            {
                "name": "gpt-oss:120b-cloud",
                "model": "gpt-oss:120b-cloud",
                "remote_model": "gpt-oss:120b",
                "remote_host": "https://ollama.com",
                "details": {"parameter_size": "117B"},
            }
        ]
    }
    with patch("httpx.Client") as mock_client_cls:
        c = MagicMock()
        r = MagicMock()
        r.status_code = 200
        r.json.return_value = mock_tags
        c.get.return_value = r
        mock_client_cls.return_value.__enter__.return_value = c

        detailed = svc.list_models_detailed()
        assert len(detailed) == 1
        assert detailed[0]["is_cloud"] is True
        assert detailed[0]["is_remote"] is True
        assert svc.verify_model_exists("gpt-oss:120b-cloud")["installed"] is True
        assert svc.verify_model_exists("llama3.2")["installed"] is False

    # Verify /api/v1/ai/chat gracefully handles 402 from Ollama Cloud model
    init_database()
    client = TestClient(app)
    headers = {"X-CloudSentinel-Token": settings.API_TOKEN}
    with (
        patch("app.api.v1.routes_ai.ollama_service.check_health", return_value={"available": True, "version": "0.40.21"}),
        patch("app.api.v1.routes_ai.ollama_service.list_installed_models", return_value=["gpt-oss:120b-cloud"]),
        patch("app.api.v1.routes_ai.ollama_service.list_models_detailed", return_value=mock_tags["models"]),
        patch("app.api.v1.routes_ai.ollama_service.verify_model_exists", return_value={"installed": True}),
        patch(
            "app.api.v1.routes_ai.ollama_service.generate_response",
            new=AsyncMock(side_effect=OllamaInferenceError(402, "Add usage credits: https://ollama.com/plans", True)),
        ),
    ):
        resp = client.post("/api/v1/ai/chat", json={"query": "Check system summary", "model": "gpt-oss:120b-cloud"}, headers=headers)
        assert resp.status_code == 200
        body = resp.json()
        assert "HTTP 402" in body["response"]
        assert "Multi-Cloud Infrastructure Summary" in body["response"]


def test_autonomous_agent_triage_and_docker_remediation():
    from unittest.mock import patch
    from app.credentials.vault import vault
    from app.workers.scheduler import worker
    from app.models.entities import ApplicationSetting

    init_database()
    conn_id = str(uuid.uuid4())
    res_id = str(uuid.uuid4())
    cred_ref = f"test_docker_{conn_id[:8]}"
    vault.set_credentials(cred_ref, {"daemon_url": "http://127.0.0.1:2375"})

    with SyncSessionLocal() as session:
        # Ensure default full autonomy is enabled
        setting = session.query(ApplicationSetting).filter_by(key="autonomous_remediation").first()
        if setting:
            setting.value = "true"
        else:
            session.add(ApplicationSetting(key="autonomous_remediation", value="true"))
        session.add(
            CloudConnection(
                id=conn_id,
                name="Test Docker Host",
                provider="docker",
                account_id="docker-test",
                credential_ref=cred_ref,
                region="local_host",
                status="connected",
            )
        )
        session.add(
            CloudResource(
                id=res_id,
                connection_id=conn_id,
                provider="docker",
                resource_id="docker-deadbeef1234",
                resource_name="agent-crash-worker",
                resource_type="container",
                region="local_host",
                status="stopped",
            )
        )
        session.commit()

    with (
        patch(
            "app.cloud.docker.connector.DockerConnector.inspect_container",
            return_value={
                "container_id": "deadbeef1234",
                "name": "agent-crash-worker",
                "status": "exited",
                "running": False,
                "exit_code": 137,
                "oom_killed": True,
                "pid": 0,
            },
        ),
        patch(
            "app.cloud.docker.connector.DockerConnector.restart_container",
            return_value={
                "container_id": "deadbeef1234",
                "name": "agent-crash-worker",
                "status": "running",
                "running": True,
                "exit_code": 0,
                "oom_killed": False,
                "pid": 4242,
            },
        ),
    ):
        eval_res = worker.job_alert_evaluation()
        assert eval_res["alerts_evaluated"] >= 1
        assert eval_res["incidents_triaged"] >= 1

        # In default fully autonomous mode, remediation is auto-approved and executed immediately
        with SyncSessionLocal() as session:
            inc = session.query(Incident).filter_by(resource_id=res_id).first()
            assert inc is not None
            assert inc.ai_investigation_status == "completed"
            assert inc.status == "resolved"
            rem = session.query(RemediationAction).filter_by(incident_id=inc.id).first()
            assert rem is not None
            assert rem.action_type == "restart_container"
            assert rem.status == "executed"
            assert rem.approved_by == "autonomous_ai_agent"
            assert "restarted container" in (rem.execution_output or "").lower()
            res_after = session.query(CloudResource).filter_by(id=res_id).first()
            assert res_after.status == "running"


