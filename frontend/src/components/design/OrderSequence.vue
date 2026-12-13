<script setup lang="ts">
import { computed } from "vue";
import type { Schema } from "../../api/types";
import { ArrowRight, Check, MapPin } from "lucide-vue-next";

const props = defineProps<{
  before: Schema["RouteStopInput"][];
  after: Schema["RouteStopInput"][];
  changes: Schema["Change"][];
  selected: string;
  name: (order: string) => string;
  vehicle: (id: string) => string;
}>();
const emit = defineEmits<{ select: [string] }>();
const rows = computed(() => [
  { id: "baseline", title: "原配送顺序", stops: props.before },
  { id: "proposed", title: "调整后顺序", stops: props.after },
].map(row => {
  const groups = new Map<string, Schema["RouteStopInput"][]>();
  for (const stop of row.stops) {
    const group = groups.get(stop.vehicle_id) ?? [];
    group.push(stop);
    groups.set(stop.vehicle_id, group);
  }
  for (const stops of groups.values()) stops.sort((a, b) => a.sequence_no - b.sequence_no);
  return { ...row, groups: [...groups] };
}));
const affected = computed(() => new Set(props.changes.map(({ order_no }) => order_no)));
</script>

<template>
  <section class="sequence-review panel" aria-label="配送顺序对比">
    <header><div><h3>配送顺序对比</h3><p>按停靠顺序排列，点选站点可联动相关任务。</p></div><span>顺序示意</span></header>
    <div class="sequence-review-grid">
      <div v-for="row in rows" :key="row.id" class="sequence-review-column" :data-kind="row.id">
        <h4>{{ row.title }}</h4>
        <div v-for="[key, stops] in row.groups" :key="key" class="sequence-review-vehicle">
          <p :title="key"><MapPin :size="13" aria-hidden="true" /> {{ vehicle(key) }}</p>
          <TransitionGroup tag="ol" name="sequence-node" class="sequence-review-stops">
            <li v-for="stop in stops" :key="stop.order_no">
              <button type="button" :aria-pressed="selected === stop.order_no" :title="stop.order_no"
                :class="{ changed: affected.has(stop.order_no) }" @click="emit('select', stop.order_no)">
                <span><Check v-if="stop.status === 'COMPLETED'" :size="13" aria-label="已完成" />
                  <template v-else>{{ stop.sequence_no }}</template></span>
                {{ name(stop.order_no) }}
                <ArrowRight v-if="affected.has(stop.order_no)" :size="14" aria-label="此订单有调整" />
              </button>
            </li>
          </TransitionGroup>
        </div>
        <p v-if="!row.groups.length">业务服务暂未提供站点。</p>
      </div>
    </div>
  </section>
</template>

<style scoped>
.sequence-review { margin-block: 0 12px; padding: 15px; }
.sequence-review header { display: flex; justify-content: space-between; gap: 10px; align-items: start; }
.sequence-review h3, .sequence-review h4 { margin: 0 0 5px; }
.sequence-review p { margin: 0; color: var(--text-muted); font-size: 12px; }
.sequence-review header > span { color: var(--text-secondary); font-size: 12px; white-space: nowrap; }
.sequence-review-grid { display: grid; gap: 8px; margin-top: 12px; }
.sequence-review-column { min-width: 0; padding: 10px 12px; border: 1px solid var(--border); border-left: 3px solid var(--route-original); background: var(--surface-raised); }
.sequence-review-column[data-kind="proposed"] { border-left-color: var(--route-candidate); }
.sequence-review-vehicle + .sequence-review-vehicle { margin-top: 12px; }
.sequence-review-vehicle p { display: flex; align-items: center; gap: 4px; }
.sequence-review-stops { margin: 5px 0 0; padding: 3px 2px 6px; display: flex; gap: 11px; list-style: none; overflow: auto; scrollbar-width: thin; }
.sequence-review-stops li { flex: 0 0 auto; position: relative; }
.sequence-review-stops li + li::before { content: ""; position: absolute; top: 50%; left: -11px; width: 11px; border-top: 1px solid var(--route-original); }
[data-kind="proposed"] .sequence-review-stops li + li::before { border-top-color: var(--route-candidate); }
.sequence-review-stops button { display: inline-flex; align-items: center; gap: 5px; min-height: 34px; background: var(--surface); color: var(--text); border: 1px solid var(--border); border-radius: 4px; padding: 4px 6px; text-align: start; font-size: 12px; }
.sequence-review-stops button > span { display: grid; min-width: 19px; min-height: 19px; place-items: center; background: var(--surface); color: var(--text-secondary); font-weight: 700; }
.sequence-review-stops button.changed { border-color: var(--route-candidate); color: var(--text); }
.sequence-review-stops button.changed > svg { color: var(--route-candidate); }
.sequence-review-stops button[aria-pressed="true"] { background: var(--selected); box-shadow: inset 0 0 0 1px var(--focus); }
@media (prefers-reduced-motion: no-preference) {
  .sequence-node-move, .sequence-node-enter-active { transition: transform var(--motion-enter) var(--motion-ease), opacity var(--motion-fast); }
  .sequence-node-enter-from { opacity: 0; transform: translateX(-5px); }
}
</style>
