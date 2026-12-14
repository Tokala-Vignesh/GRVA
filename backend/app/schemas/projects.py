"""Pydantic schemas for Projects Explorer and per-project observability APIs."""

from datetime import datetime
from typing import Any, Dict, List, Optional
from pydantic import BaseModel, ConfigDict


class ProjectResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    connection_id: str
    connection_name: str
    provider: str
    provider_display_name: str
    external_project_id: str
    name: str
    region: str
    connection_status: str
    health_status: str
    resource_count: int
    active_alert_count: int = 0
    open_incident_count: int = 0
    last_sync_at: Optional[datetime] = None
    supported_metrics: List[str]
    alert_source_label: str
    created_at: datetime
    updated_at: datetime


class ProjectMetricSeriesItem(BaseModel):
    timestamp: datetime
    resource_id: str
    resource_name: str
    cpu_usage_percent: Optional[float] = None
    memory_usage_percent: Optional[float] = None
    disk_usage_percent: Optional[float] = None
    network_in_bytes: Optional[float] = None
    network_out_bytes: Optional[float] = None
    disk_read_bytes: Optional[float] = None
    disk_write_bytes: Optional[float] = None
    source: str
    freshness: str


class ProjectResourceSummary(BaseModel):
    id: str
    resource_id: str
    resource_name: str
    resource_type: str
    region: str
    status: str
    instance_type: Optional[str] = None
    ip_address: Optional[str] = None
    private_ip: Optional[str] = None
    last_collected_at: Optional[datetime] = None
    latest_cpu: Optional[float] = None
    latest_memory: Optional[float] = None
    latest_disk: Optional[float] = None
    latest_network_in: Optional[float] = None
    latest_network_out: Optional[float] = None


class SupabaseActivityStateCount(BaseModel):
    state: str
    count: int


class SupabaseSlowQueryItem(BaseModel):
    query: str
    calls: int
    mean_exec_time_ms: float
    total_exec_time_ms: float
    rows: Optional[int] = None


class SupabaseApiCountBucket(BaseModel):
    timestamp: Optional[str] = None
    total_rest_requests: int = 0
    total_auth_requests: int = 0
    total_realtime_requests: int = 0
    total_storage_requests: int = 0


class SupabaseStorageBucketItem(BaseModel):
    id: str
    name: str
    public: bool = False
    created_at: Optional[str] = None


class SupabaseDeepTelemetry(BaseModel):
    available: bool = False
    project_ref: str
    collected_at: Optional[datetime] = None
    error: Optional[str] = None
    # PostgreSQL activity
    active_backends: Optional[int] = None
    xact_commit_total: Optional[float] = None
    xact_rollback_total: Optional[float] = None
    blks_hit_total: Optional[float] = None
    blks_read_total: Optional[float] = None
    cache_hit_ratio_percent: Optional[float] = None
    activity_by_state: List[SupabaseActivityStateCount] = []
    # SQL query stats & execution time
    pg_stat_statements_available: bool = False
    total_queries: Optional[float] = None
    total_query_time_seconds: Optional[float] = None
    mean_query_exec_time_ms: Optional[float] = None
    active_xact_runtime_seconds: Optional[float] = None
    slow_queries: List[SupabaseSlowQueryItem] = []
    # Database errors
    deadlocks_total: Optional[float] = None
    conflicts_total: Optional[float] = None
    security_advisor_count: int = 0
    performance_advisor_count: int = 0
    # Database connections
    pgbouncer_active_connections: Optional[int] = None
    pgbouncer_waiting_connections: Optional[int] = None
    pgbouncer_max_connections: Optional[int] = None
    pgbouncer_current_connections: Optional[int] = None
    # API requests
    api_requests_total: Optional[int] = None
    api_counts_series: List[SupabaseApiCountBucket] = []
    # Storage usage
    database_size_mb: Optional[float] = None
    wal_size_mb: Optional[float] = None
    storage_buckets: List[SupabaseStorageBucketItem] = []


class ProjectAlertItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    resource_id: Optional[str] = None
    resource_name: Optional[str] = None
    rule_name: str
    metric_name: str
    threshold: float
    observed_value: float
    severity: str
    status: str
    triggered_at: datetime
    resolved_at: Optional[datetime] = None


class ProjectIncidentItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    incident_number: str
    title: str
    description: str
    provider: str
    resource_id: Optional[str] = None
    severity: str
    status: str
    root_cause: Optional[str] = None
    recommended_action: Optional[str] = None
    created_at: datetime
    resolved_at: Optional[datetime] = None


class ProjectLogItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    provider: str
    event_name: str
    source_ip: Optional[str] = None
    actor: Optional[str] = None
    resource_arn: Optional[str] = None
    risk_score: float
    severity: str
    details: Optional[Dict[str, Any]] = None
    occurred_at: datetime


class ProjectMetricsResponse(BaseModel):
    project: ProjectResponse
    window_minutes: int
    sample_count: int
    metric_availability: Dict[str, bool]
    summary: Dict[str, Optional[float]]
    series: List[ProjectMetricSeriesItem]
    resources: List[ProjectResourceSummary]
    alarms: List[ProjectAlertItem]
    forecast: Optional[Dict[str, Any]] = None
    supabase_telemetry: Optional[SupabaseDeepTelemetry] = None
