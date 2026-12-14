from datetime import datetime, timezone
import json
from unittest.mock import patch
import uuid

from fastapi.testclient import TestClient

from app.main import app
from app.core.config import settings
from app.database.init_db import init_database
from app.database.session import SyncSessionLocal
from app.models.entities import CloudConnection, CloudResource
from app.agents.tools import AgentTools
from app.agents.workflow import multi_agent_system
from app.api.v1.routes_ai import generate_grounded_telemetry_response
from app.services.ollama_service import OllamaInferenceError

client = TestClient(app)


def _seed_multi_cloud_fixture():
    """Insert deterministic multi-cloud connections & resources in isolated test DB."""
    init_database()
    suffix = uuid.uuid4().hex[:6]
    with SyncSessionLocal() as session:
        aws_conn = CloudConnection(
            id=f"conn-aws-{suffix}",
            name=f"AWS-Fixture-{suffix}",
            provider="aws",
            account_id=f"aws-{suffix}",
            credential_ref=f"test://aws-{suffix}",
            region="us-east-1",
            status="connected",
            last_sync_at=datetime.now(timezone.utc),
        )
        render_conn = CloudConnection(
            id=f"conn-render-{suffix}",
            name=f"Render-Fixture-{suffix}",
            provider="render",
            account_id=f"render-{suffix}",
            credential_ref=f"test://render-{suffix}",
            region="oregon",
            status="connected",
            last_sync_at=datetime.now(timezone.utc),
        )
        supa_conn = CloudConnection(
            id=f"conn-supa-{suffix}",
            name=f"Supabase-Fixture-{suffix}",
            provider="supabase",
            account_id=f"supa-{suffix}",
            credential_ref=f"test://supa-{suffix}",
            region="ap-south-1",
            status="connected",
            last_sync_at=datetime.now(timezone.utc),
        )
        session.add_all([aws_conn, render_conn, supa_conn])

        resources = [
            CloudResource(
                id=f"res-aws-1-{suffix}",
                connection_id=aws_conn.id,
                provider="aws",
                resource_id=f"i-stopped-1-{suffix}",
                resource_name="Cloud-VM-2",
                resource_type="ec2_instance",
                region="us-east-1",
                status="stopped",
                instance_type="t3.micro",
            ),
            CloudResource(
                id=f"res-aws-2-{suffix}",
                connection_id=aws_conn.id,
                provider="aws",
                resource_id=f"i-stopped-2-{suffix}",
                resource_name="week2-webserver",
                resource_type="ec2_instance",
                region="us-east-1",
                status="stopped",
                instance_type="t3.micro",
            ),
            CloudResource(
                id=f"res-rnd-1-{suffix}",
                connection_id=render_conn.id,
                provider="render",
                resource_id=f"srv-1-{suffix}",
                resource_name="AU-Quiz-Management-System-backend",
                resource_type="web_service",
                region="oregon",
                status="running",
                instance_type="web_service",
                ip_address="https://au-quiz.onrender.com",
            ),
            CloudResource(
                id=f"res-rnd-2-{suffix}",
                connection_id=render_conn.id,
                provider="render",
                resource_id=f"srv-2-{suffix}",
                resource_name="python-devops-project",
                resource_type="web_service",
                region="oregon",
                status="running",
                instance_type="web_service",
                ip_address="https://py-devops.onrender.com",
            ),
            CloudResource(
                id=f"res-rnd-3-{suffix}",
                connection_id=render_conn.id,
                provider="render",
                resource_id=f"srv-3-{suffix}",
                resource_name="University-Notice-App-Clone",
                resource_type="web_service",
                region="singapore",
                status="running",
                instance_type="web_service",
                ip_address="https://notice-clone.onrender.com",
            ),
            CloudResource(
                id=f"res-rnd-4-{suffix}",
                connection_id=render_conn.id,
                provider="render",
                resource_id=f"srv-4-{suffix}",
                resource_name="University-Notice-App",
                resource_type="web_service",
                region="singapore",
                status="running",
                instance_type="web_service",
                ip_address="https://notice-app.onrender.com",
            ),
            CloudResource(
                id=f"res-supa-1-{suffix}",
                connection_id=supa_conn.id,
                provider="supabase",
                resource_id=f"db-1-{suffix}",
                resource_name="GRVA-AI",
                resource_type="managed_postgres",
                region="ap-south-1",
                status="running",
                instance_type="managed_postgres",
                ip_address="https://example.supabase.co",
            ),
        ]
        session.add_all(resources)
        session.commit()
    return [aws_conn.id, render_conn.id, supa_conn.id], [r.id for r in resources]


def _cleanup_fixture(conn_ids, res_ids):
    with SyncSessionLocal() as session:
        session.query(CloudResource).filter(CloudResource.id.in_(res_ids)).delete(synchronize_session=False)
        session.query(CloudConnection).filter(CloudConnection.id.in_(conn_ids)).delete(synchronize_session=False)
        session.commit()


def test_grounded_service_listing_greetings_and_comparisons():
    conn_ids, res_ids = _seed_multi_cloud_fixture()
    try:
        ctx = AgentTools.query_full_application_context()

        # 1. "hey, give all the services running" must list all running services, not generic summary
        running_resp = generate_grounded_telemetry_response("hey, give all the services running", ctx)
        assert "Running Services & Workloads" in running_resp
        assert "AU-Quiz-Management-System-backend" in running_resp
        assert "python-devops-project" in running_resp
        assert "University-Notice-App-Clone" in running_resp
        assert "University-Notice-App" in running_resp
        assert "GRVA-AI" in running_resp
        assert "stopped/inactive resource(s) omitted" in running_resp
        assert "| **Cloud-VM-2** |" not in running_resp

        # 2. Casual greeting "hey\" should greet cleanly without dumping full raw telemetry breakdown
        hey_resp = generate_grounded_telemetry_response("hey\\", ctx)
        assert "Hello!" in hey_resp
        assert "Multi-Cloud Infrastructure Summary" not in hey_resp

        # 3. Stopped instances filter
        stopped_resp = generate_grounded_telemetry_response("show stopped instances", ctx)
        assert "Cloud-VM-2" in stopped_resp
        assert "week2-webserver" in stopped_resp
        assert "AU-Quiz-Management-System-backend" not in stopped_resp

        # 4. Compare provider health suggested query
        cmp_resp = generate_grounded_telemetry_response("Compare resource health across cloud providers", ctx)
        assert "Multi-Cloud Health Comparison" in cmp_resp
        assert "| **AWS** |" in cmp_resp
        assert "| **RENDER** |" in cmp_resp
        assert "| **SUPABASE** |" in cmp_resp

        # 5. Identify resources with abnormal performance suggested query (handles both flagged metrics and quiet baseline honestly)
        perf_resp = generate_grounded_telemetry_response("Identify resources with abnormal performance", ctx)
        assert ("elevated load or degraded health" in perf_resp) or ("Performance & Anomaly Check" in perf_resp)

        quiet_ctx = {
            "infrastructure_summary": {"total_resources": 7},
            "utilization": {
                "all_resources": [r for r in (ctx["utilization"].get("all_resources") or []) if r["resource_name"] in {"AU-Quiz-Management-System-backend", "Cloud-VM-2"}],
                "top_cpu": [],
                "top_mem": [],
            },
            "active_incidents": [],
            "security_events": [],
            "cloud_connections": [{"name": "Render", "provider": "render", "region": "oregon", "status": "connected"}],
        }
        quiet_perf_resp = generate_grounded_telemetry_response("Identify resources with abnormal performance", quiet_ctx)
        assert "Performance & Anomaly Check" in quiet_perf_resp
        assert "`0`" in quiet_perf_resp
        assert "Cloud-VM-2" in quiet_perf_resp
    finally:
        _cleanup_fixture(conn_ids, res_ids)


def test_all_resources_not_capped_at_fifteen():
    conn_id = f"conn-scale-{uuid.uuid4().hex[:6]}"
    res_ids = []
    with SyncSessionLocal() as session:
        session.add(
            CloudConnection(
                id=conn_id,
                name="Scale-Test-Conn",
                provider="render",
                account_id="scale-1",
                credential_ref=f"test://scale-{conn_id}",
                region="oregon",
                status="connected",
            )
        )
        for idx in range(18):
            rid = f"scale-res-{idx}-{uuid.uuid4().hex[:4]}"
            res_ids.append(rid)
            session.add(
                CloudResource(
                    id=rid,
                    connection_id=conn_id,
                    provider="render",
                    resource_id=f"srv-scale-{idx}",
                    resource_name=f"ScaleService-{idx:02d}",
                    resource_type="web_service",
                    region="oregon",
                    status="running",
                    instance_type="web_service",
                )
            )
        session.commit()

    try:
        ctx = AgentTools.query_full_application_context()
        assert len(ctx["utilization"]["all_resources"]) >= 18
        resp = generate_grounded_telemetry_response("give all the services running", ctx)
        assert "ScaleService-00" in resp
        assert "ScaleService-17" in resp
    finally:
        _cleanup_fixture([conn_id], res_ids)


def test_streaming_chat_402_still_returns_running_services_and_query_aware_agents():
    conn_ids, res_ids = _seed_multi_cloud_fixture()
    headers = {"X-CloudSentinel-Token": settings.API_TOKEN}
    try:
        async def _raise_402(*args, **kwargs):
            raise OllamaInferenceError(
                402,
                "Add usage credits or subscribe: https://ollama.com/plans",
                is_cloud_payment_required=True,
            )
            yield  # pragma: no cover

        with (
            patch("app.api.v1.routes_ai.ollama_service.check_health", return_value={"available": True, "version": "0.40.21"}),
            patch("app.api.v1.routes_ai.ollama_service.list_installed_models", return_value=["gpt-oss:120b-cloud"]),
            patch(
                "app.api.v1.routes_ai.ollama_service.verify_model_exists",
                return_value={"model": "gpt-oss:120b-cloud", "installed": True},
            ),
            patch("app.api.v1.routes_ai.ollama_service.generate_stream", side_effect=_raise_402),
        ):
            stream_resp = client.post(
                "/api/v1/ai/chat/stream",
                json={"query": "hey, give all the services running", "model": "gpt-oss:120b-cloud"},
                headers=headers,
            )
            assert stream_resp.status_code == 200
            raw_body = stream_resp.text
            assert "HTTP 402" in raw_body
            assert "AU-Quiz-Management-System-backend" in raw_body
            assert "GRVA-AI" in raw_body

        # Now run LangGraph investigation stream with user_query and check inventory + query-aware RCA
        inv_resp = client.post(
            "/api/v1/ai/investigate/stream",
            json={"query": "hey, give all the services running"},
            headers=headers,
        )
        assert inv_resp.status_code == 200
        events = []
        for line in inv_resp.text.splitlines():
            if line.startswith("data: "):
                events.append(json.loads(line[len("data: "):]))

        event_types = [e.get("event") for e in events]
        assert "run_started" in event_types
        assert "agent_completed" in event_types
        assert "investigation_completed" in event_types

        completed = next(e for e in events if e.get("event") == "investigation_completed")
        result = completed["result"]
        assert "AU-Quiz-Management-System-backend" in (result.get("root_cause_analysis") or "")
        assert "GRVA-AI" in (result.get("root_cause_analysis") or "")
        inventory = result["structured_report"]["resource_context"]["inventory"]
        inv_names = {item["resource_name"] for item in inventory}
        assert {"AU-Quiz-Management-System-backend", "GRVA-AI"}.issubset(inv_names)
        assert "Cloud-VM-2" not in inv_names  # excluded by 'running' filter in query

        # Agents status reflects real execution history
        status_resp = client.get("/api/v1/ai/agents/status", headers=headers)
        assert status_resp.status_code == 200
        status_data = status_resp.json()
        assert len(status_data["agents"]) == 7
        mon_ag = next(a for a in status_data["agents"] if a["agent_id"] == "monitoring_agent")
        assert mon_ag["tasks_today"] >= 1
        assert "running" in (mon_ag["summary"] or "").lower()
        # Verify running one individual agent executes ONLY that agent, not all 7
        before_sec = next(a["tasks_today"] for a in client.get("/api/v1/ai/agents/status", headers=headers).json()["agents"] if a["agent_id"] == "security_agent")
        before_log = next(a["tasks_today"] for a in client.get("/api/v1/ai/agents/status", headers=headers).json()["agents"] if a["agent_id"] == "log_agent")
        single_resp = client.post("/api/v1/ai/agents/security_agent/run", json={}, headers=headers)
        assert single_resp.status_code == 200
        single_data = single_resp.json()
        assert single_data["agent_id"] == "security_agent"
        assert single_data["execution"]["agent_id"] == "security_agent"
        after_status = client.get("/api/v1/ai/agents/status", headers=headers).json()["agents"]
        after_sec = next(a["tasks_today"] for a in after_status if a["agent_id"] == "security_agent")
        after_log = next(a["tasks_today"] for a in after_status if a["agent_id"] == "log_agent")
        assert after_sec == before_sec + 1
        assert after_log == before_log  # Other agents must NOT run when security_agent runs manually!

        # Verify every listed agent in /ai/agents/status executes cleanly individually
        all_agents = client.get("/api/v1/ai/agents/status", headers=headers).json()["agents"]
        for ag in all_agents:
            r = client.post(f"/api/v1/ai/agents/{ag['agent_id']}/run", json={}, headers=headers)
            assert r.status_code == 200, f"Agent {ag['agent_id']} failed: {r.text}"
            body = r.json()
            assert body["agent_id"] == ag["agent_id"]
            assert body["execution"]["status"] in ("completed", "waiting", "skipped")
            assert body["finding"]["summary"]
    finally:
        _cleanup_fixture(conn_ids, res_ids)
        multi_agent_system.latest_run_timeline = []
