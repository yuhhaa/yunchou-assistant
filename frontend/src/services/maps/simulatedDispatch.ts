import type { LngLat } from "./amapSdk";
import { validCoordinate } from "./mapDataAdapter";

export type SimulationPoint = {
  id: string;
  kind: "warehouse" | "stop";
  name: string;
  coordinates: LngLat;
};

export type SimulationRoute = {
  coordinates: LngLat[];
  distanceM: number;
  durationSeconds: number;
};

export type ConfirmedSimulation = {
  warehouseId: string;
  stopIds: string[];
  route: SimulationRoute;
};

export type SimulationDispatchData = {
  points: SimulationPoint[];
  confirmed: ConfirmedSimulation | null;
};

const storageKey = "yunchou.simulatedDispatch.v1";
export const maxSimulationStops = 17;

function validPoint(value: unknown): value is SimulationPoint {
  const point = value as Partial<SimulationPoint> | null;
  return (
    !!point &&
    typeof point.id === "string" &&
    (point.kind === "warehouse" || point.kind === "stop") &&
    typeof point.name === "string" &&
    validCoordinate(point.coordinates)
  );
}

function validRoute(
  route: Partial<SimulationRoute> | null,
): route is SimulationRoute {
  return (
    !!route &&
    Array.isArray(route.coordinates) &&
    route.coordinates.length >= 2 &&
    route.coordinates.every(validCoordinate) &&
    typeof route.distanceM === "number" &&
    Number.isFinite(route.distanceM) &&
    route.distanceM > 0 &&
    typeof route.durationSeconds === "number" &&
    Number.isFinite(route.durationSeconds) &&
    route.durationSeconds > 0
  );
}

export function loadSimulation(): SimulationDispatchData {
  try {
    const saved: Partial<SimulationDispatchData> | null = JSON.parse(
      localStorage.getItem(storageKey) || "null",
    );
    const points = Array.isArray(saved?.points)
      ? saved.points.filter(validPoint)
      : [];
    const confirmed = saved?.confirmed;
    const usable =
      confirmed &&
      points.some(
        (point) =>
          point.kind === "warehouse" && point.id === confirmed.warehouseId,
      ) &&
      Array.isArray(confirmed.stopIds) &&
      confirmed.stopIds.length > 0 &&
      confirmed.stopIds.every((id) =>
        points.some((point) => point.kind === "stop" && point.id === id),
      ) &&
      validRoute(confirmed.route);
    return { points, confirmed: usable ? confirmed : null };
  } catch {
    return { points: [], confirmed: null };
  }
}

export function saveSimulation(data: SimulationDispatchData) {
  localStorage.setItem(storageKey, JSON.stringify(data));
}

const format = ([lng, lat]: LngLat) => `${lng.toFixed(6)},${lat.toFixed(6)}`;
const signature = ({ coordinates }: SimulationRoute) =>
  coordinates
    .reduce<string[]>((points, [lng, lat]) => {
      const point = `${lng.toFixed(5)},${lat.toFixed(5)}`;
      if (points.at(-1) !== point) points.push(point);
      return points;
    }, [])
    .join(";");

async function fetchRoutes(
  points: LngLat[],
  strategy: "10" | "12" | "13",
  signal: AbortSignal,
) {
  const params = new URLSearchParams({
    origin: format(points[0]!),
    destination: format(points.at(-1)!),
    strategy,
  });
  if (points.length > 2)
    params.set("waypoints", points.slice(1, -1).map(format).join(";"));
  const response = await fetch(`/_AMapRoad/driving?${params}`, {
    signal,
    cache: "no-store",
  });
  if (response.status === 503)
    throw Error("高德驾车规划尚未配置，请检查服务端地图配置。");
  if (!response.ok) throw Error("道路规划暂不可用，请稍后重试。");
  const data = await response.json();
  if (data.status !== "1")
    throw Error("高德暂未返回可用的驾车路线，请检查选点是否靠近可通行道路。");
  const routes: SimulationRoute[] = [];
  for (const path of Array.isArray(data.route?.paths) ? data.route.paths : []) {
    const coordinates: LngLat[] = [];
    if (!Array.isArray(path?.steps)) continue;
    for (const step of path.steps) {
      const polyline = step?.polyline;
      if (typeof polyline !== "string") continue;
      for (const pair of polyline.split(";")) {
        const parts = pair.split(",");
        if (parts.length !== 2 || parts.some((value) => !value.trim()))
          continue;
        const point = parts.map(Number);
        if (!validCoordinate(point)) continue;
        const last = coordinates.at(-1);
        if (!last || last[0] !== point[0] || last[1] !== point[1])
          coordinates.push(point);
      }
    }
    const route = {
      coordinates,
      distanceM: Number(path.distance),
      durationSeconds: Number(path.duration),
    };
    if (validRoute(route)) routes.push(route);
  }
  return routes;
}

export async function planSimulation(points: LngLat[], signal: AbortSignal) {
  const routes = await fetchRoutes(points, "10", signal);
  for (const strategy of ["12", "13"] as const) {
    if (new Set(routes.map(signature)).size >= 3) break;
    try {
      routes.push(...(await fetchRoutes(points, strategy, signal)));
    } catch (error) {
      if (signal.aborted || !routes.length) throw error;
    }
  }
  const seen = new Set<string>();
  const unique = routes
    .sort(
      (a, b) =>
        a.durationSeconds - b.durationSeconds || a.distanceM - b.distanceM,
    )
    .filter((route) => {
      const key = signature(route);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 3);
  if (!unique.length) throw Error("没有可用的驾车路线，请移动选点后重试。");
  return unique;
}
