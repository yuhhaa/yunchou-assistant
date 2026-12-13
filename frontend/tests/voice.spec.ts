import {test, expect} from './test';
test('演示模式展示语音入口但不冒充云识别', async ({page}) => {
  let calls = 0;
  await page.route('**/api/v1/speech/transcriptions', route => { calls++; return route.abort(); });
  await page.goto('/');
  await page.getByRole('button',{name:'武汉配送演示',exact:true}).click();
  await page.getByRole('button',{name:'司机演示',exact:true}).click();
  await page.getByRole('button',{name:'打开智能助手',exact:true}).click();
  await expect(page.getByRole('button',{name:'语音输入',exact:true})).toBeDisabled();
  await expect(page.getByText('语音识别需登录真实业务后端，演示模式不调用云服务。')).toBeVisible();
  await page.getByLabel('发送给智能助手').fill('预计晚20分钟');
  await expect(page.getByLabel('发送给智能助手')).toHaveValue('预计晚20分钟');
  expect(calls).toBe(0);
});
