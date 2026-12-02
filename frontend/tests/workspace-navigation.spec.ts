import { test, expect } from "./test";

test("工作空间的玻璃高亮随页面导航移动", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "体验独立演示空间" }).click();
  await page.getByRole("button", { name: "调度员演示" }).click();

  const nav = page.getByRole("navigation", { name: "工作空间导航" });
  const lens = nav.locator(".pill-nav-lens");
  const overview = nav.getByRole("link", { name: "城市总览", exact: true });
  const incidents = nav.getByRole("link", { name: "异常工作台", exact: true });
  const plans = nav.getByRole("link", { name: "恢复方案", exact: true });
  const expectLensOver = async (link: typeof overview) => {
    await expect(link).toHaveAttribute("aria-current", "page");
    await expect(lens).toBeVisible();
    await expect
      .poll(async () => {
        const lensBox = (await lens.boundingBox())!;
        const linkBox = (await link.boundingBox())!;
        return Math.abs(
          lensBox.x + lensBox.width / 2 - linkBox.x - linkBox.width / 2,
        );
      })
      .toBeLessThan(2);
  };

  await expectLensOver(overview);
  await incidents.click();
  await expectLensOver(incidents);
  await plans.click();
  await expectLensOver(plans);
  await page.goBack();
  await expectLensOver(incidents);
});
