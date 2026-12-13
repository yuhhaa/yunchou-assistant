import { defineConfig, loadEnv } from "vite";
import vue from "@vitejs/plugin-vue";
import { existsSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { loadEnvFile } from "node:process";
import { amapDevelopmentProxy } from "./server/amapProxy";
export default defineConfig(({ mode, command }) => {
  if (command === "serve" && existsSync(".env.amap-server.local"))
    loadEnvFile(".env.amap-server.local");
  const env = loadEnv(mode, process.cwd(), "");
  const apiProxyTarget = env.API_PROXY_TARGET || "http://127.0.0.1:8000";
  const mapProxyTarget =
    command === "serve" ? env.AMAP_PROXY_TARGET?.trim() : undefined;
  if (mapProxyTarget) {
    const url = URL.parse(mapProxyTarget);
    if (
      !url ||
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.pathname !== "/" ||
      url.search ||
      url.hash
    )
      throw new Error("AMAP_PROXY_TARGET 必须是专用高德代理的 HTTPS 源站。");
    if (url.host === URL.parse(apiProxyTarget)?.host)
      throw new Error(
        "AMAP_PROXY_TARGET 与 API_PROXY_TARGET 必须使用不同的主机地址。",
      );
  }
  const dependencies = resolve("node_modules");
  if (
    Object.keys(env).some((name) =>
      /^VITE_.*AMAP.*(SECURITY|JSCODE|WEB_SERVICE_KEY)/i.test(name),
    )
  )
    throw new Error("高德安全密钥不得配置为 VITE_ 变量，请移至服务端配置。");
  return {
    plugins: [
      vue(),
      amapDevelopmentProxy({
        securityJsCode: env.AMAP_SECURITY_JSCODE ?? "",
        proxyTarget: mapProxyTarget ?? "",
      }),
    ],
    server: {
      host: "127.0.0.1",
      port: 5173,
      fs: {
        allow: [
          process.cwd(),
          ...(existsSync(dependencies) ? [realpathSync(dependencies)] : []),
        ],
      },
      watch: {
        ignored: [
          "**/playwright-report/**",
          "**/test-results/**",
          "**/screenshots/**",
        ],
      },
      proxy: {
        "/api": {
          target: apiProxyTarget,
          changeOrigin: true,
        },
      },
    },
  };
});
