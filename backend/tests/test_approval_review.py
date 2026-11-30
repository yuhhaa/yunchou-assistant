from datetime import timedelta

from sqlalchemy import select

from app import models as m
from app.outputs import PlanOutput


def read(flow, plan, actor="driver01"):
    response = flow.get("/plans/" + plan["plan_id"], actor=actor)
    assert response.status_code == 200, response.text
    result = response.json()["data"]
    PlanOutput.model_validate(result)
    return result


def test_missing_record_does_not_infer_policy_enabled_or_passed(flow):
    plan = flow.generate()
    review = read(flow, plan)["approval_review"]
    assert review["decision"] == "NOT_RECORDED"
    assert review["next_actor"] == "DISPATCHER"
    assert review["policy"] is None
    assert "不能据此判断开关" in review["reasons"][0]
    with flow.factory() as session:
        assert not session.scalars(select(m.DriverAcknowledgement)).all()


def test_auto_approved_exposes_actual_reservation_but_does_not_activate(flow):
    flow.app.state.settings.auto_approval_enabled = True
    plan = flow.generate()
    data = read(flow, plan)
    review = data["approval_review"]
    assert data["status"] == "APPROVED_PENDING_ACK"
    assert review["decision"] == "AUTO_APPROVED"
    assert review["policy"] == "AUTO_RESEQUENCE_V1"
    assert review["next_actor"] == "DRIVER"
    assert review["reservation_expires_at"]
    assert review["required_driver_count"] == 1
    assert review["accepted_driver_count"] == 0
    with flow.factory() as session:
        assert session.get(m.Vehicle, "V01").route_revision == 1


def test_manual_fallback_explains_recorded_limits_not_current_config(flow):
    flow.app.state.settings.auto_approval_enabled = True
    flow.app.state.settings.auto_approval_max_changed_orders = 1
    plan = flow.generate()
    flow.app.state.settings.auto_approval_max_changed_orders = 9
    review = read(flow, plan)["approval_review"]
    assert review["decision"] == "REQUIRES_MANUAL"
    assert review["next_actor"] == "DISPATCHER"
    assert any("调整订单数" in s for s in review["reasons"])
    assert any("调整1个订单" in s for s in review["reasons"])
    assert not any("调整9个" in s for s in review["reasons"])


def test_human_approval_is_not_labelled_model_or_automatic(flow):
    plan = flow.generate()
    assert flow.approve(plan).status_code == 200
    review = read(flow, plan)["approval_review"]
    assert review["decision"] == "MANUAL_APPROVED"
    assert review["next_actor"] == "DRIVER"


def test_expired_reservation_never_instructs_driver_to_accept(flow):
    flow.app.state.settings.auto_approval_enabled = True
    plan = flow.generate()
    with flow.factory() as session, session.begin():
        for reservation in session.scalars(select(m.Reservation)):
            reservation.expires_at = m.utcnow() - timedelta(seconds=1)
    data = read(flow, plan)
    assert data["status"] != "APPROVED_PENDING_ACK"
    assert data["approval_review"]["next_actor"] != "DRIVER"
    assert data["approval_review"]["reservation_expires_at"] is None


def test_other_driver_cannot_read_review(flow):
    plan = flow.generate()
    assert flow.get("/plans/" + plan["plan_id"], actor="driver02").status_code == 404


def test_unrelated_tenant_audit_not_used(flow):
    plan = flow.generate()
    with flow.factory() as session, session.begin():
        session.add(
            m.AuditEvent(
                tenant_id="OTHER_TENANT",
                user_id="OTHER_USER",
                action="auto_approval_decision",
                entity_type="INCIDENT",
                entity_id=plan["incident_id"],
                detail={
                    "policy": "OTHER_SECRET_POLICY",
                    "decision": "REQUIRES_MANUAL",
                    "rejections": {plan["plan_id"]: ["CHANGE_LIMIT"]},
                },
            )
        )
    review = read(flow, plan)["approval_review"]
    assert review["decision"] == "NOT_RECORDED"
    assert review["policy"] is None
