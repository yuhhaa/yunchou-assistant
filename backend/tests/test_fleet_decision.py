from datetime import timedelta

from sqlalchemy import select

from app import models as m


def test_dispatcher_can_compute_fleet_recommendation_without_reassigning(flow):
    incident = flow.incident()
    path = f"/incidents/{incident['incident_id']}/fleet-decision"
    body = {"expected_incident_version": incident["incident_version"]}
    assert flow.post(path, body).status_code == 403
    submitted = flow.post(path, body, "dispatcher")
    assert submitted.status_code == 202, submitted.text
    job_id = submitted.json()["data"]["job_id"]
    duplicate = flow.post(path, body, "dispatcher")
    assert duplicate.json()["data"]["job_id"] == job_id
    assert flow.app.state.business.run_job(job_id)["job_status"] == "SUCCEEDED"

    decision = flow.get(path, "dispatcher").json()["data"]["decision"]
    assert decision["status"] == "RECOMMENDED"
    assert decision["trigger"] == "DISPATCHER_REQUEST"
    assert len(decision["routes"]) == 5
    with flow.factory() as session:
        assigned = {
            stop.order_no: stop.vehicle_id
            for stop in session.scalars(select(m.RouteStop).where(m.RouteStop.status == "PENDING"))
        }
        assert {
            order_no: route["vehicle_id"]
            for route in decision["routes"]
            for order_no in route["order_nos"]
        } == assigned
        assert session.scalar(select(m.Plan)) is None
    assert flow.route_revision() == 1
    assert flow.get(path).status_code == 403
    assert flow.get(f"/jobs/{job_id}").status_code == 404
    flow.incident(delay=10)
    assert flow.get(path, "dispatcher").json()["data"]["decision"]["status"] == "STALE"


def test_unattended_planning_uses_presence_and_queues_once(flow):
    from app.services.fleet_decision import queue_unattended

    settings = flow.app.state.settings
    incident = flow.incident()
    with flow.factory() as session, session.begin():
        row = session.get(m.Incident, incident["incident_id"])
        row.reported_at = m.utcnow() - timedelta(seconds=50)
    assert queue_unattended(flow.factory, settings, lambda _: False) == []
    settings.fleet_decision_enabled = True
    assert queue_unattended(flow.factory, settings, lambda _: True) == []
    assert queue_unattended(flow.factory, settings, lambda _: None) == []
    (job_id,) = queue_unattended(flow.factory, settings, lambda _: False)
    assert queue_unattended(flow.factory, settings, lambda _: False) == []
    assert flow.app.state.business.run_job(job_id)["job_status"] == "SUCCEEDED"
    path = f"/incidents/{incident['incident_id']}/fleet-decision"
    decision = flow.get(path, "dispatcher").json()["data"]["decision"]
    assert decision["trigger"] == "DISPATCHER_OFFLINE"

    newer = flow.incident(delay=35)
    with flow.factory() as session, session.begin():
        row = session.get(m.Incident, newer["incident_id"])
        row.reported_at = m.utcnow() - timedelta(seconds=121)
    assert len(queue_unattended(flow.factory, settings, lambda _: True)) == 1
    path = f"/incidents/{newer['incident_id']}/fleet-decision"
    decision = flow.get(path, "dispatcher").json()["data"]["decision"]
    assert decision["trigger"] == "UNATTENDED_TIMEOUT"
