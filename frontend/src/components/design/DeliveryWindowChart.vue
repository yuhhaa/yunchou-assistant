<script setup lang="ts">
import { computed } from "vue";
import type { Schema } from "../../api/types";
import { time } from "../../lib/format";
import { minutes } from "../../lib/presentation";

const props = defineProps<{
  impacts: Schema["OrderImpact"][];
  selected: string;
  name: (order: string) => string;
}>();
defineEmits<{ select: [string] }>();
type Mark = { value: number; key: "original" | "updated" | "deadline"; label: string };
const records = computed(() => props.impacts.map((impact) => {
  const raw = [
    [impact.original_eta, "original", "原预计"],
    [impact.updated_eta, "updated", "异常后预计"],
    [impact.latest_arrival, "deadline", "收货截止"],
  ] as const;
  const marks: Mark[] = raw.flatMap(([value, key, label]) => {
    const parsed = Date.parse(value ?? "");
    return Number.isFinite(parsed) ? [{ value: parsed, key, label }] : [];
  });
  return { impact, marks };
}).filter((item) => item.marks.length));
const rows = computed(() => {
  const selected = records.value.find((item) => item.impact.order_no === props.selected);
  return records.value.length > 8 && selected && records.value.indexOf(selected) >= 8
    ? [...records.value.slice(0, 7), selected]
    : records.value.slice(0, 8);
});
const domain = computed(() => {
  const values = records.value.flatMap(({ marks }) => marks.map(({ value }) => value));
  if (values.length === 0) return null;
  const start = values.reduce((low, value) => Math.min(low, value), Infinity);
  const end = values.reduce((high, value) => Math.max(high, value), -Infinity);
  const padding = Math.max(300000, (end - start) * .04);
  return { start: start - padding, end: end + padding };
});
const axis = computed(() => {
  if (!domain.value) return [];
  const { start, end } = domain.value;
  return [0, .25, .5, .75, 1].map((ratio) => new Date(start + (end - start) * ratio));
});
const dateFormatter = new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric", timeZone: "Asia/Shanghai" });
const multipleDays = computed(() => axis.value.length > 1 && dateFormatter.format(axis.value[0]!) !== dateFormatter.format(axis.value.at(-1)!));
const coordinate = (value: number) => domain.value ? (value - domain.value.start) / (domain.value.end - domain.value.start) * 100 : 0;
const markTime = (value: Date) => (multipleDays.value ? dateFormatter.format(value) + " " : "") + time(value.toISOString());
</script>

<template>
  <figure class="delivery-window" aria-label="预计到达与收货时间对照">
    <figcaption>
      <strong>收货时间风险</strong>
      <p>时间点来自异常影响分析。所选候选未提供逐站到达时间时，仍以该分析为准。</p>
    </figcaption>
    <template v-if="domain">
      <div class="delivery-window-legend" aria-label="图例">
        <span><i class="original" />原预计</span><span><i class="updated" />异常后预计</span><span><i class="deadline" />收货截止</span>
      </div>
      <div class="delivery-window-scroll">
        <div class="delivery-window-grid">
          <div class="window-axis" aria-hidden="true"><span v-for="tick in axis" :key="tick.getTime()">{{ markTime(tick) }}</span></div>
          <template v-for="({ impact, marks }) in rows" :key="impact.order_no">
            <button type="button" class="window-order" :title="impact.order_no" :aria-pressed="selected === impact.order_no" @click="$emit('select', impact.order_no)">
              {{ name(impact.order_no) }}<small v-if="impact.delay_minutes > 0">{{ minutes(impact.delay_minutes) }}延误</small>
            </button>
            <button type="button" class="window-track" :class="{ 'window-track-selected': selected === impact.order_no }"
              :aria-label="name(impact.order_no) + ' · ' + marks.map(mark => mark.label + ' ' + markTime(new Date(mark.value))).join('，')"
              @click="$emit('select', impact.order_no)">
              <i v-for="mark in marks" :key="mark.key" :class="mark.key" :style="{ left: coordinate(mark.value) + '%' }"
                :title="mark.label + ' ' + markTime(new Date(mark.value))" />
            </button>
          </template>
        </div>
      </div>
      <small v-if="records.length > rows.length" class="delivery-window-more">显示 {{ rows.length }} / {{ records.length }} 项，完整数据见下表。</small>
    </template>
    <p v-else class="empty-inline">当前分析没有可绘制的时间点。</p>
  </figure>
</template>
