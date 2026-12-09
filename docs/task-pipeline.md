# What is Task Pipeline?

The **Task Pipeline** in **CloudSentinel AI** is the real-time operational workflow board that tracks every infrastructure issue, anomaly investigation, and safe remediation action from initial detection through automated resolution.

You can view and interact with the Task Pipeline in two places:
- **Kanban Workflow Board** inside **Your AI Team** (`/#/ai-intelligence`)
- **Master-Detail Triage Console** inside **Task Pipeline** (`/#/incidents`)

---

## End-to-End Lifecycle

```mermaid
flowchart LR
    Detect["1. Detection<br/>CPU/Mem Threshold, ML Isolation Forest,<br/>or Docker Crash"] --> Queued["2. Queued<br/>Incident Open & Pending"]
    Queued --> Working["3. Working<br/>7 LangGraph Agents + Ollama RCA"]
    Working --> Gate{"Autonomous Mode<br/>Enabled?"}
    Gate -->|Yes| AutoExec["4a. Auto-Executed<br/>Safe Action Run by Autonomous AI"]
    Gate -->|No| NeedsYou["4b. Needs You<br/>Pending Operator Approval"]
    Working -->|Advisory Only| Review["3b. Review<br/>RCA Ready, No Fix Required"]
    AutoExec --> Done["5. Done<br/>Incident Resolved & Alert Closed"]
    NeedsYou -->|Approve| Done
    NeedsYou -->|Reject| Done
```

---

## Pipeline Stages Explained

| Column | Trigger Condition & SQLite State | What Happens |
|---|---|---|
| **Queued** | `Incident.status == "open"` and `ai_investigation_status == "pending"` | An infrastructure alert fired (high CPU/memory, Isolation Forest anomaly, or crashed container) and is queued for the LangGraph multi-agent supervisor. |
| **Working** | `Incident.ai_investigation_status == "running"` or active streaming LangGraph nodes | The 7 specialist agents (`Monitoring`, `Anomaly Detection`, `Predictive Analysis`, `Log Analysis`, `Security Intelligence`, `Root Cause Analysis` with Ollama, `Recommendation`) are actively analyzing SQLite telemetry and writing specialist traces. |
| **Review** | `Incident.status == "investigating"` and `ai_investigation_status == "completed"` | Multi-agent root-cause analysis completed with findings ready for inspection, without requiring a system remediation command. |
| **Needs You** | `RemediationAction.status == "pending_approval"` | Only active when **Manual Gate** mode is chosen (`autonomous_remediation = false`). A safe allowlisted remediation proposal waits here for operator confirmation (`Approve` or `Reject`). |
| **Done** | `Incident.status in ("resolved", "closed")` or `RemediationAction.status in ("executed", "rejected")` | Either the autonomous agent (`Autonomous AI` badge) or the operator (`Operator` badge) executed the safe remediation (such as restarting a crashed Docker container), resolved firing alerts, and closed the incident with a permanent `audit_logs` record. |

---

## Autonomous Mode vs. Manual Approval Mode

By default, CloudSentinel AI runs in **Full Autonomy Mode** (`autonomous_remediation = true`):
1. The background worker discovers resources, ingests telemetry, and evaluates thresholds, Scikit-learn `IsolationForest` anomalies, and Docker container exit status automatically.
2. When an issue is detected, it immediately creates an `Incident` and runs all **7 LangGraph agents** plus **Ollama** root-cause reasoning.
3. For low-risk allowlisted actions (`restart_container`, `restart_service`, `send_notification`, `recommend_resize`), the worker automatically approves and executes the fix (`approved_by = "autonomous_ai_agent"`), brings failed containers back up via Docker Engine, closes firing alerts, and moves the task straight to **Done**.

You can switch between **Autonomous: ON** and **Manual Gate** anytime using the toggle in the top-right of **Your AI Team** (`/#/ai-intelligence`) or in **Settings**.
