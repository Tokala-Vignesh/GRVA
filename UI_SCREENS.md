# CloudSentinel AI — Project Summary & UI Screens Guide

> **CloudSentinel AI** is a local-first unified multi-cloud infrastructure monitoring, ML anomaly detection, predictive analytics, and autonomous LangGraph multi-agent incident response desktop application built with **Electron**, **React + TypeScript + Tailwind CSS**, **Python FastAPI**, **SQLite (WAL mode)**, **Ollama**, and **LangGraph**.

---

## 1. Project Summary

### Architecture & Tech Stack
| Layer | Technologies | Key Location |
|---|---|---|
| **Desktop Shell** | Electron 31, TypeScript, hardened `contextIsolation` preload bridge | [desktop/main/main.ts](desktop/main/main.ts) |
| **Frontend UI** | React 18, TypeScript, Tailwind CSS, Unified White Design Tokens, React Router (`HashRouter`), TanStack Query, Recharts, Lucide Icons | [frontend/src/App.tsx](frontend/src/App.tsx) |
| **Backend API** | Python FastAPI + Uvicorn (`127.0.0.1:8765`), token-authenticated REST & SSE streaming | [backend/app/main.py](backend/app/main.py) |
| **Local Storage** | SQLite WAL (`cloudsentinel.db`) & LangGraph checkpointer (`langgraph.db`) | [backend/app/models/entities.py](backend/app/models/entities.py) |
| **Credential Vault** | OS Native Keyring (`Windows Credential Manager` / `Keychain` / `Secret Service`) + PBKDF2/AES-256-GCM fallback | [backend/app/credentials/vault.py](backend/app/credentials/vault.py) |
| **AI & ML Engine** | Ollama Local/Cloud Inference, Autonomous LangGraph Supervisor + 7 Specialists, Scikit-learn `IsolationForest`, Linear Forecaster | [backend/app/agents/workflow.py](backend/app/agents/workflow.py) |
| **Cloud Connectors** | 14 platforms: AWS, GCP, Azure, OCI, DigitalOcean, Hetzner, Render, Cloudflare, Vercel, Supabase, Fly.io, Docker Engine, Kubernetes, Private Linux/Prometheus | [backend/app/cloud/factory.py](backend/app/cloud/factory.py) |

### Core Application Shell Components
| Component | Purpose | Location |
|---|---|---|
| **App Shell & Router** | Configures `HashRouter`, `ToastProvider`, unified `AppShell`, and project/module routes | [frontend/src/App.tsx](frontend/src/App.tsx) |
| **Navigation Sidebar** | Collapsible sidebar with 3 groups (`AI & Intelligence`, `Observability`, `Governance & Cloud`) | [frontend/src/components/Sidebar.tsx](frontend/src/components/Sidebar.tsx) |
| **Top Header** | Global search/ask input, cloud connectivity indicator, active Ollama model indicator, refresh, and alerts | [frontend/src/components/Header.tsx](frontend/src/components/Header.tsx) |
| **Design System** | Reusable `PageContainer`, `PageHeader`, `MetricCard`, `DataTable`, `StatusBadge`, `ChartContainer`, `ConfirmDialog`, `SlideOverPanel`, `ProjectCard` | [frontend/src/components/common/](frontend/src/components/common/) |

---

## 2. UI Screens Directory

### Quick Navigation Map
| # | Screen | Route | Source File |
|---|---|---|---|
| 1 | **Your AI Team** | `/#/ai-intelligence` | [AIIntelligencePage.tsx](frontend/src/pages/AIIntelligencePage.tsx) |
| 2 | **AI Assistant** | `/#/assistant` | [AIAssistantPage.tsx](frontend/src/pages/AIAssistantPage.tsx) |
| 3 | **Task Pipeline & Incidents** | `/#/incidents` | [IncidentsPage.tsx](frontend/src/pages/IncidentsPage.tsx) |
| 4 | **Overview** | `/#/` | [OverviewPage.tsx](frontend/src/pages/OverviewPage.tsx) |
| 5 | **Resource Inventory** | `/#/inventory` | [InventoryPage.tsx](frontend/src/pages/InventoryPage.tsx) |
| 6 | **Projects Explorer** | `/#/projects` | [ProjectsExplorerPage.tsx](frontend/src/pages/ProjectsExplorerPage.tsx) |
| 7 | **Project Explorer Workspace** *(Metrics, Resources, Alerts, Logs)* | `/#/projects/:projectId/metrics` | [ProjectMetricsPage.tsx](frontend/src/pages/ProjectMetricsPage.tsx) |
| 8 | **Cloud Connections** | `/#/connections` | [ConnectionsPage.tsx](frontend/src/pages/ConnectionsPage.tsx) |
| 9 | **Cost Analytics** | `/#/costs` | [CostAnalyticsPage.tsx](frontend/src/pages/CostAnalyticsPage.tsx) |
| 10 | **Reports** | `/#/reports` | [ReportsPage.tsx](frontend/src/pages/ReportsPage.tsx) |
| 11 | **Settings** | `/#/settings` | [SettingsPage.tsx](frontend/src/pages/SettingsPage.tsx) |

*(Legacy routes `/#/metrics-explorer` and `/#/monitoring` redirect to `/#/projects`; `/#/security` redirects to `/#/`.)*

---

## 3. Enterprise White Design System

- **Canvas & Surfaces**: Subtle neutral canvas (`#F5F7FA`) paired with crisp white cards (`#FFFFFF`, `16px` radius, `1px solid #E2E8F0` borders).
- **Controls & Actions**: Standardized `36px` inputs/selects/buttons (`.cs-btn-primary`, `.cs-btn-secondary`, `.cs-btn-danger`, `.cs-input`, `.cs-select`).
- **Semantic Status Badges**: Unified tones across all tables and cards (`healthy` emerald, `warning` amber, `critical` rose, `info` blue, `ai` violet, `neutral` slate).
- **Project Isolation**: Each discovered cloud project renders in its own card and opens its own isolated `/projects/:projectId/metrics` workspace showing only provider-supported telemetry.
- **Desktop Validation**: Verified across `1440×900` and `1280×800` viewports with zero horizontal overflow, zero console errors, and strict white theme consistency.
