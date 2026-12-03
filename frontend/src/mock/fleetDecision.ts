import type { Context, Incident, Schema } from "../api/types";

type Coordinates = readonly [number, number];
type Stop = Context["route_stops"][number];

function* sequences<T>(items: T[]): Generator<T[]> {
  if (!items.length) {
    yield [];
    return;
  }
  for (const [index, item] of items.entries())
    for (const rest of sequences(items.filter((_, i) => i !== index)))
      yield [item, ...rest];
}

function legMeters(from: Coordinates, to: Coordinates) {
  const latitude = ((from[1] + to[1]) * Math.PI) / 360;
  const east = (to[0] - from[0]) * Math.cos(latitude);
  return Math.round(Math.hypot(east, to[1] - from[1]) * 111320 * 1.2);
}

function precedes(rank: number[], best: number[]) {
  const difference = rank.findIndex((value, index) => value !== best[index]);
  return difference >= 0 && rank[difference]! < best[difference]!;
}

export function planDemoFleet(
  context: Context,
  incident: Incident,
  points: ReadonlyMap<string, Coordinates>,
): Schema["FleetDecisionResult"] {
  const minute = 60_000;
  const orders = new Map(
    context.orders.map((order) => [order.order_no, order]),
  );
  const routes: Schema["FleetDecisionRoute"][] = [];
  const blocked: string[] = [];

  for (const vehicle of context.vehicles) {
    const stops = context.route_stops
      .filter((stop) => stop.vehicle_id === vehicle.vehicle_id)
      .sort((a, b) => a.sequence_no - b.sequence_no);
    const pending = stops.filter((stop) => stop.status === "PENDING");
    if (!pending.length) continue;
    const lastStop = [...stops]
      .reverse()
      .find((stop) => stop.status === "ARRIVED" || stop.status === "COMPLETED");
    const start = points.get(
      lastStop?.node_id ||
        vehicle.location_node_id ||
        context.warehouse_node_id ||
        "",
    );
    const cargo = pending.map((stop) => orders.get(stop.order_no));
    if (
      !start ||
      pending.length > 6 ||
      vehicle.status === "UNAVAILABLE" ||
      cargo.some(
        (order) => !order || order.assigned_vehicle_id !== vehicle.vehicle_id,
      ) ||
      cargo.reduce((total, order) => total + (order?.weight_kg || 0), 0) >
        vehicle.capacity_kg ||
      cargo.reduce((total, order) => total + (order?.volume_m3 || 0), 0) >
        vehicle.capacity_m3
    ) {
      blocked.push(vehicle.vehicle_id);
      continue;
    }

    function estimate(sequence: Stop[]) {
      const delay =
        incident.vehicle_id === vehicle.vehicle_id
          ? (incident.delay_minutes ?? 0)
          : 0;
      let arrival = Date.parse(context.clock_time) + delay * minute;
      let from = start!;
      let distance_m = 0;
      let late_order_count = 0;
      let total_delay_minutes = 0;
      let high_priority_delay_minutes = 0;
      for (const stop of sequence) {
        const order = orders.get(stop.order_no)!;
        const to = points.get(stop.node_id);
        if (!to) return;
        const leg = legMeters(from, to);
        const travelMinutes = Math.ceil(leg / (28_000 / 60));
        distance_m += leg;
        arrival = Math.max(
          arrival + travelMinutes * minute,
          Date.parse(order.earliest_arrival),
        );
        const late = Math.max(
          0,
          Math.ceil((arrival - Date.parse(order.latest_arrival)) / minute),
        );
        if (late && order.window_type === "HARD") return;
        late_order_count += Number(late > 0);
        total_delay_minutes += late;
        if (order.priority === "HIGH") high_priority_delay_minutes += late;
        arrival += order.service_minutes * minute;
        from = to;
      }
      return {
        distance_m,
        late_order_count,
        total_delay_minutes,
        high_priority_delay_minutes,
      };
    }

    let best:
      { route: Schema["FleetDecisionRoute"]; rank: number[] } | undefined;
    for (const sequence of sequences(pending)) {
      const stats = estimate(sequence);
      if (!stats) continue;
      const moves = sequence.filter(
        (stop, index) => stop.order_no !== pending[index]!.order_no,
      ).length;
      const rank = [
        stats.high_priority_delay_minutes,
        stats.total_delay_minutes,
        moves,
        stats.distance_m,
      ];
      if (!best || precedes(rank, best.rank))
        best = {
          rank,
          route: {
            ...stats,
            vehicle_id: vehicle.vehicle_id,
            order_nos: sequence.map((stop) => stop.order_no),
            original_order_nos: pending.map((stop) => stop.order_no),
            road_strategy: null,
          },
        };
    }
    if (best) routes.push(best.route);
    else blocked.push(vehicle.vehicle_id);
  }

  if (blocked.length || !routes.length)
    return {
      status: "NO_FEASIBLE_ROUTE",
      routes: [],
      blocked_vehicle_ids: blocked,
      valid_until: null,
      routing_source: "SIMULATION",
      total_delay_minutes: null,
      high_priority_delay_minutes: null,
      total_distance_m: null,
      road_geometry: null,
    };
  return {
    status: "RECOMMENDED",
    routes,
    routing_source: "SIMULATION",
    road_geometry: null,
    valid_until: new Date(Date.now() + 300_000).toISOString(),
    total_delay_minutes: routes.reduce(
      (sum, route) => sum + route.total_delay_minutes,
      0,
    ),
    high_priority_delay_minutes: routes.reduce(
      (sum, route) => sum + route.high_priority_delay_minutes,
      0,
    ),
    total_distance_m: routes.reduce((sum, route) => sum + route.distance_m, 0),
  };
}
