import type {
  AmapSDK,
  AmapInstance,
  AmapOverlay,
  AmapPolylineLike,
} from "../../services/maps/amapSdk";
import type { DeliveryLayer } from "../../services/maps/mapDataAdapter";
type RouteTokens = Pick<CSSStyleDeclaration, "getPropertyValue">;
function routeColor(layer: DeliveryLayer, tokens: RouteTokens) {
  if (layer.simulation) return layer.simulation.color;
  if (layer.role === "candidate") return tokens.getPropertyValue("--route-candidate").trim();
  if (layer.role === "original") return tokens.getPropertyValue("--route-original").trim();
  const slots = ["--route-current", "--route-alt", "--route-third", "--route-fourth", "--route-fifth"];
  const number = Number(layer.vehicleId?.slice(-2));
  const index = Number.isFinite(number) ? Math.max(0, number - 1) % slots.length : 0;
  return tokens.getPropertyValue(slots[index]!).trim();
}
export type DrawnRoute = { layer: DeliveryLayer; lines: AmapPolylineLike[] };
export function drawRouteLayers(
  sdk: AmapSDK,
  map: AmapInstance,
  layers: DeliveryLayer[],
  tokens: RouteTokens,
  drawn: DrawnRoute[] = [],
): AmapOverlay[] {
  const out: AmapOverlay[] = [];
  const outline = tokens.getPropertyValue("--route-outline").trim();
  for (const layer of layers) {
    if (layer.role === "congestion") {
      out.push(new sdk.Polyline({
        map,
        path: layer.coordinates,
        strokeColor: tokens.getPropertyValue("--route-alert").trim(),
        strokeWeight: 7,
        strokeOpacity: 0.94,
        isOutline: true,
        outlineColor: outline,
        borderWeight: 2,
        lineCap: "round",
        showDir: true,
        dirColor: "#fff",
        zIndex: 110,
        bubble: true,
      }));
      continue;
    }
    const color = routeColor(layer, tokens);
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
      // A neutral casing keeps routes legible on streets and labels.
      lines.push(
        new sdk.Polyline({
          map,
          path: layer.coordinates,
          strokeColor: outline,
          strokeWeight: 9,
          strokeOpacity: 0.72,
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
        outlineColor: outline,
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
