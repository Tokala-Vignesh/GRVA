# CloudSentinel AI — Complete System Design Document

**Version:** 1.0.0  
**Architecture Style:** Local-First Electron Desktop Application + Loopback FastAPI Backend + LangGraph Agentic AI + SQLite WAL + Scikit-Learn ML  
**Target Environment:** Windows, macOS, and Linux Desktop (`127.0.0.1` loopback control plane)

---

## 1. Executive Summary & Architectural Principles

**CloudSentinel AI** is a local-first multi-cloud and infrastructure observability, anomaly detection, capacity forecasting, and autonomous incident-response desktop platform. All telemetry, project topology, machine learning artifacts, investigation checkpoints, credentials, and reports reside exclusively on the operator's local machine with zero cloud SaaS relay.

### Core Design Principles
1. **Strict Local-First Control Plane**: FastAPI binds strictly to `127.0.0.1:8765`, Electron communicates via context-isolated IPC, Ollama inference executes locally at `127.0.0.1:11434`, and persistence lives in SQLite (`cloudsentinel.db` in WAL mode and `langgraph.db`).
2. **Zero Fabricated Metrics**: Connectors normalize missing provider sensors as `null`/`None` rather than substituting zeros, and report exact sample counts and capabilities (`provider_catalog.py`) before enabling charts or ML models.
3. **Project-Level Data Isolation**: Discovered accounts reconcile into isolated `CloudProject` entities (`cloud_projects`), keeping metrics, resources, alerts, and logs strictly scoped to `(connection_id, project_id)`.
4. **Deterministic Math + Statistical ML + LLM Synthesis**: Threshold rules and Scikit-Learn `IsolationForest` / linear trend regression execute deterministically; local or cloud Ollama models synthesize contextual root causes and interactive chat responses with graceful deterministic fallback if offline or uncredited (HTTP 402).
5. **Safe Controlled Remediation**: Only allowlisted recovery actions (`restart_service`, `restart_container`, `send_notification`, `recommend_resize`) can execute, guarded by LangGraph interrupts, audit logs, and configurable autonomy settings.
6. **Unified Enterprise White Design System**: Consistent light-mode design tokens (`frontend/src/styles/tokens.css` & `frontend/src/index.css`) across every screen.

---

## 2. System Context & High-Level Architecture

```mermaid
flowchart TB
    subgraph Desktop["Desktop Shell (Electron 31)"]
        Main["Electron Main Process (desktop/main/main.ts)<br/>• Window Lifecycle (1440x900) & Menu Suppression<br/>• IPC Bridge & Navigation Firewall<br/>• OS Native Notifications"]
        BM["BackendManager (desktop/main/backend-manager.ts)<br/>• Spawns Uvicorn Loopback Server<br/>• Generates Session API Token"]
        Preload["Preload Script (desktop/main/preload.ts)<br/>• contextIsolation: true · nodeIntegration: false · sandbox: true"]
    end

    subgraph Frontend["Frontend SPA (React 18 + TypeScript + Vite 5)"]
        UI["Unified White Design System<br/>• Overview · Projects Explorer · Resource Inventory<br/>• Your AI Team · AI Assistant · Task Pipeline<br/>• Cloud Connections · Reports (PDF/CSV/JSON/MD) · Settings"]
    end

    subgraph Backend["Local Python Backend (FastAPI + Uvicorn on 127.0.0.1:8765)"]
        API["9 Authenticated APIv1 Routers<br/>• X-CloudSentinel-Token Header Auth · REST + SSE Streams"]
        Reconciler["Project Reconciler & Capabilities<br/>• Strict Project Isolation (project_reconciler.py)"]
        Worker["MonitoringWorker (APScheduler)<br/>• Discovery · Metric Polling · Alerting · Retention<br/>• Autonomous Triage & Docker Container Recovery"]
        ML["Scikit-Learn ML & Forecasting<br/>• IsolationForest Anomaly Detector (anomaly.py)<br/>• Linear Capacity Forecaster (forecaster.py)"]
        Agents["CloudSentinelMultiAgentSystem (LangGraph)<br/>• Supervisor + 8 Nodes · Manual Single & Fleet Runs"]
        Rem["RemediationExecutor (executor.py)<br/>• Allowlist Enforcement + Docker Restart API"]
        Reports["ReportingService (reporting_service.py)<br/>• PDF (ReportLab) · CSV · JSON · Markdown"]
    end

    subgraph Storage["Local Persistence & Security Layer"]
        DB["SQLite WAL: cloudsentinel.db"]
        GraphDB["LangGraph Checkpoints: langgraph.db"]
        Models["Joblib ML Artifacts: data/models/*.joblib"]
        Vault["CredentialVault (vault.py)<br/>• OS Keyring / PBKDF2 + AES-256-GCM Fallback"]
    end

    subgraph External["Monitored Targets & Local AI Runtime"]
        Clouds["14 Connectors (AWS, GCP, Azure, OCI, DO, Hetzner,<br/>Render, Cloudflare, Vercel, Supabase, Fly.io, Docker, K8s, Linux)"]
        Ollama["Ollama Daemon (127.0.0.1:11434)"]
    end

    BM --> API
    Main --> Preload --> UI
    UI -->|HTTPS/HTTP Loopback + X-CloudSentinel-Token| API
    API --> Reconciler
    API --> ML
    API --> Agents
    API --> Reports
    Worker --> Reconciler
    Worker --> ML
    Worker --> Agents
    Worker --> Rem
    Agents --> GraphDB
    Agents --> Ollama
    API --> Ollama
    Reconciler --> Vault
    Reconciler --> DB
    Reconciler --> Clouds
    Rem --> Clouds
    ML --> Models
```

---

## 3. Desktop Shell & Process Security (`desktop/`)

| File | Responsibility | Security & Runtime Controls |
|---|---|---|
| `desktop/main/main.ts` | Electron entry point, window creation (`1440x900`, min `1024x700`), app menu suppression (`Menu.setApplicationMenu(null)`), navigation whitelist (`127.0.0.1:5173` / `file:`), external browser delegation (`shell.openExternal`), IPC registration (`backend:get-config`, `app:version`, `app:notification`, `app:open-external`). | `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true`, background `#F5F7FA`. |
| `desktop/main/backend-manager.ts` | Spawns and supervises Python FastAPI (`uvicorn app.main:app`) on `127.0.0.1`, generates per-session `CLOUDSENTINEL_TOKEN`, waits for unauthenticated `/api/v1/health` readiness, terminates child cleanly on exit. | Binds backend strictly to loopback; passes ephemeral token in memory via IPC rather than hardcoded static secrets. |
| `desktop/main/preload.ts` | Exposes typed `window.cloudSentinelDesktop` bridge containing `getBackendConfig()` (`{ host, port, token }`), notifications, and external URL opening. | Zero Node.js or filesystem APIs exposed to React renderer. |

---

## 4. Backend Control Plane (`backend/app/`)

### 4.1 Startup, Configuration & Environment (`backend/app/core/config.py`, `backend/app/main.py`)
- **Proxy Isolation**: Automatically appends `127.0.0.1,localhost` to `NO_PROXY` / `no_proxy` so local Ollama and backend requests never route through corporate or sandbox proxies.
- **Data Directory Resolution (`DATA_DIR`)**: Resolves in priority order (`CLOUDSENTINEL_DATA_DIR` -> OS LocalAppData/Application Support/`CloudSentinelAI` -> `./data`). Stores:
  - `cloudsentinel.db` (configurable via `CLOUDSENTINEL_DB_PATH`)
  - `langgraph.db` (configurable via `LANGGRAPH_DB_PATH`)
  - `models/`, `reports/`, `backups/`, `.vault/`
- **FastAPI Lifespan (`app/main.py`)**: Initializes SQLite schema (`init_database()`), starts `MonitoringWorker` (`worker.start()` unless `CLOUDSENTINEL_DISABLE_WORKER=1`), mounts 9 routers under `/api/v1`, exposes unauthenticated `GET /api/v1/health`, and shuts down worker gracefully on exit.

### 4.2 Background Scheduler (`backend/app/workers/scheduler.py`)
`MonitoringWorker` runs an APScheduler `BackgroundScheduler` (`UTC`, `coalesce=True`, `max_instances=1`) with four recurring jobs:

| Job ID | Default Interval | Function | Core Work |
|---|---|---|---|
| `job_resource_discovery` | 900s (`DISCOVERY_INTERVAL_SECONDS`) | `job_resource_discovery()` | Connects to active `CloudConnection`s, runs `connector.discover_resources()`, reconciles `CloudProject` & `CloudResource` rows, updates `last_sync_at`. |
| `job_metric_collection` | 300s (`METRICS_INTERVAL_SECONDS`) | `job_metric_collection()` | Collects real telemetry per resource, inserts `InfrastructureMetric` samples, and records `CollectionJob` audit metrics. |
| `job_alert_evaluation` | 60s (`ALERT_INTERVAL_SECONDS`) | `job_alert_evaluation()` | Evaluates CPU (>85%/90%), Memory (>90%), Docker container crash/exit states, and Isolation Forest anomalies; creates `Alert` + `Incident` records; dispatches LangGraph investigation & autonomous safe remediation when enabled. |
| `job_data_retention` | 24h | `job_data_retention()` | Prunes expired metrics (`METRIC_RETENTION_DAYS = 30`) and audit logs (`AUDIT_LOG_RETENTION_DAYS = 90`). |

---

## 5. Multi-Cloud, PaaS & Container Connector Architecture (`backend/app/cloud/`)

All integrations inherit from `BaseCloudConnector` (`backend/app/cloud/base.py`) and are instantiated on demand via lazy imports inside `get_cloud_connector()` (`backend/app/cloud/factory.py`) to keep cold boot sub-second.

### Supported Providers (14 Platforms)
1. **Hyperscale Clouds**:
   - `aws` (`AWSConnector` — `boto3` EC2 discovery, CloudWatch CPU/Network/Disk metrics, optional CloudTrail events)
   - `gcp` (`GCPConnector` — Compute Engine & Cloud Monitoring APIs)
   - `azure` (`AzureConnector` — Azure Compute VMs & Azure Monitor)
   - `oci` (`OCIConnector` — Oracle Cloud Infrastructure instances)
2. **Developer & VPS Clouds**:
   - `digitalocean` (`DigitalOceanConnector`)
   - `hetzner` (`HetznerConnector`)
3. **Developer PaaS & Managed Backends**:
   - `render` (`RenderConnector` — Render services, Postgres, key-value stores, Render metrics/events)
   - `cloudflare` (`CloudflareConnector`)
   - `vercel` (`VercelConnector`)
   - `supabase` (`SupabaseConnector` + `telemetry.py` — Supabase Management API, PostgreSQL Prometheus metrics endpoint, SQL activity/latency/connections, storage & API requests, security advisors)
   - `flyio` (`FlyioConnector`)
4. **Containers & Private Infrastructure**:
   - `docker` (`DockerConnector` — TCP `127.0.0.1:2375`, Unix socket, Windows Named Pipe `\\.\pipe\docker_engine` / `dockerDesktopLinuxEngine` fallback, container stats, live container restart remediation)
   - `kubernetes` (`KubernetesConnector` — Nodes & Pods telemetry)
   - `private` (`PrivateServerConnector` + `prometheus_parser.py` — Prometheus Node Exporter HTTP scrape parsing real CPU idle/user counters and memory sensors)

### Project Reconciliation & Capabilities (`project_reconciler.py`, `provider_catalog.py`)
- Discovered resources map into isolated `CloudProject` records (`uq_connection_external_project`).
- `GET /api/v1/projects/{project_id}/metrics` inspects provider capabilities so each project screen renders **only** metrics supported by its platform (e.g., Supabase shows PostgreSQL activity, query stats, execution time, slow queries, errors, connections, API requests, storage; AWS/Azure/GCP show CPU, memory, disk, network, and cloud alarms; Docker shows container CPU/memory/network and excludes unsupported disk percentage tabs).

---

## 6. Database Schema & Persistence Architecture (`backend/app/models/entities.py`)

`cloudsentinel.db` uses SQLite **WAL Mode** with foreign keys enabled (`init_db.py`).

```mermaid
erDiagram
    CLOUD_CONNECTIONS ||--o{ CLOUD_PROJECTS : owns
    CLOUD_CONNECTIONS ||--o{ CLOUD_RESOURCES : discovers
    CLOUD_CONNECTIONS ||--o{ COLLECTION_JOBS : schedules
    CLOUD_PROJECTS ||--o{ CLOUD_RESOURCES : groups
    CLOUD_PROJECTS ||--o{ ALERTS : scopes
    CLOUD_PROJECTS ||--o{ INCIDENTS : tracks
    CLOUD_PROJECTS ||--o{ SECURITY_EVENTS : logs
    CLOUD_RESOURCES ||--o{ INFRASTRUCTURE_METRICS : records
    CLOUD_RESOURCES ||--o{ RESOURCE_METRIC_AGGREGATES : summarizes
    CLOUD_RESOURCES ||--o{ ALERTS : triggers
    CLOUD_RESOURCES ||--o{ INCIDENTS : experiences
    CLOUD_RESOURCES ||--o{ REMEDIATION_ACTIONS : receives
    CLOUD_RESOURCES ||--o| CLOUD_RESOURCE_METADATA : extends
    INCIDENTS ||--o{ INCIDENT_INVESTIGATIONS : traces
    INCIDENTS ||--o{ REMEDIATION_ACTIONS : proposes
```

| Table Name | Primary Entity & Purpose | Key Columns & Relationships |
|---|---|---|
| `cloud_connections` | Saved cloud/platform accounts | `id`, `name` (unique), `provider`, `account_id`, `credential_ref` (`vault://...`), `region`, `status`, `last_verified_at`, `last_sync_at` |
| `cloud_projects` | Isolated workspace per discovered/connected project | `id`, `connection_id` (FK), `provider`, `external_project_id`, `name`, `region`, `connection_status`, `health_status`, `last_sync_at` |
| `cloud_resources` | Compute instances, databases, pods, or containers | `id`, `connection_id` (FK), `project_id` (FK), `provider`, `resource_id`, `resource_name`, `resource_type`, `region`, `status`, `ip_address`, `instance_type` |
| `infrastructure_metrics` | Time-series resource telemetry samples | `id`, `resource_id` (FK), `timestamp`, `cpu_usage_percent`, `memory_usage_percent`, `disk_usage_percent`, `network_in_bytes`, `network_out_bytes`, `disk_read_bytes`, `disk_write_bytes`, `source`, `freshness` |
| `resource_metric_aggregates` | Downsampled rollups per metric window | `resource_id` (FK), `period_start`, `period_end`, `metric_name`, `avg_val`, `min_val`, `max_val`, `sample_count` |
| `alerts` | Firing, acknowledged, and resolved threshold alerts | `id`, `resource_id` (FK), `project_id` (FK), `rule_name`, `metric_name`, `threshold`, `observed_value`, `severity`, `status`, `triggered_at`, `resolved_at` |
| `incidents` | Tracked incidents across the Task Pipeline | `id`, `incident_number` (`INC-XXXX`), `title`, `description`, `provider`, `resource_id` (FK), `project_id` (FK), `severity`, `status`, `root_cause`, `ai_investigation_status`, `recommended_action` |
| `incident_investigations` | Per-agent reasoning traces tied to incidents | `id`, `incident_id` (FK), `agent_name`, `reasoning_trace`, `findings`, `confidence_score`, `evidence_data`, `created_at` |
| `remediation_actions` | Queued, approved, executed, or rejected fixes | `id`, `incident_id` (FK), `resource_id` (FK), `action_type`, `target`, `parameters`, `risk_level`, `status`, `requires_approval`, `approved_by`, `execution_output` |
| `security_events` | Advisor/audit security findings per project/provider | `id`, `project_id` (FK), `provider`, `event_name`, `source_ip`, `actor`, `resource_arn`, `risk_score`, `severity`, `details`, `occurred_at` |
| `collection_jobs` | Background discovery & metric sync execution audit | `id`, `job_type`, `connection_id` (FK), `project_id` (FK), `status`, `records_ingested`, `error_message`, `started_at`, `finished_at` |
| `application_settings` | Persisted runtime configuration KV pairs | `id`, `key` (e.g., `ollama_model`, `autonomous_remediation`, `metrics_interval_seconds`), `value`, `category` |
| `user_preferences` | UI & operator preferences | `id`, `key`, `value`, `updated_at` |
| `audit_logs` | Immutable governance and remediation audit log | `id`, `action`, `actor`, `entity_type`, `entity_id`, `details`, `timestamp` |
| `ml_model_metadata` | Trained Isolation Forest model artifact index | `model_name`, `model_type`, `target_resource_id`, `artifact_path`, `training_sample_count`, `trained_at` |
| `cloud_resource_metadata` | Extra JSON tags, configuration, and OS strings | `resource_id` (1:1 FK), `tags`, `configuration`, `os_details` |
| `cost_records` | Legacy schema table retained for backward DB migration compatibility (Cost Analytics UI & routes removed) | `connection_id`, `provider`, `service_name`, `amount`, `currency` |

---

## 7. Machine Learning & Forecasting Engine (`backend/app/ml/`)

### 7.1 Multivariate Anomaly Detection (`backend/app/ml/anomaly.py`)
- **Algorithm**: Scikit-Learn `IsolationForest(n_estimators=100, contamination=0.05, random_state=42, n_jobs=1)`.
- **Minimum Data Gate**: `MIN_TRAINING_SAMPLES = 15`. If fewer than 15 samples exist (or CPU values are completely null), scoring returns `insufficient_data` without fabricating anomalies.
- **Engineered Features**: Forward/backward fills contiguous time-series gaps (`ffill`/`bfill`), computes CPU rate of change (`cpu_roc`), 3-sample rolling mean (`cpu_rolling_mean`) & std (`cpu_rolling_std`), network delta (`net_in_roc`), and memory rolling features where available.
- **Persistence**: Serializes trained models via `joblib` under `data/models/isolation_forest_<resource_id>.joblib`.

### 7.2 Predictive Capacity Forecaster (`backend/app/ml/forecaster.py`)
- **Algorithm**: Linear regression (`numpy.polyfit(x_hours, y_vals, 1)`) over valid timestamped samples.
- **Minimum Data Gate**: `MIN_FORECAST_SAMPLES = 20`.
- **Outputs**: Slope (`hourly_rate_of_change` in `%/hr`), `trend_direction` (`increasing`, `decreasing`, `stable`), 1h/3h/6h/12h/24h clamped predictions with ±1.96 residual std confidence intervals, and `exhaustion_threshold_hours` to 95% saturation when upward slope > `0.01%/hr`.

---

## 8. Agentic AI & Ollama Subsystem (`backend/app/agents/`, `backend/app/services/ollama_service.py`)

Full details live in [docs/ai-agents.md](ai-agents.md) and [docs/task-pipeline.md](task-pipeline.md).

### 8.1 LangGraph Supervisor Graph (`backend/app/agents/workflow.py`)
`CloudSentinelMultiAgentSystem` compiles a stateful `StateGraph(MultiAgentState)` backed by `SqliteSaver` (`data/langgraph.db`) and `interrupt_before=["remediation_agent"]`:

| Order | Agent ID | Class / Role | Primary Grounded Function |
|---|---|---|---|
| 1 | `monitoring_agent` | `InfrastructureMonitoringAgent` | Reads telemetry for target `resource_id` or entire fleet (`query_infrastructure_status`, `query_top_utilized_resources`) across all connected clouds. |
| 2 | `anomaly_agent` | `AnomalyDetectionAgent` | Runs Isolation Forest against target node or scans all active fleet nodes (`limit=100`) when in fleet scope. |
| 3 | `prediction_agent` | `PredictiveAnalysisAgent` | Runs 24h linear exhaustion forecasting (`cpu_usage_percent`) for target node or across all qualified fleet resources (`>=20` samples). |
| 4 | `log_agent` | `LogAnalysisAgent` | Evaluates latest 20 `audit_logs` & 10 `security_events` for error bursts and high-severity events. |
| 5 | `security_agent` | `SecurityIntelligenceAgent` | Triages cloud advisor/security events (`query_security_audit_events`) without accessing vault secrets. |
| 6 | `root_cause_agent` | `RootCauseAnalysisAgent` | Correlates upstream signals + firing alerts + threshold breaches; invokes local/cloud Ollama when active issues exist, falling back cleanly to deterministic RCA. |
| 7 | `recommendation_agent` | `RecommendationAgent` | Generates operational recommendations and queues non-duplicate safe remediation proposals (`restart_container`, `restart_service`, `recommend_resize`). |
| 8 | `remediation_agent` | `RemediationAgent` | Enforces the safe execution boundary & human-in-the-loop / autonomous approval gate. |

### 8.2 Execution Modes
1. **Manual Single-Agent Execution (`POST /api/v1/ai/agents/{agent_id}/run`)**: Triggered from each agent card's **Run Agent** button or **Run Agent Now** in trace drilldown; executes **only** that specialist node without running the other agents and increments only that agent's counters (`adhoc_counts_today`).
2. **Full Multi-Agent Investigation (`POST /api/v1/ai/investigate/stream` & `/investigate`)**: Triggered by **Run Investigation**; streams SSE events (`run_started`, `agent_started`, `agent_completed`, `investigation_completed`) across the entire supervisor pipeline for all connected infrastructure.
3. **Autonomous Background Triage (`scheduler.py`)**: Detects threshold breaches, Isolation Forest anomalies, or crashed Docker containers, opens `INC-XXXX` incidents, invokes LangGraph, auto-approves/executes safe allowlisted actions when `autonomous_remediation == "true"`, verifies recovery, and closes resolved incidents & alerts.
4. **AI Assistant Chat (`POST /api/v1/ai/chat/stream`)**: Uses compact token-budgeted SQLite telemetry context (`build_optimized_ai_context`), routes cleanly through Ollama (`127.0.0.1:11434`, supporting local, thinking, and `:cloud` models with HTTP 402 fallback), or answers directly from verified telemetry when offline.

---

## 9. Safe Remediation Engine (`backend/app/remediation/executor.py`)

- **Strict Action Allowlist**: `ALLOWED_ACTIONS = ["restart_service", "restart_container", "send_notification", "recommend_resize"]`.
- **Approval & Execution Lifecycle**:
  1. `propose_remediation_action` creates `RemediationAction(status="pending_approval")`.
  2. Operator (`user`) or autonomous policy (`autonomous_ai_agent`) calls `RemediationExecutor.approve_action(...)`, recording `APPROVE_REMEDIATION` in `audit_logs`.
  3. `RemediationExecutor.execute_action(...)` dispatches safe handlers (e.g., `DockerConnector.restart_container()` via Docker Engine API, updating resource status & resolving linked incident/alert), marking status `executed` or `failed` with full `execution_output` and `audit_logs` trace.

---

## 10. Frontend Architecture & Unified White Design System (`frontend/src/`)

Built with **React 18**, **TypeScript**, **Vite 5**, **React Router 6 (`HashRouter`)**, **TanStack Query 5**, **Lucide React**, and **Recharts**.

### 10.1 Global Design Tokens & Reusable Primitives
- **Tokens**: `frontend/src/styles/tokens.css` & `frontend/src/index.css` define unified light surfaces (`#FFFFFF`, `#F5F7FA` canvas), typography scale, shadows, radii, and classes (`.cs-card`, `.cs-card-interactive`, `.cs-btn-primary`, `.cs-btn-secondary`, `.cs-label`, `.cs-section-title`, `.cs-select`).
- **Layout Shell**: `AppShell.tsx` + collapsible `Sidebar.tsx` + clean `Header.tsx` + `PageContainer.tsx` + `PageHeader.tsx` + `Breadcrumbs.tsx`.
- **Common Primitives (`components/common/`)**: `MetricCard`, `StatusBadge`, `SearchInput`, `FilterBar`, `TimeRangeSelector`, `DataTable`, `PaginationControls`, `EmptyState`, `LoadingState`, `ErrorBanner`, `ConfirmDialog`, `SlideOverPanel`, `ToastContainer`.
- **Chart Components (`components/charts/`)**: `ChartContainer`, `ObservabilityLineChart`, `ObservabilityAreaChart`, `ObservabilityBarChart` sharing `chartTheme.ts`.

### 10.2 Application Routes & Modules

| Navigation Group | Route | Page Component | Primary Functionality |
|---|---|---|---|
| **AI & Intelligence** | `/ai-intelligence` | `AIIntelligencePage` | Specialist agent grid with individual **Run Agent** actions, trace inspector, fleet-wide **Run Investigation**, and 5-stage **Task Pipeline** Kanban board. |
| **AI & Intelligence** | `/assistant` | `AIAssistantPage` | Streaming grounded Ollama Copilot chat with markdown/chart rendering and session history. |
| **AI & Intelligence** | `/incidents` | `IncidentsPage` | Task Pipeline list & detail drilldown, manual RCA trigger, remediation approval/rejection. |
| **Observability** | `/` | `OverviewPage` | Fleet KPI summary, telemetry trend chart, active providers, recent tasks, and **Poll Metrics Now**. |
| **Observability** | `/inventory` | `InventoryPage` | Unified cross-cloud resource table with filters, status inspection, and slide-over details. |
| **Observability** | `/projects` | `ProjectsExplorerPage` | Dynamic multi-provider project cards with provider/status filters, search, and quick links. |
| **Observability** | `/projects/:projectId/metrics` | `ProjectMetricsPage` | Dedicated project metrics explorer with **Collect Now**, **Refresh**, `15m`/`1h`/`6h`/`24h` selector, provider-specific charts, and predictive runway card. |
| **Observability** | `/projects/:projectId/{resources,alerts,logs}` | `ProjectResourcesPage`, `ProjectAlertsPage`, `ProjectLogsPage` | Project-isolated resource table, firing/resolved alerts, and severity-filterable audit logs. |
| **Governance & Cloud** | `/connections` | `ConnectionsPage` | Configure, validate, sync, test, and remove connections across all 14 supported providers. |
| **Governance & Cloud** | `/reports` | `ReportsPage` | Live category preview (`Infrastructure Health`, `Incidents Summary`, `Compliance & Audit Log`) with automatic download in **PDF**, **CSV**, **JSON**, and **Markdown**. |
| **Governance & Cloud** | `/settings` | `SettingsPage` | Ollama model selection, polling intervals, autonomous remediation toggle, vault diagnostics, SQLite backup & restore. |

*(Legacy routes `/monitoring`, `/metrics-explorer`, `/security`, and `/costs` cleanly redirect to `/projects` or `/`.)*

---

## 11. Backend REST & SSE API Reference (`/api/v1`)

All endpoints except `/api/v1/health` require header `X-CloudSentinel-Token: <session_token>`.

| Router Prefix | Key Endpoints | Purpose |
|---|---|---|
| `/api/v1/health` | `GET /health` | Unauthenticated liveness probe for Electron lifecycle supervision. |
| `/api/v1/connections` | `GET /`, `POST /{provider}`, `POST /{id}/test`, `POST /{id}/sync`, `DELETE /{id}` | Connection CRUD across 14 providers, credential validation, and project/resource sync. |
| `/api/v1/projects` | `GET /`, `GET /{id}`, `POST /{id}/collect`, `GET /{id}/metrics`, `GET /{id}/resources`, `GET /{id}/alerts`, `GET /{id}/logs` | Strict project-scoped observability workspace APIs. |
| `/api/v1/resources` | `GET /`, `GET /{id}`, `GET /{id}/metrics`, `GET /{id}/forecast` | Cross-fleet resource inventory, raw telemetry windows, and linear capacity forecasts. |
| `/api/v1/monitoring` | `GET /overview`, `GET /health`, `POST /collect`, `GET /security/events`, `POST /security/sync` | Fleet telemetry summary, on-demand polling, and security advisor ingestion. |
| `/api/v1/incidents` | `GET /`, `POST /`, `GET /{id}`, `POST /{id}/investigate` | Incident creation, state tracking, and targeted LangGraph investigation. |
| `/api/v1/ai` | `GET /status`, `GET /models`, `POST /model`, `POST /chat`, `POST /chat/stream`, `GET /agents/status`, `POST /agents/{agent_id}/run`, `POST /investigate`, `POST /investigate/stream` | Ollama status/model management, streaming Copilot chat, single-agent manual runs, and streaming LangGraph investigations. |
| `/api/v1/remediation` | `GET /actions`, `POST /{id}/approve`, `POST /{id}/reject` | Safe remediation review queue and controlled execution triggers. |
| `/api/v1/reports` | `GET /`, `POST /export`, `GET /download` | Report data preview, server-side export (`pdf`, `csv`, `json`, `md`), and authenticated file download. |
| `/api/v1/settings` | `GET /`, `PATCH /`, `POST /backup`, `POST /restore` | Runtime configuration updates and SQLite hot backup/restore. |

---

## 12. Security Model & Credential Vault (`backend/app/credentials/vault.py`, `backend/app/security/auth.py`)

1. **Loopback & Per-Session Token Auth**: Backend rejects requests lacking `X-CloudSentinel-Token` matching the ephemeral Electron session token; CORS and navigation rules block untrusted remote origins.
2. **OS-Native Credential Vault (`CredentialVault`)**:
   - Probes OS keyring (`Windows Credential Manager`, `macOS Keychain`, `Linux Secret Service`) under service `CloudSentinelAI`.
   - When keyring is unavailable (e.g., headless CI), automatically derives a 256-bit key via `PBKDF2HMAC(SHA256, iterations=100000)` + per-install random 16-byte salt (`.vault_salt`) and encrypts payloads using **AES-256-GCM** inside `DATA_DIR/.vault/`.
   - **Never stores plaintext credentials** in SQLite (`cloud_connections.credential_ref` holds only the keyring key) or logs.

---

## 13. Verification, Build & Deployment

| Verification Layer | Command / Scope | Current Verified Baseline |
|---|---|---|
| **Backend Automated Suite** | `$env:PYTHONPATH="backend"; .\.venv\Scripts\python.exe -m pytest backend\tests -v` | **44 passed** across connectors, Windows Docker pipe fallback, Supabase Prometheus metrics, project isolation, ML anomaly/forecasting, LangGraph single & fleet execution, Ollama 402 fallback, autonomous Docker self-healing, reports (`pdf`/`csv`/`json`/`md`), and credential vault. |
| **Frontend Build** | `npm run build --prefix frontend` (`tsc && vite build`) | Zero TypeScript errors; produces Vite production bundle in `frontend/dist/`. |
| **Desktop TypeScript Build** | `npm run build:ts --prefix desktop` | Compiles Electron main/preload/backend-manager TypeScript into `desktop/dist/`. |
| **Live End-to-End Browser Verification** | Headless Chrome CDP against `frontend/dist` + isolated SQLite snapshot | Zero console errors, zero uncaught exceptions, zero HTTP errors across Overview, Resource Inventory, Projects Explorer, Project Metrics/Resources/Alerts/Logs, Your AI Team, Task Pipeline, Cloud Connections, Reports, Settings, and AI Assistant. |
