<script setup lang="ts">
import { onMounted, ref, watch } from "vue";
import { History, RefreshCw, X } from "lucide-vue-next";
import type { Schema } from "../../api/types";
import { getIncidentTimeline } from "../../api/extended";
import { useOps } from "../../stores/ops";
import { userError } from "../../lib/presentation";
// Historical replay for one incident, independent of what is currently loaded
// in the workspace. Fetches the durable /timeline projection so a resolved or
// superseded incident can still be reviewed step by step with real timestamps.
const props = defineProps<{ incidentId: string }>();
const emit = defineEmits<{ close: [] }>();
const ops = useOps();
const events = ref<Schema["TimelineEvent"][]>();
const loading = ref(false);
const error = ref("");
async function load() {
  loading.value = true;
  error.value = "";
  try {
    const result = await getIncidentTimeline(props.incidentId, undefined, ops.read);
    events.value = result.events;
  } catch (e) {
    events.value = undefined;
    error.value = `暂未读取到处置记录。${userError(e)}`;
  } finally {
    loading.value = false;
  }
}
watch(() => props.incidentId, load, { immediate: true });
onMounted(load);
function at(iso: string | null) {
  return iso ? new Date(iso).toLocaleString("zh-CN", { hour12: false }) : "时间未记录";
}
</script>
<template>
  <section class="incident-timeline panel" aria-label="异常处置复盘">
    <header>
      <span class="eyebrow"><History :size="14" /> 处置复盘</span>
      <div class="timeline-actions">
        <button
          class="icon-button"
          aria-label="重新加载复盘数据"
          :disabled="loading"
          @click="load"
        >
          <RefreshCw :size="15" :class="{ spinning: loading }" />
        </button>
        <button class="icon-button" aria-label="关闭复盘" @click="emit('close')">
          <X :size="16" />
        </button>
      </div>
    </header>
    <p v-if="error" class="timeline-error" role="alert">{{ error }}</p>
    <p v-else-if="loading && !events" class="timeline-loading">正在加载处置链路…</p>
    <ol v-else-if="events?.length" class="timeline-rail">
      <li
        v-for="(event, i) in events"
        :key="i"
        :class="{ latest: i === events.length - 1 }"
        :style="{ animationDelay: Math.min(i, 10) * 0.05 + 's' }"
      >
        <span class="timeline-dot" />
        <div class="timeline-row">
          <b>{{ event.label }}</b><time>{{ at(event.occurred_at) }}</time>
        </div>
        <small v-if="event.detail?.driver_id"
          >司机 {{ event.detail.driver_id }}{{
            event.detail.accepted === false ? " · 拒绝接收" : ""
          }}</small
        >
        <small v-else-if="event.detail?.description">{{
          event.detail.description
        }}</small>
      </li>
    </ol>
    <p v-else class="timeline-empty">这个事件还没有可展示的处置记录。</p>
    <small class="timeline-note"
      >按服务端记录的真实发生时间排列，仅供追溯；不代表当前最新状态，请以工作台的实时数据为准。</small
    >
  </section>
</template>
<style scoped>
.incident-timeline { margin-block: 14px; padding: 16px 18px; }
.incident-timeline header {
  display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 12px;
}
.incident-timeline .eyebrow { display: flex; align-items: center; gap: 6px; }
.timeline-actions { display: flex; gap: 4px; }
.timeline-error { color: var(--danger); font-size: 13px; }
.timeline-loading, .timeline-empty { color: var(--muted); font-size: 13px; }
.timeline-rail { position: relative; margin: 0; padding-left: 20px; list-style: none; overflow: hidden; }
.timeline-rail::before {
  content: ""; position: absolute; left: 4px; top: 6px; bottom: 6px; width: 1.5px; background: var(--line);
  transform-origin: top; animation: yc-timeline-draw 0.5s var(--ease, ease) both;
}
.timeline-rail li { position: relative; padding-bottom: 16px; }
.timeline-rail li:last-child { padding-bottom: 0; }
.timeline-rail li {
  animation: yc-timeline-in 0.4s var(--ease, ease) both;
}
@keyframes yc-timeline-draw { from { transform: scaleY(0); } }
@keyframes yc-timeline-in { from { opacity: 0; transform: translateX(-6px); } }
.timeline-rail li.latest .timeline-dot {
  background: var(--gold, var(--forest));
  animation: yc-timeline-pulse 1.8s ease-in-out infinite;
}
@keyframes yc-timeline-pulse {
  0%, 100% { box-shadow: 0 0 0 3px var(--surface, var(--paper)), 0 0 0 3px var(--surface, var(--paper)); }
  50% { box-shadow: 0 0 0 3px var(--surface, var(--paper)), 0 0 8px 2px color-mix(in srgb, var(--gold, var(--forest)) 55%, transparent); }
}
.timeline-dot {
  position: absolute; left: -20px; top: 4px; width: 9px; height: 9px; border-radius: 50%;
  background: var(--forest); box-shadow: 0 0 0 3px var(--surface, var(--paper));
}
.timeline-row { display: flex; justify-content: space-between; align-items: baseline; gap: 10px; flex-wrap: wrap; }
.timeline-row b { font-size: 13.5px; }
.timeline-row time { font-size: 11.5px; color: var(--muted); font-family: "DM Mono", Consolas, monospace; }
.timeline-rail small { display: block; margin-top: 2px; color: var(--muted); font-size: 12px; }
.timeline-note { display: block; margin-top: 12px; color: var(--muted); font-size: 11.5px; line-height: 1.6; }
.icon-button .spinning { animation: yc-spin 1s linear infinite; }
@keyframes yc-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) {
  .timeline-rail::before, .timeline-rail li, .timeline-dot, .icon-button .spinning {
    animation: none !important;
  }
}
</style>
