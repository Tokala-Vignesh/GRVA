# AI Agents in CloudSentinel AI — What, Why & How

CloudSentinel AI uses a **Supervisor + Specialist Multi-Agent System** built on **LangGraph**, **Scikit-Learn**, **SQLite WAL telemetry**, and **Ollama** to continuously monitor, diagnose, predict, and autonomously heal connected multi-cloud and local infrastructure.

---

## 1. Why CloudSentinel AI Uses Multi-Agent Architecture

Instead of relying on one fragile prompt or a single monolithic script, observability problems span multiple domains (time-series CPU/memory telemetry, statistical outlier detection, trend forecasting, audit logs, security events, LLM root-cause synthesis, and safe execution). Separating these concerns into dedicated **specialist agents** gives four major benefits:

1. **Zero Fabricated Metrics**: Data-gathering agents query only verified SQLite tables (`cloud_connections`, `cloud_resources`, `infrastructure_metrics`, `alerts`, `incidents`, `security_events`, `audit_logs`), so conclusions stay grounded in real observed state.
2. **Deterministic Math + Statistical ML + LLM Reasoning**: Threshold checks and Scikit-Learn `IsolationForest` / linear regression run deterministically in milliseconds; Ollama is invoked selectively for rich root-cause explanation and natural-language synthesis when needed.
3. **Composable Execution (Single Agent or Full Pipeline)**: You can run **one agent manually** to inspect a specific signal (e.g., anomaly scan only or log scan only), trigger a **full 7-agent investigation** across all connected clouds, or let the **autonomous background worker** trigger pipelines whenever alerts fire.
4. **Safety Guardrails & Auditability**: Checkpointed graph state in `langgraph.db` and execution records in `audit_logs` ensure destructive cloud operations remain prohibited and only allowlisted remediations run.

---

## 2. Architecture Overview

```mermaid
flowchart TB
    Trigger["Triggers:<br/>1) Manual Single-Agent Run (/ai/agents/{id}/run)<br/>2) Full Investigation (/ai/investigate/stream)<br/>3) Autonomous Worker Loop (scheduler.py)"]

    Sup["Supervisor Node (node_supervisor)<br/>Routes shared MultiAgentState in dependency order"]

    M["1. Monitoring Agent<br/>(InfrastructureMonitoringAgent)"]
    A["2. Anomaly Detection Agent<br/>(AnomalyDetectionAgent)"]
    P["3. Predictive Analysis Agent<br/>(PredictiveAnalysisAgent)"]
    L["4. Log Analysis Agent<br/>(LogAnalysisAgent)"]
    S["5. Security Agent<br/>(SecurityIntelligenceAgent)"]
    R["6. Root Cause Analysis Agent<br/>(RootCauseAnalysisAgent)"]
    Rec["7. Recommendation Agent<br/>(RecommendationAgent)"]
    Rem["8. Remediation Agent<br/>(RemediationAgent)"]

    Trigger --> Sup
    Sup --> M --> Sup
    Sup --> A --> Sup
    Sup --> P --> Sup
    Sup --> L --> Sup
    Sup --> S --> Sup
    Sup --> R --> Sup
    Sup --> Rec --> Sup
    Sup --> Rem
```

- **State & Checkpointing**: `backend/app/agents/state.py` defines `MultiAgentState`. Checkpoints persist in `data/langgraph.db` via `SqliteSaver`.
- **Supervisor & Nodes**: `backend/app/agents/workflow.py` implements `CloudSentinelMultiAgentSystem`.
- **Grounded Agent Tools**: `backend/app/agents/tools.py` provides read/query wrappers and remediation proposal helpers.
- **ML Models**: `backend/app/ml/anomaly_detector.py` (`IsolationForest`) and `backend/app/ml/forecaster.py` (24-hour linear exhaustion regression).

---

## 3. Every Agent Explained (What, Why, How)

### 1. Monitoring Agent (`monitoring_agent` / `InfrastructureMonitoringAgent`)
- **What it does:** Collects live inventory counts, resource health statuses, and recent time-series CPU, memory, disk, and network samples from SQLite.
- **Why it exists:** Every downstream ML, prediction, and root-cause agent needs verified baseline telemetry before making judgments.
- **How it works:**
  - When targeting a specific `resource_id`, calls `AgentTools.query_resource_telemetry(resource_id)`.
  - In **Fleet Scope** (`resource_id` unset), calls `AgentTools.query_infrastructure_status()` and `AgentTools.query_top_utilized_resources()` across all connected platforms (`aws`, `render`, `supabase`, `docker`, etc.), classifying running vs. stopped/degraded resources.
- **Tools:** `SQLite Telemetry Store`, `Cloud Resource Inventory`, `Metric Aggregator`.

### 2. Anomaly Detection Agent (`anomaly_agent` / `AnomalyDetectionAgent`)
- **What it does:** Scores infrastructure telemetry for unusual behavior using multivariate machine learning.
- **Why it exists:** Static rules (`CPU > 90%`) miss subtle multi-metric deviations (e.g., sudden memory spike + latency jump together).
- **How it works:**
  - Fits/loads a Scikit-Learn **Isolation Forest** (`contamination = 0.05`) via `AgentTools.invoke_ml_anomaly_detector(resource_id)` whenever a resource has **at least 15 historical samples**.
  - In Fleet Scope, scans all active resources (`limit=100`) across every connected cloud and aggregates any anomalous nodes with severity and anomaly score.
- **Tools:** `Scikit-Learn IsolationForest`, `Rolling Feature Extractor`, `ML Model Cache`.

### 3. Predictive Analysis Agent (`prediction_agent` / `PredictiveAnalysisAgent`)
- **What it does:** Forecasts CPU utilization trends over the next 24 hours and estimates hours remaining before reaching critical thresholds (95%).
- **Why it exists:** Prevents outages proactively before capacity saturates completely.
- **How it works:**
  - Calls `AgentTools.invoke_predictive_forecaster(resource_id, "cpu_usage_percent")` using linear trend regression on resources with **at least 20 samples**.
  - In Fleet Scope, evaluates all active resources across connected platforms and reports trend slopes (`%/hr`) and earliest projected breach window.
- **Tools:** `Linear Trend Forecaster` (`backend/app/ml/forecaster.py`).

### 4. Log Analysis Agent (`log_agent` / `LogAnalysisAgent`)
- **What it does:** Examines recent platform audit trails and security event streams for operational errors or burst failures.
- **Why it exists:** High CPU or crashed containers often correlate with configuration changes, failed syncs, or recurring advisor warnings.
- **How it works:** Queries the latest 20 `audit_logs` rows and 10 `security_events` rows from SQLite (`SyncSessionLocal`), counts `critical`/`high` events, and attaches recent action traces to `MultiAgentState`.
- **Tools:** `SQLite AuditLog Reader`, `SecurityEvent Scanner`.

### 5. Security Agent (`security_agent` / `SecurityIntelligenceAgent`)
- **What it does:** Triages cloud security, advisor, and privilege events (such as Supabase RLS warnings or AWS CloudTrail findings).
- **Why it exists:** Separates security misconfigurations or suspicious API activity from pure performance incidents.
- **How it works:** Calls `AgentTools.query_security_audit_events(limit=10)` (read-only; never reads or exposes secrets from the OS credential vault) and surfaces high/critical findings for root-cause correlation.
- **Tools:** `Security Audit Store`, `Severity Classifier`.

### 6. Root Cause Analysis Agent (`root_cause_agent` / `RootCauseAnalysisAgent`)
- **What it does:** Correlates findings from telemetry, alerts, ML anomalies, forecasts, logs, and security streams into one clear diagnosis.
- **Why it exists:** Raw numbers alone require correlation to answer *why* an incident happened or summarize overall fleet health.
- **How it works:**
  - Inspects `agent_findings` produced upstream, checks active `firing` alerts and threshold breaches (`CPU > 85%` or `Memory > 90%`), and builds grounded synthesis statements.
  - When an anomaly or incident is active and Ollama is reachable (`127.0.0.1:11434`), calls the configured Ollama model (`qwen3.5:2b`, `llama3.2`, cloud models, etc.) with compact grounded facts to enrich the explanation; falls back cleanly to deterministic telemetry synthesis if Ollama is offline or out of credits.
- **Tools:** `LangGraph State Synthesis`, `Telemetry/ML/Log Correlator`, `Ollama LLM Runtime`.

### 7. Recommendation Agent (`recommendation_agent` / `RecommendationAgent`)
- **What it does:** Produces actionable next steps and prepares safe, allowlisted remediation proposals when anomalies or active incidents require recovery.
- **Why it exists:** Translates diagnosis into concrete operational actions without allowing unsafe arbitrary commands.
- **How it works:**
  - Based on provider/resource type:
    - **Docker containers (`docker`)**: prepares `restart_container` (`docker restart <name>` via Docker Engine API).
    - **Private Linux nodes (`private`)**: prepares `restart_service` (`node_exporter`).
    - **Cloud VMs / Managed PaaS**: prepares `recommend_resize` advisory.
  - Queues non-duplicate `RemediationAction` records via `AgentTools.propose_remediation_action(...)`.
- **Tools:** `Policy Validator`, `Remediation Proposal Queue`.

### 8. Remediation Agent (`remediation_agent` / `RemediationAgent`)
- **What it does:** Enforces the execution safety boundary before any action mutates live infrastructure.
- **Why it exists:** Ensures automated fixes never run unvalidated destructive commands.
- **How it works:**
  - LangGraph compiles with `interrupt_before=["remediation_agent"]` for controlled safety checks.
  - In **Autonomous Mode** (`autonomous_remediation = "true"` in `application_settings`), the background worker (`backend/app/workers/scheduler.py`) automatically approves and executes low-risk allowlisted actions (such as restarting an exited Docker container), logs execution output in `audit_logs`, and resolves the linked incident & alert once healthy.
- **Tools:** `LangGraph Interrupt Gate`, `Remediation Executor Allowlist`.

---

## 4. How You Can Run AI Agents

| Execution Mode | Trigger / Endpoint | Behavior |
|---|---|---|
| **Individual Agent (Manual)** | Click **`Run Agent`** on any card (or **`Run Agent Now`** inside its trace page) -> `POST /api/v1/ai/agents/{agent_id}/run` | Runs **only that single agent** and updates only its output & execution counter — does not trigger the other agents. |
| **Full Multi-Agent Investigation** | Click **`Run Investigation`** in **Your AI Team** or **`Launch 7-Agent RCA`** in **Overview** -> `POST /api/v1/ai/investigate/stream` | Streams live SSE progress across the full LangGraph supervisor workflow for all connected clouds/resources. |
| **Autonomous Background Loop** | Automatic APScheduler job in `scheduler.py` | Polls cloud metrics -> detects CPU/Memory breaches, ML anomalies, or crashed Docker containers -> opens incidents -> dispatches LangGraph -> auto-executes safe remediation -> verifies & resolves. |
| **AI Assistant Copilot** | Interactive chat in **AI Assistant** (`/assistant`) -> `POST /api/v1/ai/chat/stream` | Answers operator questions grounded strictly in live SQLite telemetry via local/cloud Ollama models or deterministic fallback. |

---

## 5. Key Implementation Files

- `backend/app/agents/workflow.py` — `CloudSentinelMultiAgentSystem`, LangGraph graph compilation, `run_single_agent`, `run_investigation`, `stream_investigation`, `AGENT_CATALOG`, `TIMELINE_CATALOG`.
- `backend/app/agents/tools.py` — Read-only SQLite telemetry tools, ML detector/forecaster wrappers, remediation proposal helper.
- `backend/app/agents/state.py` — `MultiAgentState` TypedDict shared across nodes.
- `backend/app/api/v1/routes_ai.py` — REST & SSE endpoints (`/ai/agents/status`, `/ai/agents/{agent_id}/run`, `/ai/investigate`, `/ai/investigate/stream`, `/ai/chat/stream`).
- `backend/app/workers/scheduler.py` — Continuous monitoring, incident detection, autonomous triage dispatcher, and safe self-healing loop.
- `frontend/src/pages/AIIntelligencePage.tsx` — **Your AI Team** dashboard, per-agent trace inspector, manual single-agent runners, and live pipeline board.
