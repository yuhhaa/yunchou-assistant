import pytest

from app.config import Settings
from app.local_voice_runner import run_pending


def test_local_runner_rejects_production_and_other_databases(flow):
    for url, environment in [
        ("sqlite://", "development"),
        ("postgresql://db/test", "development"),
        ("sqlite:////tmp/.local-runtime/voice-integration.sqlite", "production"),
    ]:
        settings = Settings(database_url=url, environment=environment)
        with pytest.raises(ValueError):
            run_pending(flow.factory, settings)


def test_local_runner_consumes_chat_once(flow):
    response = flow.client.post(
        "/api/v1/chat",
        headers=flow.headers(),
        json={"message": "前方拥堵。", "selected_order_no": "O001"},
    )
    assert response.status_code == 202
    job_id = response.json()["data"]["job_id"]
    flow.app.state.settings.database_url = "sqlite:////tmp/.local-runtime/voice-integration.sqlite"
    assert run_pending(flow.factory, flow.app.state.settings) == 1
    result = flow.client.get("/api/v1/jobs/" + job_id, headers=flow.headers()).json()["data"]
    assert result["job_status"] == "SUCCEEDED"
    assert run_pending(flow.factory, flow.app.state.settings) == 0
