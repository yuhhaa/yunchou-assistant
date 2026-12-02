<script setup lang="ts">
import { onMounted, onUnmounted, ref } from "vue";
import { MapPin } from "lucide-vue-next";

const canvas = ref<HTMLCanvasElement>();
let observer: ResizeObserver | undefined;
const angle = (-12 * Math.PI) / 180;
const cos = Math.cos(angle);
const sin = Math.sin(angle);
const pin = ref<{ x: number; y: number; side: string; revision: number }>();
let selection: { x: number; y: number } | undefined;
let revision = 0;
const parkLocations = [
  [0.6, 0.4],
  [0.84, 0.82],
  [0.48, 0.62],
  [0.74, 0.12],
] as const;
const streets = [
  "MARKET ST",
  "BROADWAY",
  "5TH AVE",
  "LAKE AVE",
  "PARK AVE",
  "MAIN ST",
  "MISSION ST",
];

function draw(width: number, height: number) {
  const surface = canvas.value;
  const ctx = surface?.getContext("2d");
  if (!surface || !ctx || !width || !height) return;

  const scale = Math.min(window.devicePixelRatio || 1, 2);
  surface.width = Math.round(width * scale);
  surface.height = Math.round(height * scale);
  ctx.setTransform(scale, 0, 0, scale, 0, 0);

  // Match the GoRide ink map's spacing, tilted grid, and river profile.
  const spacing = width >= 1800 ? 58 : width >= 1024 ? 46 : 38;
  const reach = Math.ceil(Math.hypot(width, height) / (2 * spacing)) + 2;
  const centerX = width / 2;
  const centerY = height * 0.55;
  const gap = spacing * 0.09;
  const blockSize = spacing - gap * 2;
  const gridPoint = (x: number, y: number) => {
    const dx = x * width - centerX;
    const dy = y * height - centerY;
    return {
      x: Math.round((dx * cos + dy * sin) / spacing) * spacing,
      y: Math.round((-dx * sin + dy * cos) / spacing) * spacing,
    };
  };

  ctx.save();
  ctx.translate(centerX, centerY);
  ctx.rotate(angle);
  ctx.fillStyle = "#efe8dc";
  for (let column = -reach; column <= reach; column++) {
    for (let row = -reach; row <= reach; row++) {
      const seed = Math.sin(column * 127.1 + row * 311.7) * 43758.5453;
      const shade = seed - Math.floor(seed);
      if (shade <= 0.28) continue;
      ctx.globalAlpha = 0.35 + shade * 0.65;
      ctx.beginPath();
      ctx.roundRect(
        column * spacing + gap,
        row * spacing + gap,
        blockSize,
        blockSize,
        2,
      );
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
  for (const [x, y] of parkLocations) {
    const point = gridPoint(x, y);
    const left = point.x + gap;
    const top = point.y + gap;
    ctx.fillStyle = "#e1e6d3";
    ctx.beginPath();
    ctx.roundRect(left, top, spacing + blockSize, blockSize, 3);
    ctx.fill();
    ctx.fillStyle = "#14161b24";
    for (let i = left + 3.5; i < left + spacing + blockSize; i += 7) {
      for (let j = top + 3.5; j < top + blockSize; j += 7) {
        ctx.beginPath();
        ctx.arc(i, j, 0.85, 0, 2 * Math.PI);
        ctx.fill();
      }
    }
  }
  ctx.restore();

  ctx.beginPath();
  ctx.moveTo(width * 0.36, height * 1.04);
  ctx.bezierCurveTo(
    width * 0.5,
    height * 0.74,
    width * 0.66,
    height * 0.66,
    width * 0.74,
    height * 0.5,
  );
  ctx.bezierCurveTo(
    width * 0.82,
    height * 0.34,
    width * 0.93,
    height * 0.12,
    width * 1.04,
    height * 0.02,
  );
  ctx.strokeStyle = "#dce5e9";
  ctx.lineWidth = spacing * 0.8;
  ctx.lineCap = "round";
  ctx.stroke();

  ctx.save();
  ctx.translate(centerX, centerY);
  ctx.rotate(angle);
  const span = reach * spacing;
  for (let index = -reach; index <= reach; index++) {
    const avenue = index % 4 === 0;
    const offset = index * spacing;
    ctx.strokeStyle = avenue ? "#fff" : "#14161b12";
    ctx.lineWidth = avenue ? spacing * 0.2 : 1;
    ctx.beginPath();
    ctx.moveTo(offset, -span);
    ctx.lineTo(offset, span);
    ctx.moveTo(-span, offset);
    ctx.lineTo(span, offset);
    ctx.stroke();
    if (!avenue || Math.abs(index) >= reach - 1) continue;
    const streetIndex = (index / 4 + streets.length * reach) % streets.length;
    ctx.fillStyle = "#14161b52";
    ctx.font = `600 ${spacing * 0.17}px Manrope, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(streets[streetIndex]!, spacing * 2.5, offset);
    ctx.save();
    ctx.translate(offset, -spacing * 2.5);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText(streets[(streetIndex + 3) % streets.length]!, 0, 0);
    ctx.restore();
  }
  if (selection) {
    const edge = spacing * 0.8;
    const clamp = (ratio: number, length: number) =>
      Math.max(edge / length, Math.min(1 - edge / length, ratio));
    const end = gridPoint(
      clamp(selection.x, width),
      clamp(selection.y, height),
    );
    const start = gridPoint(0.58, 0.42);
    ctx.strokeStyle = "#9d630c";
    ctx.lineWidth = 2.5;
    ctx.lineJoin = "round";
    ctx.setLineDash([7, 6]);
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    ctx.lineTo(end.x, start.y);
    ctx.lineTo(end.x, end.y);
    ctx.stroke();
    const x = centerX + end.x * cos - end.y * sin;
    const y = centerY + end.x * sin + end.y * cos;
    pin.value = {
      x,
      y,
      side: x < 85 ? "right" : x > width - 85 ? "left" : "center",
      revision,
    };
  }
  ctx.restore();
}

function markLocation(x: number, y: number, width: number, height: number) {
  selection = { x: x / width, y: y / height };
  revision++;
  draw(width, height);
}

function chooseLocation(event: MouseEvent) {
  const bounds = canvas.value?.getBoundingClientRect();
  if (!bounds?.width || !bounds.height) return;
  markLocation(
    event.clientX - bounds.left,
    event.clientY - bounds.top,
    bounds.width,
    bounds.height,
  );
}

function chooseCenter() {
  const bounds = canvas.value?.getBoundingClientRect();
  if (!bounds?.width || !bounds.height) return;
  markLocation(
    bounds.width * 0.5,
    bounds.height * 0.4,
    bounds.width,
    bounds.height,
  );
}

onMounted(() => {
  if (!canvas.value) return;
  observer = new ResizeObserver(([entry]) => {
    if (entry) draw(entry.contentRect.width, entry.contentRect.height);
  });
  observer.observe(canvas.value);
});
onUnmounted(() => observer?.disconnect());
</script>

<template>
  <div class="login-city-background">
    <canvas
      ref="canvas"
      role="button"
      tabindex="0"
      aria-label="在城市示意图标记地点"
      @click="chooseLocation"
      @keydown.enter.prevent="chooseCenter"
      @keydown.space.prevent="chooseCenter"
    />
    <div role="status" class="login-city-pin-layer">
      <div
        v-if="pin"
        :key="pin.revision"
        class="login-city-pin"
        :data-side="pin.side"
        :style="{ left: pin.x + 'px', top: pin.y + 'px' }"
      >
        <span class="login-city-pin-ring" aria-hidden="true" />
        <span class="login-city-pin-label"
          ><MapPin :size="14" aria-hidden="true" /> 已标记示意地点</span
        >
      </div>
    </div>
  </div>
</template>
