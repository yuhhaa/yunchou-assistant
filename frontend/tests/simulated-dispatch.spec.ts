import { readFileSync } from "node:fs";
import { expect, test } from "./test";

test("从地图设置模拟仓库和配送点，确认候选后在总览保留路线", async ({
  page,
}) => {
  await page.route("**/_AMapService/_status", (route) =>
    route.fulfill({ json: { configured: true } }),
  );
  await page.route("https://webapi.amap.com/maps?**", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: readFileSync("tests/fixtures/amap-sdk-stub.js", "utf8"),
    }),
  );
  let candidateRequests = 0;
  await page.route("**/_AMapRoad/driving?**", (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get("strategy") !== "10")
      return route.fulfill({ json: { status: "0" } });
    candidateRequests++;
    expect(params.get("origin")).toBe("114.290000,30.590000");
    expect(params.get("waypoints")).toBe("114.310000,30.610000");
    expect(params.get("destination")).toBe("114.350000,30.620000");
    return route.fulfill({
      json: {
        status: "1",
        route: {
          paths: [240, 160, 200, 160].map((duration, index) => ({
            duration: String(duration),
            distance: String(5000 + index * 750),
            steps: [
              {
                polyline: `114.29,30.59;114.${30 + (index % 3)},30.604;114.31,30.61;114.35,30.62`,
              },
            ],
          })),
        },
      },
    });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "武汉配送演示" }).click();
  await page.getByRole("button", { name: "调度员演示" }).click();
  const map = page.locator(".overview-live-map [data-test-double]");
  await page
    .getByRole("button", { name: "自定义模拟配送", exact: true })
    .click();
  await expect(map).toBeVisible();
  const panel = page.getByRole("region", { name: "自定义模拟配送" });
  const pick = (point: [number, number]) =>
    map.evaluate(
      (element, detail) =>
        element.dispatchEvent(new CustomEvent("test-map-pick", { detail })),
      point,
    );
  await panel.getByRole("button", { name: "添加仓库", exact: true }).click();
  await pick([114.29, 30.59]);
  await panel.getByRole("button", { name: "添加配送点", exact: true }).click();
  await pick([114.31, 30.61]);
  await panel.getByRole("button", { name: "添加配送点", exact: true }).click();
  await pick([114.35, 30.62]);
  await map
    .getByRole("button", { name: "模拟仓库 仓库 1", exact: true })
    .press("Enter");
  await map
    .getByRole("button", { name: "模拟配送点 配送点 1", exact: true })
    .press("Enter");
  await map
    .getByRole("button", { name: "模拟配送点 配送点 2", exact: true })
    .press("Enter");
  await panel.getByRole("button", { name: "规划路线", exact: true }).click();
  await expect(panel.getByRole("button", { name: /^路线 [123]/ })).toHaveCount(
    3,
  );
  await panel.getByRole("button", { name: /^路线 2/ }).click();
  await panel
    .getByRole("button", { name: "确认发起模拟配送", exact: true })
    .click();
  const active = page.locator(".simulation-route-summary");
  await expect(active).toContainText("仓库 1");
  await expect(active).toContainText("配送点 2");
  await page.reload();
  await page.getByRole("button", { name: "武汉配送演示" }).click();
  await page.getByRole("button", { name: "调度员演示" }).click();
  await page.getByRole("button", { name: "高德业务地图", exact: true }).click();
  await expect(active).toContainText("配送点 2");
  await expect(
    map.getByRole("button", { name: "模拟仓库 仓库 1", exact: true }),
  ).toBeVisible();
  expect(candidateRequests).toBe(1);
});
