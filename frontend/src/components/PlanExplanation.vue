<script setup lang="ts">
import { computed, ref, onMounted, onUnmounted } from "vue";
import type { Schema } from "../api/types";
const props = defineProps<{ plan: Schema["PlanOutput"]; invalid?: boolean }>();
const explanation = computed(() => props.plan.explanation);
const clock = ref(Date.now());
let timer: ReturnType<typeof setInterval> | undefined;
onMounted(() => {
  timer = setInterval(() => {
    clock.value = Date.now();
  }, 2000);
});
onUnmounted(() => clearInterval(timer));
const invalidForDisplay = computed(
  () =>
    props.invalid ||
    (["PENDING_APPROVAL", "APPROVED_PENDING_ACK"].includes(props.plan.status) &&
      Date.parse(props.plan.expires_at) <= clock.value),
);
const comparable = computed(
  () => !!explanation.value?.comparison_available && !invalidForDisplay.value,
);
</script>

<template>
  <section
    v-if="explanation"
    class="plan-explanation"
    aria-label="方案效果说明"
  >
    <header>
      <strong>方案效果说明</strong>
      <span
        v-if="comparable && explanation.recommended"
        class="explanation-tag"
        >{{
          plan.status === "APPROVED_PENDING_ACK" ? "已选方案" : "优先参考"
        }}</span
      >
    </header>
    <p>
      {{
        invalidForDisplay
          ? "方案有效期已结束，请刷新后再比较。"
          : explanation.summary
      }}
    </p>
    <dl>
      <div>
        <dt>预计迟到订单</dt>
        <dd>
          <span>{{
            comparable ? explanation.baseline_late_order_count : "—"
          }}</span>
          → <b>{{ plan.metrics.late_order_count }}</b
          ><small>单</small>
        </dd>
      </div>
      <div>
        <dt>预计总延误</dt>
        <dd>
          <span>{{
            comparable ? explanation.baseline_total_delay_minutes : "—"
          }}</span>
          → <b>{{ plan.metrics.total_delay_minutes }}</b
          ><small>分钟</small>
        </dd>
      </div>
    </dl>
    <small class="explanation-basis"
      >对比基准：本次异常发生后，继续原配送安排的预计结果。</small
    >
    <p v-if="comparable && explanation.recommended" class="explanation-reason">
      {{ explanation.recommendation_reason }}
    </p>
    <ul>
      <li v-for="note in explanation.tradeoffs" :key="note">{{ note }}</li>
    </ul>
    <footer>方案说明不代表批准或生效，状态以业务系统为准。</footer>
  </section>
</template>

<style scoped>
.plan-explanation {
  padding: 18px;
  margin-block: 14px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--surface, var(--paper));
  color: var(--ink);
  font-size: 13px;
  line-height: 1.75;
}
header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
}
strong {
  font-size: 15px;
}
.explanation-tag {
  background: var(--paper-2);
  color: var(--forest);
  padding: 2px 8px;
  border-radius: 5px;
  font-size: 12px;
}
p {
  margin: 0 0 12px;
}
dl {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
  margin: 12px 0;
}
dl > div {
  padding: 10px;
  background: var(--paper-2);
  border-radius: 7px;
}
dt {
  color: var(--ink-2);
  font-size: 12px;
}
dd {
  margin: 3px 0 0;
  color: var(--ink-2);
}
dd b {
  font-size: 22px;
  color: var(--ink);
}
dd span {
  font-variant-numeric: tabular-nums;
}
dd small {
  margin-left: 4px;
}
.explanation-basis,
footer {
  display: block;
  font-size: 12px;
  color: var(--muted);
}
.explanation-reason {
  margin-top: 12px;
  color: var(--forest);
}
ul {
  margin: 12px 0;
  padding-left: 18px;
}
li + li {
  margin-top: 5px;
}
footer {
  border-top: 1px solid var(--line);
  padding-top: 10px;
}
</style>
