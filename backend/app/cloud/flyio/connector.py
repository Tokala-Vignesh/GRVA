import logging
from typing import Dict, Any, List, Optional
from datetime import datetime, timezone
import httpx
from app.cloud.base import BaseCloudConnector
from app.metrics.normalizer import DiscoveredResource, UnifiedMetricSample

logger = logging.getLogger("cloudsentinel.cloud.flyio")

class FlyioConnector(BaseCloudConnector):
    """
    Fly.io MicroVM Connector.
    Interacts with Fly.io Machines REST API for distributed global Firecracker microVMs.
    """

    def __init__(self, connection_id: str, connection_name: str, credentials: Dict[str, Any]):
        super().__init__(connection_id, connection_name, credentials)
        self.api_token = self.credentials.get("api_token", "")
        self.base_url = "https://api.machines.dev/v1"

    def _get_headers(self) -> Dict[str, str]:
        return {
            "Authorization": f"Bearer {self.api_token}",
            "Content-Type": "application/json",
            "User-Agent": "CloudSentinel-Agent/1.0",
        }

    def validate_credentials(self) -> Dict[str, Any]:
        """
        Validate Fly.io API Token by listing registered apps.
        """
        if not self.api_token:
            raise ValueError("Fly.io API Token is required.")

        try:
            with httpx.Client(timeout=8.0) as client:
                resp = client.get(f"{self.base_url}/apps", headers=self._get_headers())
                if resp.status_code == 200:
                    data = resp.json()
                    total_apps = data.get("total_apps", len(data.get("apps", [])))
                    logger.info(f"Fly.io token verified successfully ({total_apps} apps found)")
                    return {
                        "valid": True,
                        "account_id": f"fly-{self.api_token[:8]}",
                        "total_apps": total_apps,
                        "status": "connected",
                    }
                elif resp.status_code == 401 or resp.status_code == 403:
                    raise ValueError("Fly.io authentication failed: Invalid or expired API Token (401/403).")
                else:
                    raise ValueError(f"Fly.io Machines API returned error {resp.status_code}: {resp.text}")
        except Exception as e:
            logger.error(f"Fly.io validation error: {e}")
            raise ValueError(f"Fly.io validation failed: {str(e)}")

    def discover_resources(self) -> List[DiscoveredResource]:
        """
        Discover Fly.io applications and machines.
        """
        resources: List[DiscoveredResource] = []
        with httpx.Client(timeout=10.0) as client:
            resp = client.get(f"{self.base_url}/apps", headers=self._get_headers())
            if resp.status_code in (401, 403):
                raise RuntimeError(f"Fly.io authentication failed ({resp.status_code}).")
            if resp.status_code != 200:
                raise RuntimeError(f"Fly.io /apps error {resp.status_code}: {resp.text[:300]}")

            apps = resp.json().get("apps", []) or []
            for a in apps:
                app_name = a.get("name", "fly-app")
                app_id = a.get("id", app_name)
                st = a.get("status", "running")
                org = (a.get("organization") or {}).get("slug", "personal")

                resources.append(
                    DiscoveredResource(
                        resource_id=f"fly-{app_id}",
                        resource_name=app_name,
                        provider="flyio",
                        resource_type="firecracker_microvm",
                        region="global_anycast",
                        status="running" if st in ("running", "deployed") else "stopped",
                        ip_address=f"{app_name}.fly.dev",
                        instance_type="microvm",
                        tags={"organization": org},
                        raw_metadata=a,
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
        """
        Query Fly.io Prometheus API for machine CPU/memory metrics.
        """
        if not self.api_token:
            return []
        org_slug = (resource.tags or {}).get("organization") or "personal"
        app_name = resource.resource_name
        start_utc = start_time.astimezone(timezone.utc) if start_time.tzinfo else start_time.replace(tzinfo=timezone.utc)
        end_utc = end_time.astimezone(timezone.utc) if end_time.tzinfo else end_time.replace(tzinfo=timezone.utc)

        prom_url = f"https://api.fly.io/prometheus/{org_slug}/api/v1/query_range"
        time_map: Dict[float, Dict[str, float]] = {}
        try:
            with httpx.Client(timeout=10.0) as client:
                queries = {
                    "cpu": f'100 - (avg by (app) (rate(fly_instance_cpu{app="{app_name}",mode="idle"}[5m])) * 100)',
                    "mem": f'(1 - (avg by (app) (fly_instance_memory_mem_available{app="{app_name}"}) / avg by (app) (fly_instance_memory_mem_total{app="{app_name}"}))) * 100',
                }
                for key, promql in queries.items():
                    resp = client.get(
                        prom_url,
                        params={
                            "query": promql,
                            "start": start_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
                            "end": end_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
                            "step": f"{max(30, period_seconds)}s",
                        },
                        headers=self._get_headers(),
                    )
                    if resp.status_code == 200:
                        results = ((resp.json().get("data") or {}).get("result")) or []
                        if results:
                            for ts_val, str_val in results[0].get("values", []):
                                try:
                                    time_map.setdefault(float(ts_val), {})[key] = float(str_val)
                                except (TypeError, ValueError):
                                    continue
        except Exception as e:
            logger.debug(f"Fly.io Prometheus query skipped for {app_name}: {e}")
            return []

        return [
            UnifiedMetricSample(
                provider="flyio",
                resource_id=resource.resource_id,
                resource_name=resource.resource_name,
                resource_type=resource.resource_type,
                region=resource.region,
                status=resource.status,
                cpu_usage_percent=vals.get("cpu"),
                memory_usage_percent=vals.get("mem"),
                event_timestamp=datetime.fromtimestamp(ts, tz=timezone.utc),
                source="fly_prometheus",
                freshness="live",
                raw_metric_names=list(vals.keys()),
            )
            for ts, vals in sorted(time_map.items())
        ]

    def collect_logs(
        self,
        resource_id: str,
        start_time: datetime,
        end_time: datetime,
        limit: int = 100,
    ) -> List[Dict[str, Any]]:
        return []

    def collect_costs(self, start_date: str, end_date: str) -> List[Dict[str, Any]]:
        return []
