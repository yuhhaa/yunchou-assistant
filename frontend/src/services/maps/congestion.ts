import type { Incident } from "../../api/types";
import { validCoordinate, type MapModel } from "./mapDataAdapter";

export function canUpdateRoadReport(incident: Incident) {
  return (
    incident.event_type === "ROAD_DELAY" &&
    ![
      "AWAITING_ACK",
      "WAITING_ACK",
      "EXECUTING",
      "ACTIVE",
      "RESOLVED",
    ].includes(incident.status)
  );
}

export function congestionOverlays(incidents: Incident[], vehicleId = "") {
  const markers: MapModel["markers"] = [];
  const layers: MapModel["layers"] = [];
  for (const incident of incidents) {
    const segment = incident.road_report?.congestion;
    if (
      !segment ||
      incident.event_type !== "ROAD_DELAY" ||
      incident.status === "RESOLVED" ||
      (vehicleId && incident.vehicle_id !== vehicleId) ||
      !validCoordinate(segment.start) ||
      !validCoordinate(segment.end) ||
      (segment.start[0] === segment.end[0] &&
        segment.start[1] === segment.end[1])
    )
      continue;

    markers.push({
      id: `congestion-${incident.incident_id}`,
      kind: "congestion",
      coordinates: [
        (segment.start[0] + segment.end[0]) / 2,
        (segment.start[1] + segment.end[1]) / 2,
      ],
      label: `${segment.road_name} · ${segment.direction}`,
      observedAt: incident.reported_at,
      delayMinutes: incident.delay_minutes,
    });
    layers.push({
      role: "congestion",
      coordinates: [segment.start, segment.end],
    });
  }
  return { markers, layers };
}
