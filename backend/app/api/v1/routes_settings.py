from typing import Dict, Any
from fastapi import APIRouter, Depends, HTTPException, Body
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from app.database.session import get_db
from app.security.auth import verify_token
from app.models.entities import ApplicationSetting
from app.schemas.api import SettingsUpdate
from app.services.backup_service import BackupService
from app.credentials.vault import vault
from app.core.config import settings
from app.services.ollama_service import ollama_service
from app.workers.scheduler import worker

router = APIRouter(prefix="/settings", tags=["Application Settings"], dependencies=[Depends(verify_token)])

@router.get("")
async def get_settings(db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(ApplicationSetting))
    settings_records = result.scalars().all()
    out = {}
    for s in settings_records:
        out[s.key] = s.value
    
    out["vault_backend"] = vault.backend_name
    out["is_os_keyring"] = str(vault.is_using_os_keyring)
    return out

@router.patch("")
async def update_settings(payload: SettingsUpdate, db: AsyncSession = Depends(get_db)):
    for k, v in payload.settings.items():
        res = await db.execute(select(ApplicationSetting).filter_by(key=k))
        record = res.scalar_one_or_none()
        if record:
            record.value = str(v)
        else:
            db.add(ApplicationSetting(key=k, value=str(v), category="general"))
    await db.commit()

    # Apply updated configuration immediately to runtime settings & scheduler
    updated = payload.settings
    reschedule = False
    if "discovery_interval_seconds" in updated:
        try:
            settings.DISCOVERY_INTERVAL_SECONDS = max(30, int(updated["discovery_interval_seconds"]))
            reschedule = True
        except ValueError:
            pass
    if "metrics_interval_seconds" in updated:
        try:
            settings.METRICS_INTERVAL_SECONDS = max(15, int(updated["metrics_interval_seconds"]))
            reschedule = True
        except ValueError:
            pass
    if "alert_interval_seconds" in updated:
        try:
            settings.ALERT_INTERVAL_SECONDS = max(15, int(updated["alert_interval_seconds"]))
            reschedule = True
        except ValueError:
            pass
    if "data_retention_days" in updated:
        try:
            settings.METRIC_RETENTION_DAYS = max(1, int(updated["data_retention_days"]))
        except ValueError:
            pass
    if "ollama_base_url" in updated and str(updated["ollama_base_url"]).strip():
        clean_url = str(updated["ollama_base_url"]).strip().rstrip("/")
        settings.OLLAMA_BASE_URL = clean_url
        ollama_service.base_url = clean_url
    if "ollama_model" in updated and str(updated["ollama_model"]).strip():
        settings.OLLAMA_MODEL = str(updated["ollama_model"]).strip()

    if reschedule:
        worker.reschedule_jobs()

    return {"status": "updated", "count": len(payload.settings)}

@router.post("/backup")
async def create_backup():
    try:
        res = BackupService.create_database_backup()
        return res
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@router.post("/restore")
async def restore_backup(backup_path: str = Body(..., embed=True)):
    try:
        res = BackupService.restore_database_backup(backup_path)
        return res
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
