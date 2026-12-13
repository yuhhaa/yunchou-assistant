import { expect, test } from "./test";

test("登录页以独立路网呈现品牌，常见桌面尺寸可完整显示", async ({ page }) => {
  const cityRequests: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (/CityScene|city-drive-fallback|city\/renderer|\/three[._-]/i.test(path)) cityRequests.push(path);
  });
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("让每一次配送");
  await expect(page.locator(".access-graphic")).toBeVisible();
  await expect(page.locator("canvas, img[src*='city-drive']")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(768);
  await page.getByRole("button", { name: "武汉配送演示" }).click();
  await expect(page.getByText("在武汉底图上体验模拟配送任务。", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "调度员演示", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "司机演示", exact: true }).click();
  await expect(page.getByRole("heading", { name: "今日配送", exact: true })).toBeVisible();
  expect(cityRequests).toEqual([]);
});

test("登录密码可切换显示，主题和键盘焦点可用", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("combobox", { name: "界面主题" }).selectOption("darkblue");
  await expect(page.locator("html")).toHaveAttribute("data-map-theme", "darkblue");
  const password = page.getByLabel("登录密码");
  await password.fill("TEST_ONLY");
  await expect(password).toHaveAttribute("type", "password");
  const toggle = page.getByRole("button", { name: "显示密码" });
  await password.focus();
  await page.keyboard.press("Tab");
  await expect(toggle).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(password).toHaveAttribute("type", "text");
  await expect(password).toHaveValue("TEST_ONLY");
  await page.getByRole("button", { name: "隐藏密码" }).click();
  await expect(password).toHaveAttribute("type", "password");
});

test("窄屏登录页保留两个演示入口，不发生横向溢出", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByRole("button", { name: "登录工作空间" })).toBeVisible();
  await page.getByRole("button", { name: "体验独立演示空间" }).click();
  await expect(page.getByText("使用本地样例体验完整配送流程。", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "武汉配送演示" }).click();
  await expect(page.getByRole("button", { name: "武汉配送演示" })).toHaveAttribute("aria-expanded", "true");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
