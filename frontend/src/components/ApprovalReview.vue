<script setup lang="ts">
import { computed } from "vue";
import type { Schema } from "../api/types";
import { time } from "../lib/format";
const props = defineProps<{ plan: Schema["PlanOutput"]; now: number }>();
const review = computed(() => props.plan.approval_review);
const titles = {
  NOT_RECORDED: "未记录自动审核",
  REQUIRES_MANUAL: "转人工审核",
  AUTO_APPROVED: "规则自动审核通过",
  MANUAL_APPROVED: "调度员已批准",
};
const actors = {
  NONE: "按当前状态执行",
  DISPATCHER: "调度员",
  DRIVER: "司机",
  RECOMPUTE: "核实并重新计算",
};
const waiting = computed(() => props.plan.status === "APPROVED_PENDING_ACK");
const receiptsComplete = computed(() => !!review.value &&
  review.value.required_driver_count > 0 &&
  review.value.accepted_driver_count >= review.value.required_driver_count);
const handoff = computed(() => {
  if (props.plan.status === "ACTIVE") return "新方案执行中";
  if (expired.value) return "确认期限已结束";
  if (waiting.value) return receiptsComplete.value ? "所有司机已确认，等待业务复核" : "等待相关司机确认";
  if (props.plan.status === "PENDING_APPROVAL") return "等待调度员确认";
  return "请核对方案当前状态";
});
const deadline = computed(() => review.value?.reservation_expires_at);
const expired = computed(
  () =>
    waiting.value &&
    (Date.parse(props.plan.expires_at) <= props.now ||
      (!!deadline.value && Date.parse(deadline.value) <= props.now)),
);
const remaining = computed(() =>
  deadline.value
    ? Math.max(0, Math.ceil((Date.parse(deadline.value) - props.now) / 1000))
    : null,
);
</script>
<template>
  <section v-if="review" class="approval-review" aria-label="审核与接收进度">
    <header>
      <strong>审核与接收进度</strong><span>{{ titles[review.decision] }}</span>
    </header>
    <p class="approval-stage">{{ handoff }}</p>
    <p
      v-if="!['PENDING_APPROVAL', 'APPROVED_PENDING_ACK'].includes(plan.status)"
      class="review-note"
    >
      审核记录仅供追溯，当前方案状态：{{
        plan.status === "ACTIVE" ? "已生效" : "非待处理候选"
      }}。
    </p>
    <ul>
      <li v-for="reason in review.reasons" :key="reason">{{ reason }}</li>
    </ul>
    <p>
      <b>下一步 · {{ expired ? "刷新核实" : actors[review.next_actor] }}</b
      ><br />{{
        expired
          ? "确认窗口已结束，请刷新核实状态；不要按旧候选执行。"
          : review.next_step
      }}
    </p>
    <div v-if="waiting && !expired" class="review-receipts">
      <span
        >司机接收 {{ review.accepted_driver_count }} /
        {{ review.required_driver_count }}</span
      >
      <span v-if="deadline"
        >确认剩余 {{ remaining }} 秒 · 截止
        {{ time(deadline) }}</span
      >
      <span v-else>确认期限未返回，请刷新核实。</span>
    </div>
    <details v-if="review.policy || review.reviewed_at">
      <summary>审核记录</summary>
      <small
        >{{ review.policy || "人工审核"
        }}<template v-if="review.reviewed_at">
          · {{ new Date(review.reviewed_at).toLocaleString("zh-CN") }}</template
        ></small
      >
    </details>
  </section>
</template>
<style scoped>
.approval-review {
  margin-block: 14px;
  padding: 16px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--surface, var(--paper));
  color: var(--ink);
  font-size: 13px;
  line-height: 1.7;
}
header {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
header span {
  color: var(--forest);
}
.approval-stage { color: var(--info); font-weight: 700; }
ul {
  margin: 10px 0;
  padding-left: 18px;
}
p {
  margin: 10px 0;
}
.review-receipts {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 10px;
  background: var(--paper-2);
  border-radius: 8px;
}
.review-note,
small {
  color: var(--muted);
}
details {
  margin-top: 10px;
}
</style>
