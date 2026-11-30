<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { CircleX, MapPin, Warehouse, X } from "lucide-vue-next";
import type { LngLat } from "../../services/maps/amapSdk";
import {
  validCoordinate,
  type DeliveryLayer,
  type DeliveryMarker,
} from "../../services/maps/mapDataAdapter";
import {
  loadSimulation,
  maxSimulationStops,
  planSimulation,
  saveSimulation,
  type SimulationDispatchData,
  type SimulationPoint,
  type SimulationRoute,
} from "../../services/maps/simulatedDispatch";

const open = defineModel<boolean>("open", { required: true });
const data = ref(loadSimulation());
const warehouseId = ref("");
const stopIds = ref<string[]>([]);
const placeKind = ref<SimulationPoint["kind"]>();
const placeName = ref("");
const routes = ref<SimulationRoute[]>([]);
const selectedRoute = ref(0);
const busy = ref(false);
const error = ref("");
const routeRevision = ref(0);
const colors = ["#008bd8", "#b040d6", "#ea7411"];
const confirmedColor = "#009682";
let request: AbortController | undefined;

const points = computed(
  () => new Map(data.value.points.map((point) => [point.id, point])),
);
const warehouse = computed(() => points.value.get(warehouseId.value));
const stops = computed(() => stopIds.value.map((id) => points.value.get(id)!));
const confirmedLabel = computed(() => {
  const saved = data.value.confirmed;
  if (!saved) return "";
  return [saved.warehouseId, ...saved.stopIds]
    .map((id) => points.value.get(id)?.name)
    .join(" → ");
});

const mapMarkers = computed<DeliveryMarker[]>(() =>
  data.value.points.map((point) => {
    const ids = open.value
      ? stopIds.value
      : (data.value.confirmed?.stopIds ?? []);
    const index = ids.indexOf(point.id);
    return {
      ...point,
      label: point.name,
      sequence: index < 0 ? undefined : index + 1,
      simulation: {
        selected:
          point.id ===
            (open.value
              ? warehouseId.value
              : data.value.confirmed?.warehouseId) || index >= 0,
      },
    };
  }),
);
const mapLayers = computed<DeliveryLayer[]>(() => {
  const saved = data.value.confirmed;
  if (open.value && routes.value.length)
    return routes.value.map((route, index) => ({
      role: "candidate",
      geometryKind: "ROAD",
      coordinates: route.coordinates,
      simulation: {
        color: colors[index]!,
        emphasized: selectedRoute.value === index,
      },
    }));
  return saved
    ? [
        {
          role: "current",
          geometryKind: "ROAD",
          coordinates: saved.route.coordinates,
          simulation: { color: confirmedColor, emphasized: true },
        },
      ]
    : [];
});

function persist(next: SimulationDispatchData) {
  try {
    saveSimulation(next);
    data.value = next;
    return true;
  } catch {
    error.value = "浏览器无法保存模拟配送，请检查存储权限或可用空间后重试。";
    return false;
  }
}
function clearPreview() {
  request?.abort();
  request = undefined;
  busy.value = false;
  routes.value = [];
  selectedRoute.value = 0;
}
function place(kind: SimulationPoint["kind"]) {
  placeKind.value = placeKind.value === kind ? undefined : kind;
  error.value = "";
}
function pick(coordinates: LngLat) {
  if (!open.value || !placeKind.value || !validCoordinate(coordinates)) return;
  const kind = placeKind.value;
  const sameLocation = data.value.points.some((point) =>
    point.coordinates.every(
      (value, index) => Math.abs(value - coordinates[index]!) < 0.000001,
    ),
  );
  if (sameLocation) {
    error.value = "该位置已有模拟点，请选择其他位置。";
    return;
  }
  const prefix = kind === "warehouse" ? "仓库" : "配送点";
  let number =
    data.value.points.filter((point) => point.kind === kind).length + 1;
  const names = new Set(data.value.points.map((point) => point.name));
  while (names.has(`${prefix} ${number}`)) number++;
  const name = placeName.value.trim() || `${prefix} ${number}`;
  const id = crypto.randomUUID();
  error.value = "";
  if (
    persist({
      ...data.value,
      points: [...data.value.points, { id, kind, name, coordinates }],
    })
  ) {
    placeKind.value = undefined;
    placeName.value = "";
  }
}
function select(pointId: string) {
  const point = points.value.get(pointId);
  if (!point) return;
  open.value = true;
  placeKind.value = undefined;
  error.value = "";
  if (point.kind === "warehouse") {
    warehouseId.value = warehouseId.value === pointId ? "" : pointId;
  } else if (stopIds.value.includes(pointId)) {
    stopIds.value = stopIds.value.filter((id) => id !== pointId);
  } else if (stopIds.value.length < maxSimulationStops) {
    stopIds.value = [...stopIds.value, pointId];
  } else {
    error.value = `一条路线最多选择 ${maxSimulationStops} 个配送点。`;
    return;
  }
  clearPreview();
}
async function plan() {
  if (!warehouse.value || !stops.value.length || busy.value) return;
  clearPreview();
  placeKind.value = undefined;
  const coordinates = [
    warehouse.value.coordinates,
    ...stops.value.map((point) => point.coordinates),
  ];
  const controller = new AbortController();
  request = controller;
  busy.value = true;
  error.value = "";
  try {
    const candidates = await planSimulation(coordinates, controller.signal);
    if (request !== controller) return;
    routes.value = candidates;
    routeRevision.value++;
  } catch (cause) {
    if (request === controller)
      error.value =
        cause instanceof Error ? cause.message : "道路规划失败，请重试。";
  } finally {
    if (request === controller) {
      request = undefined;
      busy.value = false;
    }
  }
}
function confirm() {
  const route = routes.value[selectedRoute.value];
  if (!warehouse.value || !stops.value.length || !route) return;
  if (
    persist({
      ...data.value,
      confirmed: {
        warehouseId: warehouseId.value,
        stopIds: [...stopIds.value],
        route,
      },
    })
  ) {
    open.value = false;
  }
}
function clearConfirmed() {
  error.value = "";
  persist({ ...data.value, confirmed: null });
}
function remove(point: SimulationPoint) {
  const saved = data.value.confirmed;
  if (point.id === saved?.warehouseId || saved?.stopIds.includes(point.id))
    return;
  if (
    !persist({
      ...data.value,
      points: data.value.points.filter(({ id }) => id !== point.id),
    })
  )
    return;
  if (warehouseId.value === point.id) warehouseId.value = "";
  stopIds.value = stopIds.value.filter((id) => id !== point.id);
  clearPreview();
}
function inUse(point: SimulationPoint) {
  const saved = data.value.confirmed;
  return (
    !!saved &&
    (saved.warehouseId === point.id || saved.stopIds.includes(point.id))
  );
}
function metrics(route: SimulationRoute) {
  const duration = Math.round(route.durationSeconds);
  return `${Math.floor(duration / 60)} 分 ${duration % 60} 秒 · ${(route.distanceM / 1000).toFixed(1)} 公里`;
}
watch(open, (visible) => {
  if (visible) return;
  placeKind.value = undefined;
  warehouseId.value = "";
  stopIds.value = [];
  error.value = "";
  if (routes.value.length) routeRevision.value++;
  clearPreview();
});
onBeforeUnmount(clearPreview);
</script>

<template>
  <slot
    :markers="mapMarkers"
    :layers="mapLayers"
    :fit-key="routeRevision"
    :picking="open && !!placeKind"
    :pick="pick"
    :select="select"
  />
  <aside
    v-if="open"
    class="simulation-panel panel"
    role="region"
    aria-label="自定义模拟配送"
  >
    <header>
      <h2>自定义模拟配送</h2>
      <button
        type="button"
        class="icon-button"
        aria-label="关闭模拟配送面板"
        @click="open = false"
      >
        <X :size="17" />
      </button>
    </header>
    <div class="simulation-actions">
      <button
        type="button"
        class="secondary"
        :aria-pressed="placeKind === 'warehouse'"
        @click="place('warehouse')"
      >
        <Warehouse :size="15" /> 添加仓库
      </button>
      <button
        type="button"
        class="secondary"
        :aria-pressed="placeKind === 'stop'"
        @click="place('stop')"
      >
        <MapPin :size="15" /> 添加配送点
      </button>
    </div>
    <div v-if="placeKind" class="simulation-picker">
      <label
        >点位名称<input
          v-model="placeName"
          maxlength="28"
          placeholder="留空自动命名"
      /></label>
      <p role="status">
        点击地图放置{{ placeKind === "warehouse" ? "仓库" : "配送点" }}。
      </p>
    </div>
    <template v-else>
      <p>点击自定义标识选择仓库和配送点。配送点按点击顺序送达。</p>
      <dl class="simulation-selection">
        <dt>出发仓</dt>
        <dd>{{ warehouse?.name || "请选择仓库" }}</dd>
        <dt>配送顺序</dt>
        <dd>
          {{ stops.map((point) => point.name).join(" → ") || "请选择配送点" }}
        </dd>
      </dl>
    </template>
    <details v-if="data.points.length" class="simulation-points">
      <summary>管理模拟点位（{{ data.points.length }}）</summary>
      <ul>
        <li v-for="point in data.points" :key="point.id">
          <button type="button" class="text-link" @click="select(point.id)">
            {{ point.name }}
          </button>
          <button
            type="button"
            class="icon-button"
            :disabled="inUse(point)"
            :aria-label="'移除 ' + point.name"
            @click="remove(point)"
          >
            <CircleX :size="15" />
          </button>
        </li>
      </ul>
    </details>
    <p v-if="error" class="simulation-error" role="alert">{{ error }}</p>
    <button
      type="button"
      class="primary"
      :disabled="!warehouse || !stops.length || busy || !!placeKind"
      @click="plan"
    >
      {{ busy ? "正在规划路线…" : "规划路线" }}
    </button>
    <div v-if="routes.length" class="simulation-candidates">
      <p v-if="routes.length < 3" role="status">
        当前有 {{ routes.length }} 条不同的可用道路路线。
      </p>
      <button
        v-for="(route, index) in routes"
        :key="index"
        type="button"
        class="secondary simulation-candidate"
        :aria-pressed="selectedRoute === index"
        :style="{ '--route-color': colors[index] }"
        @click="selectedRoute = index"
      >
        <span class="simulation-route-label">
          <i aria-hidden="true" />
          路线 {{ index + 1 }}{{ index === 0 ? " · 耗时最短" : "" }}
        </span>
        <small>{{ metrics(route) }}</small>
      </button>
      <button type="button" class="primary" @click="confirm">
        {{ data.confirmed ? "确认替换模拟路线" : "确认发起模拟配送" }}
      </button>
    </div>
    <button
      v-if="data.confirmed"
      type="button"
      class="text-link"
      @click="clearConfirmed"
    >
      结束当前模拟路线展示
    </button>
    <small class="simulation-note">点位和确认路线保存在当前浏览器。</small>
  </aside>
  <div
    v-else-if="data.confirmed"
    class="simulation-route-summary"
    role="status"
  >
    <strong>已确认模拟配送</strong>
    <span>{{ confirmedLabel }}</span>
    <small>{{ metrics(data.confirmed.route) }}</small>
  </div>
</template>

<style scoped>
.simulation-panel,
.simulation-route-summary {
  position: absolute;
  z-index: 4;
  left: 24px;
  width: min(330px, calc(100% - 102px));
  color: var(--ink);
  background: var(--surface, var(--paper));
  border: 1px solid var(--line);
  border-radius: 14px;
  box-shadow: 0 12px 36px #142c2533;
}
.simulation-panel {
  top: 66px;
  max-height: calc(100% - 155px);
  display: grid;
  gap: 11px;
  overflow: auto;
  padding: 14px;
}
.simulation-panel header,
.simulation-points li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.simulation-panel h2 {
  font-size: 17px;
  margin: 0;
}
.simulation-panel p,
.simulation-note {
  margin: 0;
  font-size: 12px;
  color: var(--muted);
}
.simulation-panel .simulation-error {
  color: var(--danger);
}
.simulation-actions {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}
.simulation-actions button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.simulation-actions [aria-pressed="true"],
.simulation-candidate[aria-pressed="true"] {
  outline: 2px solid var(--forest);
  outline-offset: -2px;
}
.simulation-picker,
.simulation-picker label,
.simulation-candidates {
  display: grid;
  gap: 7px;
}
.simulation-picker label {
  font-size: 12px;
}
.simulation-picker input {
  min-width: 0;
  width: 100%;
}
.simulation-selection {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 5px 10px;
  margin: 0;
  font-size: 12px;
}
.simulation-selection dd {
  margin: 0;
  overflow-wrap: anywhere;
}
.simulation-points {
  font-size: 12px;
}
.simulation-points ul {
  list-style: none;
  padding: 0;
  margin: 6px 0 0;
  max-height: 120px;
  overflow: auto;
}
.simulation-points li button:first-child {
  overflow-wrap: anywhere;
}
.simulation-candidate {
  display: flex;
  justify-content: space-between;
  gap: 7px;
  flex-wrap: wrap;
  text-align: start;
}
.simulation-route-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.simulation-route-label i {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: var(--route-color);
}
.simulation-route-summary {
  bottom: 78px;
  display: grid;
  gap: 3px;
  padding: 9px 12px;
  font-size: 12px;
  overflow-wrap: anywhere;
}
.simulation-route-summary small {
  color: var(--muted);
}
@media (max-width: 640px) {
  .simulation-panel,
  .simulation-route-summary {
    left: 10px;
    width: min(245px, 58%);
  }
}
</style>
