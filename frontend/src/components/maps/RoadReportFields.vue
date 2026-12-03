<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from "vue";
import type { Schema } from "../../api/types";
import type { LngLat } from "../../services/maps/amapSdk";
import type { MapModel } from "../../services/maps/mapDataAdapter";
import AmapMap from "./AmapMap.vue";

const props = defineProps<{ initial?: Schema["RoadReport"] | null; simulation?: boolean }>();
const report = defineModel<Schema["RoadReport"] | null>({ required: true });
const location = ref<Schema["RoadLocation"]>();
const roadName = ref(props.initial?.congestion.road_name || "");
const direction = ref(props.initial?.congestion.direction || "");
const start = ref<LngLat | undefined>(props.initial?.congestion.start);
const end = ref<LngLat | undefined>(props.initial?.congestion.end);
const picking = ref<"location" | "start" | "end">("location");
const retry = ref(0);
const locating = ref(false);
const message = ref("");
const now = ref(Date.now());
const clock = setInterval(() => {
  now.value = Date.now();
}, 1000);
const staleLocation = computed(
  () =>
    !!location.value &&
    now.value - Date.parse(location.value.captured_at) >= 300_000,
);
const sameEndpoints = computed(
  () =>
    !!start.value &&
    !!end.value &&
    start.value[0] === end.value[0] &&
    start.value[1] === end.value[1],
);
const missing = computed(() => [
  ...(!location.value
    ? ["车辆当前位置"]
    : staleLocation.value
      ? ["重新确认位置（已超过5分钟）"]
      : []),
  ...(!roadName.value.trim() ? ["道路名称"] : []),
  ...(!direction.value.trim() ? ["行驶方向"] : []),
  ...(!start.value ? ["拥堵起点"] : []),
  ...(!end.value ? ["拥堵终点"] : []),
  ...(sameEndpoints.value ? ["不同的拥堵起点和终点"] : []),
]);
let alive = true;
const labels = { location: "车辆当前位置", start: "拥堵起点", end: "拥堵终点" };

const model = computed<MapModel>(() => {
  const point: LngLat | undefined =
    location.value?.coordinate_system === "GCJ02"
      ? [location.value.longitude, location.value.latitude]
      : undefined;
  const markers: MapModel["markers"] = [];
  if (point)
    markers.push({
      id: "location",
      label: labels.location,
      coordinates: point,
      kind: "vehicle",
    });
  if (start.value)
    markers.push({
      id: "start",
      label: labels.start,
      coordinates: start.value,
      kind: "stop",
    });
  if (end.value)
    markers.push({
      id: "end",
      label: labels.end,
      coordinates: end.value,
      kind: "stop",
    });
  return {
    markers,
    layers:
      start.value && end.value
        ? [
            {
              role: "original",
              coordinates: [start.value, end.value],
              geometryKind: "SCHEMATIC",
            },
          ]
        : [],
    issues: [],
    source: "AMAP",
    version: "road-pick",
    observedAt: "",
    demo: false,
    center: start.value || point,
  };
});

function place(point: LngLat) {
  message.value = "";
  if (picking.value === "location") {
    location.value = {
      longitude: point[0],
      latitude: point[1],
      captured_at: new Date().toISOString(),
      source: "MAP_PIN",
      coordinate_system: "GCJ02",
      accuracy_m: null,
    };
    picking.value = "start";
  } else if (picking.value === "start") {
    start.value = point;
    picking.value = "end";
  } else end.value = point;
}

function locate() {
  if (!navigator.geolocation || !isSecureContext) {
    message.value = "当前环境无法获取 GPS，请在地图上选点。";
    return;
  }
  locating.value = true;
  message.value = "";
  navigator.geolocation.getCurrentPosition(
    ({ coords, timestamp }) => {
      if (!alive) return;
      locating.value = false;
      if (coords.accuracy > 250) {
        message.value = "本次定位精度不足，请重试或在地图上选点。";
        return;
      }
      location.value = {
        longitude: coords.longitude,
        latitude: coords.latitude,
        accuracy_m: coords.accuracy,
        captured_at: new Date(timestamp).toISOString(),
        source: "GPS",
        coordinate_system: "WGS84",
      };
      picking.value = "start";
    },
    () => {
      if (!alive) return;
      locating.value = false;
      message.value = "未取得 GPS 位置，请重试或在地图上选点。";
    },
    { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 },
  );
}

watch([location, roadName, direction, start, end, staleLocation], () => {
  report.value =
    !missing.value.length &&
    location.value &&
    start.value &&
    end.value &&
    roadName.value.trim() &&
    direction.value.trim()
      ? {
          location: location.value,
          congestion: {
            road_name: roadName.value.trim(),
            direction: direction.value.trim(),
            start: start.value,
            end: end.value,
          },
        }
      : null;
});
onUnmounted(() => {
  alive = false;
  clearInterval(clock);
});
</script>

<template>
  <fieldset class="road-fields">
    <legend>车辆位置与拥堵路段</legend>
    <p v-if="simulation">先选择模拟车辆位置，再沿行驶方向标注拥堵起点和终点。</p>
    <p v-else>
      先确认车辆所在点，再选择拥堵起终点。地图上的配送节点不是实时定位；电脑定位可能是电脑所在位置，请核对是否与车辆一致。
    </p>
    <p v-if="initial">
      原道路名称和拥堵范围已带入，请重新定位或选择车辆当前位置；不会自动刷新旧位置的采集时间。
    </p>
    <div class="form-row">
      <label
        >道路名称<input
          v-model="roadName"
          required
          maxlength="80"
          placeholder="例如：雄楚大道"
      /></label>
      <label
        >行驶方向<input
          v-model="direction"
          required
          maxlength="48"
          placeholder="例如：向东"
      /></label>
    </div>
    <div class="button-row">
      <button
        v-if="!simulation"
        type="button"
        class="secondary"
        :disabled="locating"
        @click="locate"
      >
        {{ locating ? "正在定位" : "获取当前位置" }}
      </button>
      <button
        v-for="(label, key) in labels"
        :key="key"
        type="button"
        class="secondary"
        :aria-pressed="picking === key"
        @click="picking = key"
      >
        {{ label }}
      </button>
    </div>
    <small
      >点击地图选择{{ labels[picking] }}。已选：{{
        location
          ? location.source === "GPS"
            ? "GPS 位置"
            : "车辆位置"
          : "位置待确认"
      }}
      · {{ start ? "已有起点" : "起点待选" }} ·
      {{ end ? "已有终点" : "终点待选" }}</small
    >
    <p v-if="message" role="status">{{ message }}</p>
    <p role="status" aria-label="现场信息完整性">
      {{
        missing.length
          ? "待补充：" + missing.join("、")
          : "现场信息已填齐，请核对车辆位置和拥堵范围后保存。"
      }}
    </p>
    <small v-if="location"
      >位置来源：{{
        location.source === "GPS"
          ? "GPS（WGS84，服务端转换）"
          : "地图选点（GCJ-02）"
      }}
      ·
      {{
        new Date(location.captured_at).toLocaleTimeString("zh-CN")
      }}。位置超过5分钟须重新确认；当前不持续跟踪车辆。</small
    >
    <div class="road-pick-map">
      <AmapMap
        :model="model"
        selected-order=""
        focus-order=""
        vehicle-id=""
        :plan-id="null"
        :candidate="false"
        :changed-orders="[]"
        :retry="retry"
        picking
        @pick="place"
        @retry="retry++"
      />
    </div>
  </fieldset>
</template>

<style scoped>
.road-fields {
  min-width: 0;
  margin-inline: 0;
  border: 1px solid var(--line);
  border-radius: 8px;
  padding: 12px;
}
.road-fields .form-row {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
.road-fields .button-row {
  flex-wrap: wrap;
  margin: 8px 0;
}
.road-fields [aria-pressed="true"] {
  box-shadow: inset 0 0 0 2px var(--forest);
}
.road-pick-map {
  position: relative;
  height: clamp(360px, 47dvh, 520px);
  margin-top: 8px;
}
@media (max-width: 680px) {
  .road-fields {
    padding-inline: 8px;
  }
  .road-pick-map {
    height: clamp(305px, 45dvh, 450px);
  }
}
</style>
