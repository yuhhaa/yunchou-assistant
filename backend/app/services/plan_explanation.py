"""Deterministic explanations of verified plan metrics; never changes solver ranking."""

from sqlalchemy import select

from app import models as m
from app.services.common import aware

RANK = (
    "unresolved_order_count",
    "high_priority_delay_minutes",
    "total_delay_minutes",
    "reassigned_order_count",
    "sequence_inversion_count",
    "total_distance_m",
)


def explain(plan, analysis, *, current, recommended=False, source="SIMULATION"):
    metrics = plan["metrics"]
    valid = bool(
        current
        and analysis
        and analysis.get("analysis_status") == "VALID"
        and analysis["analysis_id"] == plan["analysis_id"]
        and analysis["incident_id"] == plan["incident_id"]
        and analysis["incident_version"] == plan["incident_version"]
        and analysis["snapshot_id"] == plan["snapshot_id"]
    )
    before_late = before_delay = None
    if valid:
        before_late = sum(item["delay_minutes"] > 0 for item in analysis["order_impacts"])
        before_delay = sum(max(0, item["delay_minutes"]) for item in analysis["order_impacts"])
    pieces = []
    if valid:
        pieces.append(f"预计迟到订单由{before_late}单变为{metrics['late_order_count']}单")
        pieces.append(f"总延误由{before_delay}分钟变为{metrics['total_delay_minutes']}分钟")
    else:
        pieces.append("缺少同版本的有效分析，暂不计算前后改善")
    pieces.append(
        f"调整{metrics['changed_order_count']}个订单，跨车转单{metrics['reassigned_order_count']}次"
    )
    notes = []
    extra = metrics["extra_distance_m"]
    if extra is None:
        notes.append("额外里程未提供，不能据此判断是否增加行驶成本。")
    elif extra > 0:
        notes.append(f"相比原安排增加{extra / 1000:g}公里，需权衡履约收益与额外行驶。")
    elif extra < 0:
        notes.append(f"相比原安排减少{abs(extra) / 1000:g}公里。")
    else:
        notes.append("相比原安排无新增行驶里程。")
    if valid and metrics["late_order_count"] > before_late:
        notes.append(
            "迟到订单数增加；现有求解排序优先兼顾高优先级订单和总延误，并非单独最小化迟到单数。"
        )
    if metrics["late_order_count"]:
        notes.append(f"仍有{metrics['late_order_count']}单预计迟到，需要关注收货协调。")
    if not current:
        notes.append("该方案已失效、已执行或不属于当前候选组；展示历史指标，不作为当前推荐。")
    notes.append(
        "模拟配送数据的计算结果。" if source == "SIMULATION" else "基于当前业务快照的计算结果。"
    )
    return {
        "comparison_available": valid,
        "recommended": bool(valid and recommended),
        "baseline_late_order_count": before_late,
        "baseline_total_delay_minutes": before_delay,
        "late_orders_reduced": before_late - metrics["late_order_count"] if valid else None,
        "delay_minutes_reduced": before_delay - metrics["total_delay_minutes"] if valid else None,
        "summary": "；".join(pieces) + "。",
        "tradeoffs": notes,
        "recommendation_reason": "在当前有效候选中，按原求解规则优先兼顾未解决任务、高优先级订单延误和总延误，再控制转单、顺序扰动及路程。"
        if valid and recommended
        else "可作为备选与当前推荐对比，需结合现场情况确认。"
        if valid
        else "请先取得当前有效分析和候选。",
        "evidence_refs": [
            f"{plan['plan_id']}:v{plan['plan_version']}",
            f"analysis:{plan['analysis_id']}",
            f"snapshot:{plan['snapshot_id']}",
        ],
    }


def project(session, plan, data):
    from app.services.status import analysis_data

    incident = session.get(m.Incident, plan.incident_id)
    snapshot = session.get(m.Snapshot, plan.snapshot_id)
    analysis = session.get(m.Analysis, plan.analysis_id)
    baseline = analysis_data(session, analysis) if analysis else None
    current = bool(
        incident
        and incident.current_plan_group_id == plan.plan_group_id
        and incident.version == plan.incident_version
        and plan.status in {"PENDING_APPROVAL", "APPROVED_PENDING_ACK"}
        and aware(plan.expires_at) > m.utcnow()
        and plan.constraints.get("passed")
    )
    recommended = False
    if current and baseline:
        siblings = session.scalars(
            select(m.Plan).where(
                m.Plan.tenant_id == plan.tenant_id,
                m.Plan.plan_group_id == plan.plan_group_id,
            )
        ).all()
        available = [
            p
            for p in siblings
            if p.status in {"PENDING_APPROVAL", "APPROVED_PENDING_ACK"}
            and aware(p.expires_at) > m.utcnow()
            and p.constraints.get("passed")
        ]
        approved = [p for p in available if p.status == "APPROVED_PENDING_ACK"]
        if approved:
            recommended = plan.id in {p.id for p in approved}
        elif plan.metrics.get("road_strategy"):
            comparison = baseline.get("road_comparison") or {}
            recommended = comparison.get("recommended_strategy") == plan.metrics["road_strategy"]
        elif available:
            rank = lambda p: tuple(p.metrics[key] for key in RANK)
            recommended = rank(plan) == min(map(rank, available))
    explanation = explain(
        data,
        baseline,
        current=current,
        recommended=recommended,
        source=snapshot.payload.get("source", "BUSINESS") if snapshot else "BUSINESS",
    )
    if explanation["comparison_available"] and plan.status == "APPROVED_PENDING_ACK":
        explanation["recommendation_reason"] = (
            "该候选已通过现有审核流程，等待司机确认；审核通过不代表路线已经生效。"
        )
    return explanation
