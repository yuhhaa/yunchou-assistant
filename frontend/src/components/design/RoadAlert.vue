<script setup lang="ts">
import { computed } from "vue";
import { Radar, ArrowUpRight } from "lucide-vue-next";
import { useOps } from "../../stores/ops";
// Pattern alert, not a forecast: flags a road segment that multiple OPEN
// ROAD_DELAY incidents named within the last hour, from data already in
// ops.incidents. No external traffic feed, no new backend call, no claim
// about roads that were never reported.
const ops = useOps();
const emit = defineEmits<{ select: [string] }>();
const WINDOW_MS = 60 * 60 * 1000;
type Group = {
  key: string;
  roadName: string;
  direction: string;
  incidentIds: string[];
  vehicleIds: string[];
  latestAt: string;
};
const groups = computed<Group[]>(() => {
  const now = ops.context ? Date.parse(ops.context.clock_time) : Date.now();
  const byKey = new Map<string, Group>();
  for (const incident of ops.incidents) {
    if (incident.event_type !== "ROAD_DELAY" || incident.status === "RESOLVED") continue;
    const congestion = incident.road_report?.congestion;
    if (!congestion) continue;
    if (now - Date.parse(incident.reported_at) > WINDOW_MS) continue;
    const key = `${congestion.road_name}·${congestion.direction}`;
    const existing = byKey.get(key);
    if (existing) {
      existing.incidentIds.push(incident.incident_id);
      if (!existing.vehicleIds.includes(incident.vehicle_id))
        existing.vehicleIds.push(incident.vehicle_id);
      if (incident.reported_at > existing.latestAt) existing.latestAt = incident.reported_at;
    } else {
      byKey.set(key, {
        key,
        roadName: congestion.road_name,
        direction: congestion.direction,
        incidentIds: [incident.incident_id],
        vehicleIds: [incident.vehicle_id],
        latestAt: incident.reported_at,
      });
    }
  }
  return [...byKey.values()]
    .filter((g) => g.incidentIds.length >= 2)
    .sort((a, b) => b.incidentIds.length - a.incidentIds.length);
});
</script>
<template>
  <section v-if="groups.length" class="road-alert panel" aria-label="路段重复拥堵提示">
    <header>
      <span class="eyebrow"><Radar :size="14" /> 路段提示</span>
      <b>近1小时内同一路段多次上报拥堵，仅供参考</b>
    </header>
    <button
      v-for="g in groups"
      :key="g.key"
      class="road-alert-row"
      @click="emit('select', g.incidentIds[g.incidentIds.length - 1]!)"
    >
      <div>
        <b>{{ g.roadName }} · {{ g.direction }}</b>
        <small
          >{{ g.incidentIds.length }} 次上报 · {{ g.vehicleIds.length }} 辆车涉及 ·
          最近 {{ new Date(g.latestAt).toLocaleTimeString("zh-CN", { hour12: false }) }}</small
        >
      </div>
      <ArrowUpRight :size="16" />
    </button>
    <small class="road-alert-note"
      >仅按已上报且填写了拥堵路段的事件统计，不接入实时路况；未填写路段信息的上报不计入。后续车辆是否需要调整路线，请人工核实后再处理。</small
    >
  </section>
</template>
<style scoped>
.road-alert { margin-block: 14px; padding: 16px 18px; }
.road-alert header { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 10px; }
.road-alert .eyebrow { display: flex; align-items: center; gap: 6px; }
.road-alert header b { font-size: 12.5px; color: var(--muted); font-weight: 500; }
.road-alert-row {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  width: 100%; padding: 10px 12px; margin-bottom: 6px; border-radius: 10px;
  background: var(--warning-bg); color: var(--warning); text-align: left;
  transition: transform 0.2s ease;
}
.road-alert-row:hover { transform: translateX(2px); }
.road-alert-row b { font-size: 13px; }
.road-alert-row small { display: block; margin-top: 2px; opacity: 0.85; font-size: 12px; }
.road-alert-note { display: block; margin-top: 8px; color: var(--muted); font-size: 11.5px; line-height: 1.6; }
</style>
