"""Explicitly requested recovery chains. Runs under the existing fleet transaction lock."""

import re

from app import models as m
from app.clarification import conversation_hint, is_read_only_query
from app.errors import DomainError
from app.schemas import ImpactInput, PlanGenerationInput
from app.services.common import Actor, audit, incident_access

REQUEST = re.compile(r"自动处理|登记并处理|登记异常并开始影响分析|生成恢复候选|生成恢复方案")
CANCEL = re.compile(
    r"取消自动|停止自动|不用自动|不要自动|不想自动|不需要自动|取消处理|仅登记|只登记|新异常|重新上报"
)
STAGE = re.compile(
    r"\s*(?:请\s*)?继续\s*(分析(?:影响)?|生成(?:恢复)?(?:方案|候选)?)\s*[。！!]?\s*"
)


def requested_stage(text):
    match = STAGE.fullmatch(text)
    if match:
        return "analyze_impact" if match[1].startswith("分析") else "generate_recovery_plans"
    return None


def allowed_actions(text, hint):
    if hint["kind"] == "QUERY":
        return []
    if re.search(r"仅登记|只登记", text):
        return ["upsert_incident"]
    if re.search(r"取消自动|停止自动|取消处理|(?:不要|不用|不想|不需要)自动", text):
        return []
    stage = requested_stage(text)
    if stage:
        return [stage]
    return ["upsert_incident", "analyze_impact", "generate_recovery_plans"]


def authorized(text, history):
    if is_read_only_query(text) or CANCEL.search(text) or requested_stage(text):
        return False
    enabled = False
    denied = False
    for value in [item["content"] for item in history if item["role"] == "user"] + [text]:
        if is_read_only_query(value) or requested_stage(value):
            continue
        if CANCEL.search(value):
            enabled = False
            denied = True
        elif REQUEST.search(value):
            enabled = True
            denied = False
    hint = conversation_hint(text, history)
    completed_report = hint["kind"] == "ROAD_DELAY" and hint["delay_minutes"] is not None
    # A completed road-delay report requests the normal recovery workflow; the
    # driver does not need to know a special activation phrase.
    return enabled or (not denied and completed_report)


def advance(session, chat_job, settings):
    """Reuse current work or submit one next stage; never retries a failed stage silently."""
    from app.services import context, jobs

    if not chat_job.input.get("auto_recovery") or not chat_job.incident_id:
        return None
    turn = session.get(m.ChatTurn, chat_job.input["turn_id"])
    conversation = session.get(m.Conversation, turn.conversation_id)
    scope = chat_job.input["business_context"].get("_history_scope")
    if conversation.context.get("_history_scope") != scope or conversation.context.get(
        "_auto_recovery_cancelled"
    ):
        return None
    user = session.get(m.User, chat_job.user_id)
    if not user or not user.active or user.tenant_id != chat_job.tenant_id:
        return None
    actor = Actor(
        user.id, user.tenant_id, user.role, user.vehicle_id, tuple(chat_job.input["roots"])
    )
    try:
        incident = incident_access(session, actor, chat_job.incident_id)
        if incident.status not in {"READY_FOR_ANALYSIS", "ANALYZING"}:
            return None
        if incident.facts.get("road_report"):
            return None  # Road recovery has its own dispatcher/location checks.
        current = (
            session.get(m.Job, incident.current_calculation_job_id)
            if incident.current_calculation_job_id
            else None
        )
        if current and (current.user_id != user.id or current.tenant_id != user.tenant_id):
            return None
        if current and current.status in {"QUEUED", "RUNNING"}:
            child = current
        elif current and current.job_type == "IMPACT_ANALYSIS" and current.status == "SUCCEEDED":
            if current.result.get("analysis_status") != "VALID":
                return None
            child_data, _ = jobs.submit(
                session,
                actor,
                PlanGenerationInput(
                    incident_id=incident.id,
                    expected_incident_version=incident.version,
                    snapshot_id=current.result["snapshot_id"],
                    analysis_id=current.result["analysis_id"],
                ),
                settings,
                chat_job.operation_id,
                "PLAN_GENERATION",
            )
            session.flush()
            child = session.get(m.Job, child_data["job_id"])
            current.input = {**current.input, "followup_job_id": child.id}
        elif current:
            return None
        else:
            snapshot = context.make_context(
                session, actor, settings, vehicle_id=incident.vehicle_id
            )
            child_data, _ = jobs.submit(
                session,
                actor,
                ImpactInput(
                    incident_id=incident.id,
                    expected_incident_version=incident.version,
                    snapshot_id=snapshot["snapshot_id"],
                ),
                settings,
                chat_job.operation_id,
                "IMPACT_ANALYSIS",
            )
            session.flush()
            child = session.get(m.Job, child_data["job_id"])
        child.input = {**child.input, "recovery_chat_job_id": chat_job.id}
        chat_job.input = {**chat_job.input, "followup_job_id": child.id}
        audit(
            session,
            actor,
            "continue_recovery",
            "JOB",
            child.id,
            {"origin_chat_job_id": chat_job.id, "job_type": child.job_type},
            chat_job.operation_id,
        )
        return child.id
    except DomainError as exc:
        chat_job.input = {**chat_job.input, "continuation_error": exc.as_dict()}
        return None


def after_analysis(session, job, settings):
    origin_id = job.input.get("recovery_chat_job_id")
    if job.job_type != "IMPACT_ANALYSIS" or not origin_id:
        return
    origin = session.get(m.Job, origin_id)
    if origin and origin.user_id == job.user_id and origin.tenant_id == job.tenant_id:
        advance(session, origin, settings)
