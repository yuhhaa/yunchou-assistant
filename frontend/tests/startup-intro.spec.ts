import { expect, test } from "./test";

test("首次打开播放品牌开场，进入演示工作台时不重复出现", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  const intro = page.locator("#startup-intro");
  await expect(intro).toBeVisible({ timeout: 1500 });
  await expect(intro).toContainText("运筹助手");
  await expect(intro).toHaveCount(0, { timeout: 5000 });
  await page.getByRole("button", { name: "体验独立演示空间" }).click();
  await page.getByRole("button", { name: "调度员演示" }).click();
  await expect(page.getByRole("heading", { name: "城市总览", exact: true })).toBeVisible();
  await expect(intro).toHaveCount(0);
});

test("减少动态效果时直接显示登录页", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.getByRole("button", { name: "登录工作空间" })).toBeVisible();
  await expect(page.locator("#startup-intro")).toHaveCount(0);
});
