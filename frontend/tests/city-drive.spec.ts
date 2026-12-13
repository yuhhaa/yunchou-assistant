import { expect, test } from "./test";
import type { Page } from "@playwright/test";
import {
  avenueCenters, bypass, crossStreetCenters, duration, outbound, sampleDelivery,
} from "../src/services/city/route";

async function openOverview(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "体验独立演示空间" }).click();
  await page.getByRole("button", { name: "调度员演示" }).click();
  await page.getByRole("button", { name: "沉浸式配送", exact: true }).click();
  return page.getByRole("region", { name: "沉浸式配送" });
}

test("真实三维画面随配送推进，暂停后切换三种镜头保留配送位置", async ({ page }) => {
  const scene = await openOverview(page);
  await expect(scene).toHaveAttribute("data-ready", "true", { timeout: 20000 });
  await expect(scene.locator("canvas")).toHaveCount(1);
  await scene.getByRole("button", { name: /正常配送$/ }).click();
  await scene.getByRole("button", { name: "播放演示", exact: true }).click();
  const initial = await scene.getAttribute("data-distance");
  await expect.poll(() => scene.getAttribute("data-distance")).not.toBe(initial);
  await scene.getByRole("button", { name: "暂停演示", exact: true }).click();
  const stopped = await scene.getAttribute("data-distance");
  for (const [name, mode] of [["驾驶视角", "cab"], ["车辆跟随", "chase"], ["城市俯视", "overview"]]) {
    await scene.getByRole("button", { name: name!, exact: true }).click();
    await expect(scene).toHaveAttribute("data-mode", mode!);
    await expect(scene).toHaveAttribute("data-distance", stopped!);
  }
  await scene.getByRole("button", { name: /比较路线$/ }).click();
  await expect(scene.getByRole("button", { name: "绕行路线", exact: true })).toBeVisible();
  await scene.getByRole("button", { name: "原路线", exact: true }).click();
  await expect(scene.getByRole("button", { name: "绕行路线", exact: true })).toHaveAttribute("aria-pressed", "false");
  await page.getByRole("button", { name: "高德业务地图", exact: true }).click();
  await expect(scene).toHaveCount(0);
});

test("减少动态效果时按需出镜，无 WebGL 时保留可读流程和地图入口", async ({ page }) => {
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type: string, options?: unknown) {
      if (type.startsWith("webgl")) return null;
      return Reflect.apply(getContext, this, [type, options]);
    } as typeof getContext;
  });
  const scene = await openOverview(page);
  await expect(scene).toContainText("当前无法使用 WebGL");
  await expect(scene.getByRole("button", { name: "播放演示" })).toBeDisabled();
  await scene.getByRole("button", { name: /道路施工$/ }).click();
  await expect(scene).toContainText("前方道路施工");
  await page.getByRole("button", { name: "高德业务地图", exact: true }).click();
  await expect(scene).toHaveCount(0);
});

test("天气与时段独立改变画面，调节画质或复位时保留当前配送位置", async ({ page }) => {
  const scene = await openOverview(page);
  await expect(scene).toHaveAttribute("data-ready", "true", { timeout: 20000 });
  await scene.getByRole("button", { name: /正常配送$/ }).click();
  await scene.getByRole("button", { name: "车辆跟随", exact: true }).click();
  const canvas = scene.locator("canvas");
  const initialCanvas = await canvas.elementHandle();
  const pausedPosition = await scene.getAttribute("data-distance");
  const weatherTrigger = scene.getByRole("button", { name: "城市环境", exact: true });
  await expect(weatherTrigger).toHaveAttribute("title", "晴天 · 14:00");
  const hideHud = { style: ".city-drive > :not(.city-drive-viewport), .overview-view-switch { visibility: hidden !important; }" };
  const sunnyFrame = await canvas.screenshot(hideHud);
  await weatherTrigger.click();

  const panel = scene.getByRole("region", { name: "模拟城市环境" });
  await panel.getByRole("button", { name: "雨天", exact: true }).click();
  await panel.getByRole("slider", { name: "降雨强度" }).fill("0.85");
  await panel.getByRole("button", { name: "夜间", exact: true }).click();
  await expect(weatherTrigger).toHaveAttribute("title", "雨天 · 22:00");
  await expect(panel.getByRole("slider", { name: "降雨强度" })).toHaveValue("0.85");
  await panel.getByRole("button", { name: "关闭城市环境" }).click();
  await expect(weatherTrigger).toBeFocused();
  expect((await canvas.screenshot(hideHud)).equals(sunnyFrame)).toBe(false);

  await weatherTrigger.click();
  const quality = panel.getByRole("combobox", { name: "环境画质" });
  await quality.selectOption("high");
  await expect(scene).toHaveAttribute("data-quality", "high");
  const bufferWidth = () => canvas.evaluate((element: HTMLCanvasElement) => element.width);
  const highWidth = await bufferWidth();
  await quality.selectOption("low");
  await expect.poll(bufferWidth).toBeLessThan(highWidth);
  await panel.getByRole("button", { name: "恢复默认环境" }).click();
  await expect(weatherTrigger).toHaveAttribute("title", "晴天 · 14:00");
  await expect(scene).toHaveAttribute("data-mode", "chase");
  await expect(scene).toHaveAttribute("data-distance", pausedPosition!);
  expect(await canvas.evaluate((element, original) => element === original, initialCanvas)).toBe(true);
});

test("配送在施工前停留，绕行节点落在道路定义内", () => {
  expect(sampleDelivery(3).metres).toBeLessThan(sampleDelivery(8).metres);
  expect(sampleDelivery(23).metres).toBeCloseTo(outbound.length);
  expect(sampleDelivery(31).metres).toBeCloseTo(outbound.length);
  expect(sampleDelivery(40).metres).toBeCloseTo(outbound.length);
  expect(sampleDelivery(duration).metres).toBeCloseTo(outbound.length + bypass.length);
  for (let t = 0; t <= duration; t += .08) {
    const { x, z } = sampleDelivery(t);
    expect(
      avenueCenters.some((street) => Math.abs(street - x) < 7.6) ||
      crossStreetCenters.some((street) => Math.abs(street - z) < 7.7) ||
      (x >= 0 && x <= 29 && z >= 82 && z <= 94),
    ).toBe(true);
  }
});
