# CloudSentinel AI — Project Summary & UI Screens Guide

> **CloudSentinel AI** is a local-first unified multi-cloud infrastructure monitoring, ML anomaly detection, predictive analytics, and LangGraph multi-agent incident investigation desktop application built with **Electron**, **React + TypeScript + Tailwind CSS**, **Python FastAPI**, **SQLite (WAL mode)**, **Ollama**, and **LangGraph**.

---

## 1. Project Summary

### Architecture & Tech Stack
| Layer | Technologies | Key Location |
|---|---|---|
| **Desktop Shell** | Electron 31, TypeScript, hardened `contextIsolation` preload bridge | [desktop/main/main.ts](file:///c:/Users/vicky/Downloads/GRVA-master/GRVA-master/desktop/main/main.ts) |
| **Frontend UI** | React 18, TypeScript, Tailwind CSS, React Router (`HashRouter`), TanStack Query, Recharts, Lucide Icons | [frontend/src/App.tsx](file:///c:/Users/vicky/Downloads/GRVA-master/GRVA-master/frontend/src/App.tsx) |
| **Backend API** | Python FastAPI + Uvicorn (`127.0.0.1:8765`), token-authenticated REST & SSE streaming | [backend/app/main.py](file:///c:/Users/vicky/Downloads/GRVA-master/GRVA-master/backend/app/main.py) |
| **Local Storage** | SQLite WAL (`cloudsentinel.db` — 16 tables) & LangGraph checkpointer (`langgraph.db`) | [backend/app/models/entities.py](file:///c:/Users/vicky/Downloads/GRVA-master/GRVA-master/backend/app/models/entities.py) |
| **Credential Vault** | OS Native Keyring (`Windows Credential Manager` / `Keychain` / `Secret Service`) + PBKDF2/AES-256-GCM fallback | [backend/app/credentials/vault.py](file:///c:/Users/vicky/Downloads/GRVA-master/GRVA-master/backend/app/credentials/vault.py) |
| **AI & ML Engine** | Ollama Local/Remote Inference, LangGraph Supervisor + Domain Agents, Scikit-learn `IsolationForest`, Linear Forecaster | [backend/app/agents/workflow.py](file:///c:/Users/vicky/Downloads/GRVA-master/GRVA-master/backend/app/agents/workflow.py) |
| **Cloud Connectors** | 14 platforms: AWS, GCP, Azure, OCI, DigitalOcean, Hetzner, Render, Cloudflare, Vercel, Supabase, Fly.io, Docker, Kubernetes, Private Linux/Prometheus | [backend/app/cloud/factory.py](file:///c:/Users/vicky/Downloads/GRVA-master/GRVA-master/backend/app/cloud/factory.py) |

### Core Application Shell Components
| Component | Purpose | Location |
|---|---|---|
| **App Router & Layout** | Configures `HashRouter`, TanStack Query, page titles/subtitles, and full-height workspace layout for `/assistant` | [frontend/src/App.tsx](file:///c:/Users/vicky/Downloads/GRVA-master/GRVA-master/frontend/src/App.tsx) |
| **Navigation Sidebar** | Collapsible sidebar (`236px` expanded / `68px` collapsed) with grouped routes (`AI & Intelligence`, `Observability Core`, `Cloud & Governance`) | [frontend/src/components/Sidebar.tsx](file:///c:/Users/vicky/Downloads/GRVA-master/GRVA-master/frontend/src/components/Sidebar.tsx) |
| **Top Header** | Displays active screen title, subtitle, cloud connection status, Ollama status, selected model, and global refresh control | [frontend/src/components/Header.tsx](file:///c:/Users/vicky/Downloads/GRVA-master/GRVA-master/frontend/src/components/Header.tsx) |
| **API Client** | Typed REST + SSE streaming client (`askAIStream`, `investigateAIStream`, `getAgentsStatus`, etc.) | [frontend/src/services/api.ts](file:///c:/Users/vicky/Downloads/GRVA-master/GRVA-master/frontend/src/services/api.ts) |

---

## 2. UI Screens Directory & Screenshots (12 Screens)

### Quick Navigation Map
| # | Screen | Route | Source File |
|---|---|---|---|
| 1 | **AI Assistant** *(Redesigned)* | `/#/assistant` | [AIAssistantPage.tsx](file:///c:/Users/vicky/Downloads/GRVA-master/GRVA-master/frontend/src/pages/AIAssistantPage.tsx) |
| 2 | **Multi-Agent RCA Studio** | `/#/ai-intelligence` | [AIIntelligencePage.tsx](file:///c:/Users/vicky/Downloads/GRVA-master/GRVA-master/frontend/src/pages/AIIntelligencePage.tsx) |
| 3 | **Incidents & RCA Center** | `/#/incidents` | [IncidentsPage.tsx](file:///c:/Users/vicky/Downloads/GRVA-master/GRVA-master/frontend/src/pages/IncidentsPage.tsx) |
| 4 | **Overview Dashboard** | `/#/` | [OverviewPage.tsx](file:///c:/Users/vicky/Downloads/GRVA-master/GRVA-master/frontend/src/pages/OverviewPage.tsx) |
| 5 | **Resource Inventory** | `/#/inventory` | [InventoryPage.tsx](file:///c:/Users/vicky/Downloads/GRVA-master/GRVA-master/frontend/src/pages/InventoryPage.tsx) |
| 6 | **Live Monitoring** | `/#/monitoring` | [MonitoringPage.tsx](file:///c:/Users/vicky/Downloads/GRVA-master/GRVA-master/frontend/src/pages/MonitoringPage.tsx) |
| 7 | **Metrics Explorer** | `/#/metrics-explorer` | [MetricsExplorerPage.tsx](file:///c:/Users/vicky/Downloads/GRVA-master/GRVA-master/frontend/src/pages/MetricsExplorerPage.tsx) |
| 8 | **Cloud Connections** | `/#/connections` | [ConnectionsPage.tsx](file:///c:/Users/vicky/Downloads/GRVA-master/GRVA-master/frontend/src/pages/ConnectionsPage.tsx) |
| 9 | **Security Center** | `/#/security` | [SecurityCenterPage.tsx](file:///c:/Users/vicky/Downloads/GRVA-master/GRVA-master/frontend/src/pages/SecurityCenterPage.tsx) |
| 10 | **Cost Analytics** | `/#/costs` | [CostAnalyticsPage.tsx](file:///c:/Users/vicky/Downloads/GRVA-master/GRVA-master/frontend/src/pages/CostAnalyticsPage.tsx) |
| 11 | **Reports & Export** | `/#/reports` | [ReportsPage.tsx](file:///c:/Users/vicky/Downloads/GRVA-master/GRVA-master/frontend/src/pages/ReportsPage.tsx) |
| 12 | **Settings & Diagnostics** | `/#/settings` | [SettingsPage.tsx](file:///c:/Users/vicky/Downloads/GRVA-master/GRVA-master/frontend/src/pages/SettingsPage.tsx) |

---

### Group A: AI & Intelligence

#### 1. AI Assistant *(Redesigned Enterprise Observability Workspace)*
- **Route:** `/#/assistant`
- **Page File:** [frontend/src/pages/AIAssistantPage.tsx](file:///c:/Users/vicky/Downloads/GRVA-master/GRVA-master/frontend/src/pages/AIAssistantPage.tsx)
- **Modular Components:**
  - Empty State, Message Stream, Markdown & Charts: [frontend/src/components/ai/ChatMessageList.tsx](file:///c:/Users/vicky/Downloads/GRVA-master/GRVA-master/frontend/src/components/ai/ChatMessageList.tsx)
  - Multiline Input, Resource/Incident Context Selectors & Model Picker: [frontend/src/components/ai/ChatInputDock.tsx](file:///c:/Users/vicky/Downloads/GRVA-master/GRVA-master/frontend/src/components/ai/ChatInputDock.tsx)
  - Live Vertical Agent Execution Timeline: [frontend/src/components/ai/AgentExecutionTimeline.tsx](file:///c:/Users/vicky/Downloads/GRVA-master/GRVA-master/frontend/src/components/ai/AgentExecutionTimeline.tsx)
  - Structured Investigation Report & Approval Gate: [frontend/src/components/ai/InvestigationReportCard.tsx](file:///c:/Users/vicky/Downloads/GRVA-master/GRVA-master/frontend/src/components/ai/InvestigationReportCard.tsx)
- **Backend Endpoints:** `/api/v1/ai/chat`, `/api/v1/ai/chat/stream`, `/api/v1/ai/investigate`, `/api/v1/ai/investigate/stream`, `/api/v1/ai/agents/status`, `/api/v1/ai/models`, `/api/v1/ai/model`, `/api/v1/ai/status`
- **Description:** Full-width AI observability workspace grounded in local SQLite telemetry. Features contextual empty-state prompts, real-time SSE streaming chat, multiline input with resource/incident scoping, compact Ollama model switching, live LangGraph vertical execution timeline, and structured investigation reports with human-in-the-loop approval gates.

![AI Assistant — Empty State](docs/screenshots/01-ai-assistant.png)

*Active LangGraph Investigation Report & Live Agent Status:*

![AI Assistant — Active Investigation Report](docs/screenshots/01b-ai-assistant-investigation.png)

---

#### 2. Multi-Agent RCA Studio *(Directly Inspired by Reference Video)*
- **Route:** `/#/ai-intelligence`
- **Page File:** [frontend/src/pages/AIIntelligencePage.tsx](file:///c:/Users/vicky/Downloads/GRVA-master/GRVA-master/frontend/src/pages/AIIntelligencePage.tsx)
- **Backend Endpoints:** `/api/v1/ai/investigate`, `/api/v1/resources`
- **Description:** Interactive multi-agent autonomous workforce center directly mirroring the reference video interface:
  1. **"Your AI team" & "Task pipeline" Kanban (Frame 0):** Row of 7 autonomous specialist agents (`Incident Investigator`, `Telemetry Monitor`, `Anomaly Detector`, `Predictive Analyst`, `Log Analyzer`, `Security Auditor`, `Remediation Engineer`) with status badges (`● Working`, `● Approval`, `● Review`, `● Idle`), tasks completed, and blue progress indicators; beneath sits a responsive 5-column Kanban pipeline (`Queued`, `Working`, `Review`, `Needs you`, `Done`).
  2. **3-Column Agent Drilldown Workspace (Frames 479 & 599):** Clicking any agent card opens a dedicated 3-column workspace featuring agent profile/KPIs/tools/limits on the left, live execution step checklist with pulse indicators and results on the middle, and live chronological activity stream on the right.
  3. **Human-in-the-Loop Review Queue (Frame 959):** Dedicated 2-column view with awaiting review list on the left and full command inspection, risk analysis, and black pill "Approve & execute" / "Reject" controls on the right.

*View 1: "Your AI team" and 5-Column "Task pipeline" Kanban (matching Reference Video Frame 0):*

![Multi-Agent RCA Studio — Team Overview & Pipeline](docs/screenshots/02-multi-agent-rca.png)

*View 2: 3-Column Detailed Agent Drilldown Workspace (matching Reference Video Frames 479 & 599):*

![Multi-Agent RCA Studio — Agent Drilldown Workspace](docs/screenshots/02b-agent-drilldown.png)

*View 3: 2-Column Human-in-the-Loop Review Queue (matching Reference Video Frame 959):*

![Multi-Agent RCA Studio — Review Queue](docs/screenshots/02c-review-queue.png)

---

#### 3. Incidents & RCA Center
- **Route:** `/#/incidents`
- **Page File:** [frontend/src/pages/IncidentsPage.tsx](file:///c:/Users/vicky/Downloads/GRVA-master/GRVA-master/frontend/src/pages/IncidentsPage.tsx)
- **Backend Endpoints:** `/api/v1/incidents`, `/api/v1/incidents/{id}/investigate`, `/api/v1/remediation/actions`, `/api/v1/remediation/{id}/approve`, `/api/v1/remediation/{id}/reject`
- **Description:** Master-detail incident triage workspace displaying severity KPIs, provider/severity filters, incident table with one-click AI investigation triggers, root cause details, and two-step human approval/rejection controls for safe remediations.

![Incidents & RCA Center](docs/screenshots/03-incidents-rca.png)

---

### Group B: Observability Core

#### 4. Overview Dashboard
- **Route:** `/#/`
- **Page File:** [frontend/src/pages/OverviewPage.tsx](file:///c:/Users/vicky/Downloads/GRVA-master/GRVA-master/frontend/src/pages/OverviewPage.tsx)
- **Backend Endpoints:** `/api/v1/monitoring/overview`, `/api/v1/resources`
- **Description:** Top-level fleet dashboard summarizing tracked resources, fleet health SLA ratio, active incidents, cloud connections, aggregated CPU/Memory time-series telemetry, platform inventory pie distribution, and a live compute assets preview table.

![Overview Dashboard](docs/screenshots/04-overview-dashboard.png)

---

#### 5. Resource Inventory
- **Route:** `/#/inventory`
- **Page File:** [frontend/src/pages/InventoryPage.tsx](file:///c:/Users/vicky/Downloads/GRVA-master/GRVA-master/frontend/src/pages/InventoryPage.tsx)
- **Backend Endpoints:** `/api/v1/resources`, `/api/v1/resources/{id}`
- **Description:** Unified cross-cloud inventory table and grid across all 14 platforms with category tabs (`Hyperscale Cloud`, `Developer & VPS`, `PaaS & Serverless`, `Containers & Bare-Metal`), search, status filters, and an asset inspection drawer.

![Resource Inventory](docs/screenshots/05-resource-inventory.png)

---

#### 6. Live Monitoring
- **Route:** `/#/monitoring`
- **Page File:** [frontend/src/pages/MonitoringPage.tsx](file:///c:/Users/vicky/Downloads/GRVA-master/GRVA-master/frontend/src/pages/MonitoringPage.tsx)
- **Backend Endpoints:** `/api/v1/resources`
- **Description:** Real-time utilization view (10s auto-refresh) with CPU/Memory threshold filters (`>70% CPU`, `>80% RAM`, `Degraded`), provider/status grouping, and live health signals.

![Live Monitoring](docs/screenshots/06-live-monitoring.png)

---

#### 7. Metrics Explorer
- **Route:** `/#/metrics-explorer`
- **Page File:** [frontend/src/pages/MetricsExplorerPage.tsx](file:///c:/Users/vicky/Downloads/GRVA-master/GRVA-master/frontend/src/pages/MetricsExplorerPage.tsx)
- **Backend Endpoints:** `/api/v1/resources`, `/api/v1/resources/{id}/metrics`, `/api/v1/resources/{id}/forecast`
- **Description:** Multi-metric time-series visualizer (`CPU %`, `Memory %`, `Disk %`, `Network In/Out`) with time-window selectors (`15m`, `1h`, `6h`, `24h`) and 24-hour linear exhaustion forecasting powered by `ResourceForecaster`.

![Metrics Explorer](docs/screenshots/07-metrics-explorer.png)

---

### Group C: Cloud & Governance

#### 8. Cloud Connections
- **Route:** `/#/connections`
- **Page File:** [frontend/src/pages/ConnectionsPage.tsx](file:///c:/Users/vicky/Downloads/GRVA-master/GRVA-master/frontend/src/pages/ConnectionsPage.tsx)
- **Backend Endpoints:** `/api/v1/connections`, `/api/v1/connections/{provider}`, `/api/v1/connections/{id}/test`, `/api/v1/connections/{id}/sync`, `/api/v1/connections/{id}`
- **Description:** Onboarding and credential management for all 14 cloud, PaaS, container, and private server platforms. Secrets are encrypted inside the OS native credential vault (`Windows Credential Manager` / `Keychain` / `Secret Service`) with credential validation and manual sync triggers.

![Cloud Connections](docs/screenshots/08-cloud-connections.png)

---

#### 9. Security Center
- **Route:** `/#/security`
- **Page File:** [frontend/src/pages/SecurityCenterPage.tsx](file:///c:/Users/vicky/Downloads/GRVA-master/GRVA-master/frontend/src/pages/SecurityCenterPage.tsx)
- **Backend Endpoints:** `/api/v1/monitoring/overview`
- **Description:** Security posture dashboard reporting OS Keyring vault status, evaluated cloud audit events (AWS CloudTrail, GCP Cloud Audit, Azure Activity Logs), safe remediation policy status, and recent security events.

![Security Center](docs/screenshots/09-security-center.png)

---

#### 10. Cost Analytics
- **Route:** `/#/costs`
- **Page File:** [frontend/src/pages/CostAnalyticsPage.tsx](file:///c:/Users/vicky/Downloads/GRVA-master/GRVA-master/frontend/src/pages/CostAnalyticsPage.tsx)
- **Backend Endpoints:** `/api/v1/connections`
- **Description:** Multi-cloud spend tracking screen displaying connected account counts, on-demand billing sync mode (with a provider API cost advisory to avoid unwanted AWS Cost Explorer polling fees), and itemized expenditure tables.

![Cost Analytics](docs/screenshots/10-cost-analytics.png)

---

#### 11. Reports & Export
- **Route:** `/#/reports`
- **Page File:** [frontend/src/pages/ReportsPage.tsx](file:///c:/Users/vicky/Downloads/GRVA-master/GRVA-master/frontend/src/pages/ReportsPage.tsx)
- **Backend Endpoints:** `/api/v1/reports`, `/api/v1/reports/export`
- **Description:** Local report generator supporting **Infrastructure Health**, **Incidents Summary**, and **Security Audit** exports in `.pdf`, `.csv`, and `.json` formats.

![Reports & Export](docs/screenshots/11-reports-export.png)

---

#### 12. Settings & Diagnostics
- **Route:** `/#/settings`
- **Page File:** [frontend/src/pages/SettingsPage.tsx](file:///c:/Users/vicky/Downloads/GRVA-master/GRVA-master/frontend/src/pages/SettingsPage.tsx)
- **Backend Endpoints:** `/api/v1/settings`, `/api/v1/ai/models`, `/api/v1/settings/backup`, `/api/v1/settings/restore`
- **Description:** Global configuration screen for background polling intervals, retention days, local Ollama daemon URL & default model selection, and SQLite `.db.gz` backup/restore diagnostics.

![Settings & Diagnostics](docs/screenshots/12-settings-diagnostics.png)

---

## 3. Responsive Layout & Video Design Architecture

### Design Language & Aesthetic Tokens (Matching Reference Video)
- **Neutral Canvas:** Light slate background (`#F1F3F8` / `#F3F4F8`) creating high contrast with content surfaces.
- **Card Surfaces:** Pure white floating cards (`#FFFFFF`, `rounded-2xl` / `rounded-3xl`, `border-slate-200/90`, subtle elevation shadow `shadow-sm`).
- **Pill Buttons:** Solid black action buttons (`bg-black text-white hover:bg-slate-800 rounded-full px-4 py-2 font-semibold transition`) and soft grey auxiliary pills.
- **Status Pills:** Color-coded status dots and badges matching video state semantics:
  - `● Working` (`bg-blue-50 text-blue-600 border border-blue-200`)
  - `● Approval` (`bg-purple-50 text-purple-600 border border-purple-200`)
  - `● Review` (`bg-amber-50 text-amber-700 border border-amber-200`)
  - `● Done` / `Resolved` (`bg-emerald-50 text-emerald-700 border border-emerald-200`)
  - `● Idle` (`bg-slate-100 text-slate-500 border border-slate-200`)
- **Fast Responsiveness:** Zero lag CSS transitions, clean flexbox and grid layouts without horizontal scrolling, and fluid auto-sizing data tables.

### Multi-Resolution Responsive Validation Results
The interface has been validated via headless Chrome automated testing across standard desktop viewports:

| Viewport Resolution | Aspect Ratio | Horizontal Overflow | Sidebar State | Context Panel | Input Controls Visible |
|---|---|---|---|---|---|
| **1280 × 720** | 16:9 (Compact HD) | `None` (`scrollWidth == innerWidth`) | Responsive / Collapsible | Collapsible Drawer | Yes (100% visible) |
| **1366 × 768** | ~16:9 (Standard Laptop) | `None` (`scrollWidth == innerWidth`) | Full (230px) | Full (320px) | Yes (100% visible) |
| **1440 × 900** | 16:10 (MacBook / Desktop) | `None` (`scrollWidth == innerWidth`) | Full (230px) | Full (320px) | Yes (100% visible) |
| **1600 × 900** | 16:9 (Widescreen HD+) | `None` (`scrollWidth == innerWidth`) | Full (230px) | Full (320px) | Yes (100% visible) |
| **1920 × 1080** | 16:9 (Full HD Desktop) | `None` (`scrollWidth == innerWidth`) | Full (230px) | Full (320px) | Yes (100% visible) |
