import logging
from typing import Dict, Any, List
from datetime import datetime, timezone
import httpx
from app.cloud.base import BaseCloudConnector
from app.metrics.normalizer import DiscoveredResource, UnifiedMetricSample, MetricNormalizer
from app.metrics.prometheus_parser import parse_prometheus_node_metrics

logger = logging.getLogger("cloudsentinel.cloud.private")

class PrivateServerConnector(BaseCloudConnector):
    """
    Private Linux Server Connector.
    Scrapes Prometheus Node Exporter / OpenTelemetry metric endpoints over HTTP/HTTPS with optional bearer token.
    Normalizes OS metrics (CPU, RAM, Disk, Net) into UnifiedMetricSample.
    """

    def __init__(self, connection_id: str, connection_name: str, credentials: Dict[str, Any]):
        super().__init__(connection_id, connection_name, credentials)
        # Endpoint URL e.g. http://192.168.1.100:9100/metrics or http://localhost:9100/metrics
        self.endpoint_url = self.credentials.get("endpoint_url", "http://127.0.0.1:9100/metrics")
        self.auth_token = self.credentials.get("auth_token", "")
        self.host_name = self.credentials.get("host_name", connection_name)
        self.region = self.credentials.get("region", "on-premise")

    def _get_headers(self) -> Dict[str, str]:
        headers = {"User-Agent": "CloudSentinel-Agent/1.0"}
        if self.auth_token:
            headers["Authorization"] = f"Bearer {self.auth_token}"
        return headers

    def validate_credentials(self) -> Dict[str, Any]:
        """
        Ping Prometheus Node Exporter endpoint to verify accessibility.
        """
        try:
            with httpx.Client(timeout=5.0) as client:
                resp = client.get(self.endpoint_url, headers=self._get_headers())
                if resp.status_code == 200:
                    logger.info(f"Private Linux server validated at {self.endpoint_url}")
                    return {
                        "valid": True,
                        "endpoint": self.endpoint_url,
                        "status_code": resp.status_code,
                        "host_name": self.host_name,
                    }
                else:
                    raise ValueError(f"HTTP response error {resp.status_code} from {self.endpoint_url}")
        except Exception as e:
            logger.error(f"Private server connection error: {e}")
            raise ValueError(f"Private server validation failed: {str(e)}")

    def discover_resources(self) -> List[DiscoveredResource]:
        """
        Discover host as a managed private compute node.
        """
        return [
            DiscoveredResource(
                resource_id=f"node-{self.connection_id[:8]}",
                resource_name=self.host_name,
                provider="private",
                resource_type="linux_server",
                region=self.region,
                zone="datacenter-1",
                status="running",
                ip_address=self.endpoint_url.split("//")[-1].split(":")[0],
                private_ip=self.endpoint_url.split("//")[-1].split(":")[0],
                instance_type="bare_metal_or_kvm",
                tags={"environment": "private_cloud", "managed_by": "cloudsentinel"},
                raw_metadata={"endpoint_url": self.endpoint_url}
            )
        ]

    def _parse_prometheus_text(self, text_payload: str) -> Dict[str, Any]:
        """
        Parse raw Prometheus text format metrics using shared node_exporter parser (zero dummy fallback).
        """
        return parse_prometheus_node_metrics(
            text_payload,
            cache_key=f"private:{self.connection_id}",
        )

    def collect_metrics(
        self,
        resource: DiscoveredResource,
        start_time: datetime,
        end_time: datetime,
        period_seconds: int = 60,
    ) -> List[UnifiedMetricSample]:
        """
        Scrape Prometheus metrics and normalize into UnifiedMetricSample.
        """
        samples: List[UnifiedMetricSample] = []
        try:
            with httpx.Client(timeout=10.0) as client:
                resp = client.get(self.endpoint_url, headers=self._get_headers())
                if resp.status_code == 200:
                    parsed = self._parse_prometheus_text(resp.text)
                    now_utc = datetime.now(timezone.utc)
                    sample = MetricNormalizer.normalize_private_node(
                        resource_id=resource.resource_id,
                        resource_name=resource.resource_name,
                        region=resource.region,
                        status=resource.status,
                        timestamp=now_utc,
                        node_metrics=parsed,
                    )
                    samples.append(sample)
        except Exception as e:
            logger.warning(f"Error scraping private server {self.endpoint_url}: {e}")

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
        # Private servers have 0 cloud API cost
        return []
