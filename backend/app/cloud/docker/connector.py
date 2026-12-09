import json
import logging
import os
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

import httpx

from app.cloud.base import BaseCloudConnector
from app.metrics.normalizer import DiscoveredResource, UnifiedMetricSample

logger = logging.getLogger("cloudsentinel.cloud.docker")

_WINDOWS_DEFAULT_NPIPE = r"\\.\pipe\docker_engine"
_WINDOWS_DOCKER_PIPES = (
    _WINDOWS_DEFAULT_NPIPE,
    r"\\.\pipe\dockerDesktopLinuxEngine",
)


class DockerConnector(BaseCloudConnector):
    """
    Docker Container Engine Connector.
    Interacts with Docker daemon REST API over HTTP(S), Unix socket, or
    Windows Named Pipe (`\\\\.\\pipe\\docker_engine`).
    """

    def __init__(self, connection_id: str, connection_name: str, credentials: Dict[str, Any]):
        super().__init__(connection_id, connection_name, credentials)
        raw_url = (self.credentials.get("daemon_url") or "http://127.0.0.1:2375").strip()
        self.raw_url = raw_url
        if raw_url.startswith(("http://", "https://", "npipe://", "unix://", "\\\\.\\")):
            self.daemon_url = raw_url.rstrip("/")
        else:
            self.daemon_url = f"http://{raw_url}".rstrip("/")
        self.tls_verify = bool(self.credentials.get("tls_verify", False))

    def _can_use_windows_npipe_fallback(self) -> bool:
        if os.name != "nt":
            return False
        low = self.daemon_url.lower()
        return (
            low.startswith("npipe://")
            or low.startswith("\\\\.\\pipe\\")
            or low in ("http://127.0.0.1:2375", "http://localhost:2375")
        )

    def _npipe_candidates(self) -> List[str]:
        low = self.daemon_url
        if low.lower().startswith("npipe://"):
            cleaned = low[len("npipe://") :].replace("/", "\\")
            if not cleaned.startswith("\\\\.\\"):
                cleaned = "\\\\.\\" + cleaned.lstrip("\\.")
            return [cleaned]
        if low.startswith("\\\\.\\"):
            return [low]
        return list(_WINDOWS_DOCKER_PIPES)

    @staticmethod
    def _npipe_request_json(method: str, pipe_path: str, endpoint: str) -> Tuple[int, Any]:
        """Execute a fast HTTP/1.0 GET or POST request directly over a Windows Named Pipe."""
        with open(pipe_path, "r+b", buffering=0) as pipe:
            content_header = "Content-Length: 0\r\n" if method.upper() == "POST" else ""
            req = (
                f"{method.upper()} {endpoint} HTTP/1.0\r\nHost: localhost\r\n{content_header}Connection: close\r\n\r\n"
            ).encode("ascii")
            pipe.write(req)
            chunks: List[bytes] = []
            while True:
                buf = pipe.read(65536)
                if not buf:
                    break
                chunks.append(buf)
        raw = b"".join(chunks)
        header_bytes, _, body_bytes = raw.partition(b"\r\n\r\n")
        if not header_bytes:
            raise ConnectionError("Empty HTTP response from Docker Named Pipe")
        status_line = header_bytes.split(b"\r\n", 1)[0].decode("latin-1", errors="ignore")
        parts = status_line.split()
        status_code = int(parts[1]) if len(parts) >= 2 and parts[1].isdigit() else 500
        body_text = body_bytes.decode("utf-8", errors="ignore").strip()
        if not body_text:
            return status_code, {}
        return status_code, json.loads(body_text)

    @staticmethod
    def _npipe_get_json(pipe_path: str, endpoint: str) -> Tuple[int, Any]:
        return DockerConnector._npipe_request_json("GET", pipe_path, endpoint)

    def _docker_request_json(self, method: str, endpoint: str, timeout: float = 5.0) -> Any:
        """Query or command Docker Engine API via TCP/HTTP, Unix socket, or Windows Named Pipe fallback."""
        method_upper = method.upper()
        low = self.daemon_url.lower()
        if low.startswith("npipe://") or low.startswith("\\\\.\\pipe\\"):
            last_err: Optional[Exception] = None
            for pipe_path in self._npipe_candidates():
                try:
                    if method_upper == "GET":
                        status_code, payload = self._npipe_get_json(pipe_path, endpoint)
                    else:
                        status_code, payload = self._npipe_request_json(method_upper, pipe_path, endpoint)
                    if status_code >= 400:
                        raise ValueError(f"Docker daemon returned HTTP {status_code}: {payload}")
                    return payload
                except OSError as exc:
                    last_err = exc
            raise ConnectionError(f"Docker Named Pipe unreachable: {last_err}")

        if low.startswith("unix://"):
            sock_path = self.daemon_url[len("unix://") :]
            transport = httpx.HTTPTransport(uds=sock_path)
            with httpx.Client(transport=transport, timeout=timeout, trust_env=False) as client:
                resp = (
                    client.get(f"http://localhost{endpoint}")
                    if method_upper == "GET"
                    else client.request(method_upper, f"http://localhost{endpoint}")
                )
                if resp.status_code >= 400:
                    raise ValueError(f"Docker daemon returned HTTP {resp.status_code}")
                return resp.json() if resp.content else {}

        # Primary HTTP/HTTPS attempt (bypass proxy env vars for loopback/local hosts)
        try:
            with httpx.Client(timeout=timeout, verify=self.tls_verify, trust_env=False) as client:
                resp = (
                    client.get(f"{self.daemon_url}{endpoint}")
                    if method_upper == "GET"
                    else client.request(method_upper, f"{self.daemon_url}{endpoint}")
                )
                if resp.status_code >= 400:
                    raise ValueError(f"Docker daemon returned HTTP {resp.status_code}")
                return resp.json() if resp.content else {}
        except (httpx.ConnectError, httpx.ConnectTimeout, OSError) as tcp_err:
            if self._can_use_windows_npipe_fallback():
                pipe_errors: List[str] = []
                for pipe_path in self._npipe_candidates():
                    try:
                        if method_upper == "GET":
                            status_code, payload = self._npipe_get_json(pipe_path, endpoint)
                        else:
                            status_code, payload = self._npipe_request_json(method_upper, pipe_path, endpoint)
                        if status_code >= 400:
                            raise ValueError(f"Docker Named Pipe returned HTTP {status_code}: {payload}")
                        return payload
                    except Exception as pipe_err:
                        pipe_errors.append(f"{pipe_path}: {pipe_err}")
                raise ConnectionError(
                    f"Docker Desktop is not running or TCP ({self.daemon_url}) is disabled. "
                    f"Start Docker Desktop on Windows and retry. Details: {' | '.join(pipe_errors)}"
                ) from tcp_err
            raise

    def _docker_get_json(self, endpoint: str, timeout: float = 5.0) -> Any:
        return self._docker_request_json("GET", endpoint, timeout=timeout)

    def inspect_container(self, container_id: str) -> Dict[str, Any]:
        cid = str(container_id or "").replace("docker-", "").strip()
        if not cid:
            raise ValueError("Invalid container identifier")
        data = self._docker_get_json(f"/containers/{cid}/json", timeout=5.0)
        if not isinstance(data, dict):
            return {"container_id": cid, "status": "unknown", "running": False}
        state = data.get("State") or {}
        return {
            "container_id": cid,
            "name": str(data.get("Name") or cid).lstrip("/"),
            "status": str(state.get("Status") or "unknown").lower(),
            "running": bool(state.get("Running", False)),
            "exit_code": int(state.get("ExitCode") or 0),
            "oom_killed": bool(state.get("OOMKilled", False)),
            "pid": int(state.get("Pid") or 0),
        }

    def restart_container(self, container_id: str) -> Dict[str, Any]:
        """Restart or start a real Docker container via Docker Engine API."""
        cid = str(container_id or "").replace("docker-", "").strip()
        if not cid:
            raise ValueError("Invalid container identifier")
        self._docker_request_json("POST", f"/containers/{cid}/restart?t=2", timeout=15.0)
        return self.inspect_container(cid)

    def validate_credentials(self) -> Dict[str, Any]:
        """Validate Docker daemon connectivity via /version."""
        try:
            data = self._docker_get_json("/version", timeout=4.0)
            version = data.get("Version", "unknown")
            os_type = data.get("Os", "unknown")
            arch = data.get("Arch", "unknown")
            logger.info(f"Docker Engine verified: Version {version} ({os_type}/{arch})")
            return {
                "valid": True,
                "account_id": f"docker-{version}",
                "docker_version": version,
                "os": os_type,
                "arch": arch,
                "status": "connected",
            }
        except Exception as e:
            logger.warning(f"Docker daemon connection failed at {self.daemon_url}: {e}")
            raise ValueError(
                f"Could not connect to Docker Engine at '{self.daemon_url}': {str(e)}. "
                "Ensure Docker Desktop / daemon is running (or Named Pipe \\\\.\\pipe\\docker_engine is active)."
            )

    def discover_resources(self) -> List[DiscoveredResource]:
        """Discover Docker containers via /containers/json?all=1. Raises on unreachable daemon."""
        containers = self._docker_get_json("/containers/json?all=1", timeout=6.0)
        if not isinstance(containers, list):
            raise ValueError(f"Unexpected Docker /containers/json response format: {type(containers).__name__}")

        resources: List[DiscoveredResource] = []
        for c in containers:
            c_id = str(c.get("Id", ""))[:12]
            if not c_id:
                continue
            names = c.get("Names") or ["/container"]
            c_name = str(names[0]).lstrip("/") if names else c_id
            image = str(c.get("Image") or "docker-image")
            state = str(c.get("State") or "unknown").lower()
            if state == "running":
                status_str = "running"
            elif state in ("paused", "restarting"):
                status_str = "warning"
            elif state == "dead":
                status_str = "critical"
            else:
                status_str = "stopped"

            ports = [
                f"{p.get('PublicPort', '')}->{p.get('PrivatePort')}"
                for p in (c.get("Ports") or [])
                if p.get("PrivatePort")
            ]
            port_str = ", ".join(ports[:3])

            resources.append(
                DiscoveredResource(
                    resource_id=f"docker-{c_id}",
                    resource_name=c_name,
                    provider="docker",
                    resource_type="container",
                    region="local_host",
                    zone="docker_engine",
                    status=status_str,
                    ip_address="127.0.0.1" if ports else None,
                    instance_type=image,
                    tags={"image": image, "ports": port_str, "docker_state": state},
                    raw_metadata=c,
                )
            )
        return resources

    def collect_metrics(
        self,
        resource: DiscoveredResource,
        start_time: datetime,
        end_time: datetime,
        period_seconds: int = 300,
    ) -> List[UnifiedMetricSample]:
        """Collect real-time CPU, Memory & Network I/O usage via /containers/{id}/stats?stream=false."""
        samples: List[UnifiedMetricSample] = []
        if (resource.status or "").lower() not in ("running", "warning", "degraded"):
            return samples

        try:
            container_id = resource.resource_id.replace("docker-", "")
            stats = self._docker_get_json(f"/containers/{container_id}/stats?stream=false", timeout=5.0)
            if not isinstance(stats, dict):
                return samples

            cpu_stats = stats.get("cpu_stats") or {}
            precpu_stats = stats.get("precpu_stats") or {}
            cpu_delta = (cpu_stats.get("cpu_usage") or {}).get("total_usage", 0) - (
                precpu_stats.get("cpu_usage") or {}
            ).get("total_usage", 0)
            system_delta = cpu_stats.get("system_cpu_usage", 0) - precpu_stats.get("system_cpu_usage", 0)
            percpu = (cpu_stats.get("cpu_usage") or {}).get("percpu_usage") or []
            online_cpus = cpu_stats.get("online_cpus") or len(percpu) or 1

            cpu_percent: Optional[float] = None
            if system_delta > 0 and cpu_delta >= 0:
                cpu_percent = round((cpu_delta / system_delta) * online_cpus * 100.0, 2)

            mem_stats = stats.get("memory_stats") or {}
            raw_usage = mem_stats.get("usage")
            limit = mem_stats.get("limit") or 0
            mem_percent: Optional[float] = None
            if raw_usage is not None and limit > 0:
                mem_sub = mem_stats.get("stats") or {}
                cache_bytes = mem_sub.get("inactive_file") or mem_sub.get("cache") or 0
                effective_usage = max(0, raw_usage - cache_bytes) if raw_usage >= cache_bytes else raw_usage
                mem_percent = round((effective_usage / limit) * 100.0, 2)

            networks = stats.get("networks") or {}
            net_rx = sum(float(v.get("rx_bytes", 0)) for v in networks.values() if isinstance(v, dict)) if networks else None
            net_tx = sum(float(v.get("tx_bytes", 0)) for v in networks.values() if isinstance(v, dict)) if networks else None

            if cpu_percent is None and mem_percent is None and net_rx is None:
                return samples

            samples.append(
                UnifiedMetricSample(
                    provider="docker",
                    resource_id=resource.resource_id,
                    resource_name=resource.resource_name,
                    region=resource.region,
                    status=resource.status,
                    cpu_usage_percent=cpu_percent,
                    memory_usage_percent=mem_percent,
                    network_in_bytes=round(net_rx, 2) if net_rx is not None else None,
                    network_out_bytes=round(net_tx, 2) if net_tx is not None else None,
                    event_timestamp=datetime.now(timezone.utc),
                    source="docker_engine_stats",
                )
            )
        except Exception as e:
            logger.debug(f"Docker metric scrape debug for {resource.resource_name}: {e}")

        return samples

    def collect_logs(
        self,
        resource_id: str,
        start_time: datetime,
        end_time: datetime,
        limit: int = 100,
    ) -> List[Dict[str, Any]]:
        """Inspect containers for real OOM/exit/restart anomalies via Docker REST API."""
        events: List[Dict[str, Any]] = []
        try:
            containers = self._docker_get_json("/containers/json?all=1", timeout=5.0)
            if not isinstance(containers, list):
                return events
            for c in containers[:20]:
                cid = str(c.get("Id", ""))[:12]
                if not cid:
                    continue
                inspect = self._docker_get_json(f"/containers/{cid}/json", timeout=4.0)
                if not isinstance(inspect, dict):
                    continue
                name = str(inspect.get("Name") or cid).lstrip("/")
                state = inspect.get("State") or {}
                oom = bool(state.get("OOMKilled", False))
                exit_code = int(state.get("ExitCode") or 0)
                restart_count = int(inspect.get("RestartCount") or 0)
                if oom or exit_code != 0 or restart_count > 0:
                    sev = "critical" if oom else ("high" if exit_code != 0 else "medium")
                    events.append(
                        {
                            "event_name": "ContainerOOMKilled" if oom else (f"ContainerExitedCode{exit_code}" if exit_code != 0 else "ContainerRestarted"),
                            "severity": sev,
                            "risk_score": 8.5 if oom else (6.0 if exit_code != 0 else 4.0),
                            "resource_arn": f"docker-{cid}",
                            "actor": "docker_engine",
                            "occurred_at": datetime.now(timezone.utc),
                            "details": {
                                "container": name,
                                "state": state.get("Status"),
                                "exit_code": exit_code,
                                "oom_killed": oom,
                                "restart_count": restart_count,
                                "error": state.get("Error") or None,
                            },
                        }
                    )
        except Exception as e:
            logger.debug(f"Docker inspect log collection skipped: {e}")
        return events[:limit]

    def collect_costs(self, start_date: str, end_date: str) -> List[Dict[str, Any]]:
        return []
