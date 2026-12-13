"""Authenticated short speech transcription. Never creates business records."""

import base64
import binascii
import io
import re
import threading
import time
import wave

import httpx
from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field

from app.api.dependencies import current_actor
from app.services.common import fail

router = APIRouter()
actor_dependency = Depends(current_actor)
_lock = threading.Lock()
_recent = {}


class SpeechInput(BaseModel):
    audio: str = Field(min_length=60, max_length=1280100)


def validate_audio(encoded):
    try:
        raw = base64.b64decode(encoded, validate=True)
        with wave.open(io.BytesIO(raw), "rb") as wav:
            if (wav.getnchannels(), wav.getsampwidth(), wav.getframerate(), wav.getcomptype()) != (
                1,
                2,
                16000,
                "NONE",
            ):
                raise ValueError()
            frames = wav.getnframes()
            if not 1600 <= frames <= 480000 or len(wav.readframes(frames)) != frames * 2:
                raise ValueError()
    except (binascii.Error, ValueError, wave.Error, EOFError):
        fail("INVALID_AUDIO", "请上传0.1至30秒、16kHz单声道PCM WAV录音。", 422)


def recognize(settings, encoded):
    if not settings.sis_enabled:
        fail("SPEECH_UNAVAILABLE", "语音服务尚未启用，请使用文字输入。", 503)
    token = settings.sis_auth_token.get_secret_value()
    if not token or not re.fullmatch(r"[a-fA-F0-9]{32}", settings.sis_project_id):
        fail("SPEECH_UNAVAILABLE", "语音服务配置未就绪，请联系管理员。", 503)
    validate_audio(encoded)
    url = f"https://sis-ext.{settings.sis_region}.myhuaweicloud.com/v1/{settings.sis_project_id}/asr/short-audio"
    try:
        with httpx.Client(timeout=12, follow_redirects=False) as client:
            response = client.post(
                url,
                headers={"X-Auth-Token": token},
                json={
                    "config": {
                        "audio_format": "wav",
                        "property": "chinese_16k_general",
                        "add_punc": "yes",
                    },
                    "data": encoded,
                },
            )
        if response.status_code != 200:
            fail("SPEECH_UPSTREAM_ERROR", "语音识别暂不可用，请稍后重试或输入文字。", 502)
        result = response.json().get("result", {})
        text = result.get("text")
        if not isinstance(text, str) or not text.strip():
            fail("SPEECH_EMPTY", "未识别到清晰语音，请重新录音。", 422)
        if len(text) > 4000:
            fail("SPEECH_UPSTREAM_ERROR", "识别结果过长，请缩短录音。", 502)
        return {"text": text.strip(), "provider": "HUAWEI_SIS", "requires_confirmation": True}
    except (httpx.HTTPError, ValueError, TypeError, AttributeError):
        fail("SPEECH_UPSTREAM_ERROR", "语音识别暂不可用，请稍后重试或输入文字。", 502)


@router.post("/speech/transcriptions")
def transcribe(body: SpeechInput, request: Request, actor=actor_dependency):
    # Per-process guard; production multi-worker deployments need a shared gateway/Redis limit.
    now = time.monotonic()
    with _lock:
        for key in list(_recent):
            if now - _recent[key][-1] > 60:
                del _recent[key]
        key = (actor.tenant_id, actor.user_id)
        recent = [t for t in _recent.get(key, []) if now - t < 60]
        if len(recent) >= 6 or len(_recent) >= 10000:
            fail("SPEECH_RATE_LIMIT", "录音提交过于频繁，请稍后重试。", 429)
        _recent[key] = recent + [now]
    from app.api.routes import respond
    from app.services.business import Result

    return respond(request, Result(recognize(request.app.state.settings, body.audio)))
