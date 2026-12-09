# CloudSentinel AI — Architecture Specification

## 1. System Vision & Core Principles

**CloudSentinel AI** is a professional, local-first unified multi-cloud infrastructure monitoring, AI-based anomaly detection, predictive analytics, and intelligent incident response desktop application.

### Guiding Principles
1. **Local-First Control Plane**: All metrics, incidents, logs, investigations, and configuration data remain strictly on the user's local machine in SQLite WAL and the OS native keyring.
2. **Unified Multi-Cloud & Container Observability**: Support for 14 platforms (AWS, GCP, Azure, OCI, DigitalOcean, Hetzner, Render, Cloudflare, Vercel, Supabase, Fly.io, Docker Engine, Kubernetes, and Private Linux/Prometheus).
3. **True Anomaly Detection & Predictive ML**: Real Scikit-learn (Isolation Forest) and time-series resource exhaustion forecasting, rejecting synthetic or hardcoded metrics.
4. **Autonomous Agentic AI via Ollama & LangGraph**: Autonomous alert/anomaly/Docker-crash detection dispatching a 7-agent supervisor with SQLite checkpointing, Ollama reasoning, and human-in-the-loop remediation execution.
5. **Defense-in-Depth Local Security**: Per-session dynamic API token authentication, `127.0.0.1` binding only, context isolation, hardened preload scripts, and OS keyring storage.

---

## 2. High-Level Architecture Diagram

```mermaid
flowchart TB
    subgraph DesktopShell["Desktop Shell (Electron 31)"]
        MainProcess["Electron Main Process<br/>• Window Lifecycle<br/>• Backend Process Manager<br/>• Native Desktop Notifications"]
        Preload["Hardened ContextBridge Preload<br/>• Dynamic Token Injection<br/>• Sanitized IPC Only"]
    end

    subgraph FrontendApp["React Frontend (Vite 5 + TypeScript)"]
        UI["White Enterprise Design System<br/>• Overview & Resource Inventory<br/>• Projects Explorer & Project Metrics<br/>• Your AI Team, AI Assistant & Task Pipeline<br/>• Cloud Connections, Cost Analytics, Reports & Settings"]
    end

    subgraph LocalBackend["Python 3.12+ Backend (FastAPI + Uvicorn)"]
        API["FastAPI HTTP Server<br/>• 127.0.0.1 Loopback Only<br/>• Token Authentication<br/>• Strict CORS Whitelist"]
        CoreEngine["Monitoring & Project Reconciler<br/>• Provider-agnostic UnifiedMetricSample<br/>• Missing metric flags (No zero-substitution)"]
        Worker["Autonomous Scheduler (APScheduler)<br/>• Discovery, Collection & Alert Evaluation<br/>• ML Anomaly & Docker Crash Triggering"]
        ML["ML Pipeline (Scikit-Learn / NumPy)<br/>• Isolation Forest Anomaly Detection<br/>• Trend & Exhaustion Forecasting"]
        Agents["LangGraph Multi-Agent Engine<br/>• Supervisor + 7 Domain Agents<br/>• Ollama LLM (127.0.0.1:11434)<br/>• Human Approval Gate & Docker Remediation"]
    end

    subgraph LocalStorage["Local SQLite & OS Vault Storage"]
        DB["SQLite: cloudsentinel.db (WAL Mode)<br/>• Normalized Relational Tables"]
        GraphDB["SQLite: langgraph.db<br/>• Multi-Agent Checkpoints & Workflow History"]
        Keyring["OS Credential Vault<br/>• Windows Credential Manager / Keychain / Secret Service"]
    end

    subgraph ExternalCloud["Monitored Targets & Local LLM"]
        AWS["AWS / GCP / Azure / OCI"]
        PaaS["Render / Supabase / Cloudflare / Vercel / Fly.io"]
        PrivateHost["Docker Engine / Kubernetes / Prometheus"]
        LocalOllama["Ollama Daemon (127.0.0.1:11434)<br/>• Local & Cloud Models (qwen3.5, llama3.2, etc.)"]
    end

    MainProcess -->|Spawns & Monitors| API
    MainProcess -->|Loads UI via file:/// or Vite Dev| FrontendApp
    Preload -->|Bridge APIs| FrontendApp
    FrontendApp -->|Authorized REST & SSE| API
    API --> CoreEngine
    CoreEngine --> DB
    Worker --> CoreEngine
    Worker --> ML
    Worker --> Agents
    Agents --> GraphDB
    Agents --> LocalOllama
    CoreEngine --> Keyring
    CoreEngine --> AWS
    CoreEngine --> PaaS
    CoreEngine --> PrivateHost
```

---

## 3. Five Core Application Services

### Service 1: Electron Desktop Shell
* **Location**: `desktop/`
* **Responsibilities**:
  - Initializes the desktop window (`BrowserWindow`) with strict security settings (`contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`).
  - Generates a cryptographically strong token on every application boot.
  - Spawns the local Python backend process as a child process and polls readiness on `/api/v1/health`.
  - Exposes typed, sanitized IPC methods via `desktop/main/preload.ts`.
  - Handles graceful backend termination (`SIGTERM` followed by `SIGKILL` timeout) on window closure.

### Service 2: React Frontend
* **Location**: `frontend/`
* **Tech Stack**: React 18, TypeScript, Vite, Tailwind CSS, CSS Design Tokens, Lucide React, React Router 6, TanStack Query 5, Recharts.
* **Responsibilities**:
  - Enterprise white-theme observability views: Overview, Resource Inventory, Projects Explorer (+ project-specific Metrics/Resources/Alerts/Logs), Your AI Team, AI Assistant, Task Pipeline, Cloud Connections, Cost Analytics, Reports, and Settings.
  - Interactive provider-specific time-series charts without fabricated values.
  - Conversational AI assistant connected to the LangGraph supervisor and Ollama.
  - Human-in-the-loop incident remediation approval workflows with evidence audit trails.

### Service 3: Local Python Backend
* **Location**: `backend/app/`
* **Tech Stack**: Python 3.12+, FastAPI, Uvicorn, SQLAlchemy 2.0 (asyncio + aiosqlite), Pydantic v2.
* **Responsibilities**:
  - Bound strictly to `127.0.0.1:8765` (loopback only).
  - Validates `X-CloudSentinel-Token` on every non-health endpoint using constant-time string comparison (`secrets.compare_digest`).
  - RESTful API routers for connections, resources, monitoring, incidents, AI/agent workflows, remediation, reporting, and settings.

### Service 4: Background Collector & Worker
* **Location**: `backend/app/workers/scheduler.py`
* **Tech Stack**: APScheduler (BackgroundScheduler), Asyncio.
* **Responsibilities**:
  - Operates as a daemon independent of UI rendering.
  - Non-overlapping job execution with `coalesce=True` and `max_instances=1`.
  - Job cadences:
    - Resource discovery: every 15 minutes.
    - Cloud metrics ingestion: every 5 minutes.
    - Private server metrics: every 60 seconds.
    - Alert evaluation: every 60 seconds.
    - Daily retention cleanup and metric rollups.

### Service 5: Local AI Engine & LangGraph Multi-Agent System
* **Location**: `backend/app/agents/`
* **Tech Stack**: LangGraph, LangChain Core, Ollama Local API, SQLite Checkpointer (`langgraph.db`).
* **Responsibilities**:
  - Supervisor orchestrates 7 specialized domain agents:
    1. **Monitoring Agent**: Telemetry querying and threshold analysis.
    2. **Anomaly Agent**: Isolation forest anomaly scoring.
    3. **Prediction Agent**: Time-to-exhaustion forecasting.
    4. **Logs Agent**: CloudWatch/GCP/Azure activity and error log analysis.
    5. **Security Agent**: Security events, IAM changes, policy drift.
    6. **Root Cause Analysis (RCA) Agent**: Multi-domain hypothesis synthesis.
    7. **Remediation Agent**: Safe plan generation subject to human approval.
  - Graceful degradation when Ollama is offline (rule-based fallback findings).
