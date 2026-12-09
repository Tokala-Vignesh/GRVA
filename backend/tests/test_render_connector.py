from unittest.mock import MagicMock, patch
import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.core.config import settings
from app.cloud.render.connector import RenderConnector
from app.database.init_db import init_database


def _make_resp(status_code: int, json_body=None, text: str = ""):
    resp = MagicMock()
    resp.status_code = status_code
    resp.json.return_value = json_body
    resp.text = text
    return resp


def test_render_validate_credentials_success():
    with patch("httpx.Client") as mock_client_cls:
        client = MagicMock()
        client.get.side_effect = [
            _make_resp(200, [{"owner": {"name": "My Workspace", "email": "dev@example.com"}}]),
            _make_resp(200, []),
        ]
        mock_client_cls.return_value.__enter__.return_value = client

        connector = RenderConnector("conn-r1", "Render Prod", {"api_key": "rnd_test_key_123"})
        res = connector.validate_credentials()
        assert res["valid"] is True
        assert res["owner_name"] == "My Workspace"


def test_render_validate_credentials_missing_services_scope_raises():
    with patch("httpx.Client") as mock_client_cls:
        client = MagicMock()
        client.get.side_effect = [
            _make_resp(200, [{"owner": {"name": "My Workspace"}}]),
            _make_resp(403, {"message": "insufficient_token_scope"}, text="insufficient_token_scope"),
        ]
        mock_client_cls.return_value.__enter__.return_value = client

        connector = RenderConnector("conn-r2", "Render Scoped", {"api_key": "rnd_scoped_123"})
        with pytest.raises(ValueError, match="services.read"):
            connector.validate_credentials()


def test_render_discover_resources_services_postgres_keyvalue():
    with patch("httpx.Client") as mock_client_cls:
        client = MagicMock()
        client.get.side_effect = [
            _make_resp(
                200,
                [
                    {
                        "cursor": "c1",
                        "service": {
                            "id": "srv-123",
                            "name": "api-backend",
                            "type": "web_service",
                            "suspended": "not_suspended",
                            "serviceDetails": {
                                "region": "oregon",
                                "env": "docker",
                                "plan": "starter",
                                "url": "https://api-backend.onrender.com",
                            },
                        },
                    }
                ],
            ),
            _make_resp(
                200,
                [
                    {
                        "postgres": {
                            "id": "dpg-456",
                            "name": "prod-pg",
                            "region": "oregon",
                            "plan": "free",
                            "status": "available",
                            "version": "16",
                        }
                    }
                ],
            ),
            _make_resp(
                200,
                [
                    {
                        "keyValue": {
                            "id": "red-789",
                            "name": "cache-kv",
                            "region": "oregon",
                            "plan": "free",
                            "status": "available",
                        }
                    }
                ],
            ),
        ]
        mock_client_cls.return_value.__enter__.return_value = client

        connector = RenderConnector("conn-r3", "Render Full", {"api_key": "rnd_full_123"})
        discovered = connector.discover_resources()
        assert len(discovered) == 3
        by_type = {r.resource_type: r for r in discovered}
        assert by_type["web_service"].resource_name == "api-backend"
        assert by_type["web_service"].ip_address == "https://api-backend.onrender.com"
        assert by_type["postgresql"].resource_name == "prod-pg"
        assert by_type["redis_key_value"].resource_name == "cache-kv"


def test_render_connection_create_and_sync_api_propagates_resources():
    init_database()
    client = TestClient(app)
    headers = {"X-CloudSentinel-Token": settings.API_TOKEN}

    with patch("httpx.Client") as mock_client_cls:
        http_client = MagicMock()
        # 1. validate_credentials (/owners + /services?limit=1)
        # 2. auto-sync on create (/services + /postgres + /key-value)
        http_client.get.side_effect = [
            _make_resp(200, [{"owner": {"name": "Render Team"}}]),
            _make_resp(200, []),
            _make_resp(
                200,
                [
                    {
                        "service": {
                            "id": "srv-live-1",
                            "name": "frontend-web",
                            "type": "static_site",
                            "suspended": "not_suspended",
                            "serviceDetails": {
                                "region": "oregon",
                                "plan": "free",
                                "url": "https://frontend-web.onrender.com",
                            },
                        }
                    }
                ],
            ),
            _make_resp(200, []),
            _make_resp(200, []),
        ]
        mock_client_cls.return_value.__enter__.return_value = http_client

        create_resp = client.post(
            "/api/v1/connections/render",
            json={"name": "Render AutoSync Test", "api_key": "rnd_valid_key_123"},
            headers=headers,
        )
        assert create_resp.status_code == 200
        conn_data = create_resp.json()
        assert conn_data["status"] == "connected"
        assert conn_data["resource_count"] == 1

        ov_resp = client.get("/api/v1/monitoring/overview", headers=headers)
        assert ov_resp.status_code == 200
        ov_data = ov_resp.json()
        assert ov_data["provider_distribution"]["render"] >= 1
        assert any(p["provider"] == "render" for p in ov_data["connected_platforms"])

        # Cleanup
        client.delete(f"/api/v1/connections/{conn_data['id']}", headers=headers)
