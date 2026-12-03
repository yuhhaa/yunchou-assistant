<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch, inject } from "vue";
import { MapPin, RefreshCw } from "lucide-vue-next";
import {
  loadAmap,
  demoCity,
  amapLoaderKey,
} from "../../services/maps/amapLoader";
import type {
  AmapSDK,
  AmapInstance,
  AmapOverlay,
  AmapInfoWindow,
  LngLat,
} from "../../services/maps/amapSdk";
import type {
  DeliveryLayer,
  MapModel,
  DeliveryMarker,
} from "../../services/maps/mapDataAdapter";
import MapToolbar from "./MapToolbar.vue";
import { markerContent, infoContent } from "./mapMarkers";
import { drawRouteLayers, type DrawnRoute } from "./routeLayers";
import { snapToRoads } from "../../services/maps/roadSnap";
import { mapThemes, savedTheme, saveTheme } from "./mapThemes";
import { createComets } from "./comets";
import { simulatedDepots, depotContent, depotRoutes } from "./depots";
import type { AmapPolylineLike } from "../../services/maps/amapSdk";
const props = defineProps<{
  model: MapModel;
  selectedOrder: string;
  focusOrder: string;
  vehicleId: string;
  planId: string | null;
  planVersion?: number | null;
  candidate: boolean;
  riskOrders?: string[];
  changedOrders: string[];
  nextOrder?: string;
  retry: number;
  picking?: boolean;
  dotsOnly?: boolean;
  incidentVehicleIds?: string[];
  incidentVehicleTypes?: Record<string, string>;
  simulatedScenery?: boolean;
}>();
const emit = defineEmits<{
  select: [string];
  "select-node": [{ nodeId: string; vehicleId?: string }];
  ready: [];
  failure: [string];
  retry: [];
  pick: [LngLat];
  "select-simulation": [string];
}>();
const host = ref<HTMLElement>(),
  snapped = ref(false),
  is3d = ref(false),
  ready = ref(false),
  error = ref("");
const sdkLoader = inject(amapLoaderKey, loadAmap);
let sdk: AmapSDK | undefined,
  map: AmapInstance | undefined,
  info: AmapInfoWindow | undefined;
let overlays: AmapOverlay[] = [],
  simulationOverlays: AmapOverlay[] = [],
  observer: ResizeObserver | undefined,
  intersection: IntersectionObserver | undefined;
let alive = true,
  generation = 0,
  fitted = "",
  completeTimer: ReturnType<typeof setTimeout> | undefined;
const immediate = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
let pressPosition: [number, number] | undefined;
function startPick(event: PointerEvent) {
  pressPosition =
    props.picking && event.isPrimary && event.button === 0
      ? [event.clientX, event.clientY]
      : undefined;
}
function pickFromMap(event: MouseEvent) {
  const start = pressPosition;
  pressPosition = undefined;
  if (
    !props.picking || !map?.containerToLngLat || !sdk || !host.value || !start ||
    Math.hypot(event.clientX - start[0], event.clientY - start[1]) > 6 ||
    (event.target instanceof Element && event.target.closest("button, a"))
  ) return;
  const bounds = host.value.getBoundingClientRect();
  const point = map.containerToLngLat(
    new sdk.Pixel(event.clientX - bounds.left, event.clientY - bounds.top),
  );
  if (point) emit("pick", [point.getLng(), point.getLat()]);
}
function fit() {
  if (!map) return;
  const visible = simulationOverlays.length ? simulationOverlays : overlays;
  const preview = props.model.layers.some((layer) => layer.simulation && layer.role === "candidate");
  const width = host.value?.clientWidth || 1000;
  const left = preview ? (width <= 640 ? Math.min(260, width * 0.6) : 370) : 55;
  if (visible.length)
    map.setFitView(
      visible,
      immediate(),
      (host.value?.offsetHeight || 400) < 250
        ? [35, 35, 35, 35]
        : [65, 55, 65, left],
      16,
    );
  else
    map.setZoomAndCenter(
      demoCity.zoom,
      props.model.center || demoCity.center,
      immediate(),
    );
}
function show(point: DeliveryMarker, focus: boolean) {
  if (!map || !sdk) return;
  info?.close();
  info = new sdk.InfoWindow({
    content: infoContent(point, props.candidate),
    offset: new sdk.Pixel(0, -28),
  });
  info.open(map, point.coordinates);
  if (focus) map.setZoomAndCenter(15, point.coordinates, immediate());
}
function update() {
  if (!map || !sdk) return;
  info?.close();
  overlays.forEach((o) => o.setMap(null));
  const drawn: DrawnRoute[] = [];
  overlays = drawRouteLayers(sdk, map, props.model.layers, drawn);
  simulationOverlays = drawn
    .filter(({ layer }) => layer.simulation)
    .flatMap(({ lines }) => lines);
  if (props.dotsOnly && props.simulatedScenery) {
    const warehouses = props.model.markers.filter((point) => point.kind === "warehouse");
    for (const d of simulatedDepots) {
      const [lng, lat] = d.coordinates;
      if (warehouses.some(({ coordinates }) =>
        Math.abs(coordinates[0] - lng) < 0.00001 &&
        Math.abs(coordinates[1] - lat) < 0.00001,
      )) continue;
      overlays.push(
        new sdk.Marker({
          map,
          position: d.coordinates,
          anchor: "bottom-center",
          bubble: true,
          offset: new sdk.Pixel(0, 0),
          zIndex: d.main ? 115 : 110,
          content: depotContent(d),
        }),
      );
    }
  }
  void snapRoutes(drawn, ++snapGeneration);
  for (const point of props.model.markers) {
    const orders = point.orderNos || [point.orderNo];
    const content = markerContent(
      point,
      point.simulation?.selected ?? orders.includes(props.selectedOrder),
      orders.includes(props.nextOrder),
      orders.some((n) => !!n && props.riskOrders?.includes(n)),
      orders.some((n) => !!n && props.changedOrders.includes(n)),
    );
    const marker = new sdk.Marker({
      map,
      position: point.coordinates,
      anchor: "bottom-center",
      bubble: false,
      content,
      zIndex:
        point.kind === "congestion"
          ? 145
          : point.simulation
          ? 155
          : point.orderNo === props.selectedOrder
          ? 150
          : point.kind === "vehicle"
            ? 140
            : 100,
    });
    const select = () => {
      if (props.picking) return emit("pick", point.coordinates);
      if (point.simulation) return emit("select-simulation", point.id);
      if (point.orderNo) emit("select", point.orderNo);
      else if (point.nodeId)
        emit("select-node", {
          nodeId: point.nodeId,
          vehicleId: point.vehicleId,
        });
      show(point, false);
    };
    if (point.simulation || point.kind === "congestion") {
      content.addEventListener("click", (event) => {
        event.stopPropagation();
        select();
      });
    } else marker.on("click", select);
    overlays.push(marker);
    if (simulationOverlays.length && point.simulation?.selected)
      simulationOverlays.push(marker);
  }
  const key = [
    props.vehicleId,
    props.planId,
    props.planVersion,
    props.model.source,
    props.model.version,
    props.model.fitKey,
    props.model.markers.length > 0,
    props.dotsOnly && props.model.layers.length > 0,
  ].join(":");
  if (key !== fitted) {
    fit();
    fitted = key;
  }
  const selected = props.model.markers.find((m) =>
    (m.orderNos || [m.orderNo]).includes(props.selectedOrder),
  );
  if (selected) show(selected, false);
}
const envStyle = import.meta.env.VITE_AMAP_MAP_STYLE?.trim();
const theme = ref(savedTheme());
const mapStyle = ref(envStyle || theme.value.style);
let movers: AmapPolylineLike[] = [];
let comets: ReturnType<typeof createComets> | undefined;
let snapGeneration = 0;
const canSnap = (layer: DeliveryLayer) =>
  layer.snapSchematicRoute &&
  layer.geometryKind === "SCHEMATIC" &&
  layer.coordinates.length > 1;

async function snapRoutes(drawn: DrawnRoute[], run: number) {
  movers.forEach((m) => {
    m.stopMove?.();
    m.setMap(null);
  });
  movers = [];
  comets?.stop();
  comets = undefined;
  snapped.value = false;
  if (!sdk || !map) return;
  const animate = !immediate();
  let allSnapped = drawn.some(({ layer }) => canSnap(layer));
  for (const { layer, lines } of drawn) {
    const schematic = canSnap(layer);
    const fleetRoad =
      props.dotsOnly &&
      !layer.simulation &&
      animate &&
      layer.role === "current" &&
      layer.geometryKind === "ROAD" &&
      layer.coordinates.length > 1;
    if (!schematic && !fleetRoad) continue;
    const road = schematic
      ? await snapToRoads(layer.coordinates)
      : layer.coordinates;
    if (!alive || run !== snapGeneration || !map) return;
    if (!road) {
      allSnapped = false;
      continue;
    }
    if (schematic) {
      for (const line of lines) {
        line.setPath?.(road);
        line.setOptions?.(
          layer.role === "original"
            ? { strokeStyle: "dashed", strokeDasharray: [6, 8] }
            : { strokeStyle: "solid", strokeDasharray: undefined },
        );
      }
    }
    if (layer.role !== "original" && animate) {
      const alert =
        !!layer.vehicleId && !!props.incidentVehicleIds?.includes(layer.vehicleId);
      const breakdown =
        alert && layer.vehicleId
          ? props.incidentVehicleTypes?.[layer.vehicleId] === "VEHICLE_BREAKDOWN"
          : false;
      const color = breakdown ? "#f59e0b" : alert ? "#ff4d4f" : "#22c55e";
      if (props.dotsOnly) {
        (comets ||= createComets(sdk!, map!)).add(
          road,
          color,
          alert,
          fleetRoad ? 1 : 4,
        );
        comets.setLite(is3d.value);
        continue;
      }
      const fleets = 2;
      const loop = [...road, ...road.slice().reverse().slice(1)];
      for (let n = 0; n < fleets; n++) {
        const start = Math.floor((loop.length * n) / fleets);
        const path = [...loop.slice(start), ...loop.slice(1, start + 1)];
        const car = new sdk.Marker({
          map,
          position: path[0],
          anchor: "center",
          zIndex: 130,
          content: `<span class="amap-truck${alert ? " alert" : ""}${breakdown ? " breakdown" : ""}" style="--c:${color}"></span>`,
        }) as AmapPolylineLike;
        car.moveAlong?.(path, {
          duration: Math.max(16000, path.length * 90),
          autoRotation: false,
          circlable: true,
        });
        movers.push(car);
      }
    }
  }
  if (props.dotsOnly && props.simulatedScenery && animate && sdk && map) {
    const jobs = depotRoutes.map(async (r) => {
      const d = simulatedDepots.find((x) => x.id === r.depot);
      if (!d) return;
      const road = await snapToRoads([d.coordinates, ...r.stops, d.coordinates]);
      if (!alive || run !== snapGeneration || !map) return;
      if (!road) return console.warn("[仓库车流] 道路规划失败:", r.depot);
      (comets ||= createComets(sdk!, map!)).add(road, d.main ? "#f5c451" : "#22c55e", false, 2);
      comets.setLite(is3d.value);
    });
    await Promise.all(jobs);
  }
  if (alive && run === snapGeneration) snapped.value = allSnapped;
}
let buildings:
  { setMap?(m: unknown): void; show?(): void; hide?(): void } | undefined;
function ensureBuildings() {
  if (buildings || !sdk?.Buildings || !map) return;
  buildings = new sdk.Buildings({
    zooms: [16, 20],
    zIndex: 10,
    heightFactor: 1.6,
    opacity: 0.92,
    wallColor: theme.value.wall,
    roofColor: theme.value.roof,
  });
  map.add?.(buildings);
  if (!is3d.value) buildings.hide?.();
}
// Prewarm the 3D building layer while idle so the first 2D→3D switch does not stall.
function prewarm3d() {
  const idle =
    (window as unknown as { requestIdleCallback?(cb: () => void, o?: object): void })
      .requestIdleCallback || ((cb: () => void) => setTimeout(cb, 1200));
  idle(() => ensureBuildings(), { timeout: 3000 });
}
function setTheme(id: string) {
  const next = mapThemes.find((t) => t.id === id);
  if (!next || !map) return;
  theme.value = next;
  mapStyle.value = next.style;
  saveTheme(id);
  map.setMapStyle?.(next.style);
  (
    map as unknown as { setOptions?(o: Record<string, unknown>): void }
  ).setOptions?.({ skyColor: next.swatch });
  if (buildings) {
    buildings.setMap?.(null);
    buildings = undefined;
    if (is3d.value) ensureBuildings();
  }
}
let transitionTimer: ReturnType<typeof setTimeout> | undefined;
function toggle3d() {
  if (!map) return;
  is3d.value = !is3d.value;
  const quick = immediate();
  clearTimeout(transitionTimer);
  if (is3d.value) {
    ensureBuildings();
    // Tilt first at current zoom, then zoom in: fewer tiles/buildings requested at once.
    map.setPitch?.(60, quick, 700);
    map.setRotation?.(-20, quick, 700);
    const zoomIn = (map.getZoom?.() ?? 17) < 16.8;
    transitionTimer = setTimeout(
      () => {
        if (zoomIn) map?.setZoom?.(17, quick, 600);
        buildings?.show?.();
      },
      quick ? 0 : 720,
    );
  } else {
    buildings?.hide?.();
    map.setPitch?.(0, quick, 600);
    map.setRotation?.(0, quick, 600);
    transitionTimer = setTimeout(
      () => {
        fit();
      },
      quick ? 0 : 620,
    );
  }
}
async function init() {
  const run = ++generation;
  error.value = "";
  ready.value = false;
  try {
    const loaded = await sdkLoader();
    if (!alive || run !== generation || !host.value) return;
    sdk = loaded;
    map = new sdk.Map(host.value, {
      viewMode: "3D",
      resizeEnable: true,
      zoom: demoCity.zoom,
      center: props.model.center || demoCity.center,
      mapStyle: mapStyle.value,
      pitch: 0,
      dragEnable: true,
      zoomEnable: true,
      rotateEnable: true,
      pitchEnable: true,
      showBuildingBlock: false,
      features: ["bg", "road", "building", "point"],
      buildingAnimation: true,
      skyColor: theme.value.swatch,
    });
    map.addControl(
      new sdk.Scale({ position: "LB", offset: new sdk.Pixel(12, 48) }),
    );
    map.on("click", (event) => {
      const point = event.lnglat;
      if (props.picking && !map?.containerToLngLat && point)
        emit("pick", [point.getLng(), point.getLat()]);
    });
    map.on("complete", () => {
      if (!alive || run !== generation) return;
      prewarm3d();
      for (const name of ["dragstart", "movestart", "zoomstart"])
        map?.on(name, () => comets?.setBusy(true));
      for (const name of ["dragend", "moveend", "zoomend"])
        map?.on(name, () => comets?.setBusy(false));
      clearTimeout(completeTimer);
      ready.value = true;
      error.value = "";
      emit("ready");
    });
    map.on("error", () => {
      ready.value = false;
      error.value = "地图瓦片或服务加载失败，请检查网络和地图鉴权。";
      emit("failure", error.value);
    });
    completeTimer = setTimeout(() => {
      if (!ready.value && alive) {
        error.value = "地图内容加载超时，任务列表仍可使用。";
        emit("failure", error.value);
      }
    }, 18000);
    update();
    observer = new ResizeObserver(() => {
      if (host.value?.offsetWidth && host.value?.offsetHeight) map?.resize?.();
    });
    observer.observe(host.value);
    intersection = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) map?.resize?.();
    });
    intersection.observe(host.value);
  } catch (e) {
    if (alive && run === generation) {
      error.value = e instanceof Error ? e.message : "地图加载失败";
      emit("failure", error.value);
    }
  }
}
function cleanup() {
  clearTimeout(transitionTimer);
  is3d.value = false;
  snapGeneration++;
  buildings = undefined;
  clearTimeout(completeTimer);
  movers.forEach((m) => {
    m.stopMove?.();
    m.setMap(null);
  });
  movers = [];
  comets?.stop();
  comets = undefined;
  observer?.disconnect();
  intersection?.disconnect();
  info?.close();
  overlays.forEach((o) => o.setMap(null));
  overlays = [];
  simulationOverlays = [];
  map?.destroy();
  map = undefined;
  fitted = "";
}
watch(
  () => [
    props.model,
    props.selectedOrder,
    props.riskOrders,
    props.incidentVehicleIds,
    props.incidentVehicleTypes,
    props.dotsOnly,
    props.simulatedScenery,
    props.changedOrders,
    props.nextOrder,
  ],
  update,
  { deep: true },
);
watch(
  () => [props.selectedOrder, props.focusOrder],
  () => {
    const point = props.model.markers.find((m) =>
      (m.orderNos || [m.orderNo]).includes(
        props.focusOrder || props.selectedOrder,
      ),
    );
    if (point) show(point, true);
  },
);
watch(
  () => props.retry,
  () => {
    cleanup();
    void init();
  },
);
onMounted(init);
onUnmounted(() => {
  alive = false;
  generation++;
  cleanup();
});
defineExpose({ fit });
</script>
<template>
  <div
    :class="[
      'amap-workspace amap-neo',
      { 'is-3d': is3d, 'is-light': !theme.dark, 'is-picking': picking },
    ]"
    :data-sdk-ready="ready"
    :data-business-points="model.markers.length"
    :data-route-layers="model.layers.length"
  >
    <div
      ref="host"
      class="amap-host"
      aria-label="高德标准浅色城市地图"
      @pointerdown.capture="startPick"
      @pointercancel.capture="pressPosition = undefined"
      @click.capture="pickFromMap"
    />
    <div v-if="!ready && !error" class="amap-loading" role="status">
      <RefreshCw :size="18" /><b>正在加载高德地图</b
      ><span>任务与异常处理仍可使用</span>
    </div>
    <div v-if="error" class="amap-load-error" role="status">
      <MapPin :size="24" /><b>{{
        error.includes("鉴权未配置") ? "地图鉴权未配置" : "地图暂时无法加载"
      }}</b>
      <p>{{ error }}</p>
      <button class="secondary" @click="emit('retry')">重新加载地图</button>
    </div>
    <div
      v-if="ready && !model.markers.length"
      class="amap-data-notice"
      role="status"
    >
      <b>真实地图已接入，配送地理数据待后端提供。</b
      ><span>{{ demoCity.name }} · 演示城市视野，不代表车队所在地</span
      ><span>真实地理数据尚未接入 · 不绘制虚构车辆、配送点或路线</span>
    </div>
    <div
      v-if="ready && !model.demo && dotsOnly && model.layers.length"
      class="amap-data-notice"
    >
      <b>车队路线动画</b
      ><span
        >沿已记录路线的示意动画，不代表车辆实时位置 · 实际位置以后端业务数据为准</span
      >
    </div>
    <div v-if="ready && model.demo" class="amap-data-notice">
      <b
        >武汉模拟配送 ·
        {{ model.local ? "本地响应样例" : "后端 SIMULATION" }}</b
      ><span>{{
        snapped
          ? "模拟配送路线已按高德路网贴合，仅供展示 · 非车辆实时GPS"
          : "模拟连线，不代表实际行驶道路 · 非车辆实时GPS"
      }}</span
      ><span>{{ model.version }}</span>
    </div>
    <MapToolbar
      :ready="ready"
      :is3d="is3d"
      :theme="theme.id"
      @theme="setTheme"
      @toggle3d="toggle3d"
      @zoom-in="map?.zoomIn()"
      @zoom-out="map?.zoomOut()"
      @fit="fit"
    />
  </div>
</template>
