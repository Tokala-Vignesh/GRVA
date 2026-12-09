import logging
from typing import Dict, Any, List, Optional
from datetime import datetime, timezone
import httpx
from app.cloud.base import BaseCloudConnector
from app.metrics.normalizer import DiscoveredResource, UnifiedMetricSample

logger = logging.getLogger("cloudsentinel.cloud.cloudflare")

class CloudflareConnector(BaseCloudConnector):
    """
    Cloudflare Edge & Serverless Connector.
    Interacts with Cloudflare API v4 for Workers and Pages projects.
    """

    def __init__(self, connection_id: str, connection_name: str, credentials: Dict[str, Any]):
        super().__init__(connection_id, connection_name, credentials)
        self.api_token = self.credentials.get("api_token", "")
        self.account_id = self.credentials.get("account_id", "")
        self.base_url = "https://api.cloudflare.com/client/v4"

    def _get_headers(self) -> Dict[str, str]:
        return {
            "Authorization": f"Bearer {self.api_token}",
            "Content-Type": "application/json",
            "User-Agent": "CloudSentinel-Agent/1.0",
        }

    def validate_credentials(self) -> Dict[str, Any]:
        """
        Validate Cloudflare API Token and Account ID.
        """
        if not self.api_token:
            raise ValueError("Cloudflare API Token is required.")
        if not self.account_id:
            raise ValueError("Cloudflare Account ID is required.")

        try:
            with httpx.Client(timeout=8.0) as client:
                resp = client.get(f"{self.base_url}/accounts/{self.account_id}", headers=self._get_headers())
                if resp.status_code == 200:
                    data = resp.json().get("result", {})
                    account_name = data.get("name", "Cloudflare Account")
                    logger.info(f"Cloudflare account verified: {account_name} ({self.account_id})")
                    return {
                        "valid": True,
                        "account_id": self.account_id,
                        "account_name": account_name,
                        "status": "connected",
                    }
                elif resp.status_code == 401 or resp.status_code == 403:
                    raise ValueError(f"Cloudflare authentication failed (status {resp.status_code}): Invalid token or insufficient permissions.")
                else:
                    raise ValueError(f"Cloudflare API error {resp.status_code}: {resp.text}")
        except Exception as e:
            logger.error(f"Cloudflare validation error: {e}")
            raise ValueError(f"Cloudflare validation failed: {str(e)}")

    def discover_resources(self) -> List[DiscoveredResource]:
        """
        Discover Cloudflare Worker scripts and Pages projects.
        """
        resources: List[DiscoveredResource] = []
        with httpx.Client(timeout=10.0) as client:
            w_resp = client.get(
                f"{self.base_url}/accounts/{self.account_id}/workers/scripts",
                headers=self._get_headers(),
            )
            if w_resp.status_code in (401, 403):
                raise RuntimeError(f"Cloudflare authentication/permission error ({w_resp.status_code}).")
            if w_resp.status_code == 200:
                workers = w_resp.json().get("result", []) or []
                for w in workers:
                    w_id = w.get("id", "worker")
                    resources.append(
                        DiscoveredResource(
                            resource_id=f"cf-worker-{w_id}",
                            resource_name=w_id,
                            provider="cloudflare",
                            resource_type="serverless_worker",
                            region="global_edge",
                            status="running",
                            instance_type="v8_isolate",
                            tags={"usage_model": w.get("usage_model", "bundled")},
                            raw_metadata=w,
                        )
                    )

            p_resp = client.get(
                f"{self.base_url}/accounts/{self.account_id}/pages/projects",
                headers=self._get_headers(),
            )
            if p_resp.status_code == 200:
                pages = p_resp.json().get("result", []) or []
                for p in pages:
                    p_name = p.get("name", "pages-project")
                    subdomain = p.get("subdomain", "")
                    resources.append(
                        DiscoveredResource(
                            resource_id=f"cf-pages-{p_name}",
                            resource_name=p_name,
                            provider="cloudflare",
                            resource_type="static_edge_site",
                            region="global_edge",
                            status="running",
                            ip_address=subdomain,
                            instance_type="cloudflare_pages",
                            raw_metadata=p,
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
        Query Cloudflare Workers Analytics GraphQL API (`workersInvocationsAdaptive`).
        """
        if not resource.resource_id.startswith("cf-worker-") or not self.api_token or not self.account_id:
            return []

        script_name = resource.resource_id[len("cf-worker-"):]
        start_utc = start_time.astimezone(timezone.utc) if start_time.tzinfo else start_time.replace(tzinfo=timezone.utc)
        end_utc = end_time.astimezone(timezone.utc) if end_time.tzinfo else end_time.replace(tzinfo=timezone.utc)
        gql = """
        query GetWorkersAnalytics($accountTag: String!, $datetimeStart: String!, $datetimeEnd: String!, $scriptName: String!) {
          viewer {
            accounts(filter: { accountTag: $accountTag }) {
              workersInvocationsAdaptive(
                limit: 50,
                filter: { scriptName: $scriptName, datetime_geq: $datetimeStart, datetime_leq: $datetimeEnd }
              ) {
                sum { requests errors subrequests }
                quantiles { cpuTimeP50 cpuTimeP99 }
                dimensions { datetime }
              }
            }
          }
        }
        """
        payload = {
            "query": gql,
            "variables": {
                "accountTag": self.account_id,
                "datetimeStart": start_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
                "datetimeEnd": end_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
                "scriptName": script_name,
            },
        }
        samples: List[UnifiedMetricSample] = []
        try:
            with httpx.Client(timeout=10.0) as client:
                resp = client.post(f"{self.base_url}/graphql", json=payload, headers=self._get_headers())
                if resp.status_code != 200:
                    return []
                accounts = ((resp.json().get("data") or {}).get("viewer") or {}).get("accounts") or []
                if not accounts:
                    return []
                rows = accounts[0].get("workersInvocationsAdaptive") or []
                for row in rows:
                    q = row.get("quantiles") or {}
                    s = row.get("sum") or {}
                    dt_str = (row.get("dimensions") or {}).get("datetime")
                    cpu_us = q.get("cpuTimeP50")
                    # Workers free/standard CPU limit is 50ms (50,000 us); express CPU % of budget
                    cpu_pct = min(100.0, (float(cpu_us) / 50000.0) * 100.0) if cpu_us is not None else None
                    ts = datetime.fromisoformat(dt_str.replace("Z", "+00:00")) if dt_str else datetime.now(timezone.utc)
                    samples.append(
                        UnifiedMetricSample(
                            provider="cloudflare",
                            resource_id=resource.resource_id,
                            resource_name=resource.resource_name,
                            resource_type=resource.resource_type,
                            region=resource.region,
                            status=resource.status,
                            cpu_usage_percent=round(cpu_pct, 2) if cpu_pct is not None else None,
                            event_timestamp=ts,
                            source="cloudflare_graphql",
                            freshness="live",
                            raw_metric_names=[k for k, v in {**s, **q}.items() if v is not None],
                        )
                    )
        except Exception as e:
            logger.debug(f"Cloudflare GraphQL metrics skipped for {script_name}: {e}")
        return samples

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
