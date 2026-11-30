from datetime import timedelta

import pytest
from sqlalchemy import select

from app import models as m
from app.platform import result
from app.services.chat import run_chat
from app.services.continuation import authorized


class RegisterOnly:
    def invoke(self, run_input, gateway):
        data = gateway.call(
            "upsert_incident",
            {
                "mode": "CREATE",
                "event_type": "ROAD_DELAY",
                "vehicle_id": "V01",
                "order_no": "O001",
                "description": "模拟堵车",
                "delay_minutes": 20,
            },
        )
        return result(incident_id=data["incident_id"])


class ReadOnly:
    def invoke(self, run_input, gateway):
        return result(incident_id=run_input.business_context.get("incident_id"))


def start(flow, message="堵车晚20分钟，请自动处理并生成恢复候选", **extra):
    accepted = flow.post(
        "/chat", {"message": message, "selected_order_no": "O001", **extra}
    ).json()["data"]
    run_chat(
        accepted["job_id"],
        session_factory=flow.factory,
        settings=flow.app.state.settings,
        platform=RegisterOnly(),
    )
    return accepted, flow.get("/jobs/" + accepted["job_id"]).json()["data"]


def counts(flow):
    with flow.factory() as session:
        return [j.job_type for j in session.scalars(select(m.Job)).all()]


@pytest.mark.parametrize("automatic_approval", [False, True])
def test_registered_only_model_is_chained_without_browser_or_second_model_call(
    flow, automatic_approval
):
    flow.app.state.settings.auto_approval_enabled = automatic_approval
    accepted, chat = start(flow)
    assert chat["result"]["business_state"] == "PROCESSING"
    analysis_id = chat["followup_job_id"]
    assert analysis_id
    assert flow.app.state.business.run_job(analysis_id)["job_status"] == "SUCCEEDED"
    analysis = flow.get("/jobs/" + analysis_id).json()["data"]
    plans_id = analysis["followup_job_id"]
    assert plans_id and plans_id != analysis_id
    assert flow.app.state.business.run_job(plans_id)["job_status"] == "SUCCEEDED"
    finished = flow.get("/jobs/" + accepted["job_id"]).json()["data"]["result"]
    assert finished["business_state"] == (
        "WAITING_ACK" if automatic_approval else "WAITING_APPROVAL"
    )
    assert finished["plan_ids"]
    assert counts(flow).count("IMPACT_ANALYSIS") == counts(flow).count("PLAN_GENERATION") == 1
    with flow.factory() as session:
        assert all(
            p.status in {"PENDING_APPROVAL", "APPROVED_PENDING_ACK"}
            for p in session.scalars(select(m.Plan))
        )
        assert not session.scalars(select(m.DriverAcknowledgement)).all()


def test_worker_redelivery_and_repeated_get_do_not_duplicate_children(flow):
    accepted, chat = start(flow)
    run_chat(accepted["job_id"], session_factory=flow.factory, settings=flow.app.state.settings)
    aid = chat["followup_job_id"]
    flow.app.state.business.run_job(aid)
    flow.app.state.business.run_job(aid)
    for _ in range(3):
        assert flow.get("/jobs/" + accepted["job_id"]).status_code == 200
        assert flow.get("/jobs/" + aid).status_code == 200
    assert counts(flow).count("IMPACT_ANALYSIS") == counts(flow).count("PLAN_GENERATION") == 1


@pytest.mark.parametrize("message", ["只登记异常，堵车晚20分钟"])
def test_no_explicit_request_means_no_automatic_computation(flow, message):
    _, chat = start(flow, message)
    assert chat["followup_job_id"] is None
    assert counts(flow) == ["CHAT"]


@pytest.mark.parametrize("answer", ["15分钟左右吧", "15min左右吧"])
def test_normal_report_and_short_answer_need_no_activation_phrase(flow, answer):
    first = flow.post("/chat", {"message": "堵车了", "selected_order_no": "O001"}).json()["data"]
    run_chat(first["job_id"], session_factory=flow.factory, settings=flow.app.state.settings)
    second = flow.post(
        "/chat", {"message": answer, "conversation_id": first["conversation_id"]}
    ).json()["data"]
    run_chat(second["job_id"], session_factory=flow.factory, settings=flow.app.state.settings)
    chat = flow.get("/jobs/" + second["job_id"]).json()["data"]
    analysis_id = chat["followup_job_id"]
    assert analysis_id
    flow.app.state.business.run_job(analysis_id)
    analysis = flow.get("/jobs/" + analysis_id).json()["data"]
    assert analysis["followup_job_id"]
    flow.app.state.business.run_job(analysis["followup_job_id"])
    refreshed = flow.get("/jobs/" + second["job_id"]).json()["data"]["result"]
    assert refreshed["plan_ids"] and refreshed["business_state"] == "WAITING_APPROVAL"
    assert counts(flow).count("IMPACT_ANALYSIS") == counts(flow).count("PLAN_GENERATION") == 1


def test_query_does_not_reuse_old_permission_to_start_new_work():
    assert not authorized("查询处理进度", [{"role": "user", "content": "请自动处理"}])
    assert authorized("20分钟", [{"role": "user", "content": "堵车了，请自动处理"}])
    assert not authorized("20分钟", [{"role": "assistant", "content": "请自动处理"}])
    assert not authorized("不要自动处理，只登记", [])


@pytest.mark.parametrize("message", ["查询处理进度", "查询上次堵车延误20分钟的处理进度"])
def test_query_write_is_blocked_even_if_model_attempts_it(flow, message):
    from app.errors import DomainError

    class WritingModel:
        def invoke(self, run_input, gateway):
            with pytest.raises(DomainError, match="未授权"):
                gateway.call(
                    "upsert_incident",
                    {
                        "mode": "CREATE",
                        "event_type": "ROAD_DELAY",
                        "vehicle_id": "V01",
                        "description": "forged",
                        "delay_minutes": 20,
                    },
                )
            return result()

    queued = flow.post("/chat", {"message": message}).json()["data"]
    run_chat(
        queued["job_id"],
        session_factory=flow.factory,
        settings=flow.app.state.settings,
        platform=WritingModel(),
    )
    with flow.factory() as session:
        assert not session.scalars(select(m.Incident)).all()


@pytest.mark.parametrize(
    ("message", "action", "job_type"),
    [
        ("继续分析", "analyze_impact", "IMPACT_ANALYSIS"),
        ("继续生成", "generate_recovery_plans", "PLAN_GENERATION"),
    ],
)
def test_explicit_continuation_runs_only_the_requested_stage(flow, message, action, job_type):
    _, registered = start(flow, "只登记异常，堵车晚20分钟")
    incident_id = registered["result"]["incident_id"]

    def run_stage(text):
        queued = flow.post("/chat", {"message": text, "incident_id": incident_id}).json()["data"]
        run_chat(queued["job_id"], session_factory=flow.factory, settings=flow.app.state.settings)
        with flow.factory() as session:
            return session.get(m.Job, queued["job_id"])

    if job_type == "PLAN_GENERATION":
        analysis = run_stage("继续分析")
        assert analysis.result["job_ids"]
        flow.app.state.business.run_job(analysis.result["job_ids"][0])
    continued = run_stage(message)
    assert continued.input["allowed_actions"] == [action]
    assert continued.status == "SUCCEEDED"
    assert continued.result["job_ids"] and counts(flow).count(job_type) == 1
    assert continued.input["auto_recovery"] is False


def test_register_only_local_simulator_does_not_analyze(flow):
    queued = flow.post("/chat", {"message": "只登记，堵车预计晚20分钟"}).json()["data"]
    run_chat(queued["job_id"], session_factory=flow.factory, settings=flow.app.state.settings)
    assert counts(flow) == ["CHAT"]


@pytest.mark.parametrize("message", ["停止自动处理", "查看另一单"])
def test_cancel_or_selection_switch_fences_background_continuation(flow, message):
    accepted, chat = start(flow)
    follow = flow.post(
        "/chat",
        {
            "message": message,
            "conversation_id": accepted["conversation_id"],
            **({"selected_order_no": "O002"} if message == "查看另一单" else {}),
        },
    )
    assert follow.status_code == 202
    flow.app.state.business.run_job(chat["followup_job_id"])
    assert counts(flow).count("PLAN_GENERATION") == 0


def test_expired_snapshot_stops_chain_instead_of_silently_refreshing(flow):
    _, chat = start(flow)
    with flow.factory() as session, session.begin():
        job = session.get(m.Job, chat["followup_job_id"])
        session.get(m.Snapshot, job.input["snapshot_id"]).valid_until = m.utcnow() - timedelta(
            seconds=1
        )
    assert flow.app.state.business.run_job(chat["followup_job_id"])["job_status"] == "FAILED"
    assert counts(flow).count("PLAN_GENERATION") == 0


def test_inactive_user_stops_chain(flow):
    _, chat = start(flow)
    with flow.factory() as session, session.begin():
        job = session.get(m.Job, chat["followup_job_id"])
        session.get(m.User, job.user_id).active = False
    assert flow.app.state.business.run_job(chat["followup_job_id"])["job_status"] == "FAILED"
    assert counts(flow).count("PLAN_GENERATION") == 0
