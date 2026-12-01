import { ApiPromise, WsProvider } from '@polkadot/api';
import { mkdtemp, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Keyring } from '@polkadot/keyring';
import { cryptoWaitReady } from '@polkadot/util-crypto';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, onboard, PASSWORD, test } from './fixtures';

/**
 * Live-chain tests need a Wika dev node (randombishop/wika_node 4.x, `wika-node --dev`)
 * at WIKA_NODE_URL, e.g. ws://127.0.0.1:9944. //Alice is funded on dev chains, and the
 * test starts an external verifier with development-only website fixtures.
 */
const NODE = process.env.WIKA_NODE_URL;
const DEV_PHRASE = 'bottom drive obey lake curtain smoke basket hold race lonely fit walk';
const BOB = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';

/** v1 has no derivation-path UI, so //Alice comes in as a JSON backup. */
async function aliceBackup(): Promise<string> {
  await cryptoWaitReady();
  const pair = new Keyring({ type: 'sr25519', ss58Format: 42 }).addFromUri(`${DEV_PHRASE}//Alice`, { name: 'Alice' });
  const file = join(tmpdir(), `alice-${Date.now()}.json`);
  writeFileSync(file, JSON.stringify(pair.toJson(PASSWORD)));
  return file;
}

test('send validation needs no chain', async ({ popup }) => {
  await onboard(popup);
  await popup.getByRole('link', { name: 'Send' }).click();
  await popup.getByLabel('Recipient').fill('not-an-address');
  await popup.getByLabel(/Amount/).fill('1');
  await popup.getByRole('button', { name: 'Review' }).click();
  await expect(popup.getByText('Not a valid address')).toBeVisible();
});

test.describe('against a dev node', () => {
  test.skip(!NODE, 'set WIKA_NODE_URL to run chain tests');

  test('likes a page, claims it, and sends WIKA', async ({ popup, context, extensionId }) => {
    test.setTimeout(420_000);
    await onboard(popup);
    await popup.getByRole('link', { name: 'Switch account' }).click();
    await popup.getByRole('button', { name: 'Import' }).click();
    await popup.getByRole('tab', { name: 'JSON backup' }).click();
    await popup.getByLabel('Backup file').setInputFiles(await aliceBackup());
    await popup.getByLabel('Backup password').fill(PASSWORD);
    await popup.getByRole('button', { name: 'Continue' }).click();
    await popup.getByLabel('Account name').fill('Alice');
    await popup.getByRole('button', { name: 'Save account' }).click();

    await popup.getByRole('link', { name: 'Settings' }).click();
    await popup.getByRole('link', { name: /Network/ }).click();
    await popup.getByLabel('Custom endpoint').fill(NODE!);
    await popup.getByRole('button', { name: 'Add and connect' }).click();
    await expect(popup.getByText('connected', { exact: true })).toBeVisible({ timeout: 30_000 });
    await popup.getByRole('button', { name: 'Back' }).click();
    await popup.getByRole('button', { name: 'Back' }).click();

    // Like
    await popup.getByRole('link', { name: 'Like a page by address' }).click();
    await popup.getByLabel('Page address').fill('https://example.com/');
    await popup.getByRole('button', { name: 'Review' }).click();
    await popup.getByRole('button', { name: 'Confirm and sign' }).click();
    await expect(popup.getByText('You liked example.com once.')).toBeVisible({ timeout: 60_000 });
    await popup.getByRole('button', { name: 'Done' }).click();

    // The chain allows one like per account per page (AlreadyInQueue), so the form stops a second one before signing.
    await popup.getByRole('link', { name: 'Like a page by address' }).click();
    await popup.getByLabel('Page address').fill('https://example.com/');
    await expect(popup.getByText('You already liked this page. Each account can like a page once.')).toBeVisible({ timeout: 30_000 });
    await expect(popup.getByRole('button', { name: 'Review' })).toBeDisabled();
    await popup.getByRole('button', { name: 'Back' }).click();

    // Native signed-head claim workflow against the candidate node and real verifier.
    const api = await ApiPromise.create({ provider: new WsProvider(NODE!) });
    const directory = await mkdtemp(join(tmpdir(), 'wika-popup-claim-'));
    const url = `https://popup-claims.example/author-${Date.now()}`;
    const fixturePath = resolve(process.env.WIKA_NODE_CHECKOUT ?? '../../wika_node', 'compatibility/src/claims-fixture.mjs');
    const { claimFixture } = await import(pathToFileURL(fixturePath).href);
    const fixture = await claimFixture(api, directory, url);
    try {
      await popup.getByRole('link', { name: 'Claim', exact: true }).click();
      await popup.getByLabel('Page address').fill(url);
      await popup.getByRole('button', { name: 'Connect wallet' }).click();
      await popup.getByRole('button', { name: 'Sign publishing proof' }).click();
      const tag = popup.getByLabel('Publish exactly one tag in the server-delivered HTML head');
      await expect(tag).toHaveValue(/wika-claim-v1:/);
      const content = (await tag.inputValue()).match(/content="([^"]+)"/)![1]!;
      await fixture.publish({ content });
      await popup.getByRole('button', { name: 'Published the tag — review claim' }).click();
      await expect(popup.getByRole('heading', { name: 'Review before signing' })).toBeVisible();
      await popup.getByRole('button', { name: 'Submit for wallet approval' }).click();
      await expect(popup.getByText('Claim submitted. Awaiting confirmation.')).toBeVisible({ timeout: 60000 });
      await popup.getByRole('link', { name: 'View transaction activity' }).click();
      await expect(popup.getByRole('heading', { name: 'Pending transactions' })).toBeVisible();
      await expect(popup.getByText('Claim submitted. Verification pending.')).toBeVisible({ timeout: 60000 });
      await popup.close();
      popup = await context.newPage();
      await popup.setViewportSize({ width: 360, height: 600 });
      await popup.goto(`chrome-extension://${extensionId}/popup.html`);
      await popup.getByRole('link', { name: 'Activity', exact: true }).click();
      await expect(popup.getByText('Page verification approved.')).toBeVisible({ timeout: 150000 });
      await popup.screenshot({ path: resolve('test-results/native-claims.png'), fullPage: true });
      await popup.getByRole('button', { name: 'Back', exact: true }).click();
    } finally {
      await fixture.stop(); await api.disconnect(); await rm(directory, { recursive: true, force: true });
    }

    // Send
    await popup.getByRole('link', { name: 'Send' }).click();
    await popup.getByLabel('Recipient').fill(BOB);
    await popup.getByLabel(/Amount/).fill('1');
    await popup.getByRole('button', { name: 'Review' }).click();
    await popup.getByRole('button', { name: 'Confirm and sign' }).click();
    await expect(popup.getByText(/^Sent 1/)).toBeVisible({ timeout: 60_000 });
  });

  test('refuses a send larger than the balance', async ({ popup }) => {
    await onboard(popup);
    await popup.getByRole('link', { name: 'Settings' }).click();
    await popup.getByRole('link', { name: /Network/ }).click();
    await popup.getByLabel('Custom endpoint').fill(NODE!);
    await popup.getByRole('button', { name: 'Add and connect' }).click();
    await popup.getByRole('button', { name: 'Back' }).click();
    await popup.getByRole('button', { name: 'Back' }).click();
    await popup.getByRole('link', { name: 'Send' }).click();
    await popup.getByLabel('Recipient').fill(BOB);
    await popup.getByLabel(/Amount/).fill('1');
    // A fresh account has no funds; once its balance arrives the form refuses the amount.
    await expect(popup.getByText(/Available: 0/)).toBeVisible({ timeout: 30_000 });
    await popup.getByRole('button', { name: 'Review' }).click();
    await expect(popup.getByRole('alert')).toHaveText('More than your available balance');
  });
});
