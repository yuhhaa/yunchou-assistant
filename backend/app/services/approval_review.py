"""Read-only approval guidance from persisted decisions; never reevaluates policy."""

from sqlalchemy import select

from app import models as m
from app.services.common import aware, iso

REASONS = {
    "EVENT_REQUIRES_HUMAN": "该异常类型需要人工审核。",
    "DELAY_OUTSIDE_POLICY": "报告延误未提供或超过本次自动审核上限。",
    "CONSTRAINTS_FAILED": "候选约束检查未通过。",
    "NONZERO_UNRESOLVED_ORDER_COUNT": "仍有未解决订单。",
    "NONZERO_LATE_ORDER_COUNT": "仍有预计迟到订单。",
    "NONZERO_HIGH_PRIORITY_DELAY_MINUTES": "仍有高优先级订单延误。",
    "NONZERO_REASSIGNED_ORDER_COUNT": "涉及跨车辆转单。",
    "CHANGE_LIMIT": "调整订单数不符合本次自动审核范围。",
    "EXTRA_DISTANCE": "额外里程未提供或存在新增行驶里程。",
    "NOT_SAME_VEHICLE_RESEQUENCE": "不属于同一车辆内部的配送顺序调整。",
    "REAL_DATA_REQUIRES_MANUAL": "真实业务或真实道路候选需要人工审核，当前规则仅适用于模拟数据。",
}


def project(session, plan):
    data = {
        "decision": "NOT_RECORDED",
        "policy": None,
        "reviewed_at": None,
        "reasons": [],
        "next_actor": "NONE",
        "next_step": "该方案不是当前待审批或待确认的候选，请以最新业务状态为准。",
        "reservation_expires_at": None,
        "required_driver_count": len(set(plan.required_driver_ids or [])),
        "accepted_driver_count": 0,
    }
    # Scope every lookup to the already-authorized plan and its tenant. Do not
    # return the audit payload, internal principal, or other candidates' facts.
    events = session.scalars(
        select(m.AuditEvent)
        .where(
            m.AuditEvent.tenant_id == plan.tenant_id,
            m.AuditEvent.entity_id == plan.incident_id,
            m.AuditEvent.entity_type == "INCIDENT",
            m.AuditEvent.action == "auto_approval_decision",
        )
        .order_by(m.AuditEvent.created_at.desc(), m.AuditEvent.id.desc())
    )
    event = next((e for e in events if plan.id in e.detail.get("rejections", {})), None)
    if event:
        detail = event.detail
        data.update(policy=detail.get("policy"), reviewed_at=iso(event.created_at))
        codes = detail["rejections"][plan.id]
        data["reasons"] = [
            REASONS.get(code, "该候选未满足本次自动审核条件，请调度员核实。") for code in codes
        ]
        limits = detail.get("limits", {})
        if codes and limits:
            data["reasons"].append(
                f"本次记录的上限：报告延误{limits.get('delay_minutes')}分钟，"
                f"调整{limits.get('changed_orders')}个订单；其他约束仍须同时满足。"
            )
        if detail.get("decision") == "REQUIRES_MANUAL":
            data["decision"] = "REQUIRES_MANUAL"
            if detail.get("reason"):
                data["reasons"].append(
                    "自动审核时的版本或资源校验未通过，需核对最新状态后人工处理。"
                )
        elif detail.get("plan_id") != plan.id:
            data["decision"] = "REQUIRES_MANUAL"
            if not codes:
                data["reasons"].append("同批次已有其他候选被选中，本候选未被自动批准。")
    if plan.approved_by:
        automatic = plan.approved_by.startswith("SYSTEM_AUTO_")
        data.update(
            decision="AUTO_APPROVED" if automatic else "MANUAL_APPROVED",
            reviewed_at=iso(plan.approved_at),
            reasons=[
                "后端确定性规则审核通过；大模型未执行审批。"
                if automatic
                else "调度员已通过业务系统批准该方案。"
            ],
        )
    elif not event:
        data["reasons"] = [
            "道路恢复候选按现有流程提交调度员审核。"
            if plan.metrics.get("road_strategy")
            else "未找到该候选的自动审核记录，不能据此判断开关状态或宣称规则审核通过。"
        ]
    if plan.status == "PENDING_APPROVAL":
        data.update(
            next_actor="DISPATCHER", next_step="调度员核对候选、约束与调整代价后批准或拒绝。"
        )
    elif plan.status == "APPROVED_PENDING_ACK":
        data.update(next_actor="DRIVER", next_step="等待全部必要司机接收；接收前有效路线不会更新。")
        reservations = session.scalars(
            select(m.Reservation).where(
                m.Reservation.tenant_id == plan.tenant_id, m.Reservation.plan_id == plan.id
            )
        ).all()
        if reservations:
            data["reservation_expires_at"] = iso(min(aware(r.expires_at) for r in reservations))
        acknowledgements = session.scalars(
            select(m.DriverAcknowledgement).where(
                m.DriverAcknowledgement.tenant_id == plan.tenant_id,
                m.DriverAcknowledgement.plan_id == plan.id,
                m.DriverAcknowledgement.accepted.is_(True),
            )
        ).all()
        data["accepted_driver_count"] = len(
            {
                ack.driver_id
                for ack in acknowledgements
                if ack.driver_id in (plan.required_driver_ids or [])
            }
        )
    elif plan.status == "ACTIVE":
        data["next_step"] = "后端已确认方案生效，司机按最新有效路线执行并反馈；生效不等于配送完成。"
    elif plan.status == "STALE":
        data.update(
            next_actor="RECOMPUTE", next_step="方案已失效，请刷新事件，核实最新信息并重新计算。"
        )
    return data
