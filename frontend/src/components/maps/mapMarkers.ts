import type { DeliveryMarker } from "../../services/maps/mapDataAdapter";
import { time } from "../../lib/format";
const vehicleIcon =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h11v12H3z M14 9h4l3 4v4h-7 M7 17v3 M18 17v3"/></svg>';

export function locationBeacon() {
  const beacon = document.createElement("span");
  beacon.className = "amap-location-beacon";
  beacon.setAttribute("aria-hidden", "true");
  beacon.innerHTML = `
    <span class="amap-beacon-prism">
      <i class="amap-beacon-facet front"></i>
      <i class="amap-beacon-facet side"></i>
      <i class="amap-beacon-facet top"></i>
    </span>`;
  return beacon;
}

export function markerContent(
  point: DeliveryMarker,
  selected: boolean,
  next: boolean,
  risk: boolean,
  changed: boolean,
) {
  const element = document.createElement("button");
  element.type = "button";
  if (point.kind === "congestion") {
    element.className = "amap-congestion-marker";
    element.setAttribute("aria-label", `上报拥堵 ${point.label}`);
    element.title = point.label;
    element.textContent = "!";
    return element;
  }
  element.className = [
    "amap-delivery-marker",
    point.kind !== "vehicle" && "amap-location-marker",
    point.simulation && "simulation-point",
    point.kind,
    selected && "selected",
    next && "next",
    risk && "risk",
    changed && "changed",
    point.status === "COMPLETED" && "completed",
  ]
    .filter(Boolean)
    .join(" ");
  element.setAttribute(
    "aria-label",
    point.simulation
      ? (point.kind === "warehouse" ? "模拟仓库 " : "模拟配送点 ") + point.label
      : point.kind === "stop"
      ? "选择配送点 " +
          (point.orderNo || point.nodeId || "") +
          " " +
          point.label
      : point.label,
  );
  element.setAttribute("aria-pressed", String(selected));
  if (point.simulation) element.title = element.getAttribute("aria-label")!;
  if (point.nodeId) element.dataset.node = point.nodeId;
  if (point.kind === "vehicle") {
    const badge = document.createElement("span");
    badge.className = "amap-marker-badge";
    badge.innerHTML = vehicleIcon;
    element.append(badge);
  } else {
    element.append(locationBeacon());
    if (point.kind === "stop" && point.sequence != null) {
      const sequence = document.createElement("span");
      sequence.className = "amap-stop-sequence";
      sequence.textContent = String(point.sequence).padStart(2, "0");
      element.append(sequence);
    }
  }
  const name = document.createElement("span");
  name.className = "amap-marker-name";
  name.textContent = point.label;
  element.append(name);
  if (risk) {
    const riskTag = document.createElement("span");
    riskTag.className = "amap-risk-tag";
    riskTag.textContent = "!";
    element.append(riskTag);
  }
  return element;
}
export function infoContent(point: DeliveryMarker, preview: boolean) {
  const box = document.createElement("div");
  box.className = "amap-delivery-info";
  const title = document.createElement("b");
  title.textContent = point.label;
  box.append(title);
  const text = document.createElement("p");
  text.textContent = point.kind === "congestion"
    ? ["司机上报", point.observedAt && time(point.observedAt), point.delayMinutes != null && `预计延误 ${point.delayMinutes} 分钟`].filter(Boolean).join(" · ")
    : point.orderNo
    ? `${point.orderNo} · 停靠 ${point.sequence} · ${preview ? "方案预览，未确认生效" : "当前配送安排"}`
    : point.observedAt
      ? "最新确认位置 · " + point.observedAt
      : point.kind === "warehouse"
        ? "模拟仓库 / 起点"
        : "模拟配送点 · " + (point.nodeId || "");
  box.append(text);
  return box;
}
