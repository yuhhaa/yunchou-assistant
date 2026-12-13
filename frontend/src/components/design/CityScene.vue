<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, watch } from "vue";
import {
  AlertTriangle, Aperture, ArrowUpRight, CarFront, Crosshair,
  Cloud, CloudFog, CloudRain, Layers3, Maximize, Minimize, Moon, Pause, Play, RotateCcw, Sun,
} from "lucide-vue-next";
import { chapterAt, chapters, duration, sampleDelivery, type CameraMode } from "../../services/city/route";
import type { CameraInput, Focus, RouteView } from "../../services/city/renderer";
import { defaultWeather, environmentTime, preferredQuality, weatherNames, type CityWeather } from "../../services/city/weather";
import CityWeatherPanel from "./CityWeatherPanel.vue";

defineProps<{
  business?: {
    event: string;
    example: boolean;
    affected: number;
    delay?: string;
    distance?: string;
    changes?: number;
    constraints?: boolean;
  };
}>();
const poster = "/images/city-drive-fallback.jpg";
const modes = [
  { key: "cab", title: "驾驶视角", icon: CarFront },
  { key: "chase", title: "车辆跟随", icon: Aperture },
  { key: "overview", title: "城市俯视", icon: Layers3 },
] as const;
const focusPoints = [
  { key: "vehicle", title: "配送车辆" }, { key: "depot", title: "配送中心" },
  { key: "work", title: "施工路段" }, { key: "station", title: "配送终点" },
] as const;
const root = ref<HTMLElement>();
const viewport = ref<HTMLElement>();
const clock = ref(0);
const speed = ref(1);
const playing = ref(false);
const preferredMode = ref<CameraMode>();
const routeView = ref<RouteView>("both");
const ready = ref(false);
const fallback = ref(false);
const motionReduced = ref(false);
const fullscreen = ref(false);
const insetFullscreen = ref(false);
const interacting = ref(false);
const weather = ref<CityWeather>({ ...defaultWeather, quality: preferredQuality(innerWidth, navigator.hardwareConcurrency || 4) });
const weatherOpen = ref(false);
const weatherTrigger = ref<HTMLButtonElement>();
const controlsIdle = ref(false);
const brightBackdrop = computed(() => weather.value.hour >= 7 && weather.value.hour <= 17.5 && weather.value.weather !== "rain");
const weatherGlyph = computed(() => {
  if (weather.value.weather === "rain") return CloudRain;
  if (weather.value.weather === "mist") return CloudFog;
  if (weather.value.weather === "cloud") return Cloud;
  return weather.value.hour < 6 || weather.value.hour >= 20 ? Moon : Sun;
});
const currentIndex = computed(() => Math.max(0, chapterAt(clock.value)));
const current = computed(() => chapters[currentIndex.value]!);
const mode = computed(() => preferredMode.value ?? current.value.camera);
const camera = reactive<CameraInput>({
  yaw: .15, pitch: .83, distance: 159, panX: 0, panZ: 0, look: 0, focus: "work",
});
const metres = computed(() => sampleDelivery(clock.value).metres.toFixed(2));
const formatTime = (value: number) => `0:${String(Math.floor(value)).padStart(2, "0")}`;

let seconds = 0;
let raf = 0;
let last = 0;
let updateAt = 0;
let settleUntil = 0;
let visible = false;
let disposed = false;
let overflow = "";
let idleTimer: ReturnType<typeof setTimeout> | undefined;
let renderer: ReturnType<typeof import("../../services/city/renderer").createDeliveryRenderer> | undefined;
let resizeObserver: ResizeObserver | undefined;
let screenObserver: IntersectionObserver | undefined;
let motion: MediaQueryList | undefined;
const events = new AbortController();

function canRender() {
  return renderer && visible && !document.hidden;
}
function schedule(settle = 0) {
  settleUntil = Math.max(settleUntil, performance.now() + settle);
  if (canRender() && !raf) raf = requestAnimationFrame(frame);
}
function frame(now: number) {
  raf = 0;
  if (!canRender()) { last = 0; return; }
  const elapsed = last ? Math.min(.25, (now - last) / 1000) : 1 / 60;
  last = now;
  if (playing.value) {
    seconds = Math.min(duration, seconds + elapsed * speed.value);
    if (seconds >= duration) playing.value = false;
  }
  if (now >= updateAt || !playing.value || chapterAt(seconds) !== currentIndex.value) {
    clock.value = seconds;
    updateAt = now + 90;
  }
  const stats = renderer?.draw({
    time: seconds, dt: Math.min(.09, elapsed), mode: mode.value, camera, routes: routeView.value, reduce: motionReduced.value,
    opening: !preferredMode.value, weather: weather.value,
  });
  if (stats && (!ready.value || now + 89 >= updateAt) && root.value) {
    root.value.dataset.drawCalls = String(stats.calls);
    root.value.dataset.triangles = String(stats.triangles);
  }
  ready.value = true;
  const raining = weather.value.weather === "rain" && weather.value.rain > 0;
  if (playing.value || (!motionReduced.value && raining) || now < settleUntil) schedule();
  else last = 0;
}
function touchControls() {
  controlsIdle.value = false;
  clearTimeout(idleTimer);
  if (playing.value && !weatherOpen.value && !motionReduced.value)
    idleTimer = setTimeout(() => { controlsIdle.value = true; }, 3800);
}
function closeWeather() {
  weatherOpen.value = false;
  weatherTrigger.value?.focus();
  touchControls();
}
function syncVisibility() {
  if (!canRender()) { cancelAnimationFrame(raf); raf = 0; last = 0; }
  else schedule(120);
}
function seek(value: number) {
  seconds = Math.min(duration, Math.max(0, value));
  clock.value = seconds;
  schedule(motionReduced.value ? 0 : 520);
}
function jump(index: number) {
  preferredMode.value = undefined;
  const selected = chapters[index]!;
  camera.focus = index === 0 ? "depot" : "work";
  seek(selected.cue);
}
function replay() {
  preferredMode.value = undefined;
  routeView.value = "both";
  seek(0);
  playing.value = !motionReduced.value;
  schedule();
}
function toggle() {
  if (seconds === duration) { seek(0); preferredMode.value = undefined; }
  playing.value = !playing.value;
  schedule();
}
function chooseMode(value: CameraMode) {
  preferredMode.value = value;
  schedule(motionReduced.value ? 0 : 1550);
}
function selectFocus(value: Focus) {
  camera.focus = value;
  camera.panX = 0;
  camera.panZ = 0;
  schedule(motionReduced.value ? 0 : 650);
}
function updateMotion() {
  motionReduced.value = !!motion?.matches;
  if (motionReduced.value) playing.value = false;
  schedule();
}

type Pointer = { x: number; y: number; startX: number; startY: number };
const points = new Map<number, Pointer>();
function down(event: PointerEvent) {
  if (mode.value !== "overview" || fallback.value) return;
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  points.set(event.pointerId, { x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY });
  interacting.value = true;
}
function adjustPan(dx: number, dy: number) {
  const heading = camera.yaw;
  const scale = camera.distance / 340;
  camera.panX = Math.max(-115, Math.min(115, camera.panX - (dx * Math.cos(heading) - dy * Math.sin(heading)) * scale));
  camera.panZ = Math.max(-170, Math.min(170, camera.panZ - (-dx * Math.sin(heading) - dy * Math.cos(heading)) * scale));
}
function zoom(factor: number) {
  camera.distance = Math.max(52, Math.min(245, camera.distance * factor));
  schedule(motionReduced.value ? 0 : 320);
}
function move(event: PointerEvent) {
  const target = event.currentTarget as HTMLElement;
  const currentPoint = points.get(event.pointerId);
  if (mode.value !== "overview") {
    if (!motionReduced.value && event.pointerType === "mouse") {
      const bounds = target.getBoundingClientRect();
      camera.look = Math.max(-1, Math.min(1, (event.clientX - bounds.left) / bounds.width * 2 - 1));
      schedule(280);
    }
    return;
  }
  if (!currentPoint) return;
  const other = [...points.entries()].find(([id]) => id !== event.pointerId)?.[1];
  const dx = event.clientX - currentPoint.x, dy = event.clientY - currentPoint.y;
  if (other) {
    const before = Math.hypot(currentPoint.x - other.x, currentPoint.y - other.y);
    const after = Math.hypot(event.clientX - other.x, event.clientY - other.y);
    if (before > 12 && after > 12) zoom(before / after);
    adjustPan(dx / 2, dy / 2);
  } else if (event.shiftKey || event.buttons === 2 || event.buttons === 4) adjustPan(dx, dy);
  else {
    camera.yaw -= dx * .007;
    camera.pitch = Math.max(.38, Math.min(1.24, camera.pitch + dy * .006));
  }
  points.set(event.pointerId, { ...currentPoint, x: event.clientX, y: event.clientY });
  schedule(motionReduced.value ? 0 : 300);
}
function up(event: PointerEvent) {
  const point = points.get(event.pointerId);
  if (point && points.size === 1 && event.type === "pointerup" &&
    Math.hypot(event.clientX - point.startX, event.clientY - point.startY) < 4) {
    const selected = renderer?.pick(event.clientX, event.clientY);
    if (selected) selectFocus(selected);
  }
  points.delete(event.pointerId);
  interacting.value = points.size > 0;
}
function wheel(event: WheelEvent) {
  if (mode.value !== "overview" || !ready.value) return;
  event.preventDefault();
  zoom(Math.exp(Math.sign(event.deltaY) * .12));
}
function keys(event: KeyboardEvent) {
  if (mode.value !== "overview") return;
  const directions: Record<string, readonly [number, number]> = {
    ArrowLeft: [-30, 0], ArrowRight: [30, 0], ArrowUp: [0, -30], ArrowDown: [0, 30],
  };
  const direction = directions[event.key];
  if (direction) adjustPan(...direction);
  else if (event.key === "+" || event.key === "=") zoom(.87);
  else if (event.key === "-") zoom(1.15);
  else return;
  event.preventDefault();
  schedule(motionReduced.value ? 0 : 300);
}
function resetLook() { camera.look = 0; schedule(250); }

function updateFullscreen() {
  fullscreen.value = document.fullscreenElement === root.value;
  schedule(350);
}
function exitInset() {
  if (!insetFullscreen.value) return;
  insetFullscreen.value = false;
  fullscreen.value = false;
  document.documentElement.style.overflow = overflow;
}
async function toggleFullscreen() {
  if (insetFullscreen.value) { exitInset(); return; }
  if (document.fullscreenElement === root.value) { await document.exitFullscreen(); return; }
  try { await root.value!.requestFullscreen(); }
  catch {
    overflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    insetFullscreen.value = true;
    fullscreen.value = true;
    schedule(350);
  }
}

watch(mode, () => {
  points.clear();
  interacting.value = false;
  schedule(motionReduced.value ? 0 : 1550);
});
watch(routeView, () => schedule());
watch(weather, () => schedule(motionReduced.value ? 0 : 1700), { deep: true });
watch([playing, weatherOpen, motionReduced], touchControls);
onMounted(async () => {
  if (!viewport.value) return;
  const host = viewport.value;
  const signal = events.signal;
  motion = matchMedia("(prefers-reduced-motion: reduce)");
  updateMotion();
  motion.addEventListener("change", updateMotion, { signal });
  document.addEventListener("visibilitychange", syncVisibility, { signal });
  document.addEventListener("fullscreenchange", updateFullscreen, { signal });
  document.addEventListener("keydown", (event) => { if (event.key === "Escape") exitInset(); }, { signal });
  host.addEventListener("wheel", wheel, { signal, passive: false });
  try {
    const { createDeliveryRenderer } = await import("../../services/city/renderer");
    if (disposed) return;
    renderer = createDeliveryRenderer(host, () => {
      if (disposed) return;
      renderer?.dispose();
      renderer = undefined;
      cancelAnimationFrame(raf);
      raf = 0;
      ready.value = false;
      fallback.value = true;
      playing.value = false;
    }, weather.value.quality);
    resizeObserver = new ResizeObserver(() => { renderer?.resize(); schedule(140); });
    resizeObserver.observe(host);
    screenObserver = new IntersectionObserver(([entry]) => { visible = !!entry?.isIntersecting; syncVisibility(); });
    screenObserver.observe(host);
    playing.value = !motionReduced.value;
    if (motionReduced.value) seek(5.9);
  } catch {
    fallback.value = true;
  }
});
onUnmounted(() => {
  disposed = true;
  events.abort();
  clearTimeout(idleTimer);
  exitInset();
  if (document.fullscreenElement === root.value) void document.exitFullscreen().catch(() => {});
  cancelAnimationFrame(raf);
  resizeObserver?.disconnect();
  screenObserver?.disconnect();
  renderer?.dispose();
  renderer = undefined;
});
</script>

<template>
  <section ref="root" class="city-drive"
    :class="{ 'is-expanded': insetFullscreen, 'is-cab': mode === 'cab' && ready, 'controls-idle': controlsIdle, 'bright-backdrop': brightBackdrop && ready }"
    aria-label="沉浸式配送" :data-mode="mode" :data-phase="currentIndex" :data-ready="ready" :data-distance="metres"
    :data-playing="playing" :data-weather="weather.weather" :data-quality="weather.quality"
    @pointermove="touchControls" @pointerdown="touchControls"
    @keydown.esc="weatherOpen && closeWeather()">
    <div ref="viewport" class="city-drive-viewport" :class="{ 'is-orbit': mode === 'overview', 'is-dragging': interacting }"
      :tabindex="mode === 'overview' && ready ? 0 : undefined" aria-label="虚拟城市画面"
      @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="up" @pointerleave="resetLook"
      @contextmenu="mode === 'overview' && $event.preventDefault()" @keydown="keys" />
    <div v-if="!ready" class="city-drive-poster" :style="{ backgroundImage: `url(${poster})` }" aria-hidden="true" />
    <div class="city-drive-veil" aria-hidden="true" />
    <div v-if="mode === 'cab' && ready" class="cab-edge" aria-hidden="true" />
    <header class="drive-brand">
      <div class="drive-context"><span>运筹助手</span><i />虚拟街区演示</div>
      <h2>沉浸式配送</h2>
    </header>
    <div class="drive-camera-tools">
      <div class="drive-segment" aria-label="摄像机视角">
        <button v-for="item in modes" :key="item.key" type="button" :disabled="!ready"
          :aria-pressed="mode === item.key" @click="chooseMode(item.key)">
          <component :is="item.icon" :size="15" aria-hidden="true" />{{ item.title }}
        </button>
      </div>
      <button ref="weatherTrigger" type="button" class="drive-icon drive-weather-trigger" aria-label="城市环境"
        :disabled="!ready" :aria-expanded="weatherOpen" aria-controls="city-weather-panel" :title="weatherNames[weather.weather] + ' · ' + environmentTime(weather.hour)"
        @click="weatherOpen = !weatherOpen">
        <component :is="weatherGlyph" :size="17" aria-hidden="true" /><span>城市环境</span>
      </button>
      <button type="button" class="drive-icon" :aria-label="fullscreen ? '退出全屏' : '全屏展示'"
        :title="fullscreen ? '退出全屏' : '全屏展示'" @click="toggleFullscreen">
        <Minimize v-if="fullscreen" :size="18" /><Maximize v-else :size="18" />
      </button>
    </div>
    <Transition name="weather-panel">
      <CityWeatherPanel v-if="weatherOpen" v-model="weather" @close="closeWeather" />
    </Transition>
    <div v-if="!ready" class="drive-notice" role="status">
      {{ fallback ? "当前无法使用 WebGL，仍可查看配送流程与业务地图。" : "正在准备城市场景…" }}
    </div>
    <div v-if="mode === 'overview' && ready" class="drive-focus">
      <div class="drive-segment" aria-label="地图聚焦">
        <button v-for="item in focusPoints" :key="item.key" type="button"
          :aria-pressed="camera.focus === item.key" @click="selectFocus(item.key)">
          <Crosshair :size="13" aria-hidden="true" />{{ item.title }}
        </button>
      </div>
      <small>拖动旋转 · Shift 拖动平移 · 滚轮缩放</small>
    </div>
    <aside v-if="business && !weatherOpen && (currentIndex === 3 || currentIndex === 4)" class="drive-business"
      aria-label="当前配送分析">
      <small>{{ business.example ? "当前业务样例" : "当前业务分析" }}</small>
      <strong>{{ business.event }}</strong>
      <dl>
        <div><dt>风险订单</dt><dd>{{ business.affected }} 单</dd></div>
        <div v-if="business.delay"><dt>方案预计延误</dt><dd>{{ business.delay }}</dd></div>
        <div v-if="business.distance"><dt>方案额外里程</dt><dd>{{ business.distance }}</dd></div>
        <div v-if="business.changes != null"><dt>调整订单</dt><dd>{{ business.changes }} 单</dd></div>
        <div v-if="business.constraints != null"><dt>约束检查</dt><dd>{{ business.constraints ? "已通过" : "有待处理项" }}</dd></div>
      </dl>
    </aside>
    <div class="drive-detail" :class="{ 'drive-detail--alert': currentIndex === 2 }">
      <span class="drive-stage-label">
        <AlertTriangle v-if="currentIndex === 2" :size="15" aria-hidden="true" />
        {{ current.title }}
      </span>
      <strong>{{ current.status }}</strong>
      <p>{{ current.instruction }}</p>
      <div v-if="currentIndex === 4" class="drive-routes" aria-label="比较演示路线">
        <button type="button" class="route-original" :aria-pressed="routeView !== 'bypass'" @click="routeView = routeView === 'original' ? 'both' : 'original'">原路线</button>
        <button type="button" class="route-detour" :aria-pressed="routeView !== 'original'" @click="routeView = routeView === 'bypass' ? 'both' : 'bypass'">绕行路线</button>
      </div>
    </div>
    <footer class="drive-console">
      <div class="drive-playback">
        <button type="button" class="drive-icon drive-play" :disabled="!ready" :aria-label="playing ? '暂停演示' : '播放演示'"
          :title="playing ? '暂停演示' : '播放演示'" @click="toggle">
          <Pause v-if="playing" :size="17" /><Play v-else :size="17" />
        </button>
        <button type="button" class="drive-icon drive-replay" :disabled="!ready" aria-label="重新播放" title="重新播放" @click="replay">
          <RotateCcw :size="16" />
        </button>
        <span class="drive-time">{{ formatTime(clock) }} <span>/ {{ formatTime(duration) }}</span></span>
        <input type="range" aria-label="配送演示进度" min="0" :max="duration" step="0.1" :value="clock"
          :style="{ '--elapsed': (clock / duration * 100) + '%' }"
          @input="seek(Number(($event.target as HTMLInputElement).value))" />
        <select v-model.number="speed" aria-label="播放速度" :disabled="!ready">
          <option :value=".75">0.75×</option><option :value="1">1×</option><option :value="1.5">1.5×</option><option :value="2">2×</option>
        </select>
      </div>
      <div class="drive-chapters" aria-label="配送阶段">
        <button v-for="(chapter, index) in chapters" :key="chapter.at" type="button" :aria-current="index === currentIndex ? 'step' : undefined"
          @click="jump(index)">
          <span>{{ String(index + 1).padStart(2, "0") }}</span>{{ chapter.title }}
          <ArrowUpRight v-if="index === currentIndex" :size="13" aria-hidden="true" />
        </button>
      </div>
    </footer>
  </section>
</template>

<style src="./city-drive.css" scoped></style>
