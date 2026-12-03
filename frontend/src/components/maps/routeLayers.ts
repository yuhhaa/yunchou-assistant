import type {
  AmapSDK,
  AmapInstance,
  AmapOverlay,
  AmapPolylineLike,
} from "../../services/maps/amapSdk";
import type { DeliveryLayer } from "../../services/maps/mapDataAdapter";
const palette = ["#3ddcb0", "#6fa8ff", "#f2b562", "#a9d977", "#d79bff"];
export function routeColor(layer: DeliveryLayer) {
  if (layer.simulation) return layer.simulation.color;
  if (layer.role === "candidate") return "#f5c451";
  if (layer.role === "original") return "#8fa39b";
  if (!layer.vehicleId) return palette[0]!;
  return palette[Math.max(0, Number(layer.vehicleId.slice(-2)) - 1) % 5]!;
}
export type DrawnRoute = { layer: DeliveryLayer; lines: AmapPolylineLike[] };
export function drawRouteLayers(
  sdk: AmapSDK,
  map: AmapInstance,
  layers: DeliveryLayer[],
  drawn: DrawnRoute[] = [],
): AmapOverlay[] {
  const out: AmapOverlay[] = [];
  for (const layer of layers) {
    if (layer.role === "congestion") {
      out.push(new sdk.Polyline({
        map,
        path: layer.coordinates,
        strokeColor: "#e0473d",
        strokeWeight: 7,
        strokeOpacity: 0.94,
        isOutline: true,
        outlineColor: "#fff1ee",
        borderWeight: 2,
        lineCap: "round",
        showDir: true,
        dirColor: "#fff",
        zIndex: 110,
        bubble: true,
      }));
      continue;
    }
    const color = routeColor(layer);
    const original = layer.role === "original";
    const simulation = layer.simulation;
    const priority = simulation ? (simulation.emphasized ? 100 : 95) : original ? 50 : 60;
    const strokeStyle =
      original || layer.geometryKind === "SCHEMATIC" ? "dashed" : "solid";
    const strokeDasharray = original
      ? [6, 8]
      : layer.geometryKind === "SCHEMATIC"
        ? [12, 8]
        : undefined;
    const lines: AmapPolylineLike[] = [];
    if (!original) {
      // Soft glow underneath the main stroke.
      lines.push(
        new sdk.Polyline({
          map,
          path: layer.coordinates,
          strokeColor: color,
          strokeWeight: 16,
          strokeOpacity: 0.18,
          strokeStyle,
          strokeDasharray,
          lineJoin: "round",
          lineCap: "round",
          zIndex: simulation ? priority - 1 : 55,
          bubble: true,
        }) as AmapPolylineLike,
      );
    }
    lines.push(
      new sdk.Polyline({
        map,
        path: layer.coordinates,
        strokeColor: color,
        strokeWeight: original || simulation?.emphasized === false ? 4 : 6,
        strokeOpacity: original || simulation?.emphasized === false ? 0.6 : 0.95,
        isOutline: !original && simulation?.emphasized !== false,
        outlineColor: "#0b1a16",
        borderWeight: 1,
        lineJoin: "round",
        lineCap: "round",
        strokeStyle,
        strokeDasharray,
        zIndex: priority,
        bubble: true,
        showDir: !original && simulation?.emphasized !== false,
        dirColor: "#ffffff",
      }) as AmapPolylineLike,
    );
    drawn.push({ layer, lines });
    out.push(...lines);
  }
  return out;
}
