import { createApp, defineAsyncComponent } from "vue";
import { createPinia } from "pinia";
import { createRouter, createWebHashHistory } from "vue-router";
import App from "./App.vue";
import Login from "./views/Login.vue";
import { useOps } from "./stores/ops";
import "@fontsource/manrope/latin-400.css";
import "@fontsource/manrope/latin-500.css";
import "@fontsource/manrope/latin-600.css";
import "@fontsource/manrope/latin-700.css";
import "@fontsource/dm-mono/latin-400.css";
import "./styles.css";
import "./components/maps/maps.css";
import "./workspace-upgrade.css";
import "./driver-responsive.css";
import "./components/maps/amap.css";
import "./design-upgrade.css";
import "./product-refinement.css";
import "./elegant-polish.css";
import "./readability.css";
import "./map-theme-ui.css";
import "./dispatch-layout.css";
import "./on-the-move.css";
import "./recovery-layout.css";
import "./operations-design.css";
import { applyAppTheme, savedTheme } from "./components/maps/mapThemes";
applyAppTheme(savedTheme().id);
// Lazy: Workspace now covers overview/incidents/plans/driver and keeps growing
// with each feature; loading it eagerly bloated the login page's bundle with
// code it never needs before a successful login.
const Workspace = defineAsyncComponent(() => import("./views/Workspace.vue"));
const router = createRouter({
  history: createWebHashHistory(),
  scrollBehavior: () => ({ top: 0 }),
  routes: [
    { path: "/", redirect: "/login" },
    { path: "/login", component: Login },
    ...["overview", "incidents", "plans", "driver"].map((path) => ({
      path: "/" + path,
      component: Workspace,
    })),
    { path: "/:pathMatch(.*)*", redirect: "/login" },
  ],
});
const app = createApp(App).use(createPinia());
router.beforeEach((to, from) => {
  const store = useOps();
  if (to.path !== from.path) store.cancelPolling();
  if (to.path !== "/login" && !store.user) return "/login";
  if (store.user && to.path !== "/login") {
    if (store.user.role === "DRIVER" && to.path !== "/driver") return "/driver";
    if (store.user.role === "DISPATCHER" && to.path === "/driver")
      return "/overview";
  }
});
app.use(router).mount("#app");

const intro = document.getElementById("startup-intro");
if (intro) {
  const listeners = new AbortController();
  const signal = listeners.signal;
  const dismiss = () => {
    listeners.abort();
    intro.remove();
  };
  if (
    matchMedia("(prefers-reduced-motion: reduce)").matches ||
    getComputedStyle(intro).visibility === "hidden"
  ) {
    dismiss();
  } else {
    intro.addEventListener(
      "animationend",
      (event) => {
        if (event.target === intro) dismiss();
      },
      { signal },
    );
    intro.addEventListener("click", dismiss, { signal });
    window.addEventListener("keydown", dismiss, { capture: true, signal });
    void router.isReady().then(
      () => {
        requestAnimationFrame(() => {
          if (!intro.isConnected) return;
          const frame = document.querySelector("[data-startup-target]");
          const bounds = frame?.getBoundingClientRect();
          if (!bounds?.width || bounds.bottom > innerHeight || bounds.top < 0)
            return;
          const edges = [
            bounds.top,
            innerWidth - bounds.right,
            innerHeight - bounds.bottom,
            bounds.left,
          ]
            .map((edge) => `${Math.round(Math.max(edge, 0))}px`)
            .join(" ");
          intro.style.setProperty("--startup-target", `inset(${edges} round 26px)`);
        });
      },
      () => {},
    );
  }
}
