import logging
from typing import Dict, Any, List, Optional
from datetime import datetime, timezone
import httpx
from app.cloud.base import BaseCloudConnector
from app.metrics.normalizer import DiscoveredResource, UnifiedMetricSample
from app.metrics.prometheus_parser import parse_prometheus_node_metrics

logger = logging.getLogger("cloudsentinel.cloud.supabase")


class SupabaseConnector(BaseCloudConnector):
    """
    Supabase Cloud Database Connector.
    Interacts with Supabase Management API v1 and privileged Prometheus node_exporter metrics
    for PostgreSQL CPU, memory, disk, network telemetry, service health, and security lints.
    """

    def __init__(self, connection_id: str, connection_name: str, credentials: Dict[str, Any]):
        super().__init__(connection_id, connection_name, credentials)
        self.api_token = (self.credentials.get("api_token") or "").strip()
        self.base_url = "https://api.supabase.com/v1"
        self._secret_key_cache: Dict[str, str] = {}

    def _get_headers(self) -> Dict[str, str]:
        return {
            "Authorization": f"Bearer {self.api_token}",
            "Content-Type": "application/json",
            "User-Agent": "CloudSentinel-Agent/1.0",
        }

    def validate_credentials(self) -> Dict[str, Any]:
        """
        Validate Supabase Personal Access Token by listing projects.
        """
        if not self.api_token:
            raise ValueError("Supabase Personal Access Token is required.")

        try:
            with httpx.Client(timeout=10.0) as client:
                resp = client.get(f"{self.base_url}/projects", headers=self._get_headers())
                if resp.status_code == 200:
                    projects = resp.json()
                    logger.info(f"Supabase connection validated successfully ({len(projects)} projects)")
                    return {
                        "valid": True,
                        "account_id": f"supabase-{self.api_token[:8]}",
                        "total_projects": len(projects),
                        "status": "connected",
                    }
                elif resp.status_code in (401, 403):
                    raise ValueError(f"Supabase authentication failed ({resp.status_code}): Invalid or insufficient Access Token.")
                else:
                    raise ValueError(f"Supabase API returned error {resp.status_code}: {resp.text}")
        except ValueError:
            raise
        except Exception as e:
            logger.error(f"Supabase validation error: {e}")
            raise ValueError(f"Supabase validation failed: {str(e)}")

    def discover_resources(self) -> List[DiscoveredResource]:
        """
        Discover Supabase PostgreSQL database instances.
        Raises explicit errors on authentication failures so UI surfaces issues accurately.
        """
        if not self.api_token:
            raise ValueError("Supabase Personal Access Token is missing.")

        resources: List[DiscoveredResource] = []
        with httpx.Client(timeout=12.0) as client:
            resp = client.get(f"{self.base_url}/projects", headers=self._get_headers())
            if resp.status_code in (401, 403):
                raise RuntimeError(f"Supabase authentication failed ({resp.status_code}): Invalid Access Token.")
            if resp.status_code != 200:
                raise RuntimeError(f"Supabase /projects error {resp.status_code}: {resp.text[:300]}")

            projects = resp.json() or []
            for p in projects:
                ref = p.get("id", "db")
                name = p.get("name", "supabase-db")
                region = p.get("region", "us-east-1")
                raw_status = (p.get("status") or "ACTIVE_HEALTHY").upper()

                if raw_status == "ACTIVE_HEALTHY":
                    status_str = "running"
                elif raw_status in ("ACTIVE_UNHEALTHY", "COMING_UP", "RESTORING", "UPGRADING", "RESIZING"):
                    status_str = "warning"
                else:
                    status_str = "stopped"

                db_host = f"db.{ref}.supabase.co"
                resources.append(
                    DiscoveredResource(
                        resource_id=f"supabase-{ref}",
                        resource_name=name,
                        provider="supabase",
                        resource_type="managed_postgres",
                        region=region,
                        status=status_str,
                        ip_address=db_host,
                        instance_type="postgres_instance",
                        tags={
                            "organization_id": p.get("organization_id", ""),
                            "raw_status": raw_status,
                        },
                        raw_metadata=p,
                    )
                )

        return resources

    def _resolve_project_secret_key(self, client: httpx.Client, project_ref: str) -> Optional[str]:
        if project_ref in self._secret_key_cache:
            return self._secret_key_cache[project_ref]

        resp = client.get(
            f"{self.base_url}/projects/{project_ref}/api-keys?reveal=true",
            headers=self._get_headers(),
        )
        if resp.status_code != 200:
            logger.debug(f"Supabase api-keys lookup returned {resp.status_code} for {project_ref}")
            return None

        keys = resp.json() or []
        chosen = None
        for entry in keys:
            api_key = entry.get("api_key")
            if not api_key:
                continue
            if entry.get("name") == "service_role" or str(api_key).startswith("sb_secret_"):
                chosen = api_key
                if entry.get("name") == "service_role":
                    break

        if chosen:
            self._secret_key_cache[project_ref] = chosen
        return chosen

    def collect_metrics(
        self,
        resource: DiscoveredResource,
        start_time: datetime,
        end_time: datetime,
        period_seconds: int = 300,
    ) -> List[UnifiedMetricSample]:
        """
        Scrape real PostgreSQL node metrics from Supabase's privileged Prometheus endpoint
        (`https://<ref>.supabase.co/customer/v1/privileged/metrics`) using Basic Auth (`service_role:<secret>`).
        """
        project_ref = resource.resource_id
        if project_ref.startswith("supabase-"):
            project_ref = project_ref[len("supabase-"):]

        samples: List[UnifiedMetricSample] = []
        try:
            with httpx.Client(timeout=12.0) as client:
                secret_key = self._resolve_project_secret_key(client, project_ref)
                if not secret_key:
                    return []

                prom_url = f"https://{project_ref}.supabase.co/customer/v1/privileged/metrics"
                prom_resp = client.get(prom_url, auth=("service_role", secret_key))
                if prom_resp.status_code != 200 or not prom_resp.text.strip():
                    logger.debug(
                        f"Supabase Prometheus endpoint returned {prom_resp.status_code} for {project_ref}"
                    )
                    return []

                parsed = parse_prometheus_node_metrics(
                    prom_resp.text,
                    cache_key=f"supabase:{project_ref}",
                )
                if (
                    parsed["cpu_percent"] is None
                    and parsed["memory_percent"] is None
                    and parsed["disk_percent"] is None
                ):
                    return []

                samples.append(
                    UnifiedMetricSample(
                        provider="supabase",
                        resource_id=resource.resource_id,
                        resource_name=resource.resource_name,
                        resource_type=resource.resource_type,
                        region=resource.region,
                        status=resource.status,
                        cpu_usage_percent=parsed["cpu_percent"],
                        memory_usage_percent=parsed["memory_percent"],
                        disk_usage_percent=parsed["disk_percent"],
                        network_in_bytes=parsed["network_rx_bytes"],
                        network_out_bytes=parsed["network_tx_bytes"],
                        disk_read_bytes=parsed["disk_read_bytes"],
                        disk_write_bytes=parsed["disk_write_bytes"],
                        event_timestamp=datetime.now(timezone.utc),
                        source="supabase_prometheus",
                        freshness="live",
                        raw_metric_names=[k for k, v in parsed.items() if v is not None],
                    )
                )
        except Exception as e:
            logger.warning(f"Supabase metric scrape failed for {resource.resource_name}: {e}")

        return samples

    def collect_logs(
        self,
        resource_id: str,
        start_time: datetime,
        end_time: datetime,
        limit: int = 100,
    ) -> List[Dict[str, Any]]:
        """
        Query Supabase Security Advisors and service health status for audit tracking.
        """
        project_ref = resource_id[len("supabase-"):] if resource_id.startswith("supabase-") else resource_id
        events: List[Dict[str, Any]] = []
        now_iso = datetime.now(timezone.utc).isoformat()
        try:
            with httpx.Client(timeout=10.0) as client:
                sec_resp = client.get(
                    f"{self.base_url}/projects/{project_ref}/advisors/security",
                    headers=self._get_headers(),
                )
                if sec_resp.status_code == 200:
                    lints = (sec_resp.json() or {}).get("lints", [])
                    for lint in lints[:limit]:
                        level = str(lint.get("level") or "INFO").lower()
                        sev = "high" if level in ("error", "critical") else ("medium" if level == "warn" else "low")
                        events.append(
                            {
                                "provider": "supabase",
                                "event_name": f"Supabase Advisor: {lint.get('title') or lint.get('name', 'Security Lint')}",
                                "severity": sev,
                                "actor": "supabase-advisor",
                                "resource_arn": resource_id,
                                "source_ip": f"db.{project_ref}.supabase.co",
                                "timestamp": now_iso,
                                "details": lint,
                            }
                        )

                health_resp = client.get(
                    f"{self.base_url}/projects/{project_ref}/health?services=db,auth,rest,realtime,storage",
                    headers=self._get_headers(),
                )
                if health_resp.status_code == 200:
                    for svc in health_resp.json() or []:
                        if not svc.get("healthy", True):
                            events.append(
                                {
                                    "provider": "supabase",
                                    "event_name": f"Supabase Unhealthy Service: {svc.get('name', 'service')} ({svc.get('status')})",
                                    "severity": "high",
                                    "actor": "supabase-health-check",
                                    "resource_arn": resource_id,
                                    "source_ip": f"db.{project_ref}.supabase.co",
                                    "timestamp": now_iso,
                                    "details": svc,
                                }
                            )
        except Exception as e:
            logger.debug(f"Supabase logs/advisors check failed for {project_ref}: {e}")

        return events[:limit]

    def collect_costs(self, start_date: str, end_date: str) -> List[Dict[str, Any]]:
        return []
