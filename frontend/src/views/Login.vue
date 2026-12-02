<script setup lang="ts">
import { onMounted, onUnmounted, ref } from "vue";
import { useRouter } from "vue-router";
import {
  ArrowRight,
  ArrowUpRight,
  LockKeyhole,
  Truck,
  ShieldCheck,
} from "lucide-vue-next";
import { useOps } from "../stores/ops";
import LoginCityBackground from "../components/design/LoginCityBackground.vue";
const ops = useOps(),
  router = useRouter(),
  username = ref(""),
  password = ref(""),
  showDemo = ref(false),
  wuhanDemo = ref(false);
const headlines = ["调度工作台", "异常协同", "路线恢复"];
const headlineIndex = ref(0);
const headlineListeners = new AbortController();
const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
let headlineTimer: number | undefined;

function syncHeadlineTimer() {
  window.clearInterval(headlineTimer);
  if (motion.matches) headlineIndex.value = 0;
  if (motion.matches || document.hidden) return;
  headlineTimer = window.setInterval(() => {
    headlineIndex.value = (headlineIndex.value + 1) % headlines.length;
  }, 2800);
}

onMounted(async () => {
  const intro = document.getElementById("startup-intro")?.getAnimations()[0];
  if (intro) await intro.finished.catch(() => undefined);
  const { signal } = headlineListeners;
  if (signal.aborted) return;
  motion.addEventListener("change", syncHeadlineTimer, { signal });
  document.addEventListener("visibilitychange", syncHeadlineTimer, { signal });
  syncHeadlineTimer();
});
onUnmounted(() => {
  headlineListeners.abort();
  window.clearInterval(headlineTimer);
});

async function login() {
  await ops.login(username.value, password.value);
  password.value = "";
  if (ops.user) router.push(ops.isDriver ? "/driver" : "/overview");
}
async function demo(role: "DISPATCHER" | "DRIVER") {
  await ops.demo(role, wuhanDemo.value ? "wuhan" : "legacy");
  router.push(role === "DRIVER" ? "/driver" : "/overview");
}
</script>
<template>
  <div class="login-backdrop">
    <LoginCityBackground />
    <main class="login-page">
      <section class="login-visual" data-startup-target>
        <div class="login-wordmark">
          <span class="brand-symbol"><i /><i /><i /></span>运筹助手
          <span>YUNCHOU</span>
        </div>
        <div class="login-story">
          <span class="eyebrow">运筹助手 · 城市配送</span>
          <h1 aria-label="城市配送调度工作台">
            城市配送
            <span class="login-headline-phrase" aria-hidden="true">
              <Transition name="login-phrase" mode="out-in">
                <strong :key="headlineIndex">{{
                  headlines[headlineIndex]
                }}</strong>
              </Transition>
            </span>
          </h1>
          <p>
            城市配送异常处置与最小扰动恢复。<br />查看任务、上报异常并确认配送调整。
          </p>
        </div>
        <figure class="login-city-photo">
          <img src="/images/city.png" alt="城市与配送仓库的微缩场景" />
          <figcaption>城市配送场景示意</figcaption>
        </figure>
      </section>
      <section class="login-form-side">
        <div class="login-form-wrap">
          <h2>进入工作空间</h2>
          <p>使用调度员或司机账号登录。</p>
          <form @submit.prevent="login">
            <label
              >工作账号<input
                v-model="username"
                autocomplete="username"
                placeholder="请输入调度员或司机账号"
                required
                maxlength="128" /></label
            ><label
              >登录密码<input
                v-model="password"
                type="password"
                autocomplete="current-password"
                placeholder="请输入密码"
                required
                maxlength="256"
            /></label>
            <div class="login-security">
              <LockKeyhole :size="14" /> 角色由业务服务验证，密码仅用于本次登录
            </div>
            <button
              type="submit"
              class="login-cta full"
              :disabled="ops.busy"
              :aria-busy="ops.busy"
              :aria-label="ops.busy ? '正在连接…' : '登录工作空间'"
            >
              <span class="login-cta-fill" aria-hidden="true" />
              <span class="login-cta-labels" aria-hidden="true">
                <span class="login-cta-rest">{{
                  ops.busy ? "正在连接…" : "登录工作空间"
                }}</span>
                <span class="login-cta-hover">进入调度工作台</span>
              </span>
              <span class="login-cta-tile" aria-hidden="true">
                <ArrowRight :size="17" />
              </span>
            </button>
          </form>
          <div class="login-divider"><span>探索产品体验</span></div>
          <button
            class="secondary full"
            @click="
              wuhanDemo = false;
              showDemo = !showDemo;
            "
          >
            体验独立演示空间 <ArrowUpRight :size="17" />
          </button>
          <button
            class="secondary full wuhan-demo-entry"
            @click="
              wuhanDemo = true;
              showDemo = true;
            "
          >
            武汉联调本地样例 <ArrowUpRight :size="17" />
          </button>
          <div v-if="showDemo" class="demo-choices">
            <b v-if="wuhanDemo">武汉模拟配送 · 本地样例</b>
            <p>此模式使用独立样例，所有指标均为演示数据，不连接后端。</p>
            <button @click="demo('DISPATCHER')">
              <ShieldCheck :size="18" /> 调度员演示
              <ArrowRight :size="16" /></button
            ><button @click="demo('DRIVER')">
              <Truck :size="18" /> 司机演示 <ArrowRight :size="16" />
            </button>
          </div>
          <div class="login-footnote">
            <span class="status-dot" /> SIMULATION 环境
          </div>
        </div>
      </section>
    </main>
  </div>
</template>
