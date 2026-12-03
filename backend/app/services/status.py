from copy import deepcopy

from sqlalchemy import or_, select

from app import models as m
from app.errors import DomainError
from app.services.common import (
    PersistedConflict,
    dispatcher,
    fail,
    get,
    incident_access,
    incident_data,
    iso,
    plan_access,
    plan_data,
    rows,
    snapshot_valid,
    vehicle_access,
)
from app.services.lifecycle import check_plan


def analysis_data(session, analysis):
    incident = session.get(m.Incident, analysis.incident_id)
    snapshot = session.get(m.Snapshot, analysis.snapshot_id)
    try:
        snapshot_valid(session, snapshot)
        if incident.version != analysis.incident_version:
            fail("STALE_INCIDENT")
    except DomainError:
        analysis.status = "STALE"
    return {**analysis.result, "analysis_status": analysis.status}


def current_plan(session, plan):
    if plan.status in {"PENDING_APPROVAL", "APPROVED_PENDING_ACK"}:
        try:
            check_plan(session, plan, reservation_required=plan.status == "APPROVED_PENDING_ACK")
        except PersistedConflict:
            pass
    from app.services.plan_explanation import project

    data = plan_data(plan)
    data["explanation"] = project(session, plan, data)
    from app.services.approval_review import project as approval_review

    data["approval_review"] = approval_review(session, plan)
    return data


def job_data(session, actor, job_id, *, tool=False):
    job = get(session, m.Job, job_id, actor)
    if job.job_type == "FLEET_DECISION":
        if tool or actor.role != "DISPATCHER":
            fail("NOT_FOUND", status=404)
    elif job.user_id != actor.user_id:
        fail("NOT_FOUND", status=404)
    if tool and (job.job_type == "CHAT" or job.input.get("road_recovery")):
        fail("NOT_FOUND", status=404)
    if job.job_type == "MAP_ROUTING":
        dispatcher(actor)
    if job.incident_id:
        incident_access(session, actor, job.incident_id)
    elif tool:
        fail("NOT_FOUND", status=404)
    result = deepcopy(job.result)
    if result and job.job_type == "CHAT":
        from app.services.chat import reconcile

        if job.input.get("followup_job_id"):
            result["job_ids"] = list(
                dict.fromkeys([*result["job_ids"], job.input["followup_job_id"]])
            )
        result = reconcile(
            result,
            actor,
            None,
            existing_session=session,
            clarification=job.input.get("clarification"),
        ).model_dump(mode="json")
        if job.result["reply"].startswith("SIMULATION"):
            result["reply"] = "SIMULATION 本地规则模拟器：" + result["reply"]
    if result and job.job_type == "IMPACT_ANALYSIS":
        result = analysis_data(session, session.get(m.Analysis, result["analysis_id"]))
    if result and job.job_type == "PLAN_GENERATION":
        result["plans"] = [
            current_plan(session, session.get(m.Plan, p["plan_id"])) for p in result["plans"]
        ]
    return {
        "job_id": job.id,
        "job_type": job.job_type,
        "job_status": job.status,
        "result_kind": job.job_type,
        "result": result,
        "error": job.error,
        "poll_after_seconds": 2 if job.status == "QUEUED" else 5,
        "followup_job_id": job.input.get("followup_job_id"),
    }


def operation_target(data):
    for kind, key in [
        ("JOB", "job_id"),
        ("PLAN", "plan_id"),
        ("INCIDENT", "incident_id"),
        ("STOP", "stop_id"),
        ("ORDER", "order_no"),
        ("NODE", "node_id"),
    ]:
        if data.get(key):
            return kind, data[key]
    return None, None


def operation_data(session, actor, operation, *, tool=False):
    if operation.user_id != actor.user_id:
        fail("NOT_FOUND", status=404)
    data = operation.response.get("data") or {}
    resource_type, resource_id = (
        (operation.target_type, operation.target_id)
        if operation.target_type and operation.target_id
        else operation_target(data)
    )
    if resource_type == "JOB":
        job_data(session, actor, resource_id, tool=tool)
    elif resource_type == "INCIDENT":
        incident_access(session, actor, resource_id)
    elif resource_type == "PLAN":
        plan_access(session, actor, resource_id)
    elif resource_type == "STOP":
        stop = get(session, m.RouteStop, resource_id, actor)
        vehicle_access(session, actor, stop.vehicle_id)
    elif resource_type == "ORDER":
        order = get(session, m.Order, resource_id, actor)
        vehicle_access(session, actor, order.assigned_vehicle_id)
    elif resource_type == "NODE":
        if tool:
            fail("NOT_FOUND", status=404)
        dispatcher(actor)
        get(session, m.Node, resource_id, actor)
    elif tool:
        fail("NOT_FOUND", status=404)
    return {
        "operation_id": operation.id,
        "operation_type": operation.action,
        "operation_status": operation.status,
        "resource_type": resource_type,
        "resource_id": resource_id,
        "job_id": data.get("job_id"),
    }


def request_operation(session, actor, key):
    operation = session.scalar(
        select(m.Operation).where(
            m.Operation.tenant_id == actor.tenant_id,
            m.Operation.user_id == actor.user_id,
            m.Operation.idempotency_key == key,
        )
    )
    if operation:
        return operation
    alias = session.scalar(
        select(m.OperationAlias).where(
            m.OperationAlias.tenant_id == actor.tenant_id,
            m.OperationAlias.user_id == actor.user_id,
            m.OperationAlias.idempotency_key == key,
        )
    )
    return session.get(m.Operation, alias.operation_id) if alias else None


def status(session, actor, object_type, object_id):
    kind, state, result, error = None, None, None, None
    if object_type == "INCIDENT":
        result, kind = (
            incident_data(
                incident_access(session, actor, object_id), include_road=not actor.task_id
            ),
            "INCIDENT",
        )
    elif object_type == "PLAN":
        result, kind = (
            current_plan(session, plan_access(session, actor, object_id)),
            "RECOVERY_PLAN",
        )
    elif object_type == "ANALYSIS":
        analysis = get(session, m.Analysis, object_id, actor)
        incident_access(session, actor, analysis.incident_id)
        result, kind = analysis_data(session, analysis), "IMPACT_ANALYSIS"
        if actor.task_id:
            result.pop("road_comparison", None)
    elif object_type == "JOB":
        job = job_data(session, actor, object_id, tool=actor.roots is not None)
        result, kind, state, error = (
            job["result"],
            job["result_kind"],
            job["job_status"],
            job["error"],
        )
    elif object_type in {"REQUEST", "OPERATION"}:
        if object_type == "REQUEST":
            operation = request_operation(session, actor, object_id)
            if not operation:
                fail("REQUEST_NOT_FOUND", status=404)
        else:
            operation = get(session, m.Operation, object_id, actor)
        result = operation_data(session, actor, operation, tool=actor.roots is not None)
        kind = "OPERATION"
    return {
        "object_type": object_type,
        "object_id": object_id,
        "job_status": state,
        "result_kind": kind,
        "result": result,
        "error": error,
    }


def incident_list(session, actor):
    visible = []
    for incident in rows(session, m.Incident, actor.tenant_id):
        try:
            incident_access(session, actor, incident.id)
            visible.append(incident_data(incident))
        except DomainError:
            continue
    return {"incidents": visible}


def incident_workspace(session, actor, incident_id):
    incident = incident_access(session, actor, incident_id)
    analyses = session.scalars(
        select(m.Analysis)
        .where(m.Analysis.tenant_id == actor.tenant_id, m.Analysis.incident_id == incident.id)
        .order_by(m.Analysis.created_at, m.Analysis.id)
    ).all()
    plans = session.scalars(
        select(m.Plan)
        .where(m.Plan.tenant_id == actor.tenant_id, m.Plan.incident_id == incident.id)
        .order_by(m.Plan.created_at, m.Plan.id)
    ).all()
    # Current result projections recheck dependency versions and expiration under
    # the caller's fleet lock. No creator's job or CHAT record is exposed.
    projected_analyses = [analysis_data(session, analysis) for analysis in analyses]
    projected_plans = [current_plan(session, plan_access(session, actor, p.id)) for p in plans]
    # Expiring a plan/reservation can change this incident's status. Serialize
    # the incident only after those transitions so all projections agree.
    return {
        "incident": incident_data(incident),
        "analyses": projected_analyses,
        "plans": projected_plans,
    }


# Audit action -> (step, Chinese label). Read-only projection assembled entirely
# from rows already written by other services (AuditEvent, Analysis, Plan,
# DriverAcknowledgement); this adds no new writes and does not affect incident/plan state.
_TIMELINE_LABELS = {
    "upsert_incident": ("REPORTED", "异常登记"),
    "verify_window": ("VERIFIED", "收货时间核实"),
    "fleet_decision_queued": ("FLEET_DECISION", "车队规划已排队"),
    "fleet_decision_completed": ("FLEET_DECISION", "车队规划已计算"),
    "manual_handoff": ("MANUAL_HANDOFF", "转人工"),
    "reopen_manual_incident": ("REOPENED", "重新进入处置"),
    "approve_plan": ("APPROVED", "调度审批"),
    "auto_approval_decision": ("AUTO_APPROVED", "规则自动审核"),
    "reject_plan": ("REJECTED", "方案被拒绝"),
    "driver_receipt": ("DRIVER_RECEIPT", "司机回执"),
    "stop_completion": ("STOP_COMPLETED", "停靠点完成"),
}


def incident_timeline(session, actor, incident_id):
    incident = incident_access(session, actor, incident_id)
    analyses = session.scalars(
        select(m.Analysis)
        .where(m.Analysis.tenant_id == actor.tenant_id, m.Analysis.incident_id == incident.id)
        .order_by(m.Analysis.created_at, m.Analysis.id)
    ).all()
    plans = session.scalars(
        select(m.Plan)
        .where(m.Plan.tenant_id == actor.tenant_id, m.Plan.incident_id == incident.id)
        .order_by(m.Plan.created_at, m.Plan.id)
    ).all()
    plan_ids = [p.id for p in plans]
    if plan_ids:
        audit_events = session.scalars(
            select(m.AuditEvent)
            .where(
                m.AuditEvent.tenant_id == actor.tenant_id,
                or_(
                    (m.AuditEvent.entity_type == "INCIDENT") & (m.AuditEvent.entity_id == incident.id),
                    (m.AuditEvent.entity_type == "PLAN") & (m.AuditEvent.entity_id.in_(plan_ids)),
                ),
            )
            .order_by(m.AuditEvent.created_at, m.AuditEvent.id)
        ).all()
        acknowledgements = session.scalars(
            select(m.DriverAcknowledgement)
            .where(
                m.DriverAcknowledgement.tenant_id == actor.tenant_id,
                m.DriverAcknowledgement.plan_id.in_(plan_ids),
            )
            .order_by(m.DriverAcknowledgement.created_at, m.DriverAcknowledgement.id)
        ).all()
    else:
        audit_events = session.scalars(
            select(m.AuditEvent)
            .where(
                m.AuditEvent.tenant_id == actor.tenant_id,
                m.AuditEvent.entity_type == "INCIDENT",
                m.AuditEvent.entity_id == incident.id,
            )
            .order_by(m.AuditEvent.created_at, m.AuditEvent.id)
        ).all()
        acknowledgements = []
    events = [
        {
            "step": "REPORTED",
            "label": "异常上报",
            "occurred_at": iso(incident.reported_at),
            "entity_type": "INCIDENT",
            "entity_id": incident.id,
            "detail": {"event_type": incident.event_type, "description": incident.description},
        }
    ]
    for analysis in analyses:
        events.append(
            {
                "step": "ANALYZED",
                "label": "影响分析完成",
                "occurred_at": iso(analysis.created_at),
                "entity_type": "ANALYSIS",
                "entity_id": analysis.id,
                "detail": {"analysis_id": analysis.id},
            }
        )
    for plan in plans:
        events.append(
            {
                "step": "PLAN_GENERATED",
                "label": "生成候选方案",
                "occurred_at": iso(plan.created_at),
                "entity_type": "PLAN",
                "entity_id": plan.id,
                "detail": {"plan_id": plan.id, "plan_group_id": plan.plan_group_id},
            }
        )
    for event in audit_events:
        step, label = _TIMELINE_LABELS.get(event.action, (event.action.upper(), event.action))
        events.append(
            {
                "step": step,
                "label": label,
                "occurred_at": iso(event.created_at),
                "entity_type": event.entity_type,
                "entity_id": event.entity_id,
                "detail": event.detail or {},
            }
        )
    for ack in acknowledgements:
        events.append(
            {
                "step": "DRIVER_ACK",
                "label": "司机确认" if ack.accepted else "司机拒绝",
                "occurred_at": iso(ack.created_at),
                "entity_type": "PLAN",
                "entity_id": ack.plan_id,
                "detail": {"driver_id": ack.driver_id, "accepted": ack.accepted},
            }
        )
    events.sort(key=lambda e: e["occurred_at"] or "")
    return {"incident_id": incident.id, "events": events}


def notifications(session, actor):
    return {
        "notifications": [
            {
                "notification_id": n.id,
                "event_id": n.event_id,
                "payload": n.payload,
                "created_at": iso(n.created_at),
                "read_at": iso(n.read_at),
            }
            for n in rows(session, m.Notification, actor.tenant_id)
            if n.user_id == actor.user_id
        ]
    }
