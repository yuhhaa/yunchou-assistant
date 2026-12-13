import { expect, test } from "./test";

test("分析、候选与审批阶段使用配送数据，离开总览后释放驾驶画布", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "武汉配送演示" }).click();
  await page.getByRole("button", { name: "调度员演示", exact: true }).click();
  await page.getByRole("button", { name: "沉浸式配送", exact: true }).click();
  const scene = page.getByRole("region", { name: "沉浸式配送" });
  await expect(scene).toHaveAttribute("data-ready", "true", { timeout: 20000 });
  await expect(scene.locator("canvas")).toHaveCount(1);
  await page.getByRole("link", { name: "恢复方案", exact: true }).click();
  await expect(scene).toHaveCount(0);
  await expect(page.getByText("流程示意 · 实际受影响订单以分析结果为准")).toBeVisible();
  await expect(page.locator("img[src*='city-drive']")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "配送异常摘要" })).toContainText("上报时间");

  await page.getByRole("button", { name: "查看受影响订单", exact: true }).click();
  await expect(page.getByRole("heading", { name: "影响分析已完成" })).toBeVisible();
  await expect(page.getByRole("list", { name: "受影响任务顺序" })).toBeVisible();
  const task = page.getByRole("list", { name: "受影响任务顺序" }).getByRole("button").first();
  await task.click();
  await expect(task).toHaveAttribute("aria-pressed", "true");

  await page.getByRole("button", { name: "生成调整方案", exact: true }).click();
  const choices = page.locator(".candidate-tabs button");
  await expect(choices.first()).toBeVisible();
  await choices.last().click();
  await expect(choices.last()).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("region", { name: "配送顺序对比" })).toBeVisible();
  const progress = page.getByRole("region", { name: "审批与执行进度" });
  await expect(progress.locator('[aria-current="step"]')).toHaveText("等待调度员确认");
  await expect(page.getByText("方案预览", { exact: true }).first()).toBeVisible();
  const riskChart = page.getByRole("figure", { name: "预计到达与收货时间对照" });
  const order = riskChart.getByRole("button", { name: /模拟配送点B.*延误/ }).first();
  await order.click();
  await expect(order).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".plan-impact-table tr.order-linked-selected")).toContainText("模拟配送点B");
  await expect(scene).toHaveCount(0);
});
