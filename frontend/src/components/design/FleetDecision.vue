<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from "vue";
import { Route } from "lucide-vue-next";
import { id } from "../../api/client";
import type { Incident, Schema } from "../../api/types";
import { time } from "../../lib/format";
import { useOps } from "../../stores/ops";

const props = defineProps<{ incident: Incident }>();
const ops = useOps();
const decision = ref<Schema["FleetDecisionStatus"] | null>(null);
const readError = ref("");
let request: AbortController | undefined;
let disposed = false;
const triggers = {
  DISPATCHER_REQUEST: "调度员发起",
  DISPATCHER_OFFLINE: "调度员离线后触发",
  UNATTENDED_TIMEOUT: "事件超时未处理后触发",
};
const strategies = {
  WAIT: "原路等待",
  DETOUR: "保序绕行",
  RESEQUENCE: "绕行并调序",
};
const processing = computed(
  () =>
    decision.value?.status === "QUEUED" || decision.value?.status === "RUNNING",
);
const eligible = computed(
  () => props.incident.can_analyze || props.incident.status === "MANUAL_REVIEW",
);

async function load() {
  if (request || disposed) return;
  const controller = new AbortController();
  request = controller;
  try {
    const path =
      "/incidents/" + id(props.incident.incident_id) + "/fleet-decision";
    const result = await ops.read<Schema["FleetDecisionOutput"]>(
      path,
      controller.signal,
    );
    if (!controller.signal.aborted) {
      decision.value = result.decision;
      readError.value = "";
    }
  } catch {
    if (!controller.signal.aborted)
      readError.value = "暂时无法读取车队规划，请重试。";
  } finally {
    if (request === controller) request = undefined;
  }
}
async function generate() {
  await ops.generateFleetDecision(props.incident);
  await load();
}

watch(
  () => [props.incident.incident_id, props.incident.incident_version],
  () => {
    request?.abort();
    request = undefined;
    decision.value = null;
    readError.value = "";
    void load();
  },
  { immediate: true },
);
const timer = setInterval(() => {
  if (document.visibilityState === "visible") void load();
}, 10000);
onUnmounted(() => {
  disposed = true;
  request?.abort();
  clearInterval(timer);
});
</script>

<template>
  <section class="fleet-decision" aria-label="AI 车队规划">
    <h3><Route :size="16" aria-hidden="true" /> AI 车队规划</h3>
    <p v-if="ops.mode === 'demo'" class="fleet-decision-message">
      本地样例 · 里程与时间为模拟估算
    </p>
    <button
      v-if="eligible"
      class="primary full"
      :disabled="ops.busy || processing"
      @click="generate"
    >
      {{ decision ? "重新计算车队路线" : "交给 AI 规划" }}
    </button>
    <div v-if="readError" class="fleet-decision-message" role="status">
      <p>{{ readError }}</p>
      <button class="text-link" @click="load">重试</button>
    </div>
    <template v-else-if="decision">
      <p class="fleet-decision-message" role="status">
        {{ triggers[decision.trigger] }} · {{ time(decision.created_at) }}
        <template v-if="processing">
          ·
          {{ decision.status === "QUEUED" ? "等待计算" : "正在计算" }}</template
        >
        <template v-else-if="decision.status === 'STALE'">
          · 快照已失效，请重新计算。</template
        >
        <template v-else-if="decision.status === 'FAILED'">
          · {{ decision.error || "计算失败，请核对事件和路网数据。" }}</template
        >
        <template v-else-if="decision.status === 'NO_FEASIBLE_ROUTE'">
          · 当前约束下未找到车队可行方案{{
            decision.blocked_vehicle_ids?.length
              ? "（" + decision.blocked_vehicle_ids.join("、") + "）"
              : ""
          }}。
        </template>
        <template v-else> · 建议待调度确认</template>
      </p>
      <template v-if="decision.status === 'RECOMMENDED'">
        <p class="fleet-decision-kpis">
          {{ decision.routes?.length }} 辆车 · 预计总延误
          {{ decision.total_delay_minutes }} 分钟
          <template v-if="decision.total_distance_m != null">
            · {{ (decision.total_distance_m / 1000).toFixed(1) }} km</template
          >
        </p>
        <p
          class="fleet-decision-message"
          v-if="ops.mode === 'api' && decision.routing_source === 'SIMULATION'"
        >
          车队里程与时间使用仿真路网估算。
        </p>
        <ol class="fleet-decision-routes">
          <li v-for="route in decision.routes" :key="route.vehicle_id">
            <strong>{{ route.vehicle_id }}</strong>
            <span v-if="route.road_strategy">{{
              strategies[route.road_strategy]
            }}</span>
            <small>{{ route.order_nos.join(" → ") }}</small>
          </li>
        </ol>
      </template>
    </template>
  </section>
</template>

<style scoped>
.fleet-decision {
  display: grid;
  gap: 8px;
  margin-block-start: 12px;
  padding: 12px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--paper-2);
}
.fleet-decision h3 {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 14px;
}
.fleet-decision-message {
  font-size: 12px;
  color: var(--ink-2);
}
.fleet-decision-kpis {
  font-size: 13px;
  font-weight: 700;
}
.fleet-decision-routes {
  display: grid;
  gap: 7px;
  list-style: none;
  margin: 0;
  padding: 0;
}
.fleet-decision-routes li {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 2px 8px;
  font-size: 12px;
}
.fleet-decision-routes small {
  flex-basis: 100%;
  overflow-wrap: anywhere;
  color: var(--ink-2);
}
</style>
