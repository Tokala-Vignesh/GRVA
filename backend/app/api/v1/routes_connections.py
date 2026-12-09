import uuid
from datetime import datetime, timezone
from typing import Any, Callable, Dict, List, Optional
from fastapi import APIRouter, Depends, HTTPException
from fastapi.concurrency import run_in_threadpool
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, desc, func
from app.database.session import get_db
from app.security.auth import verify_token
from app.models.entities import CloudConnection, CloudResource, CollectionJob
from app.credentials.vault import vault
from app.cloud.factory import get_cloud_connector
from app.workers.scheduler import worker
from app.schemas.api import (
    AWSConnectionCreate,
    GCPConnectionCreate,
    AzureConnectionCreate,
    PrivateConnectionCreate,
    OCIConnectionCreate,
    DigitalOceanConnectionCreate,
    HetznerConnectionCreate,
    RenderConnectionCreate,
    CloudflareConnectionCreate,
    VercelConnectionCreate,
    SupabaseConnectionCreate,
    FlyioConnectionCreate,
    DockerConnectionCreate,
    KubernetesConnectionCreate,
    ConnectionResponse,
)

router = APIRouter(prefix="/connections", tags=["Cloud Connections"], dependencies=[Depends(verify_token)])


async def _build_connection_response(conn: CloudConnection, db: AsyncSession) -> ConnectionResponse:
    res_cnt_q = await db.execute(
        select(func.count(CloudResource.id)).filter(CloudResource.connection_id == conn.id)
    )
    res_cnt = int(res_cnt_q.scalar() or 0)

    latest_job_q = await db.execute(
        select(CollectionJob)
        .filter(CollectionJob.connection_id == conn.id)
        .order_by(desc(CollectionJob.started_at))
        .limit(1)
    )
    latest_job = latest_job_q.scalar_one_or_none()
    last_error = latest_job.error_message if (latest_job and latest_job.status == "failed") else None

    return ConnectionResponse(
        id=conn.id,
        name=conn.name,
        provider=conn.provider,
        account_id=conn.account_id,
        region=conn.region,
        status=conn.status,
        last_verified_at=conn.last_verified_at,
        last_sync_at=conn.last_sync_at,
        created_at=conn.created_at,
        resource_count=res_cnt,
        last_error=last_error,
    )


async def _create_and_sync_connection(
    *,
    db: AsyncSession,
    provider: str,
    name: str,
    cred_prefix: str,
    secrets: Dict[str, Any],
    default_account_id: str,
    region: str,
    validate: bool = True,
    extract_account_id: Optional[Callable[[Dict[str, Any]], str]] = None,
) -> ConnectionResponse:
    cred_ref = f"{cred_prefix}_{uuid.uuid4().hex[:12]}"
    vault.set_credentials(cred_ref, secrets)

    conn_id = str(uuid.uuid4())
    account_id = default_account_id
    status_str = "connected"
    validation_error: Optional[str] = None

    if validate:
        try:
            connector = get_cloud_connector(provider, conn_id, name, secrets)
            val = await run_in_threadpool(connector.validate_credentials)
            if extract_account_id and isinstance(val, dict):
                account_id = extract_account_id(val) or default_account_id
            status_str = "connected"
        except Exception as exc:
            status_str = "error"
            validation_error = str(exc)

    now = datetime.now(timezone.utc)
    new_conn = CloudConnection(
        id=conn_id,
        name=name,
        provider=provider,
        account_id=account_id,
        credential_ref=cred_ref,
        region=region,
        status=status_str,
        last_verified_at=now if status_str == "connected" else None,
        created_at=now,
        updated_at=now,
    )
    db.add(new_conn)
    if validation_error:
        db.add(
            CollectionJob(
                job_type="validation",
                connection_id=new_conn.id,
                status="failed",
                records_ingested=0,
                error_message=validation_error,
                started_at=now,
                finished_at=now,
            )
        )
    await db.commit()
    await db.refresh(new_conn)

    if new_conn.status == "connected":
        await run_in_threadpool(worker.sync_connection_by_id, new_conn.id)
        await db.refresh(new_conn)

    return await _build_connection_response(new_conn, db)


@router.get("", response_model=List[ConnectionResponse])
async def list_connections(db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(CloudConnection).order_by(CloudConnection.created_at.desc()))
    conns = result.scalars().all()
    return [await _build_connection_response(c, db) for c in conns]


@router.post("/aws", response_model=ConnectionResponse)
async def create_aws_connection(payload: AWSConnectionCreate, db: AsyncSession = Depends(get_db)):
    secrets = {
        "aws_access_key_id": payload.aws_access_key_id,
        "aws_secret_access_key": payload.aws_secret_access_key,
        "aws_session_token": payload.aws_session_token,
        "role_arn": payload.role_arn,
        "region": payload.region,
    }
    return await _create_and_sync_connection(
        db=db,
        provider="aws",
        name=payload.name,
        cred_prefix="aws",
        secrets=secrets,
        default_account_id="unknown",
        region=payload.region,
        extract_account_id=lambda v: v.get("account_id", "unknown"),
    )


@router.post("/gcp", response_model=ConnectionResponse)
async def create_gcp_connection(payload: GCPConnectionCreate, db: AsyncSession = Depends(get_db)):
    secrets = {
        "project_id": payload.project_id,
        "service_account_json": payload.service_account_json,
        "service_account_file": payload.service_account_file,
        "region": payload.region,
    }
    return await _create_and_sync_connection(
        db=db,
        provider="gcp",
        name=payload.name,
        cred_prefix="gcp",
        secrets=secrets,
        default_account_id=payload.project_id,
        region=payload.region,
    )


@router.post("/azure", response_model=ConnectionResponse)
async def create_azure_connection(payload: AzureConnectionCreate, db: AsyncSession = Depends(get_db)):
    secrets = {
        "subscription_id": payload.subscription_id,
        "tenant_id": payload.tenant_id,
        "client_id": payload.client_id,
        "client_secret": payload.client_secret,
        "region": payload.region,
    }
    return await _create_and_sync_connection(
        db=db,
        provider="azure",
        name=payload.name,
        cred_prefix="azure",
        secrets=secrets,
        default_account_id=payload.subscription_id,
        region=payload.region,
    )


@router.post("/oci", response_model=ConnectionResponse)
async def create_oci_connection(payload: OCIConnectionCreate, db: AsyncSession = Depends(get_db)):
    secrets = {
        "tenancy_ocid": payload.tenancy_ocid,
        "user_ocid": payload.user_ocid,
        "fingerprint": payload.fingerprint,
        "private_key": payload.private_key,
        "region": payload.region,
    }
    acct = payload.tenancy_ocid[-12:] if len(payload.tenancy_ocid) >= 12 else payload.tenancy_ocid
    return await _create_and_sync_connection(
        db=db,
        provider="oci",
        name=payload.name,
        cred_prefix="oci",
        secrets=secrets,
        default_account_id=acct,
        region=payload.region,
    )


@router.post("/digitalocean", response_model=ConnectionResponse)
async def create_digitalocean_connection(payload: DigitalOceanConnectionCreate, db: AsyncSession = Depends(get_db)):
    default_acct = f"do-{payload.api_token[:8]}"
    return await _create_and_sync_connection(
        db=db,
        provider="digitalocean",
        name=payload.name,
        cred_prefix="do",
        secrets={"api_token": payload.api_token},
        default_account_id=default_acct,
        region="global",
        extract_account_id=lambda v: v.get("email", default_acct),
    )


@router.post("/hetzner", response_model=ConnectionResponse)
async def create_hetzner_connection(payload: HetznerConnectionCreate, db: AsyncSession = Depends(get_db)):
    return await _create_and_sync_connection(
        db=db,
        provider="hetzner",
        name=payload.name,
        cred_prefix="hz",
        secrets={"api_token": payload.api_token},
        default_account_id=f"hz-{payload.api_token[:8]}",
        region="eu-central",
    )


@router.post("/render", response_model=ConnectionResponse)
async def create_render_connection(payload: RenderConnectionCreate, db: AsyncSession = Depends(get_db)):
    default_acct = f"render-{payload.api_key[:8]}"
    return await _create_and_sync_connection(
        db=db,
        provider="render",
        name=payload.name,
        cred_prefix="render",
        secrets={"api_key": payload.api_key},
        default_account_id=default_acct,
        region="global",
        extract_account_id=lambda v: v.get("owner_name", default_acct),
    )


@router.post("/cloudflare", response_model=ConnectionResponse)
async def create_cloudflare_connection(payload: CloudflareConnectionCreate, db: AsyncSession = Depends(get_db)):
    return await _create_and_sync_connection(
        db=db,
        provider="cloudflare",
        name=payload.name,
        cred_prefix="cf",
        secrets={"api_token": payload.api_token, "account_id": payload.account_id},
        default_account_id=payload.account_id,
        region="global_edge",
    )


@router.post("/vercel", response_model=ConnectionResponse)
async def create_vercel_connection(payload: VercelConnectionCreate, db: AsyncSession = Depends(get_db)):
    default_acct = f"vercel-{payload.api_token[:8]}"
    return await _create_and_sync_connection(
        db=db,
        provider="vercel",
        name=payload.name,
        cred_prefix="vercel",
        secrets={"api_token": payload.api_token, "team_id": payload.team_id},
        default_account_id=default_acct,
        region="global_edge",
        extract_account_id=lambda v: v.get("username", default_acct),
    )


@router.post("/supabase", response_model=ConnectionResponse)
async def create_supabase_connection(payload: SupabaseConnectionCreate, db: AsyncSession = Depends(get_db)):
    return await _create_and_sync_connection(
        db=db,
        provider="supabase",
        name=payload.name,
        cred_prefix="supabase",
        secrets={"api_token": payload.api_token},
        default_account_id=f"sb-{payload.api_token[:8]}",
        region="global",
    )


@router.post("/flyio", response_model=ConnectionResponse)
async def create_flyio_connection(payload: FlyioConnectionCreate, db: AsyncSession = Depends(get_db)):
    return await _create_and_sync_connection(
        db=db,
        provider="flyio",
        name=payload.name,
        cred_prefix="fly",
        secrets={"api_token": payload.api_token},
        default_account_id=f"fly-{payload.api_token[:8]}",
        region="global_anycast",
    )


@router.post("/docker", response_model=ConnectionResponse)
async def create_docker_connection(payload: DockerConnectionCreate, db: AsyncSession = Depends(get_db)):
    return await _create_and_sync_connection(
        db=db,
        provider="docker",
        name=payload.name,
        cred_prefix="docker",
        secrets={"daemon_url": payload.daemon_url, "tls_verify": payload.tls_verify},
        default_account_id=payload.daemon_url,
        region="local_host",
    )


@router.post("/kubernetes", response_model=ConnectionResponse)
async def create_kubernetes_connection(payload: KubernetesConnectionCreate, db: AsyncSession = Depends(get_db)):
    return await _create_and_sync_connection(
        db=db,
        provider="kubernetes",
        name=payload.name,
        cred_prefix="k8s",
        secrets={
            "api_server_url": payload.api_server_url,
            "bearer_token": payload.bearer_token,
            "kubeconfig_content": payload.kubeconfig_content,
            "namespace": payload.namespace,
        },
        default_account_id=payload.api_server_url,
        region=payload.namespace,
    )


@router.post("/private", response_model=ConnectionResponse)
async def create_private_connection(payload: PrivateConnectionCreate, db: AsyncSession = Depends(get_db)):
    return await _create_and_sync_connection(
        db=db,
        provider="private",
        name=payload.name,
        cred_prefix="priv",
        secrets={
            "endpoint_url": payload.endpoint_url,
            "auth_token": payload.auth_token,
            "host_name": payload.host_name or payload.name,
            "region": payload.region,
        },
        default_account_id=payload.endpoint_url,
        region=payload.region,
        validate=False,
    )


@router.post("/{conn_id}/test")
async def test_connection(conn_id: str, db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(CloudConnection).filter_by(id=conn_id))
    conn = result.scalar_one_or_none()
    if not conn:
        raise HTTPException(status_code=404, detail="Connection not found")

    creds = vault.get_credentials(conn.credential_ref)
    if not creds:
        raise HTTPException(status_code=400, detail="Credentials missing in vault")

    try:
        connector = get_cloud_connector(conn.provider, conn.id, conn.name, creds)
        val = await run_in_threadpool(connector.validate_credentials)
        conn.status = "connected"
        conn.last_verified_at = datetime.now(timezone.utc)
        await db.commit()
        return {"status": "success", "details": val}
    except Exception as e:
        conn.status = "error"
        now = datetime.now(timezone.utc)
        db.add(
            CollectionJob(
                job_type="validation",
                connection_id=conn.id,
                status="failed",
                records_ingested=0,
                error_message=str(e),
                started_at=now,
                finished_at=now,
            )
        )
        await db.commit()
        return {"status": "error", "error": str(e)}


@router.post("/{conn_id}/sync")
async def sync_connection(conn_id: str, db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(CloudConnection).filter_by(id=conn_id))
    conn = result.scalar_one_or_none()
    if not conn:
        raise HTTPException(status_code=404, detail="Connection not found")

    return await run_in_threadpool(worker.sync_connection_by_id, conn_id)


@router.delete("/{conn_id}")
async def delete_connection(conn_id: str, db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(CloudConnection).filter_by(id=conn_id))
    conn = result.scalar_one_or_none()
    if not conn:
        raise HTTPException(status_code=404, detail="Connection not found")

    vault.delete_credentials(conn.credential_ref)
    await db.delete(conn)
    await db.commit()
    return {"status": "deleted", "connection_id": conn_id}
