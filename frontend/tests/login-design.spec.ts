import { expect, test } from "./test";

test("登录页棕色标题自动换句，移除赛事脚注", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/");
  await expect(page.getByText("华为 ICT 创新赛 · 赛题一")).toHaveCount(0);
  const phrase = page.locator(".login-headline-phrase");
  await expect(phrase).toHaveText("调度工作台");
  await expect(phrase).toHaveText("异常协同", { timeout: 7000 });
  await expect(phrase).toHaveText("路线恢复", { timeout: 5000 });
});

test("登录页保留城市照片，点击底图可更新位置标记", async ({ page }) => {
  await page.goto("/");
  await expect(
    page.getByRole("img", { name: "城市与配送仓库的微缩场景" }),
  ).toBeVisible();
  const columns = await page
    .locator(".login-visual, .login-form-side")
    .evaluateAll(([visual, form]) => {
      const left = visual!.getBoundingClientRect();
      const right = form!.getBoundingClientRect();
      return { top: left.top - right.top, bottom: left.bottom - right.bottom };
    });
  expect(columns.top).toBeCloseTo(0, 0);
  expect(columns.bottom).toBeCloseTo(0, 0);
  const map = page.getByRole("button", { name: "在城市示意图标记地点" });
  const pin = page.locator(".login-city-pin");
  await expect(pin).toHaveCount(0);
  await page.mouse.click(12, 350);
  await expect(pin.getByText("已标记示意地点")).toBeVisible();
  const firstPosition = await pin.getAttribute("style");
  await page.mouse.click(12, 530);
  await expect(pin).not.toHaveAttribute("style", firstPosition!);
  const selectedPosition = await pin.getAttribute("style");
  await page.getByLabel("工作账号").click();
  await expect(pin).toHaveAttribute("style", selectedPosition!);
  await map.press("Enter");
  await expect(pin).not.toHaveAttribute("style", selectedPosition!);
});

test("登录页展示城市底图，登录按钮悬浮和聚焦时滑入提示", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/");
  await expect(page.locator("#startup-intro")).toHaveCount(0, {
    timeout: 5000,
  });
  await expect(page.locator(".login-city-background")).toBeVisible();
  const button = page.getByRole("button", {
    name: "登录工作空间",
    exact: true,
  });
  const hoverLabel = button.locator(".login-cta-hover");
  await expect(hoverLabel).toHaveCSS("opacity", "0");
  await button.hover();
  await expect(hoverLabel).toHaveText("进入调度工作台");
  await expect(hoverLabel).toHaveCSS("opacity", "1");
  await page.getByRole("heading", { name: "进入工作空间" }).hover();
  await expect(hoverLabel).toHaveCSS("opacity", "0");
  await page.getByLabel("登录密码").focus();
  await page.keyboard.press("Tab");
  await expect(button).toBeFocused();
  await expect(hoverLabel).toHaveCSS("opacity", "1");
});
