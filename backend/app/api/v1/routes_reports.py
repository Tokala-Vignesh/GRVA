from pathlib import Path
from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import FileResponse
from app.security.auth import verify_token
from app.schemas.api import ExportReportRequest
from app.services.reporting_service import ReportingService
from app.core.config import settings

router = APIRouter(prefix="/reports", tags=["Reporting"], dependencies=[Depends(verify_token)])

MEDIA_TYPES = {
    ".pdf": "application/pdf",
    ".csv": "text/csv; charset=utf-8",
    ".json": "application/json",
    ".md": "text/markdown; charset=utf-8",
}


@router.get("")
async def get_report_data(report_type: str = "infrastructure_health"):
    return ReportingService.generate_json_report(report_type)


@router.post("/export")
async def export_report(payload: ExportReportRequest):
    fmt = payload.format.lower()
    if fmt == "pdf":
        file_path, data = ReportingService.export_pdf(payload.report_type)
    elif fmt == "csv":
        file_path, data = ReportingService.export_csv(payload.report_type)
    elif fmt == "json":
        file_path, data = ReportingService.export_json(payload.report_type)
    elif fmt in ("md", "markdown"):
        fmt = "md"
        file_path, data = ReportingService.export_markdown(payload.report_type)
    else:
        raise HTTPException(status_code=400, detail=f"Unsupported export format: {payload.format}")

    return {
        "status": "success",
        "format": fmt,
        "file_path": file_path,
        "filename": Path(file_path).name,
        "data": data,
    }


@router.get("/download")
async def download_report_file(filename: str = Query(...)):
    safe_name = Path(filename).name
    target = (settings.REPORTS_DIR / safe_name).resolve()
    reports_root = settings.REPORTS_DIR.resolve()
    if not str(target).startswith(str(reports_root)) or not target.is_file():
        raise HTTPException(status_code=404, detail="Report file not found")
    media_type = MEDIA_TYPES.get(target.suffix.lower(), "application/octet-stream")
    return FileResponse(path=target, filename=safe_name, media_type=media_type)
