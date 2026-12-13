<script setup lang="ts">
import { nextTick, onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import { ArrowRight, ArrowUpRight, Eye, EyeOff, ShieldCheck, Truck } from "lucide-vue-next";
import { useOps } from "../stores/ops";
import { activeTheme, mapThemes, saveTheme } from "../components/maps/mapThemes";

const ops = useOps();
const router = useRouter();
const username = ref("");
const password = ref("");
const showPassword = ref(false);
const demoScenario = ref<"legacy" | "wuhan" | null>(null);
const introComplete = ref(false);
const routeMotion = ref<SVGAnimateMotionElement>();

onMounted(async () => {
  const startup = document.getElementById("startup-intro")?.getAnimations()[0];
  if (startup) await startup.finished.catch(() => undefined);
  introComplete.value = true;
  await nextTick();
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) routeMotion.value?.beginElement();
});

async function login() {
  await ops.login(username.value, password.value);
  password.value = "";
  showPassword.value = false;
  if (ops.user) router.push(ops.isDriver ? "/driver" : "/overview");
}

async function demo(role: "DISPATCHER" | "DRIVER") {
  if (!demoScenario.value) return;
  await ops.demo(role, demoScenario.value);
  router.push(role === "DRIVER" ? "/driver" : "/overview");
}

function chooseScenario(scenario: "legacy" | "wuhan") {
  demoScenario.value = demoScenario.value === scenario ? null : scenario;
}
</script>

<template>
  <main class="access-layout" :class="{ 'access-ready': introComplete }">
    <section class="access-brand" aria-labelledby="access-title" data-startup-target>
      <div class="access-wordmark"><span class="brand-symbol" aria-hidden="true"><i /><i /><i /></span>运筹助手</div>
      <div class="access-story">
        <h1 id="access-title">让每一次配送，<br />依然<span>有序</span>。</h1>
        <p>车队调度、配送异常与恢复决策</p>
      </div>
      <svg class="access-graphic" viewBox="0 0 860 570" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
        <defs>
          <linearGradient id="access-route-ink" x1="0" y1="1" x2="1" y2="0">
            <stop offset="0" stop-color="var(--login-route)" stop-opacity=".25" />
            <stop offset=".48" stop-color="var(--login-route)" />
            <stop offset="1" stop-color="var(--hero-text)" />
          </linearGradient>
          <path id="access-route-motion" pathLength="1" d="M-28 550 234 358Q271 331 322 331H439Q487 331 522 303L708 151Q738 127 784 127H895" />
        </defs>
        <path class="access-district" d="M-18 471 236 283 369 283 333 244 527 88 630 88 481 210 604 210 785 64 893 64 893 146 622 359 473 359 298 491Z" />
        <path class="access-district district-secondary" d="M465 586 587 486 737 486 890 370 890 568 840 617Z" />
        <g class="access-streets" fill="none">
          <path d="M-42 484 231 281Q270 254 318 254H412Q454 254 487 228L677 71Q715 40 763 40H890" />
          <path d="M85 610 329 432Q358 410 402 410H478Q531 410 568 380L746 238Q780 211 824 211H877" />
          <path d="M267 608 476 451Q511 424 557 424H668Q713 424 747 396L892 281" />
          <path d="M328 255 409 311Q438 331 463 360L518 421" />
          <path d="M599 132 686 191Q706 205 726 232L791 320" />
          <path d="M594 573 672 515Q697 496 731 496H890" />
        </g>
        <use href="#access-route-motion" class="access-route-base" />
        <use href="#access-route-motion" class="access-route-main" />
        <path class="access-route-branch" d="M439 331H493Q536 331 569 352L650 404Q672 418 703 418H758" />
        <g class="access-junctions">
          <circle cx="310" cy="332" r="12" /><circle cx="310" cy="332" r="4" />
          <circle cx="439" cy="331" r="17" /><circle cx="439" cy="331" r="5" />
          <circle cx="650" cy="199" r="11" /><circle cx="650" cy="199" r="4" />
          <circle cx="758" cy="418" r="9" /><circle cx="758" cy="418" r="3" />
        </g>
        <circle class="access-flow" r="5"><animateMotion ref="routeMotion" dur="3.8s" begin="indefinite" repeatCount="1"><mpath href="#access-route-motion" /></animateMotion></circle>
      </svg>
      <div class="access-brand-rule" aria-hidden="true"></div>
    </section>

    <section class="access-panel" aria-labelledby="access-form-title">
      <label class="access-theme">界面主题
        <select aria-label="界面主题" :value="activeTheme.id" @change="saveTheme(($event.target as HTMLSelectElement).value)">
          <option v-for="theme in mapThemes" :key="theme.id" :value="theme.id">{{ theme.name }}</option>
        </select>
      </label>
      <div class="access-content">
        <header><h2 id="access-form-title">进入工作空间</h2><p>使用调度员或司机账号登录。</p></header>
        <form class="access-form" @submit.prevent="login">
          <div class="access-field">
            <label for="work-account">工作账号</label>
            <input id="work-account" v-model="username" autocomplete="username" placeholder="请输入工作账号" required maxlength="128" />
          </div>
          <div class="access-field">
            <label for="work-password">登录密码</label>
            <div class="access-secret">
              <input id="work-password" v-model="password" :type="showPassword ? 'text' : 'password'" autocomplete="current-password" placeholder="请输入密码" required maxlength="256" />
              <button type="button" class="access-password-toggle" :aria-label="showPassword ? '隐藏密码' : '显示密码'" aria-controls="work-password" @click="showPassword = !showPassword">
                <EyeOff v-if="showPassword" :size="18" aria-hidden="true" /><Eye v-else :size="18" aria-hidden="true" />
              </button>
            </div>
          </div>
          <p v-if="ops.error" class="access-error" role="alert">{{ ops.error }}</p>
          <button type="submit" class="access-submit" :disabled="ops.busy" :aria-busy="ops.busy">
            {{ ops.busy ? "正在登录…" : "登录工作空间" }} <ArrowRight :size="18" aria-hidden="true" />
          </button>
        </form>
        <section class="access-demo" aria-labelledby="access-demo-title">
          <h3 id="access-demo-title">使用演示数据</h3>
          <div class="access-demo-options">
            <button type="button" :aria-expanded="demoScenario === 'legacy'" aria-controls="access-roles" @click="chooseScenario('legacy')">体验独立演示空间 <ArrowUpRight :size="15" aria-hidden="true" /></button>
            <button type="button" :aria-expanded="demoScenario === 'wuhan'" aria-controls="access-roles" @click="chooseScenario('wuhan')">武汉配送演示 <ArrowUpRight :size="15" aria-hidden="true" /></button>
          </div>
          <Transition name="access-reveal">
            <div v-if="demoScenario" id="access-roles" class="access-roles">
              <p>{{ demoScenario === "wuhan" ? "在武汉底图上体验模拟配送任务。" : "使用本地样例体验完整配送流程。" }}配送数据来自项目样例。</p>
              <div>
                <button type="button" :disabled="ops.busy" @click="demo('DISPATCHER')"><ShieldCheck :size="16" aria-hidden="true" />调度员演示</button>
                <button type="button" :disabled="ops.busy" @click="demo('DRIVER')"><Truck :size="16" aria-hidden="true" />司机演示</button>
              </div>
            </div>
          </Transition>
        </section>
      </div>
    </section>
  </main>
</template>

<style src="./access.css" scoped></style>
