import pytest
from sqlalchemy import select

from app import models as m
from app.clarification import conversation_hint
from app.platform import result
from app.services.chat import run_chat


def history(text):
    return [{"role": "user", "content": text}]


@pytest.mark.parametrize("answer", ["20分钟", "预计晚20分钟", "改为30分钟", "0分钟"])
def test_road_reply_uses_explicit_latest_minutes(answer):
    hint = conversation_hint(answer, history("堵车了"))
    assert hint["kind"] == "ROAD_DELAY"
    assert hint["delay_minutes"] == (30 if "30" in answer else 0 if answer == "0分钟" else 20)
    assert hint["missing_fields"] == []


@pytest.mark.parametrize(
    "answer",
    ["不确定", "时间待确认", "2小时20分钟", "20到30分钟", "20.5分钟", "-20分钟", "提前20分钟"],
)
def test_uncertain_or_complex_estimate_is_not_a_simple_integer(answer):
    hint = conversation_hint(answer, history("堵车，预计晚20分钟"))
    assert hint["delay_minutes"] is None


@pytest.mark.parametrize("answer", ["取消", "不是堵车，是收货时间变了", "车辆故障"])
def test_correcting_incident_drops_old_road_estimate(answer):
    assert conversation_hint(answer, history("堵车，预计晚20分钟"))["kind"] != "ROAD_DELAY"


def test_assistant_words_are_not_user_facts():
    hint = conversation_hint("20分钟", [{"role": "assistant", "content": "堵车了"}])
    assert hint["kind"] == "OTHER"


def turn(flow, message, platform=None, **kwargs):
    queued = flow.post("/chat", {"message": message, **kwargs}).json()["data"]
    run_chat(
        queued["job_id"],
        session_factory=flow.factory,
        settings=flow.app.state.settings,
        platform=platform,
    )
    data = flow.get("/jobs/" + queued["job_id"]).json()["data"]
    assert data["job_status"] == "SUCCEEDED", data
    return queued, data["result"]


@pytest.mark.parametrize("minutes_reply", ["20分钟", "20"])
def test_short_multi_turn_reply_registers_one_incident_and_poll_keeps_specific_question(
    flow, minutes_reply
):
    first, answer = turn(flow, "堵车了", selected_order_no="O001")
    assert "多少分钟" in answer["reply"]
    assert answer["next_action"] == "ASK_USER"
    again = flow.get("/jobs/" + first["job_id"]).json()["data"]["result"]
    assert answer["reply"] == again["reply"]
    second, answer = turn(flow, minutes_reply, conversation_id=first["conversation_id"])
    assert answer["business_state"] == "PROCESSING"
    with flow.factory() as session:
        incidents = session.scalars(select(m.Incident)).all()
        assert len(incidents) == 1 and incidents[0].delay_minutes == 20
        assert incidents[0].order_no == "O001"
    # Worker retry of the same turn cannot write a second incident.
    run_chat(second["job_id"], session_factory=flow.factory, settings=flow.app.state.settings)
    with flow.factory() as session:
        assert len(session.scalars(select(m.Incident)).all()) == 1


def test_bare_minutes_require_unanswered_road_context():
    assert conversation_hint("20")["kind"] == "OTHER"
    assert conversation_hint("0", history("堵车了"))["delay_minutes"] == 0
    assert conversation_hint("1441", history("堵车了"))["missing_fields"] == ["delay_minutes"]


def test_switching_order_does_not_revive_old_clarification(flow):
    first, _ = turn(flow, "堵车了", selected_order_no="O001")
    _, answer = turn(
        flow, "20分钟", conversation_id=first["conversation_id"], selected_order_no="O002"
    )
    assert answer["incident_id"] is None
    assert "哪种配送异常" in answer["reply"]
    with flow.factory() as session:
        assert not session.scalars(select(m.Incident)).all()


def test_query_during_clarification_does_not_register_or_ask_delay(flow):
    first, _ = turn(flow, "堵车了")
    _, answer = turn(flow, "查询处理进度", conversation_id=first["conversation_id"])
    assert "多少分钟" not in answer["reply"]
    assert answer["incident_id"] is None


def test_model_free_text_cannot_override_missing_field_question_or_invent_success(flow):
    class UnhelpfulModel:
        def invoke(self, run_input, gateway):
            assert run_input.business_context["clarification"]["missing_fields"] == [
                "delay_minutes"
            ]
            return result().model_copy(update={"reply": "已生效，不用提供信息"})

    _, answer = turn(flow, "堵车了", platform=UnhelpfulModel())
    assert "多少分钟" in answer["reply"]
    assert "已生效" not in answer["reply"]


def test_known_minutes_are_not_requested_again_when_model_does_not_write(flow):
    class NoWrite:
        def invoke(self, run_input, gateway):
            return result()

    _, answer = turn(flow, "堵车了，预计晚20分钟", platform=NoWrite())
    assert "20分钟" in answer["reply"]
    assert "多少分钟" not in answer["reply"]
    assert "尚未完成事件登记" in answer["reply"]
    assert answer["incident_id"] is None
