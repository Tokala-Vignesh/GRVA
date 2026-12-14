export type CloudProvider =
  | 'aws'
  | 'gcp'
  | 'azure'
  | 'oci'
  | 'digitalocean'
  | 'hetzner'
  | 'render'
  | 'cloudflare'
  | 'vercel'
  | 'supabase'
  | 'flyio'
  | 'docker'
  | 'kubernetes'
  | 'private';

export interface CloudConnection {
  id: string;
  name: string;
  provider: CloudProvider;
  account_id: string;
  region: string;
  status: 'connected' | 'error' | 'unverified' | 'disconnected';
  last_verified_at: string | null;
  last_sync_at: string | null;
  created_at: string;
  resource_count?: number;
  last_error?: string | null;
}

export interface CloudResource {
  id: string;
  connection_id: string;
  provider: CloudProvider;
  resource_id: string;
  resource_name: string;
  resource_type: string;
  region: string;
  zone: string | null;
  status: 'running' | 'stopped' | 'warning' | 'critical' | 'unknown';
  ip_address: string | null;
  private_ip: string | null;
  instance_type: string | null;
  project_id?: string | null;
  last_collected_at: string | null;
  latest_cpu: number | null;
  latest_mem: number | null;
  latest_disk: number | null;
}

export interface MetricRecord {
  timestamp: string;
  cpu_usage_percent: number | null;
  memory_usage_percent: number | null;
  disk_usage_percent: number | null;
  network_in_bytes: number | null;
  network_out_bytes: number | null;
  source: string;
}

export interface MonitoringOverview {
  total_connections: number;
  total_resources: number;
  healthy_resources: number;
  warning_resources: number;
  critical_resources: number;
  stopped_resources: number;
  active_incidents: number;
  provider_distribution: Record<string, number>;
  connected_platforms?: Array<{
    provider: string;
    connections: number;
    connected: number;
    error: number;
    resources: number;
  }>;
  recent_security_events: Array<{
    name: string;
    provider: string;
    severity: string;
    time: string;
  }>;
  vault_backend: string;
  total_metrics_count?: number;
  telemetry_series?: Array<{
    time: string;
    cpu: number | null;
    mem: number | null;
  }>;
}

export interface Incident {
  id: string;
  incident_number: string;
  title: string;
  description: string;
  provider: string;
  resource_id: string | null;
  severity: 'critical' | 'high' | 'medium' | 'low' | 'info';
  status: 'open' | 'acknowledged' | 'investigating' | 'awaiting_approval' | 'remediating' | 'resolved' | 'closed';
  root_cause: string | null;
  ai_investigation_status: 'pending' | 'running' | 'completed' | 'failed';
  created_at: string;
  updated_at: string;
}

export interface RemediationAction {
  id: string;
  incident_id: string | null;
  resource_id: string;
  action_type: string;
  target: string;
  risk_level: 'low' | 'medium' | 'high';
  status: 'pending_approval' | 'approved' | 'rejected' | 'executed' | 'failed';
  requires_approval: boolean;
  approved_by: string | null;
  approved_at: string | null;
  execution_output: string | null;
  created_at: string;
}

export interface AgentFinding {
  agent_name: string;
  summary: string;
  details: any;
  confidence: number;
}

export interface SystemHealth {
  status: string;
  database: string;
  keyring_vault: string;
  ollama: {
    available: boolean;
    version: string | null;
    base_url: string;
    error: string | null;
  };
}

export interface OllamaModelDetail {
  name: string;
  model: string;
  is_remote: boolean;
  is_cloud?: boolean;
  remote_host?: string | null;
  parameter_size?: string | null;
  family?: string | null;
  quantization_level?: string | null;
  size?: number | null;
}

export interface OllamaModelsResponse {
  models: string[];
  details: OllamaModelDetail[];
}

export type AgentStatusValue =
  | 'idle'
  | 'waiting'
  | 'running'
  | 'completed'
  | 'failed'
  | 'skipped'
  | 'not_configured';

export interface AgentStatusItem {
  agent_id: string;
  agent_name: string;
  label: string;
  role?: string;
  tools?: string[];
  limits?: string[];
  status: AgentStatusValue;
  last_run_at: string | null;
  duration_ms: number | null;
  summary: string | null;
  confidence?: number | null;
  tasks_today?: number;
  total_tasks?: number;
}

export interface AgentActivityItem {
  timestamp: string | null;
  agent_id: string;
  agent_name: string;
  summary: string;
  status: string;
}

export interface AgentsStatusResponse {
  active_run: boolean;
  total_connections: number;
  total_resources: number;
  agents: AgentStatusItem[];
  latest_run_timeline?: AgentExecutionRecord[];
  recent_activity?: AgentActivityItem[];
}

export interface AgentExecutionRecord {
  agent_id: string;
  agent_name: string;
  label?: string;
  status: AgentStatusValue;
  started_at: string | null;
  completed_at: string | null;
  duration_ms: number | null;
  summary: string | null;
  confidence?: number | null;
  error?: string | null;
}

export interface StructuredInvestigationReport {
  thread_id?: string | null;
  incident_summary: {
    incident_number?: string | null;
    title: string;
    severity: string;
    status: string;
    provider?: string | null;
    summary?: string | null;
  };
  resource_context: {
    resource_id: string;
    resource_name: string;
    provider?: string | null;
    region?: string | null;
    status?: string | null;
    total_resources?: number | null;
    total_connections?: number | null;
    inventory?: Array<{
      id: string;
      resource_name: string;
      provider: string;
      status: string;
      instance_type?: string | null;
      region?: string | null;
      ip_address?: string | null;
    }>;
  };
  metrics: {
    sample_count: number;
    latest_cpu?: number | null;
    latest_mem?: number | null;
    latest_disk?: number | null;
    series: Array<{
      timestamp: string;
      cpu_usage_percent?: number | null;
      memory_usage_percent?: number | null;
      disk_usage_percent?: number | null;
    }>;
    top_cpu?: Array<any>;
    forecast?: any;
  };
  anomalies: {
    is_anomaly: boolean;
    anomaly_score?: number | null;
    severity: string;
    status?: string | null;
    summary?: string | null;
    details?: any;
  };
  log_findings: {
    audit_records_analyzed: number;
    security_events_analyzed: number;
    high_severity_events: number;
    recent_actions: string[];
    summary?: string | null;
  };
  security_findings: {
    events_evaluated: number;
    events: Array<{
      event_name: string;
      provider: string;
      severity: string;
      actor?: string;
      source_ip?: string;
      occurred_at?: string;
    }>;
    summary?: string | null;
  };
  root_cause: string | null;
  confidence: number;
  recommendations: string[];
  action_approval: {
    required: boolean;
    status: string;
    actions: Array<{
      action_type: string;
      target_resource_id: string;
      target_name: string;
      parameters: any;
      risk_level: string;
      approved: boolean;
      executed: boolean;
      execution_result: string | null;
    }>;
  };
  verification_results: {
    verified: boolean;
    status: string;
    output: string;
    checked_at: string;
  };
}

export interface CloudProject {
  id: string;
  connection_id: string;
  connection_name: string;
  provider: string;
  provider_display_name: string;
  external_project_id: string;
  name: string;
  region: string;
  connection_status: 'connected' | 'disconnected' | 'syncing' | 'partial' | 'error' | 'unverified' | string;
  health_status: 'healthy' | 'warning' | 'critical' | 'degraded' | 'unknown' | string;
  resource_count: number;
  active_alert_count: number;
  open_incident_count: number;
  last_sync_at: string | null;
  supported_metrics: string[];
  alert_source_label: string;
  created_at: string;
  updated_at: string;
}

export interface ProjectMetricSeriesItem {
  timestamp: string;
  resource_id: string;
  resource_name: string;
  cpu_usage_percent: number | null;
  memory_usage_percent: number | null;
  disk_usage_percent: number | null;
  network_in_bytes: number | null;
  network_out_bytes: number | null;
  disk_read_bytes: number | null;
  disk_write_bytes: number | null;
  source: string;
  freshness: string;
}

export interface ProjectResourceSummary {
  id: string;
  resource_id: string;
  resource_name: string;
  resource_type: string;
  region: string;
  status: string;
  instance_type?: string | null;
  ip_address?: string | null;
  private_ip?: string | null;
  last_collected_at: string | null;
  latest_cpu: number | null;
  latest_memory: number | null;
  latest_disk: number | null;
  latest_network_in: number | null;
  latest_network_out: number | null;
}

export interface SupabaseActivityStateCount {
  state: string;
  count: number;
}

export interface SupabaseSlowQueryItem {
  query: string;
  calls: number;
  mean_exec_time_ms: number;
  total_exec_time_ms: number;
  rows?: number | null;
}

export interface SupabaseApiCountBucket {
  timestamp?: string | null;
  total_rest_requests: number;
  total_auth_requests: number;
  total_realtime_requests: number;
  total_storage_requests: number;
}

export interface SupabaseStorageBucketItem {
  id: string;
  name: string;
  public: boolean;
  created_at?: string | null;
}

export interface SupabaseDeepTelemetry {
  available: boolean;
  project_ref: string;
  collected_at?: string | null;
  error?: string | null;
  active_backends?: number | null;
  xact_commit_total?: number | null;
  xact_rollback_total?: number | null;
  blks_hit_total?: number | null;
  blks_read_total?: number | null;
  cache_hit_ratio_percent?: number | null;
  activity_by_state: SupabaseActivityStateCount[];
  pg_stat_statements_available: boolean;
  total_queries?: number | null;
  total_query_time_seconds?: number | null;
  mean_query_exec_time_ms?: number | null;
  active_xact_runtime_seconds?: number | null;
  slow_queries: SupabaseSlowQueryItem[];
  deadlocks_total?: number | null;
  conflicts_total?: number | null;
  security_advisor_count: number;
  performance_advisor_count: number;
  pgbouncer_active_connections?: number | null;
  pgbouncer_waiting_connections?: number | null;
  pgbouncer_max_connections?: number | null;
  pgbouncer_current_connections?: number | null;
  api_requests_total?: number | null;
  api_counts_series: SupabaseApiCountBucket[];
  database_size_mb?: number | null;
  wal_size_mb?: number | null;
  storage_buckets: SupabaseStorageBucketItem[];
}

export interface ProjectAlertItem {
  id: string;
  resource_id?: string | null;
  resource_name?: string | null;
  rule_name: string;
  metric_name: string;
  threshold: number;
  observed_value: number;
  severity: string;
  status: string;
  triggered_at: string;
  resolved_at?: string | null;
}

export interface ProjectIncidentItem {
  id: string;
  incident_number: string;
  title: string;
  description: string;
  provider: string;
  resource_id?: string | null;
  severity: string;
  status: string;
  root_cause?: string | null;
  recommended_action?: string | null;
  created_at: string;
  resolved_at?: string | null;
}

export interface ProjectLogItem {
  id: string;
  provider: string;
  event_name: string;
  source_ip?: string | null;
  actor?: string | null;
  resource_arn?: string | null;
  risk_score: number;
  severity: string;
  details?: Record<string, any> | null;
  occurred_at: string;
}

export interface ProjectMetricsResponse {
  project: CloudProject;
  window_minutes: number;
  sample_count: number;
  metric_availability: Record<string, boolean>;
  summary: Record<string, number | null>;
  series: ProjectMetricSeriesItem[];
  resources: ProjectResourceSummary[];
  alarms: ProjectAlertItem[];
  forecast?: any;
  supabase_telemetry?: SupabaseDeepTelemetry | null;
}

export interface ProjectAlertsResponse {
  project: CloudProject;
  alerts: ProjectAlertItem[];
  incidents: ProjectIncidentItem[];
}

export interface ProjectLogsResponse {
  project: CloudProject;
  logs: ProjectLogItem[];
  total: number;
}
