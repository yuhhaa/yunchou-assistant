<script setup lang="ts">
import { computed } from "vue";
import { AlertTriangle, PackageSearch, Gauge } from "lucide-vue-next";
import { useOps } from "../../stores/ops";
import type { Schema } from "../../api/types";
import { label } from "../../lib/format";
const ops = useOps();
const emit = defineEmits<{ select: [string] }>();
// Read-only fleet summary from data already in the store (ops.fleet / ops.incidents /
// ops.context). No new backend call, no solver involvement: this never proposes or
// executes a cross-vehicle change, it only surfaces where a dispatcher might look.
type Row = {
  vehicleId: string;
  vehicleNo: string;
  status: string;
  pendingCount: number | null;
  nearestDeadlineMinutes: number | null;
  incidentType: string | null;
  incidentStatus: string | null;
};
const rows = computed<Row[]>(() => {
  const now = ops.context ? Date.parse(ops.context.clock_time) : Date.now();
  const openIncidentByVehicle = new Map(
    ops.incidents
      .filter((i) => i.vehicle_id && i.status !== "RESOLVED")
      .map((i) => [i.vehicle_id as string, i] as const),
  );
  // Built once per recompute (not per vehicle) so looking up an order's
  // deadline, or a vehicle's pending stops, stays O(1) instead of rescanning
  // the whole fleet's orders/stops for every single vehicle.
  const orderByNo = new Map((ops.context?.orders || []).map((o) => [o.order_no, o]));
  const pendingByVehicle = new Map<string, Schema["RouteStopInput"][]>();
  for (const stop of ops.context?.route_stops || []) {
    if (stop.status !== "PENDING") continue;
    const list = pendingByVehicle.get(stop.vehicle_id);
    if (list) list.push(stop);
    else pendingByVehicle.set(stop.vehicle_id, [stop]);
  }
  return ops.fleet
    .map((v) => {
      const inSnapshot = !!ops.context && ops.selectedVehicleId === v.vehicle_id;
      const pending = pendingByVehicle.get(v.vehicle_id) || [];
      const deadlines = pending
        .map((s) => orderByNo.get(s.order_no))
        .filter((o): o is NonNullable<typeof o> => !!o)
        .map((o) => (Date.parse(o.latest_arrival) - now) / 60000);
      const incident = openIncidentByVehicle.get(v.vehicle_id);
      return {
        vehicleId: v.vehicle_id,
        vehicleNo: v.vehicle_no,
        status: v.status,
        pendingCount: inSnapshot ? pending.length : null,
        nearestDeadlineMinutes: inSnapshot && deadlines.length ? Math.min(...deadlines) : null,
        incidentType: incident?.event_type ?? null,
        incidentStatus: incident?.status ?? null,
      };
    })
    .sort((a, b) => {
      // Vehicles with an open incident first, then by how soon their nearest
      // delivery deadline is (most urgent first), unknowns last.
      if (!!a.incidentType !== !!b.incidentType) return a.incidentType ? -1 : 1;
      const ad = a.nearestDeadlineMinutes ?? Infinity;
      const bd = b.nearestDeadlineMinutes ?? Infinity;
      return ad - bd;
    });
});
// A vehicle with noticeably fewer pending stops than the fleet median, no open
// incident, and not already unavailable: a plain "might have spare capacity"
// signal for the dispatcher to consider manually, never an automatic suggestion.
const medianPending = computed(() => {
  const counts = rows.value.map((r) => r.pendingCount).filter((count) => count !== null).sort((a, b) => a - b);
  if (counts.length < 2) return 0;
  if (!counts.length) return 0;
  const mid = Math.floor(counts.length / 2);
  return counts.length % 2 ? counts[mid]! : (counts[mid - 1]! + counts[mid]!) / 2;
});
function spare(row: Row) {
  return (
    row.pendingCount !== null &&
    !row.incidentType &&
    row.status !== "UNAVAILABLE" &&
    medianPending.value > 0 &&
    row.pendingCount <= Math.max(0, medianPending.value - 2)
  );
}
function urgent(row: Row) {
  return row.nearestDeadlineMinutes !== null && row.nearestDeadlineMinutes <= 30;
}
</script>
<template>
  <section class="fleet-board panel" aria-label="车队全局视图">
    <div class="fleet-board-head">
      <span class="eyebrow">车队全局视图</span>
      <b>按紧急程度排序 · 供人工判断调序空间，不代替审批</b>
    </div>
    <div class="fleet-board-rows">
      <button
        v-for="row in rows"
        :key="row.vehicleId"
        type="button"
        class="fleet-board-row"
        :class="{
          alert: !!row.incidentType,
          breakdown: row.incidentType === 'VEHICLE_BREAKDOWN',
          urgent: urgent(row),
          spare: spare(row),
        }"
        @click="emit('select', row.vehicleId)"
      >
        <span class="fleet-board-vehicle mono">{{ row.vehicleNo }}</span>
        <span class="fleet-board-status">
          <AlertTriangle v-if="row.incidentType" :size="14" />
          {{ row.incidentType ? label(row.incidentType) : label(row.status) }}
        </span>
        <span class="fleet-board-pending">
          <PackageSearch :size="13" />{{ row.pendingCount === null ? "任务待读取" : row.pendingCount + " 单未完成" }}
        </span>
        <span v-if="row.nearestDeadlineMinutes !== null" class="fleet-board-deadline">
          最近时限 {{ Math.round(row.nearestDeadlineMinutes) }} 分钟
        </span>
        <span v-if="spare(row)" class="fleet-board-spare">
          <Gauge :size="13" />可能有余力
        </span>
      </button>
      <p v-if="!rows.length" class="empty-inline">暂无车队数据。</p>
    </div>
    <small class="fleet-board-note"
      >"可能有余力"仅按未完成单量粗略提示，不考虑载重、路线或时间窗；"最近时限"为软/硬时间窗综合估算。换单仍需在异常工作台手动核实并提交。</small
    >
  </section>
</template>
