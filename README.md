# CloudSentinel AI

> **Local-First Multi-Cloud & Infrastructure Observability, ML Anomaly Detection, Predictive Analytics, and Autonomous LangGraph Incident Response Desktop Application.**

[![Python](https://img.shields.io/badge/Python-3.12%20%7C%203.13%20%7C%203.14-blue.svg)](https://www.python.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.115+-009688.svg)](https://fastapi.tiangolo.com/)
[![Electron](https://img.shields.io/badge/Electron-31.0+-47848F.svg)](https://www.electronjs.org/)
[![React](https://img.shields.io/badge/React-18-61DAFB.svg)](https://react.dev/)
[![SQLite](https://img.shields.io/badge/SQLite-WAL%20Mode-003B57.svg)](https://www.sqlite.org/)
[![LangGraph](https://img.shields.io/badge/LangGraph-Agentic%20AI-FF6F00.svg)](https://langchain-ai.github.io/langgraph/)
[![Ollama](https://img.shields.io/badge/Ollama-Local%20%26%20Cloud%20LLM-black.svg)](https://ollama.ai/)
[![License](https://img.shields.io/badge/License-Apache%202.0-green.svg)](LICENSE)

---

## Key Capabilities

**CloudSentinel AI** unifies multi-cloud monitoring, project-isolated telemetry exploration, machine learning anomaly detection, and autonomous agentic incident response inside a local-first desktop application.

- **100% Local-First Control Plane**: All telemetry, incidents, investigation traces, preferences, and encrypted credentials stay strictly on your machine in SQLite WAL (`cloudsentinel.db`), `langgraph.db`, and your OS native keyring — zero telemetry SaaS accounts required.
- **14 Cloud, PaaS, Container & Infrastructure Connectors**:
  - **Hyperscale Clouds**: Amazon Web Services (AWS EC2 / CloudWatch / S3), Google Cloud Platform (GCP Compute Engine / Cloud Monitoring), Microsoft Azure (Azure VMs / Azure Monitor), Oracle Cloud Infrastructure (OCI)
  - **Developer & VPS**: DigitalOcean, Hetzner Cloud
  - **PaaS & Managed Backends**: Render, Supabase (PostgreSQL activity, SQL queries, storage & API telemetry), Cloudflare, Vercel, Fly.io
  - **Containers & Servers**: Docker Engine (TCP, Unix socket, and Windows Named Pipe support with live container restart remediation), Kubernetes Clusters, Private Linux / Bare-Metal via Prometheus Node Exporter
- **Projects Explorer Architecture**: Discover every connected cloud project cleanly with dedicated project workspaces (`/projects/:projectId/metrics`, `/resources`, `/alerts`, `/logs`) and provider-specific metrics with zero fabricated values.
- **Autonomous Agentic AI Pipeline (LangGraph + Ollama + Scikit-Learn)**:
  - **Continuous & On-Demand Detection**: Evaluates CPU/memory thresholds, multivariate Scikit-learn **Isolation Forest** anomalies, linear time-to-exhaustion forecasts, and real **Docker container exit/OOM crashes**.
  - **Autonomous 7-Agent Investigation**: Automatically dispatches a LangGraph supervisor coordinating `Monitoring`, `Anomaly Detection`, `Predictive Analysis`, `Log Analysis`, `Security Intelligence`, Ollama-assisted `Root Cause Analysis`, and `Recommendation & Remediation` agents whenever new incidents arise.
  - **Human-in-the-Loop Safe Execution**: Queues verified low-risk remediation proposals (`restart_container`, `restart_service`, `recommend_resize`, `send_notification`) for explicit operator approval before execution and incident closure.
- **Unified Enterprise White Design System**: Consistent light-mode SaaS dashboard styling across Overview, Resource Inventory, Projects Explorer, AI Team, AI Assistant, Task Pipeline, Cloud Connections, Reports, and Settings.

---

## System Architecture

```mermaid
flowchart TB
    subgraph Desktop["Desktop Shell (Electron 31)"]
        Main["Electron Main Process<br/>• Window Lifecycle & Per-Session Token<br/>• Python Backend Process Supervision<br/>• Native Desktop Notifications"]
        Preload["Hardened Preload Bridge<br/>• Context Isolation: True<br/>• Node Integration: False"]
    end

    subgraph Frontend["Frontend (React 18 + Vite + TypeScript + Tailwind CSS)"]
        UI["Unified White Design System<br/>• Overview Dashboard & Resource Inventory<br/>• Projects Explorer & Per-Project Workspaces<br/>• Your AI Team, AI Assistant & Task Pipeline<br/>• Cloud Connections, Reports & Settings"]
    end

    subgraph Backend["Local Python Backend (FastAPI + Uvicorn)"]
        API["FastAPI Loopback Server (127.0.0.1)<br/>• X-CloudSentinel-Token Auth<br/>• REST + SSE Streaming Endpoints"]
        Engine["Monitoring & Project Reconciler<br/>• Provider-Specific Capabilities<br/>• Zero Metric Fabrication"]
        Worker["Autonomous Worker (APScheduler)<br/>• Resource Discovery & Metric Polling<br/>• ML Anomaly & Docker Crash Evaluation<br/>• Auto-Dispatches LangGraph Triage"]
        ML["ML Engine (Scikit-Learn)<br/>• Isolation Forest Anomaly Detection<br/>• Linear Capacity Forecaster"]
        Agents["LangGraph Multi-Agent Engine<br/>• Supervisor + 7 Domain Specialists<br/>• Ollama Local/Cloud LLM Reasoning<br/>• Interrupted Human Approval Gate"]
        Remediation["Safe Remediation Executor<br/>• Allowlisted Operations Only<br/>• Live Docker Engine Restart API<br/>• Automatic Incident & Alert Resolution"]
    end

    subgraph Storage["Local Storage Layer"]
        DB["cloudsentinel.db (SQLite WAL Mode)<br/>• Connections, Projects, Resources, Metrics, Alerts, Incidents"]
        GraphDB["langgraph.db (SQLite)<br/>• Multi-Agent State Checkpoints"]
        Vault["OS Native Credential Vault<br/>• Windows Credential Manager / Keychain / Secret Service"]
    end

    subgraph Targets["Monitored Targets & LLM Runtime"]
        Clouds["AWS · GCP · Azure · OCI · DigitalOcean · Hetzner"]
        PaaS["Render · Supabase · Cloudflare · Vercel · Fly.io"]
        Infra["Docker Engine · Kubernetes · Prometheus Nodes"]
        Ollama["Ollama Daemon (127.0.0.1:11434)<br/>• qwen3.5:2b, llama3.2, mistral, cloud tags"]
    end

    Main -->|Spawns & Supervises| API
    Preload -->|Safe IPC| Frontend
    Frontend -->|Authenticated REST & SSE| API
    API --> Engine
    Engine --> DB
    Worker --> Engine
    Worker --> ML
    Worker --> Agents
    Agents --> GraphDB
    Agents --> Ollama
    Agents --> Remediation
    Remediation --> Infra
    Engine --> Vault
    Engine --> Clouds
    Engine --> PaaS
    Engine --> Infra
```

---

## Tech Stack

| Component | Technologies |
|---|---|
| **Desktop Shell** | Electron 31, TypeScript, Electron Builder |
| **Frontend** | React 18, Vite 5, TypeScript, Tailwind CSS, Design Tokens (`tokens.css`), Lucide React, React Router 6, TanStack Query 5, Recharts |
| **Backend** | Python 3.12+, FastAPI, Uvicorn, SQLAlchemy 2.0 (`asyncio` + `aiosqlite`), Pydantic v2, APScheduler |
| **Database** | SQLite 3 (WAL mode, foreign keys enabled, busy timeout) |
| **AI & Agents** | LangGraph, LangChain Core, Ollama Daemon (`qwen3.5` thinking-model aware + local/cloud tags), SQLite Checkpointer |
| **Machine Learning** | Scikit-learn (`IsolationForest`), NumPy, Pandas, Linear Trend Forecaster |
| **Security** | OS Keyring (`Windows Credential Manager`, `Keychain`, `Secret Service`), PBKDF2/AES-256-GCM fallback, `127.0.0.1` loopback binding, per-session tokens |

---

## Getting Started

### 1. Prerequisites
- Python 3.12+ (tested through Python 3.14)
- Node.js 18+ (Node 20, 22, 26 supported)
- [Ollama](https://ollama.ai/) running locally on `127.0.0.1:11434` (recommended for live AI Assistant chat & root-cause synthesis)
- Optional: Docker Desktop / Engine for container monitoring & live container remediation

### 2. Backend Setup
```bash
git clone https://github.com/Tokala-Vignesh/GRVA.git
cd GRVA
python -m pip install -r backend/requirements.txt
```

### 3. Frontend & Desktop Build
```bash
# Build the React frontend
npm run build:frontend

# Build the Electron desktop shell
npm run build:desktop
```

### 4. Running the Application
```bash
# Option A (Windows): Launch backend + desktop cleanly
.\start.ps1

# Option B (Manual):
# Terminal 1: Launch Local Python Backend
uvicorn backend.app.main:app --host 127.0.0.1 --port 8765 --app-dir backend

# Terminal 2: Launch Electron Desktop Window
npm run start:desktop
```

---

## Testing & Verification

Run the automated backend unit & integration suite (**44 tests** covering multi-cloud connectors, Windows Docker named pipe fallback, Supabase metrics parsing, project isolation, ML anomaly/forecasting, LangGraph + autonomous remediation, and Ollama cloud/thinking-model handling):

```bash
# Linux / macOS
PYTHONPATH=backend python -m pytest backend/tests -v

# Windows PowerShell
$env:PYTHONPATH="backend"; .\.venv\Scripts\python.exe -m pytest backend\tests -v
```

Frontend TypeScript + Vite production verification:

```bash
npm run build --prefix frontend
npm run build:ts --prefix desktop
```

---

## Documentation Index

- [Full System Design Document (Markdown)](docs/design-document.md) | [PDF Version](docs/design-document.pdf)
- [AI Agents Architecture Guide (What, Why & How)](docs/ai-agents.md)
- [What is Task Pipeline? (Autonomous Workflow Guide)](docs/task-pipeline.md)
- [UI Screens & Design System Guide](UI_SCREENS.md)
- [Architecture Specification](ARCHITECTURE.md)
- [Architecture Notes](docs/architecture.md)
- [Installation Guide](docs/installation.md)
- [Ollama & Local LLM Setup](docs/ollama-setup.md)
- [SQLite Schema & Database Management](docs/database.md)
- [Local Security & Credential Vault](docs/security.md)
- [AWS Connection Setup](docs/aws-setup.md)
- [GCP Connection Setup](docs/gcp-setup.md)
- [Azure Connection Setup](docs/azure-setup.md)
- [Troubleshooting & FAQ](docs/troubleshooting.md)

---

## Security & Privacy

- **Local-First Persistence**: All metrics, incidents, logs, investigation traces, and vault references reside locally.
- **Zero Plaintext Secrets**: Credentials are stored in OS native keyring; DB holds only `vault://...` references.
- **Gated Agentic Remediation**: Destructive cloud operations remain prohibited; only allowlisted safe actions (`restart_container`, `restart_service`, `recommend_resize`, `send_notification`) execute after explicit human approval.
- **Immutable Audit Trail**: Every connection change, autonomous triage run, approval, rejection, and remediation execution is logged in SQLite `audit_logs`.
