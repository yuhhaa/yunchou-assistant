<script setup lang="ts">
import { computed } from "vue";
import { ArrowRight, ClipboardCheck, MapPin, Route, TriangleAlert } from "lucide-vue-next";
import type { Analysis, Incident, Schema } from "../../api/types";
import { time } from "../../lib/format";
import { minutes } from "../../lib/presentation";

const props = defineProps<{
  incident?: Incident;
  analysis?: Analysis;
  summary?: { affected: number; maximum: number | null; missed: number };
  stops: Schema["RouteStopInput"][];
  selected: string;
  busy: boolean;
  emptySearch: boolean;
  name: (order: string) => string;
}>();
defineEmits<{ action: ["analyze" | "generate"]; select: [string] }>();

const orderedImpacts = computed(() => {
  const sequence = new Map(props.stops.map((stop) => [stop.order_no, stop.sequence_no]));
  return (props.analysis?.order_impacts ?? [])
    .filter((impact) => impact.risk_type !== "NONE" || impact.delay_minutes > 0)
    .map((impact) => ({ ...impact, sequence: sequence.get(impact.order_no) }))
    .sort((a, b) => (a.sequence ?? Infinity) - (b.sequence ?? Infinity));
});
</script>

<template>
  <section class="recovery-intake" :aria-label="summary ? '影响分析结果' : '分析前的配送处置'">
    <header class="recovery-intake-top">
      <div class="recovery-intake-icon" :class="{ analyzed: summary }">
        <ClipboardCheck v-if="summary" :size="25" aria-hidden="true" />
        <TriangleAlert v-else-if="incident" :size="25" aria-hidden="true" />
        <Route v-else :size="25" aria-hidden="true" />
      </div>
      <div>
        <h2>{{ summary ? '影响分析已完成' : incident ? '配送计划需要调整' : '还没有可处置的配送异常' }}</h2>
        <p>{{ summary ? '核对受影响的任务与收货时间，再生成配送调整方案。' : incident ? '先确认本次异常影响哪些订单，再为这些任务寻找合适的调整方案。' : '登记配送异常后，可核对影响并比较调整方案。' }}</p>
      </div>
      <button v-if="summary || incident?.can_analyze" type="button" class="primary" :disabled="busy" :aria-busy="busy" @click="$emit('action', summary ? 'generate' : 'analyze')">
        {{ busy ? '正在处理…' : summary ? '生成调整方案' : '查看受影响订单' }} <ArrowRight :size="17" aria-hidden="true" />
      </button>
      <RouterLink v-else to="/incidents" class="secondary">前往异常工作台 <ArrowRight :size="17" aria-hidden="true" /></RouterLink>
    </header>
    <p v-if="incident && !summary && !incident.can_analyze" class="recovery-unavailable">当前异常暂不能发起分析，请在异常工作台核对信息与待办。</p>
    <div v-if="emptySearch" class="no-solution" role="status">
      <b>本次搜索范围内没有可行方案</b><p>请到异常工作台核实约束、补充事实或转人工协调。</p>
    </div>
    <template v-if="summary">
      <dl class="impact-readout">
        <div><dt>受影响订单</dt><dd>{{ summary.affected }}<small> 单</small></dd></div>
        <div><dt>预计最大延误</dt><dd>{{ minutes(summary.maximum) }}</dd></div>
        <div><dt>可能错过收货时间</dt><dd>{{ summary.missed }}<small> 单</small></dd></div>
      </dl>
      <div class="impact-order-flow">
        <div><h3>需核对的配送任务</h3><small>按已知停靠顺序呈现 · 预计时间来自本次分析</small></div>
        <ol v-if="orderedImpacts.length" aria-label="受影响任务顺序">
          <li v-for="impact in orderedImpacts" :key="impact.order_no">
            <button type="button" :title="impact.order_no" :aria-pressed="selected === impact.order_no" @click="$emit('select', impact.order_no)" class="impact-task">
              <span class="impact-task-index"><MapPin :size="13" aria-hidden="true" />{{ impact.sequence != null ? `第 ${impact.sequence} 站` : '顺序待确认' }}</span>
              <strong>{{ name(impact.order_no) }}</strong>
              <span>预计 {{ time(impact.updated_eta) }} · 延误 {{ minutes(impact.delay_minutes) }}</span>
              <span :class="{ 'impact-task-risk': impact.risk_type !== 'NONE' }">{{ impact.risk_type === 'HARD_CONSTRAINT_VIOLATION' ? '存在硬性约束风险' : impact.risk_type === 'SOFT_WINDOW_LATE' ? '可能错过收货时间' : '收货时间 ' + time(impact.latest_arrival) }}</span>
            </button>
          </li>
        </ol>
        <p v-else>当前分析未列出需要核对的任务。</p>
      </div>
    </template>
    <div v-else-if="incident" class="recovery-schematic">
      <div><h3>配送中断如何传导</h3><p>流程示意 · 实际受影响订单以分析结果为准</p></div>
      <ol>
        <li><i><MapPin :size="14" /></i><span>配送任务</span></li>
        <li class="schematic-alert"><i><TriangleAlert :size="15" /></i><span>异常发生</span></li>
        <li class="schematic-pending"><i><Route :size="15" /></i><span>后续任务待分析</span></li>
      </ol>
    </div>
  </section>
</template>
