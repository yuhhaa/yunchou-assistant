<script setup lang="ts">
import { useRoute, useRouter } from "vue-router";
import {
  ArrowUpRight,
  Bell,
  CircleHelp,
  LogOut,
  Menu,
  RefreshCw,
  MessageSquareText,
  Map,
  Route as RouteIcon,
  X,
  ArrowRight,
  CheckCircle2,
  AlertTriangle,
} from "lucide-vue-next";
import { computed, ref } from "vue";
import { useOps } from "./stores/ops";
import Assistant from "./components/Assistant.vue";
import { label } from "./lib/format";
import { activeTheme, mapThemes, saveTheme } from "./components/maps/mapThemes";
const ops = useOps(),
  route = useRoute(),
  router = useRouter(),
  menu = ref(false);
const links = [
  { to: "/overview", title: "城市总览", icon: Map },
  { to: "/incidents", title: "异常工作台", icon: AlertTriangle },
  { to: "/plans", title: "恢复方案", icon: RouteIcon },
] as const;
const activeLinkIndex = computed(() =>
  links.findIndex(({ to }) => to === route.path),
);
const environment = computed(() => {
  if (ops.mode === "demo") return "演示模式";
  return ops.context?.clock_mode === "SIMULATION" ? "业务仿真" : "业务连接";
});
function logout() {
  ops.assistantOpen = false;
  ops.logout();
  router.push("/login");
}
</script>
<template>
  <div
    class="app operations-app"
    :class="{
      'driver-app': ops.isDriver,
      'overview-app': route.path === '/overview',
      'collaboration-open':
        ops.assistantOpen && !!ops.user && route.path !== '/login',
    }"
  >
    <header v-if="route.path !== '/login' && ops.user" class="app-header">
      <RouterLink :to="ops.isDriver ? '/driver' : '/overview'" class="brand"
        ><span class="brand-symbol"><i /><i /><i /></span
        ><strong>运筹助手</strong></RouterLink
      >
      <span v-if="ops.isDriver" class="driver-header-role">司机工作空间</span>
      <nav
        v-if="!ops.isDriver"
        class="pill-nav"
        aria-label="工作空间导航"
        :class="{ open: menu }"
        :style="{ '--active-tab': activeLinkIndex }"
      >
        <span v-show="activeLinkIndex >= 0" class="pill-nav-lens" aria-hidden="true" />
        <RouterLink
          v-for="{ to, title, icon } in links"
          :key="to"
          :to="to"
          @click="menu = false"
        >
          <component :is="icon" :size="16" :stroke-width="1.8" aria-hidden="true" />
          <span>{{ title }}</span>
        </RouterLink>
      </nav>
      <div class="header-actions" aria-label="工作空间工具">
        <span class="environment"
          ><span class="status-dot" />
          {{ environment }}</span
        >
        <label class="theme-picker">
          <select aria-label="界面主题" :value="activeTheme.id" @change="saveTheme(($event.target as HTMLSelectElement).value)">
            <option v-for="theme in mapThemes" :key="theme.id" :value="theme.id">{{ theme.name }}</option>
          </select>
        </label>
        <button
          class="icon-button refresh"
          aria-label="刷新业务数据"
          :disabled="ops.busy"
          @click="ops.guard(ops.refresh)"
        >
          <RefreshCw :size="17" :class="{ spinning: ops.busy }" /></button
        ><button
          class="icon-button"
          aria-label="打开智能助手"
          :aria-expanded="ops.assistantOpen"
          title="事件协同"
          @click="ops.assistantOpen = !ops.assistantOpen"
        >
          <MessageSquareText :size="19" /><span
            class="collaboration-entry-label"
            >事件协同</span
          ></button
        ><button class="user-button" @click="logout" title="退出登录">
          <span>{{ ops.isDriver ? "司" : "调" }}</span
          ><span class="user-name">{{ ops.user.username }}</span
          ><LogOut :size="15" /></button
        ><button
          v-if="!ops.isDriver"
          class="icon-button menu-toggle"
          aria-label="展开导航"
          @click="menu = !menu"
        >
          <Menu :size="20" />
        </button>
      </div>
    </header>
    <div v-if="ops.error && route.path !== '/login'" class="feedback error" role="alert">
      <AlertTriangle :size="18" /><span :title="ops.errorReference || undefined">{{ ops.error }}</span
      ><button
        class="icon-button"
        aria-label="关闭错误提示"
        @click="ops.error = ''"
      >
        <X :size="16" />
      </button>
    </div>
    <div v-if="ops.notice" class="feedback notice" role="status">
      <CheckCircle2 :size="18" /><span>{{ ops.notice }}</span
      ><button
        class="icon-button"
        aria-label="关闭提示"
        @click="ops.notice = ''"
      >
        <X :size="16" />
      </button>
    </div>
    <div
      v-if="ops.user && (ops.pending || ops.pendingJob)"
      class="recovery-banner"
    >
      <span :title="ops.pendingJob || ops.pending?.key">有一项操作需要核实结果</span
      ><button @click="ops.recover" :disabled="ops.busy">
        查询原操作 <ArrowRight :size="14" /></button
      ><button
        v-if="ops.pending"
        @click="ops.retryPending"
        :disabled="ops.busy"
      >
        重试原操作
      </button>
    </div>
    <details v-if="ops.recoveryResult" class="recovery-result">
      <summary>原操作查询详情</summary>
      <pre>{{ ops.recoveryResult }}</pre>
    </details>
    <div v-if="ops.pendingJob" class="task-banner" role="status">
      <RefreshCw :size="15" :class="{ spinning: ops.busy }" /><span
        >{{
          ops.job?.job_id === ops.pendingJob
            ? label(ops.job.job_status)
            : "等待任务状态"
        }}
        </span
      ><small :title="ops.pendingJob">正在等待业务服务返回结果</small>
    </div>
    <RouterView /><Assistant />
    <footer v-if="route.path !== '/login' && !ops.isDriver" class="app-footer">
      <span>运筹助手</span
      ><span
        >配送异常处置 <i />
        {{
          ops.mode === "demo"
            ? "独立前端演示 · 所有指标为样例"
            : ops.context?.clock_mode === "SIMULATION" ? "业务仿真环境" : "已连接业务服务"
        }}</span
      >
    </footer>
  </div>
</template>
