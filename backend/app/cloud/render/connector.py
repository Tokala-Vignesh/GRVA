import logging
from typing import Dict, Any, List, Optional
from datetime import datetime, timezone
import httpx
from app.cloud.base import BaseCloudConnector
from app.metrics.normalizer import DiscoveredResource, UnifiedMetricSample

logger = logging.getLogger("cloudsentinel.cloud.render")


class RenderConnector(BaseCloudConnector):
    """
    Render Developer PaaS Connector.
    Interacts with Render REST API v1 for web services, background workers, PostgreSQL, and Key-Value stores.
    """

    def __init__(self, connection_id: str, connection_name: str, credentials: Dict[str, Any]):
        super().__init__(connection_id, connection_name, credentials)
        self.api_key = (self.credentials.get("api_key") or "").strip()
        self.base_url = "https://api.render.com/v1"

    def _get_headers(self) -> Dict[str, str]:
        return {
            "Authorization": f"Bearer {self.api_key}",
            "Accept": "application/json",
            "User-Agent": "CloudSentinel-Agent/1.0",
        }

    def validate_credentials(self) -> Dict[str, Any]:
        """
        Validate Render API Key AND verify read access to services endpoint.
        Prevents scoped keys without 'services.read' from silently appearing healthy.
        """
        if not self.api_key:
            raise ValueError("Render API Key is required.")

        try:
            with httpx.Client(timeout=10.0) as client:
                owners_resp = client.get(f"{self.base_url}/owners?limit=1", headers=self._get_headers())
                if owners_resp.status_code == 401:
                    raise ValueError("Render authentication failed: Invalid or expired API Key (401).")
                if owners_resp.status_code != 200:
                    raise ValueError(f"Render API returned error {owners_resp.status_code}: {owners_resp.text}")

                owners = owners_resp.json()
                owner_name = owners[0].get("owner", {}).get("name", "Render User") if owners else "Render User"
                owner_email = owners[0].get("owner", {}).get("email", "") if owners else ""

                # Check service read permission explicitly so scoped keys missing 'services.read' report clearly
                svc_resp = client.get(f"{self.base_url}/services?limit=1", headers=self._get_headers())
                if svc_resp.status_code == 403:
                    raise ValueError(
                        "Render API key is missing 'services.read' permission (403). "
                        "In Render Dashboard -> Account Settings -> API Keys, create an All-Access key or include Services (Read) scope."
                    )
                if svc_resp.status_code == 401:
                    raise ValueError("Render authentication failed while checking services endpoint (401).")

                logger.info(f"Render account validated: {owner_name} ({owner_email})")
                return {
                    "valid": True,
                    "account_id": f"render-{self.api_key[:8]}",
                    "owner_name": owner_name,
                    "owner_email": owner_email,
                    "status": "connected",
                }
        except ValueError:
            raise
        except Exception as e:
            logger.error(f"Render validation error: {e}")
            raise ValueError(f"Render validation failed: {str(e)}")

    def discover_resources(self) -> List[DiscoveredResource]:
        """
        Discover Render services, managed PostgreSQL instances, and Key-Value (Redis) stores.
        Raises explicit errors on 401/403 so permission issues surface instead of showing 0 services silently.
        """
        if not self.api_key:
            raise ValueError("Render API Key is missing.")

        resources: List[DiscoveredResource] = []
        seen_ids = set()

        with httpx.Client(timeout=12.0) as client:
            # 1. Discover Services (web_service, static_site, private_service, background_worker, cron_job)
            cursor: Optional[str] = None
            for _ in range(10):
                url = f"{self.base_url}/services?limit=100"
                if cursor:
                    url += f"&cursor={cursor}"
                resp = client.get(url, headers=self._get_headers())
                if resp.status_code == 401:
                    raise RuntimeError("Render authentication failed (401): Invalid or expired API Key.")
                if resp.status_code == 403:
                    raise RuntimeError(
                        "Render API key lacks 'services.read' permission (403 insufficient_token_scope). "
                        "Create an All-Access API key or add Services (Read) scope in Render Dashboard -> Account Settings -> API Keys."
                    )
                if resp.status_code != 200:
                    raise RuntimeError(f"Render /services API error {resp.status_code}: {resp.text[:300]}")

                items = resp.json() or []
                if not items:
                    break

                for item in items:
                    svc = item.get("service", item) if isinstance(item, dict) else {}
                    svc_id = svc.get("id") or f"render-{self.connection_id[:6]}"
                    if svc_id in seen_ids:
                        continue
                    seen_ids.add(svc_id)

                    svc_name = svc.get("name", "render-service")
                    svc_type = svc.get("type", "web_service")
                    svc_details = svc.get("serviceDetails") or {}
                    region = svc_details.get("region") or "oregon"
                    env = svc_details.get("env") or "docker"
                    suspended = svc.get("suspended", "not_suspended")
                    status_str = "stopped" if suspended == "suspended" else "running"

                    resources.append(
                        DiscoveredResource(
                            resource_id=svc_id,
                            resource_name=svc_name,
                            provider="render",
                            resource_type=svc_type,
                            region=region,
                            status=status_str,
                            instance_type=svc_details.get("plan", "starter"),
                            ip_address=svc_details.get("url"),
                            tags={"environment": env, "suspended": suspended},
                            raw_metadata=svc,
                        )
                    )

                last_cursor = items[-1].get("cursor") if isinstance(items[-1], dict) else None
                if len(items) < 100 or not last_cursor or last_cursor == cursor:
                    break
                cursor = last_cursor

            # 2. Discover Managed PostgreSQL instances (optional scope: postgres.read)
            try:
                pg_resp = client.get(f"{self.base_url}/postgres?limit=100", headers=self._get_headers())
                if pg_resp.status_code == 200:
                    for item in pg_resp.json() or []:
                        pg = item.get("postgres", item) if isinstance(item, dict) else {}
                        pg_id = pg.get("id")
                        if not pg_id or pg_id in seen_ids:
                            continue
                        seen_ids.add(pg_id)
                        pg_status = (pg.get("status") or "").lower()
                        status_str = "stopped" if pg_status in ("suspended", "creating_failed") else "running"
                        resources.append(
                            DiscoveredResource(
                                resource_id=pg_id,
                                resource_name=pg.get("name", pg_id),
                                provider="render",
                                resource_type="postgresql",
                                region=pg.get("region", "oregon"),
                                status=status_str,
                                instance_type=pg.get("plan", "free"),
                                ip_address=None,
                                tags={"version": pg.get("version", "")},
                                raw_metadata=pg,
                            )
                        )
            except Exception as pg_exc:
                logger.debug(f"Render postgres discovery skipped: {pg_exc}")

            # 3. Discover Render Key-Value / Redis instances (optional scope: keyvalue.read)
            try:
                kv_resp = client.get(f"{self.base_url}/key-value?limit=100", headers=self._get_headers())
                if kv_resp.status_code == 200:
                    for item in kv_resp.json() or []:
                        kv = item.get("keyValue", item) if isinstance(item, dict) else {}
                        kv_id = kv.get("id")
                        if not kv_id or kv_id in seen_ids:
                            continue
                        seen_ids.add(kv_id)
                        kv_status = (kv.get("status") or "").lower()
                        status_str = "stopped" if kv_status == "suspended" else "running"
                        resources.append(
                            DiscoveredResource(
                                resource_id=kv_id,
                                resource_name=kv.get("name", kv_id),
                                provider="render",
                                resource_type="redis_key_value",
                                region=kv.get("region", "oregon"),
                                status=status_str,
                                instance_type=kv.get("plan", "free"),
                                ip_address=None,
                                tags={"maxmemoryPolicy": kv.get("maxmemoryPolicy", "")},
                                raw_metadata=kv,
                            )
                        )
            except Exception as kv_exc:
                logger.debug(f"Render key-value discovery skipped: {kv_exc}")

        return resources

    @staticmethod
    def _extract_series_map(payload: Any) -> tuple[Dict[str, float], Optional[str]]:
        points: Dict[str, float] = {}
        unit: Optional[str] = None
        if isinstance(payload, list):
            for series in payload:
                if not isinstance(series, dict):
                    continue
                unit = unit or series.get("unit")
                for pt in series.get("values") or []:
                    ts = pt.get("timestamp")
                    val = pt.get("value")
                    if ts is not None and val is not None:
                        points[str(ts)] = points.get(str(ts), 0.0) + float(val)
        return points, unit

    def collect_metrics(
        self,
        resource: DiscoveredResource,
        start_time: datetime,
        end_time: datetime,
        period_seconds: int = 300,
    ) -> List[UnifiedMetricSample]:
        """
        Collect CPU, Memory, and Bandwidth metrics from Render REST API v1 (/v1/metrics/*).
        Returns [] when sleeping/idle services have no emitted points (never fabricates metrics).
        """
        if not self.api_key:
            return []

        start_utc = start_time.astimezone(timezone.utc) if start_time.tzinfo else start_time.replace(tzinfo=timezone.utc)
        end_utc = end_time.astimezone(timezone.utc) if end_time.tzinfo else end_time.replace(tzinfo=timezone.utc)
        res_sec = max(30, min(3600, int(period_seconds or 300)))
        common_params = {
            "resource": resource.resource_id,
            "startTime": start_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "endTime": end_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
        }
        res_params = {**common_params, "resolutionSeconds": res_sec}

        time_bucket: Dict[str, Dict[str, float]] = {}
        units: Dict[str, Optional[str]] = {}
        try:
            with httpx.Client(timeout=12.0) as client:
                endpoints = [
                    ("cpu", f"{self.base_url}/metrics/cpu", res_params),
                    ("cpu_limit", f"{self.base_url}/metrics/cpu-limit", res_params),
                    ("mem", f"{self.base_url}/metrics/memory", res_params),
                    ("mem_limit", f"{self.base_url}/metrics/memory-limit", res_params),
                    ("bandwidth", f"{self.base_url}/metrics/bandwidth", common_params),
                ]
                for key, url, params in endpoints:
                    try:
                        resp = client.get(url, params=params, headers=self._get_headers())
                        if resp.status_code == 200:
                            pts, unit = self._extract_series_map(resp.json())
                            units[key] = unit
                            for ts_str, val in pts.items():
                                time_bucket.setdefault(ts_str, {})[key] = val
                    except Exception:
                        continue
        except Exception as e:
            logger.debug(f"Render metrics error for {resource.resource_name}: {e}")
            return []

        samples: List[UnifiedMetricSample] = []
        for ts_str, vals in sorted(time_bucket.items()):
            cpu_pct: Optional[float] = None
            mem_pct: Optional[float] = None
            net_out: Optional[float] = None

            if "cpu" in vals:
                cpu_val = vals["cpu"]
                if "cpu_limit" in vals and vals["cpu_limit"] > 0:
                    cpu_pct = (cpu_val / vals["cpu_limit"]) * 100.0
                elif (units.get("cpu") or "").lower() in ("percent", "percentage", "%"):
                    cpu_pct = cpu_val
                else:
                    # Render reports fractional cores when limit absent; scale single-core fraction cleanly
                    cpu_pct = cpu_val * 100.0 if cpu_val <= 1.0 else cpu_val

            if "mem" in vals:
                mem_val = vals["mem"]
                if "mem_limit" in vals and vals["mem_limit"] > 0:
                    mem_pct = (mem_val / vals["mem_limit"]) * 100.0
                elif (units.get("mem") or "").lower() in ("percent", "percentage", "%"):
                    mem_pct = mem_val

            if "bandwidth" in vals:
                bw_unit = (units.get("bandwidth") or "").lower()
                bw_val = vals["bandwidth"]
                net_out = bw_val * (1024.0 * 1024.0) if bw_unit == "mb" else (bw_val * 1024.0 if bw_unit == "kb" else bw_val)

            if cpu_pct is None and mem_pct is None and net_out is None:
                continue

            try:
                parsed_ts = datetime.fromisoformat(ts_str.replace("Z", "+00:00"))
            except ValueError:
                parsed_ts = datetime.now(timezone.utc)

            samples.append(
                UnifiedMetricSample(
                    provider="render",
                    resource_id=resource.resource_id,
                    resource_name=resource.resource_name,
                    resource_type=resource.resource_type,
                    region=resource.region,
                    status=resource.status,
                    cpu_usage_percent=round(cpu_pct, 2) if cpu_pct is not None else None,
                    memory_usage_percent=round(mem_pct, 2) if mem_pct is not None else None,
                    network_out_bytes=net_out,
                    event_timestamp=parsed_ts,
                    source="render_metrics_api",
                    freshness="live",
                    raw_metric_names=list(vals.keys()),
                )
            )
        return samples

    def collect_logs(
        self,
        resource_id: str,
        start_time: datetime,
        end_time: datetime,
        limit: int = 100,
    ) -> List[Dict[str, Any]]:
        """
        Query Render service lifecycle & deploy events (/v1/services/{id}/events).
        """
        if not self.api_key or not resource_id:
            return []
        events: List[Dict[str, Any]] = []
        try:
            with httpx.Client(timeout=10.0) as client:
                resp = client.get(
                    f"{self.base_url}/services/{resource_id}/events",
                    params={"limit": min(50, limit)},
                    headers=self._get_headers(),
                )
                if resp.status_code == 200:
                    for item in resp.json() or []:
                        ev = item.get("event", item) if isinstance(item, dict) else {}
                        ev_type = ev.get("type") or "service_event"
                        sev = "high" if any(k in ev_type.lower() for k in ("fail", "crash", "oom", "unhealthy")) else (
                            "medium" if "suspend" in ev_type.lower() else "low"
                        )
                        events.append(
                            {
                                "provider": "render",
                                "event_name": f"Render Event: {ev_type}",
                                "severity": sev,
                                "actor": "render-platform",
                                "resource_arn": resource_id,
                                "timestamp": ev.get("timestamp") or datetime.now(timezone.utc).isoformat(),
                                "details": ev,
                            }
                        )
        except Exception as e:
            logger.debug(f"Render events check skipped for {resource_id}: {e}")
        return events[:limit]

    def collect_costs(self, start_date: str, end_date: str) -> List[Dict[str, Any]]:
        return []
