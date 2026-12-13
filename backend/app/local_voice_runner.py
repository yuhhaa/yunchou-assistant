"""Development-only direct worker for the isolated speech integration database."""

from sqlalchemy import select

from app.models import Job
from app.services.chat import run_chat
from app.services.jobs import run_job


def run_pending(session_factory, settings):
    if (
        settings.environment == "production"
        or not settings.database_url.startswith("sqlite:///")
        or not settings.database_url.endswith("/.local-runtime/voice-integration.sqlite")
    ):
        raise ValueError("Local speech worker requires its dedicated development SQLite database")
    with session_factory() as session:
        jobs = session.execute(
            select(Job.id, Job.job_type)
            .where(Job.status == "QUEUED")
            .order_by(Job.created_at)
            .limit(10)
        ).all()
    for job_id, kind in jobs:
        (run_chat if kind == "CHAT" else run_job)(
            job_id, session_factory=session_factory, settings=settings, worker_id="local-voice"
        )
    return len(jobs)
