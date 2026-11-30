from copy import deepcopy
from datetime import timedelta

import pytest
from sqlalchemy import select

from app import models as m
from app.outputs import PlanOutput
from app.services.plan_explanation import RANK, explain


def test_api_projects_comparable_metrics_without_changing_plan_status(flow):
    selected = flow.generate()
    plan = flow.get("/plans/" + selected["plan_id"]).json()["data"]
    PlanOutput.model_validate(plan)
    detail = plan["explanation"]
    assert detail["comparison_available"]
    assert detail["baseline_late_order_count"] == 1
    assert detail["baseline_total_delay_minutes"] == 15
    assert detail["late_orders_reduced"] == 1
    assert detail["delay_minutes_reduced"] == 15
    assert "1单变为0单" in detail["summary"]
    assert plan["status"] == "PENDING_APPROVAL"
    assert "生效" not in detail["summary"]


def test_recommendation_uses_existing_solver_order_not_new_policy(flow):
    selected = flow.generate()
    workspace = flow.get("/incidents/" + selected["incident_id"] + "/workspace").json()["data"]
    plans = workspace["plans"]
    best = min(tuple(p["metrics"][key] for key in RANK) for p in plans)
    for plan in plans:
        assert plan["explanation"]["recommended"] == (
            tuple(plan["metrics"][key] for key in RANK) == best
        )


@pytest.mark.parametrize("invalid", ["STALE", "SNAPSHOT", "INCIDENT_VERSION", "MISSING"])
def test_no_improvement_claim_without_matching_current_analysis(flow, invalid):
    plan = flow.generate()
    workspace = flow.get("/incidents/" + plan["incident_id"] + "/workspace").json()["data"]
    analysis = deepcopy(workspace["analyses"][-1])
    if invalid == "STALE":
        analysis["analysis_status"] = "STALE"
    elif invalid == "SNAPSHOT":
        analysis["snapshot_id"] = "different"
    elif invalid == "INCIDENT_VERSION":
        analysis["incident_version"] += 1
    else:
        analysis = None
    detail = explain(plan, analysis, current=True, recommended=True)
    assert not detail["comparison_available"] and not detail["recommended"]
    assert detail["late_orders_reduced"] is None and detail["delay_minutes_reduced"] is None


def test_worse_late_order_count_and_unknown_distance_are_explicit(flow):
    plan = deepcopy(flow.generate())
    workspace = flow.get("/incidents/" + plan["incident_id"] + "/workspace").json()["data"]
    plan["metrics"].update(late_order_count=2, total_delay_minutes=10, extra_distance_m=None)
    detail = explain(plan, workspace["analyses"][-1], current=True)
    assert detail["late_orders_reduced"] == -1
    assert detail["delay_minutes_reduced"] == 5
    assert any("迟到订单数增加" in note for note in detail["tradeoffs"])
    assert any("额外里程未提供" in note for note in detail["tradeoffs"])
    assert not any("无新增" in note for note in detail["tradeoffs"])


def test_expired_plan_is_not_recommended(flow):
    selected = flow.generate()
    with flow.factory() as session, session.begin():
        plan = session.get(m.Plan, selected["plan_id"])
        plan.expires_at = m.utcnow() - timedelta(seconds=1)
    projected = flow.get("/plans/" + selected["plan_id"]).json()["data"]
    assert not projected["explanation"]["recommended"]
    assert not projected["explanation"]["comparison_available"]


def test_foreign_driver_cannot_read_explanation(flow):
    selected = flow.generate()
    assert flow.get("/plans/" + selected["plan_id"], actor="driver02").status_code == 404
    with flow.factory() as session:
        assert not session.scalars(select(m.DriverAcknowledgement)).all()
