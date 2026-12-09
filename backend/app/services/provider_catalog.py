"""Single-source-of-truth provider metadata and supported observability capabilities."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Dict, List


@dataclass(frozen=True)
class ProviderCapability:
    provider: str
    display_name: str
    supported_metrics: List[str]
    alert_source_label: str
    supports_multi_project: bool = False


_DEFAULT_VM_METRICS = ["cpu", "memory", "disk", "network_in", "network_out", "alarms"]

PROVIDER_CAPABILITIES: Dict[str, ProviderCapability] = {
    "aws": ProviderCapability(
        provider="aws",
        display_name="Amazon Web Services",
        supported_metrics=list(_DEFAULT_VM_METRICS),
        alert_source_label="CloudWatch Alarms",
    ),
    "azure": ProviderCapability(
        provider="azure",
        display_name="Microsoft Azure",
        supported_metrics=list(_DEFAULT_VM_METRICS),
        alert_source_label="Azure Monitor Alerts",
    ),
    "gcp": ProviderCapability(
        provider="gcp",
        display_name="Google Cloud",
        supported_metrics=list(_DEFAULT_VM_METRICS),
        alert_source_label="Cloud Monitoring Alerts",
    ),
    "supabase": ProviderCapability(
        provider="supabase",
        display_name="Supabase",
        supported_metrics=[
            "cpu",
            "memory",
            "disk",
            "network_in",
            "network_out",
            "pg_activity",
            "sql_stats",
            "query_time",
            "slow_queries",
            "db_errors",
            "db_connections",
            "api_requests",
            "storage_usage",
        ],
        alert_source_label="Supabase Advisors & DB Alerts",
        supports_multi_project=True,
    ),
    "render": ProviderCapability(
        provider="render",
        display_name="Render",
        supported_metrics=["cpu", "memory", "network_in", "network_out", "alarms"],
        alert_source_label="Render Service Alerts",
    ),
    "vercel": ProviderCapability(
        provider="vercel",
        display_name="Vercel",
        supported_metrics=["api_requests", "alarms"],
        alert_source_label="Vercel Deployment Alerts",
        supports_multi_project=True,
    ),
    "cloudflare": ProviderCapability(
        provider="cloudflare",
        display_name="Cloudflare",
        supported_metrics=["network_in", "network_out", "api_requests", "alarms"],
        alert_source_label="Cloudflare Analytics & Firewall",
    ),
    "flyio": ProviderCapability(
        provider="flyio",
        display_name="Fly.io",
        supported_metrics=list(_DEFAULT_VM_METRICS),
        alert_source_label="Fly.io Machine Alerts",
    ),
    "oci": ProviderCapability(
        provider="oci",
        display_name="Oracle Cloud",
        supported_metrics=list(_DEFAULT_VM_METRICS),
        alert_source_label="OCI Alarms",
    ),
    "digitalocean": ProviderCapability(
        provider="digitalocean",
        display_name="DigitalOcean",
        supported_metrics=list(_DEFAULT_VM_METRICS),
        alert_source_label="DigitalOcean Alerts",
    ),
    "hetzner": ProviderCapability(
        provider="hetzner",
        display_name="Hetzner Cloud",
        supported_metrics=list(_DEFAULT_VM_METRICS),
        alert_source_label="Hetzner Cloud Alerts",
    ),
    "docker": ProviderCapability(
        provider="docker",
        display_name="Docker Host",
        supported_metrics=["cpu", "memory", "network_in", "network_out", "alarms"],
        alert_source_label="Container Health Alerts",
    ),
    "kubernetes": ProviderCapability(
        provider="kubernetes",
        display_name="Kubernetes",
        supported_metrics=list(_DEFAULT_VM_METRICS),
        alert_source_label="Cluster & Pod Alerts",
    ),
    "private": ProviderCapability(
        provider="private",
        display_name="Private Server",
        supported_metrics=list(_DEFAULT_VM_METRICS),
        alert_source_label="Host Prometheus Alerts",
    ),
}


def get_provider_capability(provider: str) -> ProviderCapability:
    key = (provider or "").lower()
    if key in PROVIDER_CAPABILITIES:
        return PROVIDER_CAPABILITIES[key]
    return ProviderCapability(
        provider=key or "unknown",
        display_name=(provider or "Cloud").upper(),
        supported_metrics=list(_DEFAULT_VM_METRICS),
        alert_source_label="Cloud Alerts",
    )
