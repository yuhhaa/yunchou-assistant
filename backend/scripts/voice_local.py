"""Isolated local speech integration environment; secrets stay in ignored files."""

import os
import secrets
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root))
os.chdir(root)
runtime = root / ".local-runtime"
runtime.mkdir(exist_ok=True)
env_path = runtime / "voice.env"
database_url = "sqlite:///" + (runtime / "voice-integration.sqlite").as_posix()
if not env_path.exists():
    values = {
        "DATABASE_URL": database_url,
        "LOGIN_SIGNING_KEY": secrets.token_urlsafe(40),
        "TASK_TOKEN_SIGNING_KEY": secrets.token_urlsafe(40),
        "TOOL_SERVICE_KEY": secrets.token_urlsafe(40),
        "DEMO_DRIVER_PASSWORD": secrets.token_urlsafe(16),
        "DEMO_DISPATCHER_PASSWORD": secrets.token_urlsafe(16),
        "AGENT_MODE": "local",
        "SIS_ENABLED": "false",
        "SIS_REGION": "cn-north-4",
        "SIS_PROJECT_ID": "",
        "SIS_AUTH_TOKEN": "",
    }
    with env_path.open("x", encoding="utf8") as stream:
        stream.write("\n".join(f"{k}={v}" for k, v in values.items()) + "\n")

from dotenv import dotenv_values

for key, value in dotenv_values(env_path).items():
    if value is not None:
        os.environ[key] = value

from alembic.config import Config
from sqlalchemy import select

from alembic import command
from app.config import Settings
from app.db import make_engine, make_session_factory
from app.models import User
from app.seed import seed_demo

settings = Settings()
if settings.environment == "production" or settings.database_url != database_url:
    raise SystemExit("The local voice app requires its dedicated development SQLite database.")
command.upgrade(Config(str(root / "alembic.ini")), "head")
engine = make_engine(settings.database_url)
factory = make_session_factory(engine)
with factory() as session:
    if session.scalar(select(User.id).limit(1)) is None:
        seed_demo(
            session,
            dispatcher_password=os.environ["DEMO_DISPATCHER_PASSWORD"],
            driver_password=os.environ["DEMO_DRIVER_PASSWORD"],
        )
engine.dispose()

if __name__ == "__main__":
    import threading

    import uvicorn
    from sqlalchemy.exc import SQLAlchemyError

    from app.errors import DomainError
    from app.local_voice_runner import run_pending
    from app.main import create_app

    stop = threading.Event()

    def consume():
        while not stop.is_set():
            try:
                run_pending(factory, settings)
            except (SQLAlchemyError, DomainError):
                # Local diagnostics must never print credentials/audio or provider bodies.
                print("Local voice job runner failed; inspect job status before retrying.")
            stop.wait(1)

    runner = threading.Thread(target=consume, name="local-voice-jobs", daemon=True)
    runner.start()
    print("Isolated local voice API: http://127.0.0.1:18091 ; SIS enabled:", settings.sis_enabled)
    print("Private credentials file: backend/.local-runtime/voice.env (never share contents)")
    print("Local SQLite polling worker enabled; this does not validate Redis/Celery or real AI.")
    try:
        uvicorn.run(create_app(settings), host="127.0.0.1", port=18091)
    finally:
        stop.set()
        runner.join(timeout=2)
