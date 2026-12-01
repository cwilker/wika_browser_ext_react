import type { Page } from '@playwright/test';
declare const chrome: { extension: { getViews(options: { type: 'popup' }): Window[] } };
import { expect, onboard, test } from './fixtures';

const DAPP = 'http://dapp.test/';

async function approveInToolbar(extension: Page, text: string, button: string) {
  await expect.poll(() => extension.evaluate(({ text, button }) => {
    const doc = chrome.extension.getViews({ type: 'popup' })[0]?.document;
    const control = [...(doc?.querySelectorAll('button') ?? [])].find(
      element => element.textContent.trim() === button && !element.disabled,
    );
    if (!doc?.body?.innerText.includes(text) || !control) return false;
    control.click();
    return true;
  }, { text, button })).toBe(true);
}

test('a dapp connects with approval and signs a message', async ({ context, popup }) => {
  await onboard(popup, 'Main');

  await context.route(DAPP, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Dapp</title><h1>Test dapp</h1>' }),
  );
  const dapp = await context.newPage();
  await dapp.goto(DAPP);
  await expect.poll(() => dapp.evaluate(() => Object.keys((window as never as { injectedWeb3?: object }).injectedWeb3 ?? {}))).toContain('wika');

  const enabled = dapp.evaluate(async () => {
    const w = window as never as { injectedWeb3: Record<string, { enable: (n: string) => Promise<{ accounts: { get: () => Promise<{ address: string }[]> } }> }> };
    const injected = await w.injectedWeb3.wika!.enable('Test dapp');
    return injected.accounts.get();
  });
  await approveInToolbar(popup, 'Connection request', 'Connect');
  const accounts = await enabled;
  expect(accounts).toHaveLength(1);

  const signed = dapp.evaluate(async (address) => {
    const w = window as never as { injectedWeb3: Record<string, { enable: (n: string) => Promise<{ signer: { signRaw: (p: unknown) => Promise<{ signature: string }> } }> }> };
    const injected = await w.injectedWeb3.wika!.enable('Test dapp');
    return injected.signer.signRaw({ address, data: '0x68656c6c6f', type: 'bytes' });
  }, accounts[0]!.address);
  await approveInToolbar(popup, 'hello', 'Sign');
  expect(context.pages().some(page => page.url().endsWith('/approval.html'))).toBe(false);
  expect((await signed).signature).toMatch(/^0x[0-9a-f]{128}$/);
});

test('a rejected connection reaches the dapp as an error', async ({ context, popup }) => {
  await onboard(popup);
  await context.route(DAPP, (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Dapp</title>' }));
  const dapp = await context.newPage();
  await dapp.goto(DAPP);
  const result = dapp.evaluate(async () => {
    const w = window as never as { injectedWeb3: Record<string, { enable: (n: string) => Promise<unknown> }> };
    try {
      await w.injectedWeb3.wika!.enable('Nope');
      return 'enabled';
    } catch (e) {
      return (e as Error).message;
    }
  });
  await approveInToolbar(popup, 'Connection request', 'Reject');
  expect(await result).toBe('Connection rejected');
});
