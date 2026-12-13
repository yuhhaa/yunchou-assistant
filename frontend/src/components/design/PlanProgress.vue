<script setup lang="ts">
import { computed } from "vue";
import { Check, Circle, CircleDot } from "lucide-vue-next";
import type { Plan } from "../../api/types";
import { label } from "../../lib/format";

const props = defineProps<{ plan: Plan; invalid: boolean; completed: boolean }>();
const steps = ["等待调度员确认", "等待相关司机确认", "后端复核", "新方案执行中", "配送完成"];
const current = computed(() => {
  if (props.invalid) return -1;
  if (props.plan.status === "ACTIVE") return props.completed ? 4 : 3;
  if (props.plan.status === "APPROVED_PENDING_ACK") {
    const review = props.plan.approval_review;
    return review && review.required_driver_count > 0 && review.accepted_driver_count >= review.required_driver_count ? 2 : 1;
  }
  return props.plan.status === "PENDING_APPROVAL" ? 0 : -1;
});
</script>

<template>
  <section class="plan-progress" aria-label="审批与执行进度">
    <header><h2>审批与执行</h2><strong>{{ current >= 0 ? steps[current] : invalid ? '方案已失效' : label(plan.status) }}</strong></header>
    <ol>
      <li v-for="(step, index) in steps" :key="step" :class="{ done: current > index || (index === 4 && completed) }" :aria-current="current === index ? 'step' : undefined">
        <span><Check v-if="current > index || (index === 4 && completed)" :size="14" aria-hidden="true" /><CircleDot v-else-if="current === index" :size="14" aria-hidden="true" /><Circle v-else :size="12" aria-hidden="true" /></span>
        {{ step }}
      </li>
    </ol>
  </section>
</template>
