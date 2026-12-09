# CloudSentinel AI — Architecture Specification

## 1. System Vision & Principles

**CloudSentinel AI** is a local-first unified multi-cloud infrastructure monitoring, AI-based anomaly detection, predictive analytics, and autonomous incident response desktop application.

### Core Architectural Principles:
1. **Local-First Control Plane**: All metrics, incidents, logs, investigations, and configuration data remain strictly on the user's local machine in SQLite WAL and the OS native keyring.
2. **Unified 14-Provider Observability & Projects Explorer**: First-class support for AWS, GCP, Azure, OCI, DigitalOcean, Hetzner, Render, Cloudflare, Vercel, Supabase, Fly.io, Docker Engine, Kubernetes, and Private Linux/Prometheus nodes with project-isolated workspaces (`/projects/:projectId/metrics|resources|alerts|logs`).
3. **True Anomaly Detection & Predictive ML**: Real Scikit-learn (`IsolationForest`) and time-series forecasting, rejecting synthetic or fabricated metrics.
4. **Autonomous Agentic AI via Ollama & LangGraph**: Autonomous alert/anomaly/Docker-crash detection dispatching a 7-agent supervisor with SQLite checkpointing, Ollama local/cloud LLM reasoning, and human-in-the-loop remediation gates.
5. **Defense-in-Depth Local Security**: Per-session dynamic API token authentication, `127.0.0.1` binding only, context isolation, hardened preload scripts, and OS native keyring storage for cloud credentials.

---

## 2. High-Level System Architecture

```mermaid
flowchart TB
    subgraph DesktopShell["Desktop Shell (Electron)"]
        MainProcess["Electron Main Process<br/>• Window Lifecycle<br/>• Backend Process Manager<br/>• Native Menus & Notifications"]
        Preload["Secure Context Bridge (Preload)<br/>• Token Injection<br/>• Sanitized IPC Only"]
    end

    subgraph FrontendApp["React Frontend (Vite + TypeScript)"]
        UI["React 18 / White Design System / Recharts / Lucide<br/>• Overview Dashboard & Resource Inventory<br/>• Projects Explorer & Project Metrics/Resources/Alerts/Logs<br/>• Your AI Team, AI Assistant & Task Pipeline<br/>• Cloud Connections, Cost Analytics, Reports & Settings"]
    end

    subgraph LocalBackend["Python 3.12+ Backend (FastAPI + Uvicorn)"]
        API["FastAPI HTTP Server<br/>• 127.0.0.1 Binding Only<br/>• Token Authentication (Per-Session)<br/>• Strict CORS"]
        CoreEngine["Monitoring & Project Reconciler<br/>• Provider-agnostic metric schema<br/>• Missing metric flags (No zero-substitution)<br/>• Unit & timestamp standardization"]
        Worker["Autonomous Background Scheduler (APScheduler)<br/>• Resource Discovery (15m) & Metrics Polling<br/>• Threshold, Isolation Forest & Docker Crash Evaluation<br/>• Auto-Dispatches Multi-Agent Investigation"]
        ML["ML Pipeline (Scikit-Learn / NumPy)<br/>• Isolation Forest Anomaly Detection<br/>• Trend & Exhaustion Forecasting"]
        Agents["LangGraph Multi-Agent Engine<br/>• Supervisor Coordinator + 7 Domain Agents<br/>• Ollama HTTP Client (127.0.0.1:11434)<br/>• Human Approval Interrupts & Docker Remediation"]
    end

    subgraph LocalStorage["Local Storage Layer"]
        DB["SQLite: cloudsentinel.db (WAL Mode)<br/>• Connections, Projects, Resources, Metrics, Alerts, Incidents, Settings"]
        GraphDB["SQLite: langgraph.db<br/>• Agent State Checkpoints & Workflow History"]
        Keyring["OS Credential Manager (Python Keyring)<br/>• Windows Credential Manager / Keychain / Secret Service"]
    end

    subgraph ExternalCloud["Monitored Targets & LLM Runtime"]
        AWS["AWS / GCP / Azure / OCI"]
        PaaS["Render / Supabase / Cloudflare / Vercel / Fly.io"]
        Infra["Docker Engine / Kubernetes / Prometheus"]
        LocalOllama["Ollama Daemon (127.0.0.1:11434)<br/>• Local & Cloud Tags (qwen3.5, llama3.2, etc.)"]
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
    CoreEngine --> Infra
```

---

## 3. Five Core Services

### Service 1: Electron Desktop Shell
* **Location**: `desktop/`
* **Responsibilities**:
  - Initializes the desktop window (`BrowserWindow`) with strict security headers.
  - Generates a cryptographically strong UUID4 `app_token` on every application boot.
  - Spawns the local Python backend process as a child process, passing the token via standard input or environment variable, and checks readiness on `/api/v1/health`.
  - Enforces `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, and `webSecurity: true`.
  - Exposes safe, typed IPC methods to the preload script (window controls, app version, native desktop notifications).
  - Handles graceful backend termination (`SIGTERM` followed by `SIGKILL` if unresponsive) on app exit.

### Service 2: React Frontend
* **Location**: `frontend/`
* **Tech Stack**: React 18, TypeScript, Vite, Tailwind CSS, CSS Design Tokens (`src/styles/tokens.css`), Lucide React, React Router 6, TanStack Query 5, Recharts.
* **Responsibilities**:
  - Unified enterprise white-theme SaaS dashboard across 10 primary routes (`Your AI Team`, `AI Assistant`, `Task Pipeline`, `Overview`, `Resource Inventory`, `Projects Explorer`, `Cloud Connections`, `Cost Analytics`, `Reports`, `Settings`) plus per-project workspaces (`/projects/:projectId/metrics|resources|alerts|logs`).
  - Interactive provider-specific time-series charts with normalized units and no fabricated values.
  - Natural-language conversational AI assistant connected to the local LangGraph supervisor & Ollama streaming inference.
  - Incident investigation center displaying root-cause analyses, evidence chains, and human-in-the-loop approval buttons for safe remediation.

### Service 3: Local Python Backend
* **Location**: `backend/app/`
* **Tech Stack**: Python 3.12+, FastAPI, Uvicorn, SQLAlchemy 2.0 (asyncio + aiosqlite), Pydantic v2.
* **Responsibilities**:
  - Bound strictly to `127.0.0.1:8765` (or dynamic free port).
  - Validates `X-CloudSentinel-Token` on every non-health endpoint.
  - Provides RESTful routes for connections, projects, inventory, metrics, incidents, ML anomaly detection, LLM chat, remediation actions, reports, and configuration.
  - Maintains SQLAlchemy ORM models with SQLite foreign keys and WAL mode.

### Service 4: Background Monitoring Worker
* **Location**: `backend/app/workers/`
* **Tech Stack**: APScheduler (`BackgroundScheduler`), asyncio.
* **Responsibilities**:
  - Evaluates CPU/memory thresholds, Isolation Forest anomalies, and Docker container exit/OOM state.
  - Autonomously dispatches LangGraph multi-agent investigations for newly created incidents and persists specialist traces.

### Service 5: Local AI Engine & LangGraph Multi-Agent System
* **Location**: `backend/app/agents/`
* **Tech Stack**: LangGraph, LangChain Core, Ollama HTTP client, SQLite Checkpointer (`langgraph.db`).
* **Responsibilities**:
  - Verifies local/cloud Ollama daemon status (`http://127.0.0.1:11434/api/version` and `/api/tags`).
  - Implements a Supervisor Coordinator agent orchestrating 7 specialized domain agents:
    1. Infrastructure Monitoring Agent
    2. Anomaly Detection Agent
    3. Predictive Analysis Agent
    4. Log Analysis Agent
    5. Security Intelligence Agent
    6. Root Cause Analysis Agent (with Ollama synthesis)
    7. Recommendation & Safe Remediation Gate (with live Docker Engine execution)
  - Persists workflow state in `langgraph.db` with strict deserialization.
  - Gracefully degrades when Ollama is offline (alerts and ML remain fully operational).

---

## 4. Storage Architecture

```
%LOCALAPPDATA%/CloudSentinelAI/ (Windows)
~/.local/share/cloudsentinel/ (Linux)
~/Library/Application Support/CloudSentinel/ (macOS)
├── cloudsentinel.db          # Main SQLite database (WAL mode)
├── cloudsentinel.db-wal      # WAL journal
├── cloudsentinel.db-shm      # Shared memory
├── langgraph.db              # Separate SQLite database for agent checkpoints
├── models/                   # Persisted Scikit-learn models (IsolationForest)
├── reports/                  # Generated PDF/CSV/JSON reports
├── logs/                     # Application logs (backend.log, electron.log)
└── backups/                  # Database backups (.db.gz)
```

### SQLite Hardening Settings:
```sql
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA busy_timeout = 10000;
PRAGMA foreign_keys = ON;
PRAGMA cache_size = -64000; -- 64MB cache
```

---

## 5. Security & Isolation Matrix

| Boundary | Enforcement Mechanism | Failure Policy |
| :--- | :--- | :--- |
| **Electron -> Renderer** | `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true` | Preload exposes only verified IPC methods |
| **Renderer -> Backend** | `127.0.0.1` binding, `X-CloudSentinel-Token` header validation | HTTP 401 Unauthorized, immediate request drop |
| **Backend -> Secrets** | OS Keyring (Windows Credential Manager / Keychain / Secret Service) | Fallback to PBKDF2-derived AES-256-GCM vault with master password |
| **Agents -> Cloud Write** | Human-in-the-loop interrupt in LangGraph; explicit user approval | Remediation actions require operator approval |
| **Agent -> Execution** | Arbitrary shell execution prohibited; allowlisted discrete operations only | Command rejection with security audit log |
| **Ollama Model Access** | Local `127.0.0.1:11434` only; prompt scrubbing removes secret keys | Credentials never forwarded in prompts |
