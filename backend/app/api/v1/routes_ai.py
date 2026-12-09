import json
import logging
import re
from typing import Dict, Any, List, Optional
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from app.database.session import get_db
from app.security.auth import verify_token
from app.models.entities import CloudResource, InfrastructureMetric, Incident, SecurityEvent, ApplicationSetting
from app.schemas.api import (
    AIChatRequest,
    AIChatResponse,
    AIInvestigateRequest,
    AIModelSwitchRequest,
    OllamaModelsResponse,
    OllamaModelItem,
)
from app.core.config import settings
from app.services.ollama_service import ollama_service, OllamaInferenceError
from app.agents.workflow import multi_agent_system
from app.agents.tools import AgentTools

logger = logging.getLogger("cloudsentinel.routes_ai")

router = APIRouter(prefix="/ai", tags=["AI & Multi-Agent"], dependencies=[Depends(verify_token)])

def build_optimized_ai_context(query: str, context: Dict[str, Any]) -> str:
    """
    High-density, low-token context builder.
    Instead of bloated raw JSON (3,000+ tokens) that slows down local LLMs (like Gemma/Llama),
    this generates a compact 100-250 token summary focused on what the user asked about.
    """
    q_lower = query.lower()
    infra = context.get("infrastructure_summary", {})
    utilization = context.get("utilization", {})
    all_res = utilization.get("all_resources") or utilization.get("resources", [])
    top_cpu = utilization.get("top_cpu", [])
    top_mem = utilization.get("top_mem", [])
    incidents = context.get("active_incidents", [])
    connections = context.get("cloud_connections", [])

    lines = [
        f"CONNECTED INFRASTRUCTURE: {infra.get('total_resources', 0)} total resources across {len(connections)} active providers."
    ]

    selected_res = context.get("selected_resource")
    if selected_res and not selected_res.get("error"):
        latest_m = (selected_res.get("metrics") or [{}])[-1] if selected_res.get("metrics") else {}
        lines.append(
            f"\nFOCUSED RESOURCE: {selected_res.get('resource_name')} ({selected_res.get('provider', '').upper()}, "
            f"region={selected_res.get('region')}, status={selected_res.get('status')}, "
            f"samples={selected_res.get('metrics_sample_count', 0)}, "
            f"latest_cpu={latest_m.get('cpu_usage_percent')}, latest_mem={latest_m.get('memory_usage_percent')})"
        )

    selected_inc = context.get("selected_incident")
    if selected_inc:
        lines.append(
            f"\nFOCUSED INCIDENT: {selected_inc.get('incident_number')} [{selected_inc.get('severity')}] "
            f"{selected_inc.get('title')} (status={selected_inc.get('status')}) — {selected_inc.get('description')}"
        )

    # Detect provider-specific keywords
    provider_synonyms = {
        "render": ["render", "blender"],
        "docker": ["docker", "container", "daemon"],
        "kubernetes": ["kubernetes", "k8s", "pod", "node"],
        "cloudflare": ["cloudflare", "worker", "pages"],
        "vercel": ["vercel", "nextjs"],
        "supabase": ["supabase", "postgres"],
        "flyio": ["flyio", "fly.io", "fly"],
        "hetzner": ["hetzner"],
        "digitalocean": ["digitalocean", "droplet"],
        "oci": ["oci", "oracle"],
        "aws": ["aws", "ec2", "s3"],
        "gcp": ["gcp", "google cloud"],
        "azure": ["azure"],
        "private": ["private", "bare-metal", "prometheus", "linux"],
    }

    matched_providers = []
    for prov_key, syns in provider_synonyms.items():
        if any(s in q_lower for s in syns):
            matched_providers.append(prov_key)

    if matched_providers:
        for p in matched_providers:
            matching = [r for r in all_res if r.get("provider", "").lower() == p]
            if matching:
                lines.append(f"\n{p.upper()} ASSETS ({len(matching)} tracked):")
                for r in matching[:20]:
                    ip_url = r.get("ip_address") or r.get("region") or "N/A"
                    lines.append(f"- {r['resource_name']} | Type: {r.get('instance_type', 'service')} | Status: {r['status']} | Access/IP: {ip_url}")
    elif any(k in q_lower for k in ["service", "running", "stopped", "resource", "instance", "database", "server", "list", "compare", "health"]):
        if all_res:
            lines.append(f"\nDISCOVERED ASSETS ({len(all_res)} total):")
            for r in all_res[:25]:
                ip_url = r.get("ip_address") or r.get("region") or "N/A"
                lines.append(
                    f"- {r['resource_name']} ({str(r.get('provider', '')).upper()}) | Type: {r.get('instance_type', 'service')} | Status: {r['status']} | Access/IP: {ip_url}"
                )

    # Detect metrics intent
    if any(k in q_lower for k in ["cpu", "processor", "load", "intensive"]):
        if top_cpu:
            lines.append("\nHIGHEST CPU NODES:")
            for r in top_cpu[:3]:
                cpu_v = f"{r['cpu_usage_percent']:.1f}%" if r.get('cpu_usage_percent') is not None else "N/A"
                lines.append(f"- {r['resource_name']} ({r['provider'].upper()}): {cpu_v} CPU")

    if any(k in q_lower for k in ["memory", "ram", "swap"]):
        if top_mem:
            lines.append("\nHIGHEST MEMORY NODES:")
            for r in top_mem[:3]:
                mem_v = f"{r['memory_usage_percent']:.1f}%" if r.get('memory_usage_percent') is not None else "N/A"
                lines.append(f"- {r['resource_name']} ({r['provider'].upper()}): {mem_v} RAM")

    # Detect incidents intent
    if any(k in q_lower for k in ["incident", "outage", "rca", "alert"]):
        if incidents:
            lines.append("\nACTIVE INCIDENTS:")
            for inc in incidents[:3]:
                lines.append(f"- {inc['incident_number']} [{inc['severity']}]: {inc['title']} ({inc['provider']})")

    # If general inquiry, add brief provider breakdown
    if len(lines) == 1:
        by_prov = infra.get("resources_by_provider", {})
        prov_summary = ", ".join([f"{k.upper()}: {v}" for k, v in by_prov.items() if v > 0])
        if prov_summary:
            lines.append(f"Distribution: {prov_summary}")

    return "\n".join(lines)

RUNNING_STATUSES = {"running", "healthy", "active", "available", "live", "online", "ready"}
STOPPED_STATUSES = {"stopped", "inactive", "offline", "down", "terminated", "suspended", "paused"}
GREETING_WORDS = {
    "hey", "hi", "hello", "yo", "sup", "hola", "greetings",
    "thanks", "thank", "you", "ok", "okay", "good",
    "morning", "afternoon", "evening", "there", "please",
}


def _has_keyword(q_lower: str, term: str) -> bool:
    if len(term) <= 3 and term.isalnum():
        return bool(re.search(rf"\b{re.escape(term)}\b", q_lower))
    return term in q_lower


def _is_casual_greeting(query: str) -> bool:
    q_clean = re.sub(r"[^a-z0-9\s._-]", " ", (query or "").lower()).strip()
    q_words = q_clean.split()
    return bool(q_words and (all(w in GREETING_WORDS for w in q_words) or q_clean in {"help", "what can you do", "commands", "examples"}))


def _format_resources_table(items: List[Dict[str, Any]]) -> List[str]:
    lines = [
        "| Resource / Service | Provider | Type | Status | Region | Access URL / IP |",
        "|---|---|---|---|---|---|",
    ]
    for r in items:
        url_ip = r.get("ip_address") or r.get("region") or "Internal"
        res_type = r.get("instance_type") or "service"
        lines.append(
            f"| **{r['resource_name']}** | {str(r.get('provider', '')).upper()} | {res_type} | `{r.get('status', 'unknown')}` | {r.get('region') or 'global'} | `{url_ip}` |"
        )
    return lines


def generate_grounded_telemetry_response(query: str, context: Dict[str, Any]) -> str:
    """
    Intelligent Grounded Telemetry Engine.
    Parses user query intent and answers accurately using real collected SQLite telemetry.
    Formats output with rich Markdown tables and clean summaries.
    """
    q_lower = query.lower()
    q_clean = re.sub(r"[^a-z0-9\s._-]", " ", q_lower).strip()
    q_words = q_clean.split()

    utilization = context.get("utilization", {})
    all_res = utilization.get("all_resources") or utilization.get("resources", [])
    top_cpu = utilization.get("top_cpu", [])
    top_mem = utilization.get("top_mem", [])
    infra = context.get("infrastructure_summary", {})
    incidents = context.get("active_incidents", [])
    security_events = context.get("security_events", [])
    connections = context.get("cloud_connections", [])
    total_resources = infra.get("total_resources", len(all_res))
    selected_res = context.get("selected_resource")
    selected_inc = context.get("selected_incident")

    running_all = [r for r in all_res if str(r.get("status", "")).lower() in RUNNING_STATUSES]
    stopped_all = [r for r in all_res if str(r.get("status", "")).lower() in STOPPED_STATUSES]

    # 0. Explicit Focused Incident / Resource Context
    if selected_inc and any(k in q_lower for k in ["this incident", "selected", "analyze", "investigate", "root cause", "incident"]):
        lines = [
            f"### Incident Context: {selected_inc['incident_number']} — {selected_inc['title']}",
            f"- **Severity:** `{selected_inc['severity'].upper()}` | **Status:** `{selected_inc['status']}` | **Provider:** `{selected_inc['provider'].upper()}`",
            f"- **Description:** {selected_inc['description']}",
            f"- **Recorded Root Cause:** {selected_inc.get('root_cause') or 'Pending LangGraph investigation'}",
        ]
        if selected_res and not selected_res.get("error"):
            metrics = selected_res.get("metrics") or []
            latest = metrics[-1] if metrics else {}
            lines.extend([
                "",
                f"**Linked Resource:** `{selected_res['resource_name']}` ({selected_res['provider'].upper()}, {selected_res['region']})",
                f"- Latest CPU: `{latest.get('cpu_usage_percent', 'N/A')}%` | Memory: `{latest.get('memory_usage_percent', 'N/A')}%` | Samples: `{len(metrics)}`",
            ])
        return "\n".join(lines)

    if selected_res and not selected_res.get("error") and any(k in q_lower for k in ["this resource", "selected", "status", "metric", "cpu", "memory", "performance"]):
        metrics = selected_res.get("metrics") or []
        lines = [
            f"### Resource Telemetry: {selected_res['resource_name']}",
            f"- **Provider:** `{selected_res['provider'].upper()}` | **Region:** `{selected_res['region']}` | **Status:** `{selected_res['status']}`",
            f"- **Collected Samples:** {len(metrics)}",
        ]
        if metrics:
            lines.extend([
                "",
                "| Timestamp | CPU % | Memory % | Disk % |",
                "|---|---|---|---|",
            ])
            for m in metrics[-5:]:
                cpu_v = f"{m['cpu_usage_percent']:.1f}%" if m.get("cpu_usage_percent") is not None else "N/A"
                mem_v = f"{m['memory_usage_percent']:.1f}%" if m.get("memory_usage_percent") is not None else "N/A"
                dsk_v = f"{m['disk_usage_percent']:.1f}%" if m.get("disk_usage_percent") is not None else "N/A"
                lines.append(f"| `{m['timestamp'][:19]}` | **{cpu_v}** | {mem_v} | {dsk_v} |")
        return "\n".join(lines)

    if q_words and (all(w in GREETING_WORDS for w in q_words) or q_clean in {"help", "what can you do", "commands", "examples"}):
        return "\n".join([
            f"Hello! CloudSentinel is monitoring **{total_resources} resource(s)** across **{len(connections)} connected account(s)** (`{len(running_all)} running`, `{len(stopped_all)} stopped`, `{len(incidents)} active incident(s)`).",
            "",
            "You can ask:",
            "- **Give all the services running** — List live services across AWS, Render, Supabase, and other clouds",
            "- **Show all resources** or **Show stopped instances** — Inspect full discovered fleet inventory",
            "- **Compare resource health across cloud providers** — View per-provider breakdown",
            "- **Analyze active incidents** or **Investigate security events** — Review alerts and audit trails",
        ])

    # 1. Incident & Root Cause Intent
    if any(k in q_lower for k in ["incident", "outage", "failure", "alert", "rca", "root cause"]):
        if incidents:
            lines = [
                f"Found {len(incidents)} active incident(s) in system:\n",
                "| Incident # | Severity | Title | Provider | Status |",
                "|---|---|---|---|---|",
            ]
            for inc in incidents:
                lines.append(f"| **{inc['incident_number']}** | `{inc['severity'].upper()}` | {inc['title']} | {inc['provider'].upper()} | {inc['status']} |")
            return "\n".join(lines)
        return f"All clear! Zero active incidents or unhandled threshold alerts across your {total_resources} monitored resources."

    # 2. Security & Audit Events Intent
    if any(k in q_lower for k in ["security", "audit", "login", "suspicious", "privilege", "event"]):
        if security_events:
            lines = [
                f"Recent Cloud Security Audit Events ({len(security_events)} evaluated):\n",
                "| Event Name | Provider | Severity | Actor | Source IP |",
                "|---|---|---|---|---|",
            ]
            for ev in security_events:
                lines.append(f"| {ev['event_name']} | {ev['provider'].upper()} | `{ev['severity'].upper()}` | `{ev['actor']}` | `{ev['source_ip']}` |")
            return "\n".join(lines)
        return "No suspicious security audit events or unauthorized privilege changes detected in recent event streams."

    # 3. CPU Utilization Intent
    if any(k in q_lower for k in ["cpu", "processor", "intensive", "compute load", "utilization"]):
        if top_cpu:
            lines = [
                "Here are the most CPU-intensive resources currently recorded in local telemetry:\n",
                "| Resource Name | Provider | CPU % | RAM % | Status | Region |",
                "|---|---|---|---|---|---|",
            ]
            for r in top_cpu:
                cpu_val = f"{r['cpu_usage_percent']:.1f}%" if r.get('cpu_usage_percent') is not None else "N/A"
                mem_val = f"{r['memory_usage_percent']:.1f}%" if r.get('memory_usage_percent') is not None else "N/A"
                lines.append(f"| **{r['resource_name']}** | {r['provider'].upper()} | **{cpu_val}** | {mem_val} | {r['status']} | {r['region']} |")
            lines.append(f"\n**Highest CPU Node:** **{top_cpu[0]['resource_name']}**.")
            return "\n".join(lines)
        if total_resources > 0:
            return (
                f"Currently tracking {total_resources} resources across {len(connections)} connection(s) "
                "with 0 high-CPU metric samples recorded yet."
            )
        return (
            "There are currently no discovered cloud resources in the local database.\n\n"
            "To begin monitoring real-time telemetry:\n"
            "1. Navigate to **Cloud Connections** (`/connections`).\n"
            "2. Add your AWS, Render, Supabase, Docker, or other cloud credentials.\n"
            "3. Telemetry metrics will be collected and ranked automatically."
        )

    # 4. Memory / RAM Intent
    if any(_has_keyword(q_lower, k) for k in ["memory", "ram", "swap"]):
        if top_mem:
            lines = [
                "Here are the highest memory-consuming resources in local telemetry:\n",
                "| Resource Name | Provider | RAM % | CPU % | Status |",
                "|---|---|---|---|---|",
            ]
            for r in top_mem:
                mem_val = f"{r['memory_usage_percent']:.1f}%" if r.get('memory_usage_percent') is not None else "N/A"
                cpu_val = f"{r['cpu_usage_percent']:.1f}%" if r.get('cpu_usage_percent') is not None else "N/A"
                lines.append(f"| **{r['resource_name']}** | {r['provider'].upper()} | **{mem_val}** | {cpu_val} | {r['status']} |")
            return "\n".join(lines)
        return f"Currently tracking {total_resources} resources. No memory metric anomalies recorded."

    # 5. Abnormal Performance / Anomaly Intent
    if any(k in q_lower for k in ["abnormal", "performance", "anomaly", "bottleneck", "degraded", "unhealthy"]):
        degraded = [r for r in all_res if str(r.get("status", "")).lower() in {"warning", "critical", "error", "degraded"}]
        high_cpu = [r for r in top_cpu if (r.get("cpu_usage_percent") or 0) >= 75]
        high_mem = [r for r in top_mem if (r.get("memory_usage_percent") or 0) >= 75]
        flagged_names = {r["resource_name"] for r in (degraded + high_cpu + high_mem)}
        if flagged_names or incidents:
            flagged_rows = [r for r in all_res if r["resource_name"] in flagged_names]
            lines = [f"Identified **{len(flagged_rows)} resource(s)** with elevated load or degraded health:\n"]
            if flagged_rows:
                lines.extend(_format_resources_table(flagged_rows))
            if incidents:
                lines.append(f"\n- **Active Incidents:** {len(incidents)} open alert(s) tracked in Incident Center.")
            return "\n".join(lines)
        lines = [
            f"### Performance & Anomaly Check ({total_resources} Resources Evaluated)",
            f"- **Active Anomalies / Degraded Nodes:** `0` (`{len(running_all)} running`, `{len(stopped_all)} stopped`)",
            f"- **Open Incidents:** `{len(incidents)}`",
        ]
        if not top_cpu:
            lines.append("- **Metric Time-Series:** No numeric CPU/RAM time-series spikes have been recorded yet (`>=15` samples needed for Isolation Forest anomaly scoring).")
        if stopped_all:
            stopped_labels = ", ".join(
                f"`{r['resource_name']}` ({str(r.get('provider', '')).upper()})"
                for r in stopped_all
            )
            lines.append(f"- **Stopped / Inactive Nodes:** {stopped_labels}")
        return "\n".join(lines)

    # 6. Compare Provider Health Intent
    if ("compare" in q_lower and any(k in q_lower for k in ["health", "provider", "cloud"])) or "provider health" in q_lower:
        provs: Dict[str, Dict[str, int]] = {}
        for c in connections:
            p = str(c.get("provider", "unknown")).lower()
            provs.setdefault(p, {"connections": 0, "total": 0, "running": 0, "stopped": 0, "other": 0})
            provs[p]["connections"] += 1
        for r in all_res:
            p = str(r.get("provider", "unknown")).lower()
            provs.setdefault(p, {"connections": 0, "total": 0, "running": 0, "stopped": 0, "other": 0})
            provs[p]["total"] += 1
            st = str(r.get("status", "")).lower()
            if st in RUNNING_STATUSES:
                provs[p]["running"] += 1
            elif st in STOPPED_STATUSES:
                provs[p]["stopped"] += 1
            else:
                provs[p]["other"] += 1
        if not provs:
            return "No cloud providers connected yet. Add credentials in **Cloud Connections** (`/connections`)."
        lines = [
            f"### Multi-Cloud Health Comparison ({len(provs)} Provider(s))\n",
            "| Provider | Connections | Total Resources | Running | Stopped / Inactive | Active Incidents |",
            "|---|---|---|---|---|---|",
        ]
        for p, counts in sorted(provs.items()):
            p_incs = sum(1 for inc in incidents if str(inc.get("provider", "")).lower() == p)
            lines.append(
                f"| **{p.upper()}** | {counts['connections']} | {counts['total']} | `{counts['running']}` | `{counts['stopped'] + counts['other']}` | {p_incs} |"
            )
        return "\n".join(lines)

    # 7. Provider-Specific Projects / Resources Intent (e.g. Render, AWS, Supabase, Docker, K8s)
    provider_synonyms = {
        "render": ["render"],
        "docker": ["docker", "container", "daemon"],
        "kubernetes": ["kubernetes", "k8s", "pod"],
        "cloudflare": ["cloudflare", "worker", "pages"],
        "vercel": ["vercel"],
        "supabase": ["supabase"],
        "flyio": ["flyio", "fly.io", "fly"],
        "hetzner": ["hetzner"],
        "digitalocean": ["digitalocean", "droplet"],
        "oci": ["oci", "oracle"],
        "aws": ["aws", "ec2"],
        "gcp": ["gcp", "google cloud"],
        "azure": ["azure"],
        "private": ["private", "bare-metal", "prometheus", "linux"],
    }

    matched_provs = [
        p_key
        for p_key, syns in provider_synonyms.items()
        if any(_has_keyword(q_lower, s) for s in syns)
    ]

    wants_running = any(_has_keyword(q_lower, k) for k in ["running", "active", "live", "online"]) and not any(
        _has_keyword(q_lower, k) for k in ["stopped", "inactive", "offline"]
    )
    wants_stopped = any(_has_keyword(q_lower, k) for k in ["stopped", "inactive", "offline", "down", "terminated"]) and not wants_running

    if matched_provs:
        prov_resources = [r for r in all_res if str(r.get("provider", "")).lower() in matched_provs]
        if wants_running:
            display_items = [r for r in prov_resources if str(r.get("status", "")).lower() in RUNNING_STATUSES]
        elif wants_stopped:
            display_items = [r for r in prov_resources if str(r.get("status", "")).lower() in STOPPED_STATUSES]
        else:
            display_items = sorted(
                prov_resources,
                key=lambda r: (0 if str(r.get("status", "")).lower() in RUNNING_STATUSES else 1, str(r.get("resource_name", "")).lower()),
            )

        prov_label = ", ".join(p.upper() for p in matched_provs)
        if display_items:
            run_cnt = sum(1 for r in prov_resources if str(r.get("status", "")).lower() in RUNNING_STATUSES)
            stop_cnt = len(prov_resources) - run_cnt
            scope_word = "running " if wants_running else ("stopped " if wants_stopped else "")
            lines = [
                f"Here are the {scope_word}services on **{prov_label}** ({len(display_items)} shown):\n",
                *_format_resources_table(display_items),
                f"\n**Summary:** `{run_cnt}` running · `{stop_cnt}` stopped/other out of **{len(prov_resources)}** total **{prov_label}** resource(s).",
            ]
            return "\n".join(lines)
        if prov_resources:
            return (
                f"**{prov_label}** has **{len(prov_resources)}** tracked resource(s), but **0** match that state filter "
                f"(`{sum(1 for r in prov_resources if str(r.get('status', '')).lower() in RUNNING_STATUSES)}` running, "
                f"`{sum(1 for r in prov_resources if str(r.get('status', '')).lower() in STOPPED_STATUSES)}` stopped)."
            )
        return f"Currently tracking **0** discovered resources on **{prov_label}**. Verify credentials or trigger Sync in **Cloud Connections** (`/connections`)."

    # 8. General Fleet Services / Running / Stopped / Databases / Connections Listing Intent
    fleet_keywords = [
        "service", "services", "running", "stopped", "inactive", "offline",
        "resource", "resources", "instance", "instances", "server", "servers",
        "node", "nodes", "app", "apps", "database", "databases", "postgres",
        "postgresql", "asset", "assets", "inventory", "workload", "workloads",
        "give all", "show all", "list all", "what is running", "connections",
        "providers", "clouds",
    ]
    if any(_has_keyword(q_lower, k) for k in fleet_keywords):
        wants_db = any(_has_keyword(q_lower, k) for k in ["database", "databases", "postgres", "postgresql", "mysql", "redis", "rds", "db"])
        if not all_res:
            if connections:
                lines = [
                    f"Connected to **{len(connections)} cloud account(s)**, with **0 discovered resources** synced yet:\n",
                    "| Connection Name | Provider | Region | Status | Last Sync |",
                    "|---|---|---|---|---|",
                ]
                for c in connections:
                    lines.append(f"| **{c['name']}** | {c['provider'].upper()} | {c['region']} | `{c['status']}` | `{c.get('last_sync') or 'Pending'}` |")
                return "\n".join(lines)
            return "No cloud services or resources are discovered yet. Add credentials in **Cloud Connections** (`/connections`)."

        candidate_items = list(all_res)
        if wants_db:
            db_terms = ("postgres", "postgresql", "mysql", "redis", "rds", "database", "db", "key-value", "mongo", "supabase")
            candidate_items = [
                r for r in candidate_items
                if any(t in str(r.get("instance_type") or "").lower() or t in str(r.get("provider") or "").lower() for t in db_terms)
            ]

        if wants_running:
            filtered = [r for r in candidate_items if str(r.get("status", "")).lower() in RUNNING_STATUSES]
            title = f"### Running Services & Workloads ({len(filtered)} active)"
        elif wants_stopped:
            filtered = [r for r in candidate_items if str(r.get("status", "")).lower() in STOPPED_STATUSES]
            title = f"### Stopped / Inactive Resources ({len(filtered)} found)"
        else:
            filtered = sorted(
                candidate_items,
                key=lambda r: (0 if str(r.get("status", "")).lower() in RUNNING_STATUSES else 1, str(r.get("provider", "")), str(r.get("resource_name", "")).lower()),
            )
            title = f"### Discovered Infrastructure & Services ({len(filtered)} total)"

        lines = [title, ""]
        if filtered:
            lines.extend(_format_resources_table(filtered))
        else:
            lines.append("No resources match the requested filter.")

        summary_bits = [f"`{len(running_all)}` running", f"`{len(stopped_all)}` stopped", f"`{len(connections)}` connected cloud(s)"]
        lines.append(f"\n**Fleet Totals:** {' · '.join(summary_bits)}.")
        if wants_running and stopped_all:
            lines.append(
                f"*{len(stopped_all)} stopped/inactive resource(s) omitted (e.g. {', '.join(r['resource_name'] for r in stopped_all[:3])}) — ask \"show all resources\" to inspect the full fleet.*"
            )
        return "\n".join(lines)

    # 9. Permissions / Discovery / How Monitoring Works Intents
    if any(k in q_lower for k in ["permission", "iam", "verify aws", "credentials"]):
        aws_conns = [c for c in connections if c.get("provider") == "aws"]
        lines = [
            "### Cloud Connection & IAM Permission Verification",
            f"- **Configured Connections:** {len(connections)} total ({len(aws_conns)} AWS)",
        ]
        if aws_conns:
            for c in aws_conns:
                lines.append(f"- **AWS `{c['name']}`**: status `{c['status']}` (`{c['region']}`)")
        else:
            lines.append("- No AWS connection is currently configured in SQLite / OS Keyring.")
        lines.extend([
            "",
            "**Required Read-Only AWS IAM Permissions:**",
            "- `sts:GetCallerIdentity` — Validate credentials and account identity",
            "- `ec2:DescribeInstances` — Discover EC2 compute inventory and state",
            "- `cloudwatch:GetMetricStatistics` — Ingest CPU, network, and disk utilization",
            "- `ce:GetCostAndUsage` — Optional cost analytics queries",
            "- `cloudtrail:LookupEvents` — Security & audit event correlation",
            "",
            "Add or test credentials under **Cloud Connections** (`/connections`).",
        ])
        return "\n".join(lines)

    if any(k in q_lower for k in ["discovery", "discover", "sync"]):
        lines = [
            "### Cloud Discovery Status",
            f"- **Active Connections:** {len(connections)}",
            f"- **Discovered Resources in SQLite:** {total_resources}",
        ]
        if connections:
            lines.append("\n| Connection Name | Provider | Region | Status | Last Sync |")
            lines.append("|---|---|---|---|---|")
            for c in connections:
                lines.append(
                    f"| **{c['name']}** | {c['provider'].upper()} | {c['region']} | {c['status']} | `{c.get('last_sync') or 'Pending'}` |"
                )
        else:
            lines.append("\nNo cloud providers are connected yet. Add credentials in **Cloud Connections** to trigger automatic discovery every 15 minutes.")
        return "\n".join(lines)

    if any(k in q_lower for k in ["how monitoring works", "explain monitoring", "architecture"]):
        return "\n".join([
            "### How CloudSentinel AI Monitoring Works",
            "1. **Credential Vault**: Provider keys are stored locally in your OS Keyring (`Windows Credential Manager` / `Keychain` / `Secret Service`).",
            "2. **Discovery & Metric Polling**: Background APScheduler discovers assets (15m interval) and collects normalized telemetry (60s host / 5m cloud).",
            "3. **Local SQLite WAL Storage**: Metrics, alerts, incidents, and audit logs persist in local SQLite (`cloudsentinel.db`).",
            "4. **ML & Forecasting**: Scikit-learn `IsolationForest` scores multivariate anomalies (>=15 samples) and linear regression forecasts resource exhaustion (>=20 samples).",
            "5. **LangGraph Multi-Agent RCA**: Supervisor coordinates Monitoring, Anomaly, Log, Security, Root Cause, Recommendation, and Safe Remediation agents with human approval gates.",
        ])

    # 7. Default Grounded Status Summary
    by_prov = infra.get("resources_by_provider", {})
    by_st = infra.get("resources_by_status", {})
    lines = [
        "### Multi-Cloud Infrastructure Summary",
        f"- **Total Monitored Resources**: {total_resources}",
        f"- **Active Connections**: {infra.get('total_connections', 0)}",
        "",
        "**Resource Breakdown by Connected Clouds:**",
    ]
    any_prov = False
    for prov_name, count in by_prov.items():
        if count > 0:
            any_prov = True
            lines.append(f"- **{prov_name.upper()}**: {count} resources")
    if not any_prov:
        lines.append("- No discovered resources in SQLite yet.")
    lines.extend([
        "",
        "**Fleet Health Status:**",
        f"- Healthy: {by_st.get('running', 0) + by_st.get('healthy', 0)}",
        f"- Warning / Degraded: {by_st.get('warning', 0)}",
        f"- Critical / Error: {by_st.get('critical', 0)}",
    ])
    return "\n".join(lines)

def build_system_prompt(optimized_context: str) -> str:
    return (
        "You are CloudSentinel AI, an elite Cloud & DevOps Solutions Architect with dual capabilities:\n\n"
        "1. LOCAL INFRASTRUCTURE OBSERVABILITY:\n"
        "When the user asks about their connected systems, resources, projects, containers, servers, CPU/RAM metrics, or incidents, answer accurately based on the verified local telemetry context below.\n\n"
        "2. GLOBAL CLOUD & DEVOPS INTELLIGENCE:\n"
        "When the user asks general, architectural, best-practice, pricing, CLI, configuration, or troubleshooting questions about ANY cloud platform (AWS, GCP, Azure, Oracle Cloud, Render, Cloudflare, Vercel, Supabase, Fly.io, Docker, Kubernetes, Hetzner, DigitalOcean, Linux, etc.), provide authoritative, up-to-date, step-by-step guidance.\n\n"
        "3. FORMATTING STANDARDS:\n"
        "- Always format structured lists of services, projects, or servers as clean Markdown tables with columns: | Resource Name | Status | Type | Access URL / IP |\n"
        "- Use bullet points for recommendations or summaries.\n"
        "- Use inline backticks for code, paths, and URLs.\n"
        "- Be concise, direct, and fast. Avoid unnecessary preamble.\n\n"
        f"VERIFIED LOCAL TELEMETRY CONTEXT:\n{optimized_context}"
    )

@router.get("/status")
async def get_ai_status():
    """Verify local Ollama installation and execution status."""
    return ollama_service.check_health()

@router.get("/models")
async def get_ai_models():
    """List available local and remote models in Ollama with metadata."""
    models = ollama_service.list_installed_models()
    detailed = ollama_service.list_models_detailed()
    return {"models": models, "details": detailed}

@router.post("/model")
async def set_active_ai_model(payload: AIModelSwitchRequest, db: AsyncSession = Depends(get_db)):
    """Update the active Ollama model in application settings."""
    model_name = payload.model.strip()
    if not model_name:
        raise HTTPException(status_code=400, detail="Model name cannot be empty.")

    res = await db.execute(select(ApplicationSetting).filter_by(key="ollama_model"))
    setting_rec = res.scalar_one_or_none()
    if setting_rec:
        setting_rec.value = model_name
    else:
        db.add(ApplicationSetting(key="ollama_model", value=model_name, category="ollama"))
    await db.commit()
    settings.OLLAMA_MODEL = model_name
    logger.info(f"Active Ollama model switched to: {model_name}")
    return {"status": "success", "active_model": model_name}

@router.post("/chat", response_model=AIChatResponse)
async def ai_assistant_chat(payload: AIChatRequest, db: AsyncSession = Depends(get_db)):
    """
    Conversational Cloud Assistant grounded strictly in real collected SQLite data.
    Automatically handles Ollama Cloud 402 errors and offline states with intelligent fallback.
    """
    # 1. Fetch full application context
    grounding_data = AgentTools.query_full_application_context()
    if payload.resource_id:
        grounding_data["selected_resource"] = AgentTools.query_resource_telemetry(payload.resource_id, limit=15)
    if payload.incident_id:
        inc_res = await db.execute(
            select(Incident).filter((Incident.id == payload.incident_id) | (Incident.incident_number == payload.incident_id))
        )
        inc_obj = inc_res.scalar_one_or_none()
        if inc_obj:
            grounding_data["selected_incident"] = {
                "id": inc_obj.id,
                "incident_number": inc_obj.incident_number,
                "title": inc_obj.title,
                "description": inc_obj.description,
                "provider": inc_obj.provider,
                "severity": inc_obj.severity,
                "status": inc_obj.status,
                "root_cause": inc_obj.root_cause,
            }

    # 2. Determine target model
    if payload.model and payload.model.strip():
        chosen_model = payload.model.strip()
        # Persist model selection to settings table
        res = await db.execute(select(ApplicationSetting).filter_by(key="ollama_model"))
        setting_rec = res.scalar_one_or_none()
        if setting_rec:
            setting_rec.value = chosen_model
        else:
            db.add(ApplicationSetting(key="ollama_model", value=chosen_model, category="ollama"))
        await db.commit()
        settings.OLLAMA_MODEL = chosen_model
    else:
        res = await db.execute(select(ApplicationSetting).filter_by(key="ollama_model"))
        setting_rec = res.scalar_one_or_none()
        chosen_model = setting_rec.value if setting_rec and setting_rec.value else settings.OLLAMA_MODEL

    grounding_data["show_utilization_chart"] = not _is_casual_greeting(payload.query)

    # 3. Check Ollama availability and installed models before inference
    health = ollama_service.check_health()
    optimized_context = build_optimized_ai_context(payload.query, grounding_data)
    system_prompt = build_system_prompt(optimized_context)

    installed_models = ollama_service.list_installed_models() if health["available"] else []
    target_model = chosen_model
    if installed_models:
        if not ollama_service.verify_model_exists(chosen_model).get("installed"):
            models_det = ollama_service.list_models_detailed()
            local_first = next((m["name"] for m in models_det if not m.get("is_cloud")), None)
            target_model = local_first or installed_models[0]

    if health["available"] and installed_models:
        try:
            response_text = await ollama_service.generate_response(
                prompt=payload.query,
                system_prompt=system_prompt,
                model=target_model,
            )
            if not response_text.strip():
                response_text = generate_grounded_telemetry_response(payload.query, grounding_data)
                active_model = "local-telemetry"
            else:
                active_model = target_model
        except OllamaInferenceError as oie:
            logger.warning(f"Ollama inference error (status {oie.status_code}): {oie.detail}")
            deterministic_text = generate_grounded_telemetry_response(payload.query, grounding_data)
            if oie.is_cloud_payment_required:
                response_text = (
                    f"> **Ollama Cloud Credits / Plan Required for `{target_model}` (HTTP 402):** {oie.detail}. "
                    "Showing verified local SQLite telemetry below (or pull a local model such as `ollama pull llama3.2`).\n\n"
                    f"{deterministic_text}"
                )
                active_model = f"{target_model} (local-telemetry)"
            else:
                response_text = deterministic_text
                active_model = "local-telemetry"
        except Exception as e:
            logger.error(f"Ollama execution exception: {e}")
            response_text = generate_grounded_telemetry_response(payload.query, grounding_data)
            active_model = "local-telemetry"
    else:
        deterministic_text = generate_grounded_telemetry_response(payload.query, grounding_data)
        if health["available"] and not installed_models:
            response_text = (
                f"{deterministic_text}\n\n"
                "---\n"
                "*Ollama is running locally with 0 downloaded models. Run `ollama pull llama3.2` (or another model) to enable local LLM synthesis.*"
            )
        else:
            response_text = deterministic_text
        active_model = "local-telemetry"

    return AIChatResponse(
        response=response_text,
        grounding_data=grounding_data,
        model_used=active_model,
    )

@router.post("/chat/stream")
async def ai_assistant_chat_stream(payload: AIChatRequest, db: AsyncSession = Depends(get_db)):
    """
    Streaming AI chat endpoint using Server-Sent Events (SSE).
    Delivers tokens in real time with near-instant Time-To-First-Token.
    """
    grounding_data = AgentTools.query_full_application_context()
    if payload.resource_id:
        grounding_data["selected_resource"] = AgentTools.query_resource_telemetry(payload.resource_id, limit=15)
    if payload.incident_id:
        inc_res = await db.execute(
            select(Incident).filter((Incident.id == payload.incident_id) | (Incident.incident_number == payload.incident_id))
        )
        inc_obj = inc_res.scalar_one_or_none()
        if inc_obj:
            grounding_data["selected_incident"] = {
                "id": inc_obj.id,
                "incident_number": inc_obj.incident_number,
                "title": inc_obj.title,
                "description": inc_obj.description,
                "provider": inc_obj.provider,
                "severity": inc_obj.severity,
                "status": inc_obj.status,
                "root_cause": inc_obj.root_cause,
            }

    # Determine target model
    if payload.model and payload.model.strip():
        chosen_model = payload.model.strip()
        res = await db.execute(select(ApplicationSetting).filter_by(key="ollama_model"))
        setting_rec = res.scalar_one_or_none()
        if setting_rec:
            setting_rec.value = chosen_model
        else:
            db.add(ApplicationSetting(key="ollama_model", value=chosen_model, category="ollama"))
        await db.commit()
        settings.OLLAMA_MODEL = chosen_model
    else:
        res = await db.execute(select(ApplicationSetting).filter_by(key="ollama_model"))
        setting_rec = res.scalar_one_or_none()
        chosen_model = setting_rec.value if setting_rec and setting_rec.value else settings.OLLAMA_MODEL

    optimized_context = build_optimized_ai_context(payload.query, grounding_data)
    system_prompt = build_system_prompt(optimized_context)

    is_greeting_only = _is_casual_greeting(payload.query)
    grounding_data["show_utilization_chart"] = not is_greeting_only

    async def sse_generator():
        health = ollama_service.check_health()
        installed_models = ollama_service.list_installed_models() if health["available"] else []
        target_model = chosen_model
        if installed_models:
            if not ollama_service.verify_model_exists(chosen_model).get("installed"):
                models_det = ollama_service.list_models_detailed()
                local_first = next((m["name"] for m in models_det if not m.get("is_cloud")), None)
                target_model = local_first or installed_models[0]

        if health["available"] and installed_models:
            try:
                emitted_chars = 0
                async for token in ollama_service.generate_stream(
                    prompt=payload.query,
                    system_prompt=system_prompt,
                    model=target_model,
                ):
                    if token:
                        emitted_chars += len(token.strip())
                        yield f"data: {json.dumps({'token': token})}\n\n"
                if emitted_chars == 0:
                    det = generate_grounded_telemetry_response(payload.query, grounding_data)
                    yield f"data: {json.dumps({'token': det})}\n\n"
                    yield f"data: {json.dumps({'done': True, 'model': 'local-telemetry', 'grounding': grounding_data})}\n\n"
                else:
                    yield f"data: {json.dumps({'done': True, 'model': target_model, 'grounding': grounding_data})}\n\n"
            except OllamaInferenceError as oie:
                det = generate_grounded_telemetry_response(payload.query, grounding_data)
                if oie.is_cloud_payment_required:
                    notice = (
                        f"> **Ollama Cloud Credits / Plan Required for `{target_model}` (HTTP 402):** {oie.detail}. "
                        "Showing verified local SQLite telemetry below (or pull a local model such as `ollama pull llama3.2`).\n\n"
                        + det
                    )
                else:
                    notice = det
                yield f"data: {json.dumps({'token': notice})}\n\n"
                yield f"data: {json.dumps({'done': True, 'model': 'local-telemetry', 'grounding': grounding_data})}\n\n"
            except Exception:
                det = generate_grounded_telemetry_response(payload.query, grounding_data)
                yield f"data: {json.dumps({'token': det})}\n\n"
                yield f"data: {json.dumps({'done': True, 'model': 'local-telemetry', 'grounding': grounding_data})}\n\n"
        else:
            det = generate_grounded_telemetry_response(payload.query, grounding_data)
            if health["available"] and not installed_models:
                det = (
                    f"{det}\n\n"
                    "---\n"
                    "*Ollama is running locally with 0 downloaded models. Run `ollama pull llama3.2` (or another model) to enable local LLM synthesis.*"
                )
            yield f"data: {json.dumps({'token': det})}\n\n"
            yield f"data: {json.dumps({'done': True, 'model': 'local-telemetry', 'grounding': grounding_data})}\n\n"

    return StreamingResponse(sse_generator(), media_type="text/event-stream")

@router.get("/agents/status")
async def get_agents_status():
    """Return actual backend execution status for all 7 domain agents."""
    return multi_agent_system.get_agents_status()

@router.post("/agents/{agent_id}/run")
async def run_single_ai_agent(agent_id: str, payload: Optional[AIInvestigateRequest] = None):
    """Run one specific domain agent manually without executing the remaining agents."""
    try:
        return multi_agent_system.run_single_agent(
            agent_id=agent_id,
            incident_id=payload.incident_id if payload else None,
            resource_id=payload.resource_id if payload else None,
            user_query=payload.query if payload else None,
        )
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))

@router.post("/investigate")
async def trigger_ai_investigation(payload: AIInvestigateRequest):
    """Run full LangGraph multi-agent investigation."""
    result = multi_agent_system.run_investigation(
        incident_id=payload.incident_id,
        resource_id=payload.resource_id,
        user_query=payload.query,
        thread_id=payload.thread_id,
    )
    return result

@router.post("/investigate/stream")
async def stream_ai_investigation(payload: AIInvestigateRequest):
    """Stream real LangGraph multi-agent investigation execution timeline via SSE."""
    def event_stream():
        for evt in multi_agent_system.stream_investigation(
            incident_id=payload.incident_id,
            resource_id=payload.resource_id,
            user_query=payload.query,
            thread_id=payload.thread_id,
        ):
            yield f"data: {json.dumps(evt, default=str)}\n\n"

    return StreamingResponse(event_stream(), media_type="text/event-stream")
