"""Audited, fixed-assignment fleet route recommendations."""

import logging
from datetime import timedelta

from redis import Redis
from redis.exceptions import RedisError
from sqlalchemy import select

from app import models as m
from app.errors import DomainError
from app.services import context, road_recovery
from app.services.common import (
    Actor,
    audit,
    aware,
    dispatcher,
    fail,
    incident_access,
    iso,
    lock_fleet,
    snapshot_valid,
)
from app.solver import generate_candidates

JOB_TYPE = "FLEET_DECISION"
SYSTEM = "SYSTEM_AUTO_FLEET_PLANNER_V1"
PRESENCE_TTL = 45
logger = logging.getLogger(__name__)


def _presence(settings, tenant_id, *, mark=False):
    key = f"fleet:dispatcher-presence:{tenant_id}"
    try:
        with Redis.from_url(
            settings.redis_url, socket_connect_timeout=1, socket_timeout=1
        ) as redis:
            if mark:
                redis.set(key, 1, ex=PRESENCE_TTL)
                return True
            return bool(redis.exists(key))
    except RedisError:
        return None


def record_presence(settings, actor):
    if settings.fleet_decision_enabled and actor.role == "DISPATCHER" and not actor.task_id:
        _presence(settings, actor.tenant_id, mark=True)


def incident_versions(session, tenant_id):
    return [
        [event_id, version]
        for event_id, version in session.execute(
            select(m.Incident.id, m.Incident.version)
            .where(m.Incident.tenant_id == tenant_id, m.Incident.status != "RESOLVED")
            .order_by(m.Incident.id)
        )
    ]


def _latest_job(session, incident):
    return session.scalar(
        select(m.Job)
        .where(
            m.Job.tenant_id == incident.tenant_id,
            m.Job.incident_id == incident.id,
            m.Job.job_type == JOB_TYPE,
            m.Job.input["expected_incident_version"].as_integer() == incident.version,
        )
        .order_by(m.Job.created_at.desc(), m.Job.id.desc())
        .limit(1)
    )


def _enqueue(session, actor, incident, settings, operation_id, trigger):
    snapshot_data = context.make_context(
        session, actor, settings, vehicle_id=incident.vehicle_id, fleet=True
    )
    snapshot = session.get(m.Snapshot, snapshot_data["snapshot_id"])
    if incident.facts.get("road_report"):
        road_recovery.prepare_snapshot(session, actor, incident, snapshot, settings)
    other_delays = {}
    for vid, delay in session.execute(
        select(m.Incident.vehicle_id, m.Incident.delay_minutes).where(
            m.Incident.tenant_id == incident.tenant_id,
            m.Incident.vehicle_id != incident.vehicle_id,
            m.Incident.event_type == "ROAD_DELAY",
            m.Incident.status.in_(["READY_FOR_ANALYSIS", "ANALYZING", "AWAITING_APPROVAL"]),
            m.Incident.reported_at >= m.utcnow() - timedelta(minutes=5),
        )
    ):
        other_delays[vid] = max(other_delays.get(vid, 0), delay or 0)
    snapshot.payload = {**snapshot.payload, "fleet_delays": other_delays}
    job = m.Job(
        id=m.new_id(),
        tenant_id=incident.tenant_id,
        user_id=actor.user_id,
        operation_id=operation_id,
        job_type=JOB_TYPE,
        status="QUEUED",
        incident_id=incident.id,
        input={
            "snapshot_id": snapshot.id,
            "incident_id": incident.id,
            "expected_incident_version": incident.version,
            "incident_coordination_version": incident.coordination_version,
            "fleet_incident_versions": incident_versions(session, incident.tenant_id),
            "trigger": trigger,
        },
    )
    session.add(job)
    session.add(
        m.OutboxEvent(
            tenant_id=job.tenant_id,
            event_type="JOB_SUBMITTED",
            payload={"job_id": job.id, "job_type": JOB_TYPE},
        )
    )
    audit(
        session,
        actor,
        "fleet_decision_queued",
        "INCIDENT",
        incident.id,
        {"trigger": trigger, "job_id": job.id},
        operation_id,
    )
    return job


def submit(session, actor, incident_id, body, settings, operation_id):
    dispatcher(actor)
    incident = incident_access(session, actor, incident_id)
    if incident.version != body.expected_incident_version:
        fail("STALE_INCIDENT")
    if incident.event_type != "ROAD_DELAY" or incident.status not in {
        "READY_FOR_ANALYSIS",
        "ANALYZING",
        "AWAITING_APPROVAL",
        "MANUAL_REVIEW",
    }:
        fail("INCIDENT_NOT_READY", "当前事件不支持车队道路延误规划")
    previous = _latest_job(session, incident)
    job = (
        previous
        if previous and previous.status in {"QUEUED", "RUNNING"}
        else _enqueue(session, actor, incident, settings, operation_id, "DISPATCHER_REQUEST")
    )
    return {
        "job_id": job.id,
        "job_type": JOB_TYPE,
        "job_status": job.status,
        "incident_id": incident.id,
        "poll_after_seconds": 2,
    }, 202


def queue_unattended(session_factory, settings, online=None):
    if not settings.fleet_decision_enabled:
        return []
    online = online or (lambda tenant_id: _presence(settings, tenant_id))
    now = m.utcnow()
    latest = now - timedelta(seconds=settings.fleet_decision_offline_seconds)
    earliest = now - timedelta(minutes=5)
    with session_factory() as session:
        events = session.execute(
            select(m.Incident.id, m.Incident.tenant_id, m.Incident.reported_at)
            .where(
                m.Incident.event_type == "ROAD_DELAY",
                m.Incident.status == "READY_FOR_ANALYSIS",
                m.Incident.current_calculation_job_id.is_(None),
                m.Incident.reported_at.between(earliest, latest),
                ~select(m.Job.id)
                .where(
                    m.Job.tenant_id == m.Incident.tenant_id,
                    m.Job.incident_id == m.Incident.id,
                    m.Job.job_type == JOB_TYPE,
                    m.Job.input["expected_incident_version"].as_integer() == m.Incident.version,
                )
                .exists(),
            )
            .order_by(m.Incident.reported_at)
            .limit(50)
        ).all()
    presence, queued = {}, []
    for event_id, tenant_id, reported_at in events:
        if tenant_id not in presence:
            presence[tenant_id] = online(tenant_id)
        connected = presence[tenant_id]
        if connected is None:
            continue
        age = (now - aware(reported_at)).total_seconds()
        if connected and age < settings.fleet_decision_unattended_seconds:
            continue
        trigger = "UNATTENDED_TIMEOUT" if connected else "DISPATCHER_OFFLINE"
        with session_factory() as session, session.begin():
            lock_fleet(session, tenant_id)
            incident = session.get(m.Incident, event_id, populate_existing=True)
            if (
                not incident
                or incident.status != "READY_FOR_ANALYSIS"
                or (incident.current_calculation_job_id or _latest_job(session, incident))
            ):
                continue
            actor = Actor(SYSTEM, tenant_id, "DISPATCHER", None)
            try:
                with session.begin_nested():
                    job = _enqueue(session, actor, incident, settings, m.new_id(), trigger)
                    session.flush()
                queued.append(job.id)
            except DomainError as error:
                # Persist a version-specific failure so bad inputs do not spin every tick.
                session.add(
                    m.Job(
                        tenant_id=tenant_id,
                        user_id=SYSTEM,
                        operation_id=m.new_id(),
                        job_type=JOB_TYPE,
                        incident_id=incident.id,
                        status="FAILED",
                        input={"expected_incident_version": incident.version, "trigger": trigger},
                        error=error.as_dict(),
                        completed_at=m.utcnow(),
                    )
                )
                logger.info("fleet_decision_skipped incident_id=%s code=%s", event_id, error.code)
    return queued


def latest(session, actor, incident_id):
    dispatcher(actor)
    incident = incident_access(session, actor, incident_id)
    job = _latest_job(session, incident)
    if not job:
        return {"decision": None}
    result = job.result or {}
    status = result.get("status", job.status)
    if job.status in {"QUEUED", "RUNNING", "SUCCEEDED"}:
        try:
            snapshot = session.get(m.Snapshot, job.input["snapshot_id"])
            if not snapshot:
                fail("STALE_SNAPSHOT")
            snapshot_valid(session, snapshot)
            if (
                job.input["fleet_incident_versions"] != incident_versions(session, actor.tenant_id)
                or job.input["incident_coordination_version"] != incident.coordination_version
                or incident.status in {"AWAITING_ACK", "EXECUTING", "RESOLVED"}
            ):
                fail("STALE_INCIDENT")
        except DomainError:
            status = "STALE"
    return {
        "decision": {
            **result,
            "job_id": job.id,
            "trigger": job.input["trigger"],
            "status": status,
            "created_at": iso(job.created_at),
            "valid_until": result.get("valid_until"),
            "error": (job.error or {}).get("reason"),
        }
    }


def compute(snapshot, event, settings):
    """The fixed assignments make the additive objective separable by vehicle."""
    routes, reasons = [], []
    road_path = None
    routing_source = snapshot["routing_source"]
    for vehicle in snapshot["vehicles"]:
        vid = vehicle["vehicle_id"]
        stops = [s for s in snapshot["route_stops"] if s["vehicle_id"] == vid]
        original = [s["order_no"] for s in stops if s["status"] == "PENDING"]
        if not original:
            continue
        local = {
            **snapshot,
            "vehicles": [vehicle],
            "route_stops": stops,
            "orders": [o for o in snapshot["orders"] if o["assigned_vehicle_id"] == vid],
        }
        delay = (
            event["delay_minutes"]
            if vid == event["vehicle_id"]
            else snapshot["fleet_delays"].get(vid, 0)
        )
        lane = {**event, "vehicle_id": vid, "delay_minutes": delay}
        road = vid == event["vehicle_id"] and bool(snapshot.get("road_request"))
        result = (
            road_recovery.compute(local, lane, settings)
            if road
            else generate_candidates(local, lane)
        )
        if not result["plans"]:
            reasons.append(vid)
            continue
        plan = result["plans"][0]
        metrics = plan["metrics"]
        strategy = metrics.get("road_strategy")
        if strategy:
            road_path = result["road_snapshot_patch"]["road_routes"][strategy]["parts"]
        routes.append(
            {
                "vehicle_id": vid,
                "order_nos": [
                    s["order_no"]
                    for s in sorted(plan["target_routes"], key=lambda s: s["sequence_no"])
                    if s["status"] == "PENDING"
                ],
                "original_order_nos": original,
                "total_delay_minutes": metrics["total_delay_minutes"],
                "high_priority_delay_minutes": metrics["high_priority_delay_minutes"],
                "late_order_count": metrics["late_order_count"],
                "distance_m": metrics["total_distance_m"],
                "road_strategy": strategy,
            }
        )
    if not routes or reasons:
        return {"status": "NO_FEASIBLE_ROUTE", "routes": [], "blocked_vehicle_ids": reasons}
    return {
        "status": "RECOMMENDED",
        "valid_until": snapshot["valid_until"],
        "routing_source": routing_source,
        "routes": routes,
        "total_delay_minutes": sum(route["total_delay_minutes"] for route in routes),
        "high_priority_delay_minutes": sum(
            route["high_priority_delay_minutes"] for route in routes
        ),
        "total_distance_m": sum(route["distance_m"] for route in routes),
        "road_geometry": road_path,
    }
