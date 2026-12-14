from datetime import datetime, timedelta, timezone
from unittest.mock import MagicMock, patch
import uuid

from fastapi.testclient import TestClient

from app.main import app
from app.core.config import settings
from app.database.session import SyncSessionLocal
from app.models.entities import CloudConnection, CloudResource, InfrastructureMetric, SecurityEvent
from app.metrics.prometheus_parser import parse_prometheus_node_metrics
from app.metrics.normalizer import DiscoveredResource
from app.cloud.supabase.connector import SupabaseConnector
from app.cloud.render.connector import RenderConnector
from app.cloud.private_servers.connector import PrivateServerConnector
from app.cloud.cloudflare.connector import CloudflareConnector
from app.cloud.kubernetes.connector import KubernetesConnector

client = TestClient(app)


SAMPLE_PROM_TEXT = """
# HELP node_cpu_seconds_total Seconds the CPUs spent in each mode.
node_cpu_seconds_total{cpu="0",mode="idle"} 5426.45
node_cpu_seconds_total{cpu="0",mode="iowait"} 102.15
node_cpu_seconds_total{cpu="0",mode="system"} 62.69
node_cpu_seconds_total{cpu="0",mode="user"} 63.70
node_memory_MemTotal_bytes 426196992
node_memory_MemAvailable_bytes 138084352
node_filesystem_size_bytes{fstype="ext4",mountpoint="/"} 10359754752
node_filesystem_avail_bytes{fstype="ext4",mountpoint="/"} 6215852851
node_network_receive_bytes_total{device="ens5"} 1048576
node_network_transmit_bytes_total{device="ens5"} 2097152
node_disk_read_bytes_total{device="nvme0n1"} 9207616512
node_disk_written_bytes_total{device="nvme0n1"} 1308419072
"""


def test_prometheus_parser_real_math_and_no_hardcoded_cpu():
    key = f"prom-test-{uuid.uuid4().hex[:6]}"
    first = parse_prometheus_node_metrics(SAMPLE_PROM_TEXT, cache_key=key)
    assert first["cpu_percent"] is not None
    assert 3.0 < first["cpu_percent"] < 5.0  # ~(228.54 / 5654.99)*100
    assert first["memory_percent"] is not None
    assert 67.0 < first["memory_percent"] < 68.5
    assert first["disk_percent"] is not None
    assert 39.5 < first["disk_percent"] < 40.5
    assert first["network_rx_bytes"] == 1048576.0
    assert first["network_tx_bytes"] == 2097152.0

    # Second scrape with +92s idle and +100s total => 8.0% interval CPU
    second_prom = (
        'node_cpu_seconds_total{cpu="0",mode="idle"} 5518.45\n'
        'node_cpu_seconds_total{cpu="0",mode="iowait"} 104.15\n'
        'node_cpu_seconds_total{cpu="0",mode="system"} 65.69\n'
        'node_cpu_seconds_total{cpu="0",mode="user"} 66.70\n'
    )
    second = parse_prometheus_node_metrics(second_prom, cache_key=key)
    assert second["cpu_percent"] == 8.0

    # Cached identical snapshot keeps last interval CPU instead of reverting to cumulative average
    cached = parse_prometheus_node_metrics(second_prom, cache_key=key)
    assert cached["cpu_percent"] == 8.0

    # PrivateServerConnector must NOT fallback to hardcoded 15.0 when CPU absent
    priv = PrivateServerConnector("c-priv", "Linux-Node", {"endpoint_url": "http://127.0.0.1:9100/metrics"})
    no_cpu = priv._parse_prometheus_text("node_memory_MemTotal_bytes 1000\nnode_memory_MemAvailable_bytes 400\n")
    assert no_cpu["cpu_percent"] is None
    assert no_cpu["memory_percent"] == 60.0


def test_supabase_connector_real_discovery_metrics_and_advisors():
    conn = SupabaseConnector("sb-1", "Supabase", {"api_token": "sbp_test_token"})

    mock_projects_resp = MagicMock(status_code=200)
    mock_projects_resp.json.return_value = [
        {"id": "projref1", "name": "GRVA-AI", "region": "ap-south-1", "status": "ACTIVE_HEALTHY", "organization_id": "org-1"},
        {"id": "projref2", "name": "Staging-DB", "region": "us-east-1", "status": "INACTIVE", "organization_id": "org-1"},
    ]
    mock_keys_resp = MagicMock(status_code=200)
    mock_keys_resp.json.return_value = [
        {"name": "anon", "api_key": "pub_key"},
        {"name": "service_role", "api_key": "sb_secret_test_value"},
    ]
    mock_prom_resp = MagicMock(status_code=200, text=SAMPLE_PROM_TEXT)
    mock_sec_resp = MagicMock(status_code=200)
    mock_sec_resp.json.return_value = {"lints": [{"name": "rls_disabled", "title": "RLS Disabled", "level": "WARN"}]}
    mock_health_resp = MagicMock(status_code=200)
    mock_health_resp.json.return_value = [{"name": "db", "healthy": True, "status": "ACTIVE_HEALTHY"}]

    def _fake_get(url, headers=None, auth=None, **kwargs):
        if url.endswith("/v1/projects"):
            return mock_projects_resp
        if "/api-keys" in url:
            return mock_keys_resp
        if "/customer/v1/privileged/metrics" in url:
            assert auth == ("service_role", "sb_secret_test_value")
            return mock_prom_resp
        if "/advisors/security" in url:
            return mock_sec_resp
        if "/health" in url:
            return mock_health_resp
        return MagicMock(status_code=404)

    with patch("httpx.Client") as mock_cli_cls:
        mock_cli = MagicMock()
        mock_cli.get.side_effect = _fake_get
        mock_cli_cls.return_value.__enter__.return_value = mock_cli

        resources = conn.discover_resources()
        assert len(resources) == 2
        assert resources[0].resource_name == "GRVA-AI"
        assert resources[0].status == "running"
        assert resources[1].status == "stopped"

        now = datetime.now(timezone.utc)
        samples = conn.collect_metrics(resources[0], now - timedelta(minutes=15), now)
        assert len(samples) == 1
        assert samples[0].provider == "supabase"
        assert samples[0].source == "supabase_prometheus"
        assert samples[0].memory_usage_percent > 67.0
        assert samples[0].cpu_usage_percent is not None

        logs = conn.collect_logs(resources[0].resource_id, now - timedelta(hours=1), now)
        assert any("RLS Disabled" in e["event_name"] for e in logs)


def test_render_connector_metrics_normalization_and_events():
    conn = RenderConnector("rnd-1", "Render", {"api_key": "rnd_secret"})
    ts = "2026-12-08T06:00:00Z"

    def _fake_get(url, headers=None, params=None, **kwargs):
        r = MagicMock(status_code=200)
        if url.endswith("/metrics/cpu"):
            r.json.return_value = [{"labels": [], "unit": "cores", "values": [{"timestamp": ts, "value": 0.25}]}]
        elif url.endswith("/metrics/cpu-limit"):
            r.json.return_value = [{"labels": [], "unit": "cores", "values": [{"timestamp": ts, "value": 0.5}]}]
        elif url.endswith("/metrics/memory"):
            r.json.return_value = [{"labels": [], "unit": "mb", "values": [{"timestamp": ts, "value": 256.0}]}]
        elif url.endswith("/metrics/memory-limit"):
            r.json.return_value = [{"labels": [], "unit": "mb", "values": [{"timestamp": ts, "value": 512.0}]}]
        elif url.endswith("/metrics/bandwidth"):
            r.json.return_value = [{"labels": [], "unit": "mb", "values": [{"timestamp": ts, "value": 2.0}]}]
        elif "/events" in url:
            r.json.return_value = [{"event": {"type": "deploy_live", "timestamp": ts}}]
        else:
            r.status_code = 404
        return r

    with patch("httpx.Client") as mock_cli_cls:
        mock_cli = MagicMock()
        mock_cli.get.side_effect = _fake_get
        mock_cli_cls.return_value.__enter__.return_value = mock_cli

        res = DiscoveredResource(
            resource_id="srv-test123",
            resource_name="api-backend",
            provider="render",
            region="oregon",
            status="running",
        )
        now = datetime.now(timezone.utc)
        samples = conn.collect_metrics(res, now - timedelta(minutes=30), now)
        assert len(samples) == 1
        assert samples[0].cpu_usage_percent == 50.0  # 0.25 / 0.50 * 100
        assert samples[0].memory_usage_percent == 50.0  # 256 / 512 * 100
        assert samples[0].network_out_bytes == 2.0 * 1024.0 * 1024.0

        logs = conn.collect_logs("srv-test123", now - timedelta(hours=1), now)
        assert len(logs) == 1
        assert "deploy_live" in logs[0]["event_name"]


def test_cloudflare_and_kubernetes_metrics_collection():
    cf = CloudflareConnector("cf-1", "CF", {"api_token": "cf_tok", "account_id": "acc_1"})
    now = datetime.now(timezone.utc)
    cf_res = DiscoveredResource(
        resource_id="cf-worker-auth-edge",
        resource_name="auth-edge",
        provider="cloudflare",
        region="global_edge",
        status="running",
    )
    mock_gql_resp = MagicMock(status_code=200)
    mock_gql_resp.json.return_value = {
        "data": {
            "viewer": {
                "accounts": [{
                    "workersInvocationsAdaptive": [{
                        "sum": {"requests": 420, "errors": 0, "subrequests": 10},
                        "quantiles": {"cpuTimeP50": 5000.0},
                        "dimensions": {"datetime": "2026-12-08T06:10:00Z"},
                    }]
                }]
            }
        }
    }
    with patch("httpx.Client") as mock_cli_cls:
        mock_cli = MagicMock()
        mock_cli.post.return_value = mock_gql_resp
        mock_cli_cls.return_value.__enter__.return_value = mock_cli
        samples = cf.collect_metrics(cf_res, now - timedelta(minutes=30), now)
        assert len(samples) == 1
        assert samples[0].cpu_usage_percent == 10.0

    k8s = KubernetesConnector("k8s-1", "K8s", {"api_server_url": "https://127.0.0.1:6443"})
    node_res = DiscoveredResource(resource_id="k8s-node-worker1", resource_name="worker1", provider="kubernetes", region="k8s_cluster", status="running")
    m_resp = MagicMock(status_code=200)
    m_resp.json.return_value = {"usage": {"cpu": "500m", "memory": "1024Mi"}}
    n_resp = MagicMock(status_code=200)
    n_resp.json.return_value = {"status": {"allocatable": {"cpu": "2", "memory": "2048Mi"}}}
    with patch("httpx.Client") as mock_cli_cls:
        mock_cli = MagicMock()
        mock_cli.get.side_effect = [m_resp, n_resp]
        mock_cli_cls.return_value.__enter__.return_value = mock_cli
        k8s_samples = k8s.collect_metrics(node_res, now - timedelta(minutes=15), now)
        assert len(k8s_samples) == 1
        assert k8s_samples[0].cpu_usage_percent == 25.0
        assert k8s_samples[0].memory_usage_percent == 50.0


def test_monitoring_collect_security_costs_reports_settings_and_windows():
    headers = {"X-CloudSentinel-Token": settings.API_TOKEN}
    suffix = uuid.uuid4().hex[:6]
    conn_id = f"conn-tab-{suffix}"
    res_id = f"res-tab-{suffix}"
    now = datetime.now(timezone.utc)

    with SyncSessionLocal() as session:
        session.add(CloudConnection(
            id=conn_id, name=f"Supabase-Tab-{suffix}", provider="supabase",
            account_id="sb-1", credential_ref=f"tab://{suffix}", region="ap-south-1", status="connected"
        ))
        session.add(CloudResource(
            id=res_id, connection_id=conn_id, provider="supabase", resource_id=f"supabase-{suffix}",
            resource_name="TabTestDB", resource_type="managed_postgres", region="ap-south-1", status="running"
        ))
        zero_ts = now - timedelta(minutes=23)
        # Seed one 0.0% CPU point at unique minute bucket and one 3 hours old point to test 0.0% + window filtering
        session.add(InfrastructureMetric(
            resource_id=res_id, timestamp=zero_ts, cpu_usage_percent=0.0, memory_usage_percent=45.0, source="supabase_prometheus"
        ))
        session.add(InfrastructureMetric(
            resource_id=res_id, timestamp=now - timedelta(hours=3), cpu_usage_percent=12.0, memory_usage_percent=40.0, source="supabase_prometheus"
        ))
        session.add(SecurityEvent(
            provider="supabase", event_name="TabTestRLSWarning", severity="medium", actor="advisor", occurred_at=now
        ))
        session.commit()

    try:
        # 1. Overview preserves 0.0% CPU cleanly without converting to None
        ov = client.get("/api/v1/monitoring/overview", headers=headers)
        assert ov.status_code == 200
        series = ov.json()["telemetry_series"]
        assert any(pt["cpu"] == 0.0 for pt in series)

        # 2. Time window filter on metrics endpoint
        m_all = client.get(f"/api/v1/resources/{res_id}/metrics", headers=headers).json()
        assert len(m_all) == 2
        m_1h = client.get(f"/api/v1/resources/{res_id}/metrics?minutes=60", headers=headers).json()
        assert len(m_1h) == 1
        assert m_1h[0]["cpu_usage_percent"] == 0.0

        # 3. Security events endpoint + sync
        sec = client.get("/api/v1/monitoring/security/events", headers=headers)
        assert sec.status_code == 200
        assert any(e["event_name"] == "TabTestRLSWarning" for e in sec.json()["events"])

        # 4. Export reports (PDF, CSV, JSON, MD including security_events + download endpoint)
        for fmt in ("pdf", "csv", "json", "md"):
            exp = client.post("/api/v1/reports/export", json={"report_type": "security_events", "format": fmt}, headers=headers)
            assert exp.status_code == 200
            exp_data = exp.json()
            assert exp_data.get("file_path")
            assert exp_data.get("filename")
            dl = client.get(f"/api/v1/reports/download?filename={exp_data['filename']}", headers=headers)
            assert dl.status_code == 200
            assert len(dl.content) > 0

        # 6. Settings runtime update
        patch_resp = client.patch("/api/v1/settings", json={"settings": {"metrics_interval_seconds": "180"}}, headers=headers)
        assert patch_resp.status_code == 200
        assert settings.METRICS_INTERVAL_SECONDS == 180
    finally:
        with SyncSessionLocal() as session:
            session.query(InfrastructureMetric).filter_by(resource_id=res_id).delete()
            session.query(SecurityEvent).filter_by(event_name="TabTestRLSWarning").delete()
            session.query(CloudResource).filter_by(id=res_id).delete()
            session.query(CloudConnection).filter_by(id=conn_id).delete()
            session.commit()
