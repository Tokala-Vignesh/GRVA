import json
from datetime import datetime, timezone
from typing import Dict, Any, List, Optional
from pathlib import Path
import pandas as pd
from reportlab.lib.pagesizes import letter
from reportlab.lib.utils import simpleSplit
from reportlab.pdfgen import canvas
from app.core.config import settings
from app.database.session import SyncSessionLocal
from app.models.entities import (
    CloudConnection,
    CloudResource,
    Incident,
    SecurityEvent,
)

REPORT_CSV_COLUMNS = {
    "infrastructure_health": ["id", "name", "provider", "region", "status", "type", "ip"],
    "incidents": ["incident_number", "title", "provider", "severity", "status", "root_cause", "created_at"],
    "security_events": ["event_name", "provider", "severity", "actor", "source_ip", "occurred_at"],
}


class ReportingService:
    """Generates Infrastructure Health, Incident, and Compliance Reports in PDF, CSV, JSON, and Markdown."""

    @staticmethod
    def generate_json_report(report_type: str = "infrastructure_health") -> Dict[str, Any]:
        with SyncSessionLocal() as session:
            now_str = datetime.now(timezone.utc).isoformat()
            if report_type == "infrastructure_health":
                conns = session.query(CloudConnection).order_by(CloudConnection.provider, CloudConnection.name).all()
                resources = session.query(CloudResource).order_by(CloudResource.provider, CloudResource.resource_name).all()
                by_provider: Dict[str, int] = {}
                healthy = 0
                for r in resources:
                    prov = (r.provider or "unknown").lower()
                    by_provider[prov] = by_provider.get(prov, 0) + 1
                    if str(r.status or "").lower() in ("running", "healthy", "active", "available", "live", "online"):
                        healthy += 1
                data = {
                    "report_type": report_type,
                    "generated_at": now_str,
                    "summary": {
                        "total_connections": len(conns),
                        "total_resources": len(resources),
                        "healthy_resources": healthy,
                        "by_provider": by_provider,
                    },
                    "cloud_accounts": [
                        {"name": c.name, "provider": c.provider, "region": c.region, "status": c.status}
                        for c in conns
                    ],
                    "resources": [
                        {
                            "id": r.resource_id,
                            "name": r.resource_name,
                            "provider": r.provider,
                            "region": r.region or "global",
                            "status": r.status,
                            "type": r.instance_type or r.resource_type,
                            "ip": r.ip_address or "—",
                        }
                        for r in resources
                    ],
                }
            elif report_type == "incidents":
                incidents = session.query(Incident).order_by(Incident.created_at.desc()).all()
                open_cnt = sum(1 for i in incidents if i.status in ("open", "investigating"))
                resolved_cnt = sum(1 for i in incidents if i.status in ("resolved", "closed"))
                data = {
                    "report_type": report_type,
                    "generated_at": now_str,
                    "summary": {
                        "total_incidents": len(incidents),
                        "open_or_investigating": open_cnt,
                        "resolved_or_closed": resolved_cnt,
                    },
                    "incidents": [
                        {
                            "incident_number": inc.incident_number,
                            "title": inc.title,
                            "provider": inc.provider,
                            "severity": inc.severity,
                            "status": inc.status,
                            "root_cause": inc.root_cause or "",
                            "created_at": inc.created_at.isoformat() if inc.created_at else None,
                        }
                        for inc in incidents
                    ],
                }
            else:
                events = session.query(SecurityEvent).order_by(SecurityEvent.occurred_at.desc()).all()
                sev_counts: Dict[str, int] = {}
                for ev in events:
                    s = str(ev.severity or "low").lower()
                    sev_counts[s] = sev_counts.get(s, 0) + 1
                data = {
                    "report_type": report_type,
                    "generated_at": now_str,
                    "summary": {
                        "total_events": len(events),
                        "by_severity": sev_counts,
                    },
                    "security_events": [
                        {
                            "event_name": e.event_name,
                            "provider": e.provider,
                            "severity": e.severity,
                            "actor": e.actor or "system",
                            "source_ip": e.source_ip or "—",
                            "occurred_at": e.occurred_at.isoformat() if e.occurred_at else None,
                        }
                        for e in events
                    ],
                }
            return data

    @staticmethod
    def _extract_rows(report_type: str, data: Dict[str, Any]) -> List[Dict[str, Any]]:
        if report_type == "infrastructure_health":
            return data.get("resources", [])
        if report_type == "incidents":
            return data.get("incidents", [])
        return data.get("security_events", [])

    @staticmethod
    def export_csv(report_type: str, output_path: Optional[Path] = None) -> tuple[str, Dict[str, Any]]:
        data = ReportingService.generate_json_report(report_type)
        if output_path is None:
            settings.REPORTS_DIR.mkdir(parents=True, exist_ok=True)
            output_path = settings.REPORTS_DIR / f"{report_type}_{int(datetime.now().timestamp())}.csv"

        rows = ReportingService._extract_rows(report_type, data)
        cols = REPORT_CSV_COLUMNS.get(report_type, REPORT_CSV_COLUMNS["security_events"])
        df = pd.DataFrame(rows, columns=cols) if rows else pd.DataFrame(columns=cols)
        df.to_csv(output_path, index=False, encoding="utf-8")
        return str(output_path), data

    @staticmethod
    def export_json(report_type: str, output_path: Optional[Path] = None) -> tuple[str, Dict[str, Any]]:
        data = ReportingService.generate_json_report(report_type)
        if output_path is None:
            settings.REPORTS_DIR.mkdir(parents=True, exist_ok=True)
            output_path = settings.REPORTS_DIR / f"{report_type}_{int(datetime.now().timestamp())}.json"
        output_path.write_text(json.dumps(data, indent=2), encoding="utf-8")
        return str(output_path), data

    @staticmethod
    def export_markdown(report_type: str, output_path: Optional[Path] = None) -> tuple[str, Dict[str, Any]]:
        data = ReportingService.generate_json_report(report_type)
        if output_path is None:
            settings.REPORTS_DIR.mkdir(parents=True, exist_ok=True)
            output_path = settings.REPORTS_DIR / f"{report_type}_{int(datetime.now().timestamp())}.md"

        title = f"CloudSentinel AI — {report_type.replace('_', ' ').title()} Report"
        lines = [
            f"# {title}",
            "",
            f"- **Generated (UTC):** `{data['generated_at']}`",
        ]
        for k, v in (data.get("summary") or {}).items():
            lines.append(f"- **{k.replace('_', ' ').title()}:** `{v}`")
        lines.append("")

        rows = ReportingService._extract_rows(report_type, data)
        if rows:
            headers = list(rows[0].keys())
            lines.append("| " + " | ".join(h.replace("_", " ").title() for h in headers) + " |")
            lines.append("|" + "|".join(["---"] * len(headers)) + "|")
            for row in rows:
                cells = [str(row.get(h, "") or "").replace("|", "\\|").replace("\n", " ")[:140] for h in headers]
                lines.append("| " + " | ".join(cells) + " |")
        else:
            lines.append("_No records recorded in SQLite for this category._")

        output_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
        return str(output_path), data

    @staticmethod
    def export_pdf(report_type: str, output_path: Optional[Path] = None) -> tuple[str, Dict[str, Any]]:
        data = ReportingService.generate_json_report(report_type)
        if output_path is None:
            settings.REPORTS_DIR.mkdir(parents=True, exist_ok=True)
            output_path = settings.REPORTS_DIR / f"{report_type}_{int(datetime.now().timestamp())}.pdf"

        c = canvas.Canvas(str(output_path), pagesize=letter)
        page_w, page_h = letter
        margin_x = 46
        max_text_w = page_w - (margin_x * 2)

        def draw_header(title_suffix: str = "") -> int:
            c.setFont("Helvetica-Bold", 15)
            c.drawString(margin_x, page_h - 48, f"CloudSentinel AI — {report_type.replace('_', ' ').title()} Report{title_suffix}")
            c.setFont("Helvetica", 9)
            c.drawString(margin_x, page_h - 64, f"Generated (UTC): {data['generated_at']}  |  Local-First SQLite Export")
            c.line(margin_x, page_h - 72, page_w - margin_x, page_h - 72)
            return int(page_h - 94)

        def ensure_space(curr_y: int, needed: int = 24) -> int:
            if curr_y < 52 + needed:
                c.showPage()
                return draw_header(" (cont.)")
            return curr_y

        def draw_wrapped(text: str, curr_y: int, font_name: str = "Helvetica", font_size: int = 9, leading: int = 13) -> int:
            c.setFont(font_name, font_size)
            for chunk in simpleSplit(text, font_name, font_size, max_text_w):
                curr_y = ensure_space(curr_y, leading)
                c.drawString(margin_x, curr_y, chunk)
                curr_y -= leading
            return curr_y

        y = draw_header()

        summary = data.get("summary") or {}
        if summary:
            y = draw_wrapped("Executive Summary", y, "Helvetica-Bold", 11, 16)
            for k, v in summary.items():
                y = draw_wrapped(f"• {k.replace('_', ' ').title()}: {v}", y, "Helvetica", 9, 13)
            y -= 8

        if report_type == "infrastructure_health":
            conns = data.get("cloud_accounts", [])
            if conns:
                y = draw_wrapped(f"Connected Platforms ({len(conns)})", y, "Helvetica-Bold", 11, 16)
                for conn in conns:
                    y = draw_wrapped(
                        f"• [{str(conn['provider']).upper()}] {conn['name']} — Region: {conn['region']} | Status: {conn['status']}",
                        y,
                    )
                y -= 8

            resources = data.get("resources", [])
            y = draw_wrapped(f"Monitored Resources ({len(resources)})", y, "Helvetica-Bold", 11, 16)
            if not resources:
                y = draw_wrapped("No monitored resources recorded.", y)
            for r in resources:
                y = draw_wrapped(
                    f"[{str(r['provider']).upper()}] {r['name']} ({r['id']}) | Region: {r['region']} | Status: {r['status']} | Type: {r['type']}",
                    y,
                )
        elif report_type == "incidents":
            incidents = data.get("incidents", [])
            y = draw_wrapped(f"Recorded Incidents ({len(incidents)})", y, "Helvetica-Bold", 11, 16)
            if not incidents:
                y = draw_wrapped("No incidents recorded.", y)
            for inc in incidents:
                y = draw_wrapped(
                    f"[{str(inc['severity']).upper()}] {inc['incident_number']}: {inc['title']} — Provider: {str(inc['provider']).upper()} | Status: {inc['status']}",
                    y,
                    "Helvetica-Bold",
                    9,
                    13,
                )
                if inc.get("root_cause"):
                    y = draw_wrapped(f"   Root Cause: {inc['root_cause']}", y, "Helvetica", 8, 12)
        else:
            events = data.get("security_events", [])
            y = draw_wrapped(f"Compliance & Security Events ({len(events)})", y, "Helvetica-Bold", 11, 16)
            if not events:
                y = draw_wrapped("No security events recorded.", y)
            for ev in events:
                y = draw_wrapped(
                    f"[{str(ev.get('severity', 'low')).upper()}] {str(ev.get('provider', '')).upper()}: {ev.get('event_name', 'Event')} (Actor: {ev.get('actor', 'system')}, At: {ev.get('occurred_at') or '—'})",
                    y,
                )

        c.save()
        return str(output_path), data
