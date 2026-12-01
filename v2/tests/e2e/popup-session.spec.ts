import { expect, onboard, PASSWORD, test } from './fixtures';

test('reopening restores a transfer draft and the browser-session lock setting', async ({ popup, context, extensionId }) => {
  await onboard(popup);
  await popup.getByRole('link', { name: 'Settings' }).click();
  await popup.getByLabel('Auto-lock after').selectOption('0');
  await expect(popup.getByText(/Wika stays unlocked/)).toBeVisible();
  await popup.getByRole('button', { name: 'Back' }).click();
  await popup.getByRole('link', { name: 'Send' }).click();
  await popup.getByLabel('Recipient').fill('unfinished recipient');
  await popup.getByLabel(/Amount/).fill('2.5');
  await expect.poll(() => popup.evaluate(async () => {
    const runtime = globalThis as unknown as { chrome: { storage: { session: {
      get(key: string): Promise<{ popupWorkspace?: { send?: { amount?: string } } }>;
    } } } };
    const { popupWorkspace } = await runtime.chrome.storage.session.get('popupWorkspace');
    return popupWorkspace?.send?.amount;
  })).toBe('2.5');

  await popup.close();
  const reopened = await context.newPage();
  await reopened.goto(`chrome-extension://${extensionId}/popup.html`);
  await expect(reopened.getByRole('heading', { name: 'Send WIKA' })).toBeVisible();
  await expect(reopened.getByLabel('Recipient')).toHaveValue('unfinished recipient');
  await expect(reopened.getByLabel(/Amount/)).toHaveValue('2.5');
  await reopened.close();
  await new Promise((resolve) => setTimeout(resolve, 5_200));
  const afterPause = await context.newPage();
  await afterPause.goto(`chrome-extension://${extensionId}/popup.html`);
  await expect(afterPause.getByRole('link', { name: 'Send' })).toBeVisible();
  await afterPause.getByRole('link', { name: 'Send' }).click();
  await expect(afterPause.getByLabel(/Amount/)).toHaveValue('2.5');
  await afterPause.getByRole('button', { name: 'Back' }).click();
  await afterPause.getByRole('link', { name: 'Settings' }).click();
  await expect(afterPause.getByLabel('Auto-lock after')).toHaveValue('0');
  await afterPause.getByRole('button', { name: 'Lock wallet' }).click();
  await expect(afterPause.getByLabel('Password')).toBeVisible();
  await afterPause.getByLabel('Password').fill(PASSWORD);
  await afterPause.getByRole('button', { name: 'Unlock' }).click();
  await expect(afterPause.getByRole('heading', { name: 'Welcome back' })).toBeHidden();
});
