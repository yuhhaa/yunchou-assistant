// Node 24 entry point. TLS terminates at the team's reverse proxy / load balancer.
import http from "node:http";
import https from "node:https";
import { readFile, realpath } from "node:fs/promises";
import { resolve, extname, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { createAmapMiddleware, createRoadMiddleware } from "./amapProxy.ts";

const mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".json": "application/json",
};
function json(res, status, error) {
  if (res.destroyed || res.writableEnded) return;
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(error));
}
export function configuration(env = process.env) {
  const origin = new URL(env.PUBLIC_ORIGIN || "");
  const api = new URL(env.API_UPSTREAM || "http://api:8000");
  const clean = (url) =>
    !url.username &&
    !url.password &&
    url.pathname === "/" &&
    !url.search &&
    !url.hash;
  if (
    !clean(origin) ||
    !(
      origin.protocol === "https:" ||
      (origin.protocol === "http:" &&
        ["127.0.0.1", "localhost", "[::1]"].includes(origin.hostname))
    )
  )
    throw Error("INVALID_PUBLIC_ORIGIN");
  if (!clean(api) || !["http:", "https:"].includes(api.protocol))
    throw Error("INVALID_API_UPSTREAM");
  // Team-proxy mode is intentionally not part of this production gateway.
  if (env.AMAP_PROXY_TARGET) throw Error("USE_DIRECT_SERVER_MAP_CREDENTIAL");
  return { origin, api, dist: resolve(env.STATIC_ROOT || "dist") };
}
export function createGateway(config = configuration()) {
  const amap = createAmapMiddleware({ localOnly: false });
  const road = createRoadMiddleware({ localOnly: false });
  // Per-process/global bounds also apply behind a load balancer, without trusting
  // caller-controlled X-Forwarded-For. Scale quotas deliberately when adding replicas.
  let windowStart = Date.now(),
    mapRequests = 0,
    mapActive = 0;
  return http.createServer({ maxHeaderSize: 16384 }, async (req, res) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("X-Frame-Options", "DENY");
    try {
      if (req.url === "/healthz" && req.method === "GET")
        return json(res, 200, {
          status: "ALIVE",
          component: "web-gateway",
          business_readiness: "CHECK_API_READY_SEPARATELY",
        });
      if (req.headers.host?.toLowerCase() !== config.origin.host.toLowerCase())
        return json(res, 403, { error: "HOST_NOT_ALLOWED" });
      if (req.headers.origin && req.headers.origin !== config.origin.origin)
        return json(res, 403, { error: "ORIGIN_NOT_ALLOWED" });
      if (
        !req.url ||
        req.url.length > 8192 ||
        !req.url.startsWith("/") ||
        req.url.startsWith("//")
      )
        return json(res, 400, { error: "BAD_PATH" });
      const pathname = req.url.split("?")[0];
      if (/%2e|%2f|%5c|\\|\.\./i.test(pathname))
        return json(res, 400, { error: "BAD_PATH" });
      if (pathname.startsWith("/_AMap")) {
        if (req.headers["sec-fetch-site"] === "cross-site")
          return json(res, 403, { error: "ORIGIN_NOT_ALLOWED" });
        if (
          pathname !== "/_AMapService/_status" &&
          !req.headers.referer &&
          !req.headers.origin
        )
          return json(res, 403, { error: "MAP_ORIGIN_REQUIRED" });
        if (Date.now() - windowStart >= 60000) {
          windowStart = Date.now();
          mapRequests = 0;
        }
        if (++mapRequests > 180 || mapActive >= 8)
          return json(res, 429, { error: "MAP_RATE_LIMITED" });
        mapActive++;
        res.once("close", () => {
          mapActive--;
        });
        return road(req, res, () =>
          amap(req, res, () => json(res, 404, { error: "NOT_FOUND" })),
        );
      }
      if (pathname.startsWith("/api/")) {
        if (!pathname.startsWith("/api/v1/"))
          return json(res, 404, { error: "NOT_FOUND" });
        if (
          ![
            "GET",
            "POST",
            "PUT",
            "DELETE",
            "PATCH",
            "HEAD",
            "OPTIONS",
          ].includes(req.method)
        )
          return json(res, 405, { error: "METHOD_NOT_ALLOWED" });
        const chunks = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > (req.url.split("?")[0] === "/api/v1/speech/transcriptions" ? 1400000 : 1024 * 1024))
            return json(res, 413, { error: "BODY_TOO_LARGE" });
          chunks.push(chunk);
        }
        const headers = {
          Accept: "application/json",
          "Accept-Encoding": "identity",
        };
        for (const name of [
          "authorization",
          "content-type",
          "idempotency-key",
          "x-request-id",
        ])
          if (req.headers[name]) headers[name] = req.headers[name];
        const target = new URL(req.url, config.api);
        const client = target.protocol === "https:" ? https : http;
        const upstream = client.request(
          target,
          { method: req.method, headers, timeout: 65000 },
          (response) => {
            if (response.statusCode >= 300 && response.statusCode < 400) {
              response.resume();
              return json(res, 502, { error: "API_UPSTREAM_REDIRECT" });
            }
            const body = [];
            let received = 0;
            response.on("data", (chunk) => {
              received += chunk.length;
              if (received > 8 * 1024 * 1024) upstream.destroy();
              else body.push(chunk);
            });
            response.on("error", () =>
              json(res, 502, { error: "API_UPSTREAM_UNAVAILABLE" }),
            );
            response.on("end", () => {
              if (res.writableEnded || res.destroyed) return;
              res.writeHead(response.statusCode || 502, {
                "Content-Type":
                  response.headers["content-type"] || "application/json",
                "Cache-Control": "no-store",
              });
              res.end(Buffer.concat(body));
            });
          },
        );
        upstream.on("timeout", () => upstream.destroy());
        upstream.on("error", () =>
          json(res, 502, { error: "API_UPSTREAM_UNAVAILABLE" }),
        );
        res.once("close", () => {
          if (!res.writableEnded) upstream.destroy();
        });
        upstream.end(Buffer.concat(chunks));
        return;
      }
      if (!["GET", "HEAD"].includes(req.method))
        return json(res, 405, { error: "METHOD_NOT_ALLOWED" });
      const decoded = decodeURIComponent(pathname);
      // Hash-router application: no catch-all HTML for unknown paths or dotfiles.
      if (
        !(
          decoded === "/" ||
          decoded === "/index.html" ||
          decoded === "/favicon.svg" ||
          /^\/(assets|images|maps)\/[a-zA-Z0-9_./-]+$/.test(decoded)
        ) ||
        decoded.split("/").some((s) => s.startsWith("."))
      )
        return json(res, 404, { error: "NOT_FOUND" });
      const root = await realpath(config.dist);
      const file = await realpath(
        resolve(root, decoded === "/" ? "index.html" : "." + decoded),
      );
      if (!file.startsWith(root + sep))
        return json(res, 404, { error: "NOT_FOUND" });
      const content = await readFile(file);
      res.writeHead(200, {
        "Content-Type": mime[extname(file)] || "application/octet-stream",
        "Cache-Control": decoded.startsWith("/assets/")
          ? "public, max-age=31536000, immutable"
          : "no-cache",
      });
      res.end(req.method === "HEAD" ? undefined : content);
    } catch {
      json(res, 404, { error: "NOT_FOUND" });
    }
  });
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    const server = createGateway();
    server.requestTimeout = 15000;
    server.headersTimeout = 10000;
    server.listen(
      Number(process.env.PORT || 8080),
      process.env.HOST || "127.0.0.1",
      () => console.log("web-gateway listening"),
    );
    const stop = () => {
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(1), 10000).unref();
    };
    process.on("SIGTERM", stop);
    process.on("SIGINT", stop);
  } catch {
    console.error(
      "Web gateway configuration invalid; check private deployment configuration.",
    );
    process.exitCode = 1;
  }
}
