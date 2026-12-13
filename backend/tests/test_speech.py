import base64
import io
import wave
from unittest.mock import patch

import httpx
import pytest

from app.api.speech import _recent, validate_audio
from app.errors import DomainError


def audio():
    stream = io.BytesIO()
    with wave.open(stream, "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(16000)
        wav.writeframes(b"\x00\x00" * 16000)
    return base64.b64encode(stream.getvalue()).decode()


def test_audio_rejects_malformed_and_truncated():
    validate_audio(audio())
    for bad in ["data:audio/wav;base64,broken", audio()[:-24]]:
        with pytest.raises(DomainError):
            validate_audio(bad)


def test_speech_requires_login(flow):
    assert (
        flow.client.post("/api/v1/speech/transcriptions", json={"audio": audio()}).status_code
        == 401
    )


def test_speech_disabled(flow):
    _recent.clear()
    response = flow.client.post(
        "/api/v1/speech/transcriptions", headers=flow.headers(), json={"audio": audio()}
    )
    assert response.status_code == 503
    assert response.json()["code"] == "SPEECH_UNAVAILABLE"


@pytest.mark.parametrize("upstream_status", [200, 401, 429, 500])
def test_speech_upstream_and_rate_limit(flow, upstream_status):
    _recent.clear()
    settings = flow.app.state.settings
    settings.sis_enabled = True
    settings.sis_project_id = "a" * 32
    from pydantic import SecretStr

    settings.sis_auth_token = SecretStr("private-test-token")
    body = (
        {"result": {"text": "前方拥堵，预计晚20分钟。"}}
        if upstream_status == 200
        else {"error_msg": "PRIVATE-UPSTREAM-DETAIL"}
    )
    with patch(
        "app.api.speech.httpx.Client.post", return_value=httpx.Response(upstream_status, json=body)
    ) as call:
        response = flow.client.post(
            "/api/v1/speech/transcriptions", headers=flow.headers(), json={"audio": audio()}
        )
    assert response.status_code == (200 if upstream_status == 200 else 502)
    assert "private-test-token" not in response.text
    assert "PRIVATE-UPSTREAM-DETAIL" not in response.text
    assert call.call_args.kwargs["json"]["config"]["audio_format"] == "wav"
    if upstream_status == 200:
        assert response.json()["data"]["requires_confirmation"] is True
    # Repeat authenticated requests: the seventh is rejected before reaching SIS.
    with patch(
        "app.api.speech.httpx.Client.post",
        return_value=httpx.Response(200, json={"result": {"text": "测试"}}),
    ):
        statuses = [
            flow.client.post(
                "/api/v1/speech/transcriptions", headers=flow.headers(), json={"audio": audio()}
            ).status_code
            for _ in range(6)
        ]
    assert statuses[-1] == 429
