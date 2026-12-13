<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { useRouter } from "vue-router";
import {
  ArrowUp,
  ArrowUpRight,
  MapPin,
  MessageSquarePlus,
  X,
} from "lucide-vue-next";
import type { Schema } from "../api/types";
import { displayChatRequest } from "../lib/chat-state";
import { label } from "../lib/format";
import { canUpdateRoadReport } from "../services/maps/congestion";
import { useConversations } from "../stores/conversations";
import { useOps } from "../stores/ops";

import VoiceInput from "./VoiceInput.vue";
const voiceBusy = ref(false);
function voiceConfirmed(text: string) { message.value = [message.value.trim(), text].filter(Boolean).join("\n").slice(0, 4000); }
const ops = useOps();
const router = useRouter();
const history = useConversations();
const historyOpen = ref(false);
const historyQuery = ref("");
const message = ref("");
const input = ref<HTMLTextAreaElement>();
const feed = ref<HTMLElement>();
const currentIncident = computed(() => ops.workspace?.incident);
const incidentId = computed(
  () => ops.chatResult?.incident_id || ops.chatIncidentId,
);
function findIncident(id: string | null | undefined) {
  return currentIncident.value?.incident_id === id
    ? currentIncident.value
    : ops.incidents.find((incident) => incident.incident_id === id);
}
const relatedIncident = computed(() => findIncident(incidentId.value));
const relatedVehicleName = computed(() => {
  const id = relatedIncident.value?.vehicle_id;
  return ops.fleet.find((vehicle) => vehicle.vehicle_id === id)?.vehicle_no ||
    ops.context?.vehicles.find((vehicle) => vehicle.vehicle_id === id)?.vehicle_no ||
    "关联配送车辆";
});
const selectedOrder = computed(() =>
  ops.context?.orders.find((order) => order.order_no === ops.chatOrderNo),
);
const wuhanDemo = computed(
  () => ops.mode === "demo" && ops.demoScenario === "wuhan",
);
const modeLabel = computed(() =>
  ops.mode === "demo"
    ? "本地演示"
    : ops.runtime.agentMode === "deepseek"
      ? "DeepSeek"
      : ops.runtime.agentMode === "direct_ai"
        ? "直连模式"
        : ops.runtime.agentMode === "local"
          ? "本地规则"
          : "",
);
const contextReady = computed(
  () => ops.isDriver || !!(ops.chatOrderNo || incidentId.value),
);
const locked = computed(() => ops.busy || history.loading);
const canSend = computed(
  () =>
    contextReady.value &&
    !locked.value &&
    !voiceBusy.value &&
    !ops.chatHasPending &&
    !ops.chatHistoryIncomplete &&
    !historyOpen.value &&
    !!message.value.trim(),
);
const onsiteHint = computed(() => {
  if (relatedIncident.value && !canUpdateRoadReport(relatedIncident.value))
    return relatedIncident.value.event_type === "ROAD_DELAY"
      ? "当前事件暂不能修改路段"
      : "地图标注适用于道路延误";
  if (ops.mode === "api" && !incidentId.value && !selectedOrder.value)
    return "先关联订单或异常，即可打开标注。";
  return "";
});
const resultLink = computed(() => {
  const result = ops.chatResult;
  if (!result) return;
  if (ops.isDriver && ["WAITING_ACK", "ACTIVE"].includes(result.business_state))
    return { path: "/driver", label: "查看任务调整与执行反馈" };
  if (ops.isDriver || !result.incident_id) return;
  if (result.next_action === "VERIFY_WINDOW")
    return { path: "/incidents", label: "核实收货时间窗" };
  if (result.plan_ids.length) return { path: "/plans", label: "查看恢复候选" };
  return { path: "/incidents", label: "查看异常" };
});
const savedIncident = computed(() =>
  ops.chatResult?.incident_id &&
  relatedIncident.value?.incident_id === ops.chatResult.incident_id
    ? relatedIncident.value
    : undefined,
);
const returnedCalculation = computed(
  () =>
    ops.chatResult?.business_state === "PROCESSING" &&
    !ops.chatHasPending &&
    !ops.polling,
);
const infeasible = computed(
  () => ops.chatGeneration?.solution_status === "NO_FEASIBLE_PLAN_IN_SEARCH",
);
const reasons = computed(() => [
  ...new Set(
    ops.chatGeneration?.infeasible_reasons.map((reason) => reason.message),
  ),
]);
const historyMatches = computed(
  () =>
    !!history.selected &&
    history.selected.conversation_id === ops.conversationId,
);
const historyDate = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});
function historyTitle(item: Schema["ConversationOutput"]) {
  const named = ops.context?.orders.find((order) => order.order_no === item.selected_order_no)?.facts?.name;
  if (item.selected_order_no) return typeof named === "string" && named ? named + " · " + item.selected_order_no : item.selected_order_no;
  return item.incident_id ? label(findIncident(item.incident_id)?.event_type) : "未关联任务";
}
const visibleHistory = computed(() => {
  const query = historyQuery.value.trim().toLocaleLowerCase();
  return query
    ? history.items.filter((item) => [historyTitle(item), item.incident_id ?? ""].some((value) => value.toLocaleLowerCase().includes(query)))
    : history.items;
});

let returnFocus: HTMLElement | null = null;
watch(
  () => ops.assistantOpen,
  async (open) => {
    if (open) {
      returnFocus = document.activeElement as HTMLElement;
      await focusInput();
    } else {
      historyOpen.value = false;
      if (returnFocus?.isConnected) returnFocus.focus();
    }
  },
);
watch(
  () => [ops.user?.user_id, ops.chatOrderNo, ops.chatIncidentId],
  () => {
    message.value = "";
  },
);
watch(historyOpen, (open) => {
  if (open) {
    historyQuery.value = "";
    void history.loadList();
  }
});
watch(
  () => [ops.messages.length, ops.chatJob?.job_status, ops.chatResult],
  () => {
    const list = feed.value;
    if (
      list &&
      !historyOpen.value &&
      list.scrollHeight - list.scrollTop - list.clientHeight < 100
    )
      void scrollToLatest();
  },
);

async function focusInput() {
  await nextTick();
  input.value?.focus();
}
async function scrollToLatest() {
  await nextTick();
  if (feed.value && !historyOpen.value)
    feed.value.scrollTop = feed.value.scrollHeight;
}
function changeContext(orderNo: string, incident = "") {
  if (ops.chatOrderNo === orderNo && ops.chatIncidentId === incident) return;
  history.cancel();
  historyOpen.value = false;
  ops.setChatContext(orderNo, incident);
  message.value = "";
}
function startConversation() {
  history.cancel();
  historyOpen.value = false;
  ops.newConversation();
  message.value = "";
  void focusInput();
}
async function restoreConversation(item: Schema["ConversationOutput"]) {
  const draftText = ops.conversationId === item.conversation_id ? message.value : "";
  await history.restore(item);
  if (history.error || ops.conversationId !== item.conversation_id) return;
  historyOpen.value = false;
  message.value = draftText;
  await scrollToLatest();
  await focusInput();
}
function draft(text: string) {
  message.value = text;
  void focusInput();
}
function openOnsiteReport() {
  if (locked.value || ops.chatHasPending || onsiteHint.value) return;
  ops.onsiteRequest = {
    incidentId: incidentId.value || "",
    orderNo: ops.chatOrderNo || "",
    description: message.value.trim(),
  };
  ops.assistantOpen = false;
}
async function openResult(path: string) {
  await ops.guard(async () => {
    if (
      !ops.isDriver &&
      incidentId.value &&
      currentIncident.value?.incident_id !== incidentId.value
    )
      await ops.openIncident(incidentId.value);
    ops.assistantOpen = false;
    await router.push(path);
  });
}
async function send() {
  if (!canSend.value) return;
  const draftText = message.value;
  const sending = ops.chat(draftText.trim());
  void scrollToLatest();
  await sending;
  if (!ops.error && message.value === draftText) message.value = "";
  await scrollToLatest();
}
async function continueWorkflow() {
  const continuing = ops.continueChat();
  void scrollToLatest();
  await continuing;
  await scrollToLatest();
}
</script>

<template>
  <aside
    v-if="ops.assistantOpen && ops.user"
    class="assistant-panel"
    aria-label="事件协同"
    @keydown.esc.stop="ops.assistantOpen = false"
  >
    <header class="collaboration-header">
      <div>
        <b>事件协同</b><small v-if="modeLabel">{{ modeLabel }}</small>
      </div>
      <button
        class="icon-button"
        aria-label="新会话"
        title="新会话"
        :disabled="ops.busy"
        @click="startConversation"
      >
        <MessageSquarePlus :size="18" />
      </button>
      <button
        class="icon-button"
        aria-label="关闭助手"
        title="关闭助手"
        @click="ops.assistantOpen = false"
      >
        <X :size="18" />
      </button>
    </header>

    <div class="collaboration-view-tabs" role="group" aria-label="会话视图">
      <button type="button" :aria-pressed="!historyOpen" @click="historyOpen = false">当前会话</button>
      <button type="button" :aria-pressed="historyOpen" :aria-expanded="historyOpen" @click="historyOpen = !historyOpen">历史会话</button>
    </div>
    <section v-if="!historyOpen" class="collaboration-tools" aria-label="事件关联和操作">
      <div class="chat-context-controls">
        <label>
          关联订单
          <select
            :value="ops.chatOrderNo"
            :disabled="locked"
            @change="changeContext(($event.target as HTMLSelectElement).value)"
          >
            <option value="">请选择订单</option>
            <option
              v-if="ops.chatOrderNo && !selectedOrder"
              :value="ops.chatOrderNo"
            >
              {{ ops.chatOrderNo }}
            </option>
            <option
              v-for="order in ops.context?.orders"
              :key="order.order_no"
              :value="order.order_no"
            >
              {{ typeof order.facts.name === "string" && order.facts.name ? order.facts.name + " · " + order.order_no : order.order_no }}
            </option>
          </select>
        </label>
        <button
          v-if="currentIncident && incidentId !== currentIncident.incident_id"
          type="button"
          class="secondary"
          :disabled="locked"
          @click="changeContext('', currentIncident.incident_id)"
        >
          关联当前异常
        </button>
      </div>
      <div class="chat-context">
        <span v-if="relatedIncident">
          已关联 · {{ label(relatedIncident.event_type) }} ·
          {{ relatedVehicleName }}
        </span>
        <span v-else-if="incidentId" :title="incidentId">已关联配送异常</span>
        <span v-else-if="!contextReady">请选择关联订单或异常</span>
        <span v-else>{{
          ops.conversationId ? "继续当前会话" : "新异常描述"
        }}</span>
        <button
          v-if="ops.mode === 'api' || wuhanDemo"
          type="button"
          class="quiet map-report-button"
          aria-label="打开现场位置与拥堵路段"
          :title="onsiteHint || '地图标注拥堵'"
          :disabled="locked || ops.chatHasPending || !!onsiteHint"
          @click="openOnsiteReport"
        >
          <MapPin :size="15" />地图标注
        </button>
      </div>
      <small v-if="onsiteHint && contextReady" class="collaboration-hint">{{
        onsiteHint
      }}</small>
    </section>

    <div ref="feed" class="chat-feed">
      <section
        v-if="historyOpen"
        class="conversation-history"
        aria-label="历史会话列表"
      >
        <label v-if="history.items.length" class="history-filter">
          <span>筛选已加载会话</span>
          <input v-model="historyQuery" type="search" placeholder="搜索任务名称或订单编号" />
        </label>
        <p v-if="history.error" class="assistant-error" role="alert">
          {{ history.error }}
        </p>
        <p v-if="history.listLoading || history.loading" role="status">
          {{ history.loading ? "正在打开会话…" : "正在读取历史…" }}
        </p>
        <p v-else-if="!history.items.length">当前没有已保存会话。</p>
        <p v-else-if="!visibleHistory.length">没有匹配的会话，可更换关键词。</p>
        <button
          v-for="item in visibleHistory"
          :key="item.conversation_id"
          class="history-item"
          :aria-current="item.conversation_id === ops.conversationId ? 'true' : undefined"
          :disabled="history.loading || (ops.busy && !ops.polling)"
          @click="restoreConversation(item)"
        >
          <b>{{ historyTitle(item) }}</b>
          <time>{{ historyDate.format(new Date(item.created_at)) }}</time>
        </button>
        <button
          v-if="history.nextOffset !== null"
          class="quiet"
          :disabled="history.listLoading"
          @click="history.loadList(true)"
        >
          加载更多会话
        </button>
      </section>
      <template v-else>
        <div
          v-if="historyMatches && history.messagesNextOffset !== null"
          class="history-notice"
        >
          <p v-if="history.error" class="assistant-error" role="alert">
            {{ history.error }}
          </p>
          <button
            class="quiet"
            :disabled="locked"
            @click="history.restore(history.selected!, true)"
          >
            加载更早的消息
          </button>
        </div>
        <p
          v-if="ops.chatHistoryIncomplete"
          class="assistant-error"
          role="status"
        >
          请先加载活动轮次，再发送消息。
        </p>
        <p v-if="ops.error" class="assistant-error" role="alert" :title="ops.errorReference || undefined">
          {{ ops.error }}
        </p>
        <div
          v-if="!ops.messages.length && !ops.chatJob"
          class="assistant-empty"
        >
          <h3>{{ incidentId ? "补充异常信息" : "描述配送异常" }}</h3>
          <p v-if="relatedIncident">{{ relatedIncident.description }}</p>
          <div class="assistant-starters" aria-label="异常描述草稿">
            <button type="button" @click="draft('前方道路出现拥堵，')">
              道路拥堵
            </button>
            <button type="button" @click="draft('收货方希望调整收货时间，')">
              收货时间变化
            </button>
            <button type="button" @click="draft('车辆出现故障，')">
              车辆故障
            </button>
          </div>
        </div>

        <article
          v-for="(messageItem, index) in ops.messages"
          :key="index"
          class="chat-message"
          :class="messageItem.role"
        >
          <small>{{ messageItem.role === "user" ? "您" : "协作回复" }}</small>
          <p>
            {{
              messageItem.role === "user"
                ? displayChatRequest(messageItem.text)
                : messageItem.text
            }}
          </p>
        </article>
        <div
          v-if="ops.chatJob && (ops.polling || ops.chatHasPending)"
          class="job-progress"
          role="status"
        >
          <span class="status-dot" />
          {{
            ops.chatJob.job_type === "PLAN_GENERATION"
              ? "生成调整方案"
              : ops.chatJob.job_type === "IMPACT_ANALYSIS"
                ? "配送影响分析"
                : "异常协同"
          }}
          · {{ label(ops.chatJob.job_status) }}
        </div>
        <button
          v-if="ops.chatHasPending && !ops.polling"
          class="secondary full"
          :disabled="locked"
          @click="ops.recover"
        >
          恢复本轮查询
        </button>

        <section
          v-if="ops.chatResult"
          class="chat-business-result"
          aria-label="AI业务结果"
        >
          <b>{{ ops.chatStateLabel }}</b>
          <small v-if="returnedCalculation">关联计算已返回</small>
          <div
            v-if="savedIncident"
            class="chat-confirmed-facts"
            aria-label="已确认异常信息"
          >
            <span>{{ savedIncident.incident_id }}</span>
            <span
              >{{ label(savedIncident.event_type) }} ·
              {{ savedIncident.vehicle_id }}
              <template v-if="savedIncident.delay_minutes != null">
                · 延误 {{ savedIncident.delay_minutes }} 分钟</template
              >
            </span>
          </div>
          <div v-if="infeasible" class="chat-calculation-outcome">
            <b>未找到可行候选</b>
            <p v-for="reason in reasons" :key="reason">{{ reason }}</p>
          </div>
          <button
            v-if="ops.chatContinueLabel"
            class="secondary full result-action"
            :disabled="locked"
            @click="continueWorkflow"
          >
            {{ ops.chatContinueLabel }}
          </button>
          <button
            v-else-if="resultLink"
            class="secondary full result-action"
            :disabled="locked"
            @click="openResult(resultLink.path)"
          >
            {{ resultLink.label }} <ArrowUpRight :size="16" />
          </button>
          <small
            v-else-if="
              ['VERIFY_WINDOW', 'MANUAL_REVIEW', 'REFRESH_CONTEXT'].includes(
                ops.chatResult.next_action,
              )
            "
            >{{ label(ops.chatResult.next_action) }}</small
          >
        </section>
      </template>
    </div>

    <form v-if="!historyOpen" class="chat-compose" @submit.prevent="send">
      <VoiceInput :disabled="locked || ops.chatHasPending || ops.chatHistoryIncomplete" :demo="ops.mode === 'demo'" @busy="voiceBusy = $event" @confirmed="voiceConfirmed" />
      <textarea
        ref="input"
        v-model="message"
        aria-label="发送给智能助手"
        :placeholder="
          incidentId
            ? '补充情况，或询问下一步…'
            : '例如：前方拥堵，预计延误 20 分钟…'
        "
        @keydown.ctrl.enter.prevent="send"
        @keydown.meta.enter.prevent="send"
        maxlength="4000"
        required
      />
      <footer>
        <small>{{
          ops.isDriver ? "请在安全停车后操作" : "Ctrl+Enter 发送"
        }}</small>
        <button class="send-button" :disabled="!canSend" aria-label="发送消息">
          <ArrowUp :size="16" /><span>发送</span>
        </button>
      </footer>
    </form>
  </aside>
</template>

<style scoped>
.collaboration-tools {
  flex-shrink: 0;
  padding: 10px 18px 8px;
  border-bottom: 1px solid var(--line);
}

.collaboration-tools .chat-context-controls {
  align-items: end;
}

.collaboration-tools label {
  margin: 0;
  min-width: 0;
}

.collaboration-tools select {
  margin-top: 4px;
  min-height: 36px;
}

.collaboration-tools .secondary {
  min-height: 36px;
  padding: 5px 9px;
  white-space: nowrap;
}

.collaboration-tools .chat-context {
  align-items: center;
  justify-content: space-between;
  min-height: 40px;
  margin: 4px 0 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--ink-2);
  font-size: 12px;
  overflow-wrap: anywhere;
}

.map-report-button {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 34px;
  padding: 4px 0 4px 6px;
  white-space: nowrap;
  color: var(--ink);
}

.collaboration-hint {
  color: var(--muted);
}

.assistant-starters {
  flex-wrap: wrap;
  margin-top: 12px;
}

.assistant-starters button {
  padding-inline: 8px;
  border: 1px solid var(--line);
  border-radius: 6px;
}

.assistant-empty > p {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
  overflow: hidden;
}

.chat-business-result {
  display: grid;
  gap: 7px;
  padding: 12px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--paper-2);
}

.chat-business-result .chat-confirmed-facts,
.chat-business-result .chat-calculation-outcome {
  display: grid;
  gap: 4px;
  margin: 0;
  padding: 7px 0 0;
  border: 0;
  border-top: 1px solid var(--line);
  color: var(--ink-2);
  font-size: 12px;
  overflow-wrap: anywhere;
}

.result-action {
  min-height: 36px;
}

.chat-compose {
  padding-top: 10px;
}

.chat-compose textarea {
  min-height: 66px;
  margin: 0 0 8px;
}
</style>
