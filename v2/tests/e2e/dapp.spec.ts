import { expect, onboard, test } from './fixtures';

const DAPP = 'http://dapp.test/';

test('a dapp connects with approval and signs a message', async ({ context, popup }) => {
  await onboard(popup, 'Main');

  await context.route(DAPP, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Dapp</title><h1>Test dapp</h1>' }),
  );
  const dapp = await context.newPage();
  await dapp.goto(DAPP);
  await expect.poll(() => dapp.evaluate(() => Object.keys((window as never as { injectedWeb3?: object }).injectedWeb3 ?? {}))).toContain('wika');

  const approvalPromise = context.waitForEvent('page', (p) => p.url().includes('approval.html'));
  const enabled = dapp.evaluate(async () => {
    const w = window as never as { injectedWeb3: Record<string, { enable: (n: string) => Promise<{ accounts: { get: () => Promise<{ address: string }[]> } }> }> };
    const injected = await w.injectedWeb3.wika!.enable('Test dapp');
    return injected.accounts.get();
  });
  const approval = await approvalPromise;
  await expect(approval.getByText('Connection request')).toBeVisible();
  await expect(approval.getByText('http://dapp.test')).toBeVisible();
  await approval.getByRole('button', { name: 'Connect' }).click();
  const accounts = await enabled;
  expect(accounts).toHaveLength(1);

  const signPromise = context.waitForEvent('page', (p) => p.url().includes('approval.html'));
  const signed = dapp.evaluate(async (address) => {
    const w = window as never as { injectedWeb3: Record<string, { enable: (n: string) => Promise<{ signer: { signRaw: (p: unknown) => Promise<{ signature: string }> } }> }> };
    const injected = await w.injectedWeb3.wika!.enable('Test dapp');
    return injected.signer.signRaw({ address, data: '0x68656c6c6f', type: 'bytes' });
  }, accounts[0]!.address);
  const signWindow = await signPromise;
  await expect(signWindow.getByText('hello')).toBeVisible();
  await signWindow.getByRole('button', { name: 'Sign' }).click();
  expect((await signed).signature).toMatch(/^0x[0-9a-f]{128}$/);
});

test('a rejected connection reaches the dapp as an error', async ({ context, popup }) => {
  await onboard(popup);
  await context.route(DAPP, (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Dapp</title>' }));
  const dapp = await context.newPage();
  await dapp.goto(DAPP);
  const approvalPromise = context.waitForEvent('page', (p) => p.url().includes('approval.html'));
  const result = dapp.evaluate(async () => {
    const w = window as never as { injectedWeb3: Record<string, { enable: (n: string) => Promise<unknown> }> };
    try {
      await w.injectedWeb3.wika!.enable('Nope');
      return 'enabled';
    } catch (e) {
      return (e as Error).message;
    }
  });
  await (await approvalPromise).getByRole('button', { name: 'Reject' }).click();
  expect(await result).toBe('Connection rejected');
});
