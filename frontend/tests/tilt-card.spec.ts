import { test, expect } from "./test";
import type { Page } from "@playwright/test";

async function openOverview(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "体验独立演示空间" }).click();
  await page.getByRole("button", { name: "调度员演示" }).click();
  const card = page.getByRole("region", { name: "配送任务摘要" });
  await expect(card).toBeVisible();
  return card;
}

test("配送摘要跟随鼠标倾斜，离开后回正", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const card = await openOverview(page);
  const resting = await card.evaluate((el) => getComputedStyle(el).transform);
  await card.hover({ position: { x: 20, y: 20 } });
  await expect
    .poll(() => card.evaluate((el) => getComputedStyle(el).transform))
    .not.toBe(resting);
  const leftGlare = await card.evaluate(
    (el) => getComputedStyle(el, "::after").backgroundImage,
  );
  expect(leftGlare).toContain("radial-gradient");
  await card.hover({ position: { x: 160, y: 30 } });
  await expect
    .poll(() =>
      card.evaluate((el) => getComputedStyle(el, "::after").backgroundImage),
    )
    .not.toBe(leftGlare);
  await page.mouse.move(2, 2);
  await expect(card).toHaveCSS("transform", resting);
  await expect(
    card.getByRole("combobox", { name: "选择配送车辆" }),
  ).toBeEnabled();
});

test("减少动态效果时卡片保持静止", async ({ page }) => {
  const card = await openOverview(page);
  await card.hover({ position: { x: 20, y: 20 } });
  await expect(card).toHaveCSS("transform", "none");
});
