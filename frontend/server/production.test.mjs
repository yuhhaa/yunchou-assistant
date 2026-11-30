import { test, mock } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import https from "node:https";
import { EventEmitter } from "node:events";
import { mkdtemp, writeFile, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { configuration, createGateway } from "./production.mjs";

test("production gateway: static isolation, fixed API forwarding and map credential boundaries", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "fleet-gateway-"));
  await mkdir(join(root, "assets"));
  await writeFile(join(root, "index.html"), "<html>TEST BUILD</html>");
  await writeFile(join(root, ".env"), "PRIVATE_TEST_VALUE");
  await writeFile(join(root, "assets", "app.js"), "TEST_ASSET");
  const backendCalls = [];
  const backend = http.createServer((req, res) => {
    backendCalls.push({ url: req.url, headers: req.headers });
    res.writeHead(202, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ data: { job_id: "TEST_JOB" } }));
  });
  await new Promise((resolve) => backend.listen(0, "127.0.0.1", resolve));
  const config = configuration({
    PUBLIC_ORIGIN: "http://127.0.0.1",
    API_UPSTREAM: `http://127.0.0.1:${backend.address().port}`,
    STATIC_ROOT: root,
  });
  const gateway = createGateway(config);
  await new Promise((resolve) => gateway.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${gateway.address().port}`;
  config.origin = new URL(base);
  t.after(async () => {
    mock.restoreAll();
    delete process.env.AMAP_SECURITY_JSCODE;
    gateway.closeAllConnections();
    backend.closeAllConnections();
    await Promise.all([
      new Promise((resolve) => gateway.close(resolve)),
      new Promise((resolve) => backend.close(resolve)),
    ]);
    await rm(root, { recursive: true, force: true });
  });
  await t.test(
    "static build and liveness are separate from business readiness",
    async () => {
      assert.equal(await (await fetch(base)).text(), "<html>TEST BUILD</html>");
      assert.equal(
        (await fetch(base + "/assets/app.js")).headers.get("cache-control"),
        "public, max-age=31536000, immutable",
      );
      const alive = await (await fetch(base + "/healthz")).json();
      assert.equal(alive.business_readiness, "CHECK_API_READY_SEPARATELY");
      assert.equal((await fetch(base + "/.env")).status, 404);
      assert.equal((await fetch(base + "/assets/.env")).status, 404);
    },
  );
  await t.test(
    "API preserves authorization and idempotency only for its fixed backend",
    async () => {
      const response = await fetch(base + "/api/v1/chat", {
        method: "POST",
        headers: {
          Authorization: "Bearer TEST_ONLY",
          "Idempotency-Key": "TEST_KEY",
          Cookie: "PRIVATE_COOKIE",
          "Content-Type": "application/json",
        },
        body: '{"message":"test"}',
      });
      assert.equal(response.status, 202);
      assert.equal(backendCalls.length, 1);
      assert.equal(backendCalls[0].headers.authorization, "Bearer TEST_ONLY");
      assert.equal(backendCalls[0].headers["idempotency-key"], "TEST_KEY");
      assert.equal(backendCalls[0].headers.cookie, undefined);
      assert.equal(
        (
          await fetch(base + "/api/v1/chat", {
            headers: { Origin: "https://other.example" },
          })
        ).status,
        403,
      );
      assert.equal(
        (
          await fetch(base + "/api/v1/chat", {
            method: "POST",
            body: "x".repeat(1024 * 1024 + 1),
          })
        ).status,
        413,
      );
      assert.equal(backendCalls.length, 1);
    },
  );
  await t.test(
    "map status does not claim configured without paired server credential",
    async () => {
      process.env.AMAP_SECURITY_JSCODE = "";
      assert.equal(
        (await (await fetch(base + "/_AMapService/_status")).json()).configured,
        false,
      );
      assert.equal(
        (
          await fetch(base + "/_AMapService/v3/test", {
            headers: { Referer: base + "/" },
          })
        ).status,
        503,
      );
    },
  );
  await t.test(
    "map requests reject unsafe paths and never forward business credentials",
    async () => {
      const fakeSecret = "a".repeat(32);
      process.env.AMAP_SECURITY_JSCODE = fakeSecret;
      const outgoing = [];
      mock.method(https, "get", (url, options, callback) => {
        outgoing.push({ url, options });
        const upstream = new EventEmitter();
        upstream.destroy = () => upstream.emit("error", Error("TEST"));
        queueMicrotask(() => {
          const response = new EventEmitter();
          response.statusCode = 200;
          response.headers = { "content-type": "application/json" };
          callback(response);
          response.emit("data", Buffer.from('{"status":"1"}'));
          response.emit("end");
        });
        return upstream;
      });
      assert.equal((await fetch(base + "/_AMapService/v3/test")).status, 403);
      assert.equal(
        (
          await fetch(base + "/_AMapService/v3/test?jscode=INJECTED", {
            headers: { Referer: base + "/" },
          })
        ).status,
        400,
      );
      const response = await fetch(base + "/_AMapService/v3/test", {
        headers: {
          Referer: base + "/",
          Authorization: "Bearer TEST_ONLY",
          Cookie: "PRIVATE_COOKIE",
        },
      });
      assert.equal(response.status, 200);
      assert.equal(outgoing.length, 1);
      assert.equal(outgoing[0].url.host, "restapi.amap.com");
      assert.equal(outgoing[0].url.searchParams.get("jscode"), fakeSecret);
      assert.equal(outgoing[0].options.headers.Authorization, undefined);
      assert.equal(outgoing[0].options.headers.Cookie, undefined);
      assert.equal(outgoing[0].options.headers.authorization, undefined);
      assert.equal(
        (await (await fetch(base + "/_AMapService/_status")).json()).mode,
        "server-proxy",
      );
      mock.restoreAll();
    },
  );
  await t.test(
    "upstream reflection is sanitized and map quota is bounded",
    async () => {
      mock.method(https, "get", (url, options, callback) => {
        const upstream = new EventEmitter();
        upstream.destroy = () => upstream.emit("error", Error("TEST"));
        queueMicrotask(() => {
          const response = new EventEmitter();
          response.statusCode = 200;
          response.headers = {};
          callback(response);
          response.emit("data", Buffer.from(process.env.AMAP_SECURITY_JSCODE));
          response.emit("end");
        });
        return upstream;
      });
      const response = await fetch(base + "/_AMapService/v3/test", {
        headers: { Referer: base + "/" },
      });
      assert.equal(response.status, 502);
      assert.equal(
        (await response.text()).includes(process.env.AMAP_SECURITY_JSCODE),
        false,
      );
      for (let i = 0; i < 181; i++) await fetch(base + "/_AMapService/_status");
      assert.equal((await fetch(base + "/_AMapService/_status")).status, 429);
    },
  );
});

test("production configuration rejects unsafe origins and credential URLs", () => {
  for (const PUBLIC_ORIGIN of [
    "http://public.example",
    "https://name:password@example.com",
    "https://example.com/path",
  ])
    assert.throws(() => configuration({ PUBLIC_ORIGIN }));
  assert.throws(() =>
    configuration({
      PUBLIC_ORIGIN: "https://example.com",
      API_UPSTREAM: "https://name:password@example.com",
    }),
  );
  assert.throws(() =>
    configuration({
      PUBLIC_ORIGIN: "https://example.com",
      AMAP_PROXY_TARGET: "https://other.example",
    }),
  );
});
