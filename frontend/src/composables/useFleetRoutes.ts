import { ref, watch, onUnmounted, type Ref } from "vue";
import { useOps } from "../stores/ops";
import { id } from "../api/client";
import type { Schema } from "../api/types";
import type { MapModel } from "../services/maps/mapDataAdapter";
// Real-fleet route layers for the city overview comet traffic, built from the
// AMap-shaped geometry each vehicle's /map/route already returns (no extra
// client-side road snapping needed; the backend already shapes it to GCJ02).
//
// Each vehicle's route is fetched only when its route_revision changes, and
// requests are queued (not fired in parallel) because /map/route takes an
// exclusive fleet lock and may call the paid AMap routing service on a cache
// miss. This must stay cheap even with a dozen+ vehicles and a page that can
// re-render often.
const GAP_MS = 400;
export function useFleetRoutes(enabled: () => boolean) {
  const ops = useOps();
  const layers = ref<MapModel["layers"]>([]);
  const fetchedRevision = new Map<string, number>();
  const geometryByVehicle = new Map<string, MapModel["layers"]>();
  let queue: Promise<unknown> = Promise.resolve();
  let generation = 0;
  let alive = true;
  function throttled<T>(task: () => Promise<T>): Promise<T> {
    const run = queue.then(task, task);
    const gap = () => new Promise((r) => setTimeout(r, GAP_MS));
    queue = run.then(gap, gap);
    return run;
  }
  function rebuild() {
    layers.value = [...geometryByVehicle.values()].flat();
  }
  async function fetchOne(vehicleId: string, revision: number, run: number) {
    try {
      const data = await throttled(() =>
        ops.read<Schema["MapRouteOutput"]>(
          "/map/route?vehicle_id=" + id(vehicleId),
        ),
      );
      if (!alive || run !== generation) return;
      const geometry = data.geometry;
      const parts = !geometry
        ? []
        : geometry.type === "LineString"
          ? [geometry.coordinates]
          : geometry.coordinates;
      geometryByVehicle.set(
        vehicleId,
        parts.map((coordinates) => ({
          role: "current" as const,
          coordinates,
          geometryKind: "ROAD" as const,
          vehicleId,
        })),
      );
      fetchedRevision.set(vehicleId, revision);
      rebuild();
    } catch {
      // A vehicle with no routable geometry yet (new, idle, or a transient map
      // error) is simply omitted; one vehicle's failure must not block others
      // or clear routes already drawn for the rest of the fleet.
    }
  }
  function sync() {
    const run = ++generation;
    if (!enabled() || !ops.context) {
      geometryByVehicle.clear();
      fetchedRevision.clear();
      layers.value = [];
      return;
    }
    for (const vehicle of ops.context.vehicles) {
      if (fetchedRevision.get(vehicle.vehicle_id) === vehicle.route_revision)
        continue;
      void fetchOne(vehicle.vehicle_id, vehicle.route_revision, run);
    }
    // Drop layers for vehicles no longer in the fleet/context.
    const current = new Set(ops.context.vehicles.map((v) => v.vehicle_id));
    for (const vehicleId of [...geometryByVehicle.keys()])
      if (!current.has(vehicleId)) geometryByVehicle.delete(vehicleId);
    rebuild();
  }
  watch(
    () => [
      enabled(),
      ops.context?.vehicles
        .map((v) => v.vehicle_id + ":" + v.route_revision)
        .join("|"),
    ],
    sync,
    { immediate: true },
  );
  onUnmounted(() => {
    alive = false;
  });
  return { layers: layers as Ref<MapModel["layers"]> };
}
