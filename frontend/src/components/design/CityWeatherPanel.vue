<script setup lang="ts">
import { Cloud, CloudFog, CloudRain, Droplets, RotateCcw, Sun, X } from "lucide-vue-next";
import { defaultWeather, daylightPresets, environmentTime, weatherNames, type CityWeather } from "../../services/city/weather";

const model = defineModel<CityWeather>({ required: true });
defineEmits<{ close: [] }>();

const options = [
  { key: "clear", icon: Sun },
  { key: "cloud", icon: Cloud },
  { key: "rain", icon: CloudRain },
  { key: "mist", icon: CloudFog },
] as const;

function reset() {
  Object.assign(model.value, defaultWeather);
}
</script>

<template>
  <section id="city-weather-panel" class="weather-panel" aria-label="模拟城市环境">
    <header>
      <div><b>城市环境</b><small>模拟设置</small></div>
      <button type="button" aria-label="关闭城市环境" title="关闭" @click="$emit('close')"><X :size="17" /></button>
    </header>
    <div class="weather-options" aria-label="天气类型">
      <button v-for="item in options" :key="item.key" :aria-pressed="model.weather === item.key" type="button"
        :class="'weather-option-' + item.key" @click="model.weather = item.key">
        <component :is="item.icon" :size="18" aria-hidden="true" />
        {{ weatherNames[item.key] }}
      </button>
    </div>
    <label class="weather-control">
      <span>光照时段<output>{{ environmentTime(model.hour) }}</output></span>
      <input v-model.number="model.hour" type="range" aria-label="模拟时段" min="0" max="23.75" step=".25" />
    </label>
    <div class="day-presets" aria-label="时段预设">
      <button v-for="entry in daylightPresets" :key="entry.hour" :title="environmentTime(entry.hour)" type="button"
        :aria-pressed="model.hour === entry.hour" @click="model.hour = entry.hour">{{ entry.name }}</button>
    </div>
    <div class="weather-intensities">
      <label class="weather-control" :class="{ 'intensity-inactive': model.weather !== 'rain' }">
        <span><Droplets :size="13" aria-hidden="true" />降雨<output>{{ Math.round(model.rain * 100) }}%</output></span>
        <input v-model.number="model.rain" type="range" aria-label="降雨强度" min="0" max="1" step=".05" :disabled="model.weather !== 'rain'" />
      </label>
      <label class="weather-control">
        <span><CloudFog :size="13" aria-hidden="true" />雾效<output>{{ Math.round(model.fog * 100) }}%</output></span>
        <input v-model.number="model.fog" type="range" aria-label="雾效强度" min="0" max="1" step=".05" />
      </label>
    </div>
    <footer>
      <label>画质 <select v-model="model.quality" aria-label="环境画质">
        <option value="low">低</option><option value="medium">中</option><option value="high">高</option>
      </select></label>
      <button type="button" @click="reset"><RotateCcw :size="13" />恢复默认环境</button>
    </footer>
  </section>
</template>

<style scoped>
.weather-panel {
  position: absolute; z-index: 7; inset: 66px clamp(14px,2.3vw,36px) auto auto;
  width: min(316px, calc(100% - 28px)); padding: 11px 12px; border: 1px solid #c6d8ec48;
  border-radius: 8px; background: #18283bea; color: #eff5fb; box-shadow: 0 12px 38px #06132278;
  backdrop-filter: blur(13px); font-size: 12px;
  max-height: max(110px, calc(100% - 72px)); overflow: auto; overscroll-behavior: contain;
}
.weather-panel header, .weather-panel footer { display: flex; justify-content: space-between; align-items: center; }
.weather-panel header > div { display: flex; align-items: baseline; gap: 6px; }
.weather-panel header b { font-size: 14px; }
.weather-panel header small { font-size: 11px; color: #b5cadc; }
.weather-panel button { display: inline-flex; align-items: center; justify-content: center; gap: 5px; color: #eef4fb; border: 1px solid transparent; background: transparent; border-radius: 4px; padding: 2px 6px; cursor: pointer; }
.weather-panel button:hover { background: #3c5775; }
.weather-panel button:focus-visible, .weather-panel select:focus-visible, .weather-panel input:focus-visible { outline: 2px solid #bbdfff; outline-offset: 1px; }
.weather-options { display: grid; grid-template-columns: repeat(4,minmax(0,1fr)); gap: 4px; margin: 9px 0 11px; }
.weather-options button { flex-direction: column; min-height: 48px; background: #e8f4ff12; color: #e1eefa; line-height: 1.2; }
.weather-options button[aria-pressed=true], .day-presets button[aria-pressed=true] { background: #456482; border-color: #b4d8f778; color: #fff; transition: background .20s ease; }
.weather-options button[aria-pressed=true] svg { animation: weather-icon .39s ease-out; color: #d6ebff; }
.weather-option-clear[aria-pressed=true] svg { color: #ffe0a6 !important; }
@keyframes weather-icon { from { opacity: .5; transform: translateY(3px) scale(.90); } to { opacity: 1; transform: translateY(0) scale(1); } }
.weather-control { display: block; color: #e3edf7; min-width: 0; }
.weather-control span { display: flex; gap: 3px; align-items: center; }
.weather-control output { margin-left: auto; color: #c2e1fa; font-variant-numeric: tabular-nums; }
.weather-control input { display: block; appearance: auto; width: 100%; min-height: 17px; height: 17px; margin: 3px 0; padding: 0; border: 0; accent-color: #a6d3ff; background: transparent; }
.day-presets { display: grid; grid-template-columns: repeat(5,minmax(0,1fr)); gap: 3px; }
.day-presets button { font-size: 11px; padding-inline: 0; line-height: 1.5; white-space: nowrap; }
.weather-intensities { margin-top: 10px; display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.intensity-inactive { opacity: .56; }
.weather-panel footer { margin-top: 7px; padding-top: 7px; border-top: 1px solid #b7d3ec42; }
.weather-panel footer label { display: flex; align-items: center; gap: 5px; }
.weather-panel select { width: auto; min-width: 46px; min-height: 24px; height: 24px; padding: 0 4px; border: 1px solid #b7d3ec42; border-radius: 4px; background: #2d4761; color: #e7f2fc; }
@media (max-width: 690px) { .weather-panel { inset: 165px 14px auto auto; padding: 8px 10px; max-height: max(110px, calc(100% - 174px)); } }
@media (max-height: 470px) and (min-width: 500px) {
  :global(.city-drive:fullscreen) .weather-panel, :global(.city-drive.is-expanded) .weather-panel {
    inset: 58px 14px auto auto; max-height: calc(100% - 68px);
  }
}
@media (prefers-reduced-motion: reduce) { .weather-options button[aria-pressed=true] svg { animation: none; } }
</style>
