"""Unit tests for DockerConnector REST, Windows Named Pipe fallback, stats, and strict error handling."""

from __future__ import annotations

from datetime import datetime, timezone
from unittest.mock import patch

import httpx
import pytest

from app.cloud.docker.connector import DockerConnector
from app.metrics.normalizer import DiscoveredResource


def test_docker_validate_and_discover_http():
    conn = DockerConnector("c1", "Docker Engine", {"daemon_url": "http://127.0.0.1:2375"})

    sample_containers = [
        {
            "Id": "abc123def4567890",
            "Names": ["/web-api"],
            "Image": "nginx:1.27",
            "State": "running",
            "Ports": [{"PublicPort": 8080, "PrivatePort": 80}],
        },
        {
            "Id": "ff64b0379b1c0000",
            "Names": ["/batch-job"],
            "Image": "alpine:latest",
            "State": "exited",
            "Ports": [],
        },
    ]

    with patch.object(
        conn,
        "_docker_get_json",
        side_effect=[
            {"Version": "29.9.2", "Os": "linux", "Arch": "amd64"},
            sample_containers,
        ],
    ):
        val = conn.validate_credentials()
        assert val["valid"] is True
        assert val["docker_version"] == "29.9.2"

        resources = conn.discover_resources()
        assert len(resources) == 2
        assert resources[0].resource_id == "docker-abc123def456"
        assert resources[0].resource_name == "web-api"
        assert resources[0].status == "running"
        assert resources[1].resource_name == "batch-job"
        assert resources[1].status == "stopped"


def test_docker_discover_raises_on_unreachable_daemon():
    conn = DockerConnector("c1", "Docker Engine", {"daemon_url": "http://127.0.0.1:2375"})
    with patch("app.cloud.docker.connector.httpx.Client") as mock_client, patch.object(
        DockerConnector, "_npipe_get_json", side_effect=FileNotFoundError("Pipe not found")
    ):
        mock_client.return_value.__enter__.return_value.get.side_effect = httpx.ConnectError("Connection refused")
        with pytest.raises((httpx.ConnectError, ConnectionError)) as exc_info:
            conn.discover_resources()
        assert "Docker Desktop" in str(exc_info.value) or "Connection refused" in str(exc_info.value)


def test_docker_windows_npipe_falls_back_to_desktop_linux_pipe():
    conn = DockerConnector("c1", "Docker Engine", {"daemon_url": "http://127.0.0.1:2375"})
    calls = []

    def fake_npipe(pipe_path: str, endpoint: str):
        calls.append(pipe_path)
        if pipe_path.endswith("docker_engine"):
            raise FileNotFoundError(pipe_path)
        return 200, {"Version": "29.9.2", "Os": "linux", "Arch": "amd64"}

    with patch("app.cloud.docker.connector.os.name", "nt"), patch(
        "app.cloud.docker.connector.httpx.Client"
    ) as mock_client, patch.object(DockerConnector, "_npipe_get_json", side_effect=fake_npipe):
        mock_client.return_value.__enter__.return_value.get.side_effect = httpx.ConnectError("Connection refused")
        val = conn.validate_credentials()
        assert val["valid"] is True
        assert val["docker_version"] == "29.9.2"
        assert calls == [r"\\.\pipe\docker_engine", r"\\.\pipe\dockerDesktopLinuxEngine"]


def test_docker_collect_metrics_cpu_memory_and_network():
    conn = DockerConnector("c1", "Docker Engine", {"daemon_url": "http://127.0.0.1:2375"})
    running_res = DiscoveredResource(
        resource_id="docker-abc123def456",
        resource_name="web-api",
        provider="docker",
        resource_type="container",
        region="local_host",
        status="running",
    )
    stopped_res = DiscoveredResource(
        resource_id="docker-ff64b0379b1c",
        resource_name="batch-job",
        provider="docker",
        resource_type="container",
        region="local_host",
        status="stopped",
    )

    stats_payload = {
        "cpu_stats": {
            "cpu_usage": {"total_usage": 250000000, "percpu_usage": [125000000, 125000000]},
            "system_cpu_usage": 10000000000,
            "online_cpus": 2,
        },
        "precpu_stats": {
            "cpu_usage": {"total_usage": 200000000},
            "system_cpu_usage": 9000000000,
        },
        "memory_stats": {
            "usage": 524288000,
            "limit": 1073741824,
            "stats": {"inactive_file": 24288000},
        },
        "networks": {
            "eth0": {"rx_bytes": 1048576, "tx_bytes": 524288},
        },
    }

    now = datetime.now(timezone.utc)
    with patch.object(conn, "_docker_get_json", return_value=stats_payload):
        samples = conn.collect_metrics(running_res, now, now)
        assert len(samples) == 1
        assert samples[0].cpu_usage_percent == 10.0
        assert samples[0].memory_usage_percent == 46.57
        assert samples[0].network_in_bytes == 1048576.0
        assert samples[0].network_out_bytes == 524288.0

        # Stopped containers should not emit fabricated zero metrics
        stopped_samples = conn.collect_metrics(stopped_res, now, now)
        assert stopped_samples == []
