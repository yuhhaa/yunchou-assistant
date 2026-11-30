"""Live two-turn check in an isolated database. Uses private config, never prints secrets."""

import argparse
import json
import re
import secrets
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from fastapi.testclient import TestClient
from sqlalchemy import select

from app import models as m
from app.config import Settings
from app.db import Base, make_engine, make_session_factory
from app.main import create_app
from app.seed import seed_demo
from app.services.chat import run_chat


def validate(env_file, auto_recovery=False, natural_report=False, reply="20分钟"):
    settings = Settings(
        _env_file=env_file,
        database_url="sqlite://",
        agent_mode="deepseek",
        login_signing_key=secrets.token_urlsafe(40),
        task_token_signing_key=secrets.token_urlsafe(40),
    )
    engine = make_engine("sqlite://")
    Base.metadata.create_all(engine)
    factory = make_session_factory(engine)
    password = secrets.token_urlsafe(24)
    with factory() as session:
        seed_demo(session, dispatcher_password=password, driver_password=password)
    report = {
        "mode": "LIVE_MODEL",
        "database": "isolated in-memory SQLite",
        "business_source": "SIMULATION",
        "model": settings.deepseek_model,
        "turns": [],
    }
    with TestClient(create_app(settings, factory)) as client:
        token = client.post(
            "/api/v1/auth/login",
            json={
                "username": "driver01",
                "password": password,
            },
        ).json()["data"]["access_token"]
        conversation = None
        first_message = (
            "堵车了，请自动处理并生成恢复候选" if auto_recovery and not natural_report else "堵车了"
        )
        for message in (first_message, reply):
            body = {"message": message, "selected_order_no": "O001"}
            if conversation:
                body["conversation_id"] = conversation
            headers = {"Authorization": "Bearer " + token, "Idempotency-Key": secrets.token_hex(16)}
            accepted = client.post("/api/v1/chat", json=body, headers=headers)
            accepted.raise_for_status()
            data = accepted.json()["data"]
            conversation = data["conversation_id"]
            run_chat(data["job_id"], session_factory=factory, settings=settings)
            if auto_recovery:
                from app.services.jobs import run_job

                for _ in range(4):
                    with factory() as session:
                        queued_job = session.scalar(
                            select(m.Job).where(
                                m.Job.status == "QUEUED",
                                m.Job.job_type != "CHAT",
                            )
                        )
                        pending_id = queued_job.id if queued_job else None
                    if not pending_id:
                        break
                    run_job(pending_id, session_factory=factory, settings=settings)
            outcome = client.get("/api/v1/jobs/" + data["job_id"], headers=headers).json()["data"]
            report["turns"].append(
                {"input": message, "job_status": outcome["job_status"], "result": outcome["result"]}
            )
    with factory() as session:
        incidents = session.scalars(select(m.Incident)).all()
        report["incident_count"] = len(incidents)
        first, second = report["turns"]
        report["passed"] = bool(
            first["result"]
            and first["result"]["next_action"] == "ASK_USER"
            and "多少分钟" in first["result"]["reply"]
            and second["result"]
            and second["result"]["incident_id"]
            and len(incidents) == 1
            and incidents[0].delay_minutes == int(re.search(r"\d+", reply)[0])
        )
        if auto_recovery:
            plans = session.scalars(select(m.Plan)).all()
            computations = session.scalars(select(m.Job).where(m.Job.job_type != "CHAT")).all()
            report["computation_types"] = [job.job_type for job in computations]
            report["plan_statuses"] = [plan.status for plan in plans]
            report["passed"] = bool(
                report["passed"]
                and plans
                and second["result"]["plan_ids"]
                and second["result"]["business_state"] in {"WAITING_APPROVAL", "WAITING_ACK"}
                and report["computation_types"].count("IMPACT_ANALYSIS") == 1
                and report["computation_types"].count("PLAN_GENERATION") == 1
                and all(
                    plan.status in {"PENDING_APPROVAL", "APPROVED_PENDING_ACK"} for plan in plans
                )
            )
    engine.dispose()
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--env-file", type=Path, required=True)
    parser.add_argument("--report", type=Path, required=True)
    parser.add_argument("--auto-recovery", action="store_true")
    parser.add_argument("--natural-report", action="store_true")
    parser.add_argument(
        "--reply", default="20分钟", choices=["20分钟", "15分钟左右吧", "15min左右吧"]
    )
    args = parser.parse_args()
    try:
        report = validate(
            args.env_file,
            auto_recovery=args.auto_recovery,
            natural_report=args.natural_report,
            reply=args.reply,
        )
    except Exception as exc:  # noqa: BLE001 - no provider payloads or credentials in output
        report = {"passed": False, "error_type": type(exc).__name__}
    args.report.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False, indent=2))
    raise SystemExit(0 if report["passed"] else 1)
