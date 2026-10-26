import { Keyring } from '@polkadot/keyring';
import { cryptoWaitReady } from '@polkadot/util-crypto';
import { writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, onboard, PASSWORD, test } from './fixtures';

/**
 * Live-chain tests need a Wika dev node (randombishop/wika_node 4.x, `wika-node --dev`)
 * at WIKA_NODE_URL, e.g. ws://127.0.0.1:9944. //Alice is funded on dev chains, and the
 * node verifies URL ownership itself (its keystore holds the //Alice//ownr verifier key).
 * The node must be able to reach this machine's 127.0.0.1 to fetch the claimed page.
 */
const NODE = process.env.WIKA_NODE_URL;
const DEV_PHRASE = 'bottom drive obey lake curtain smoke basket hold race lonely fit walk';
const BOB = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const ALICE_PUBLIC_KEY = 'd43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d';

/** A page that carries Alice's ownership mark, for the verifier to find. */
async function servePageOwnedByAlice(): Promise<{ server: Server; url: string }> {
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(
      `<!doctype html><html><head><title>Alice's page</title>` +
        `<meta name="wika" content="wika.network/author/${ALICE_PUBLIC_KEY}"></head>` +
        `<body><p>Hello from Alice.</p></body></html>`,
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { server, url: `http://127.0.0.1:${port}/alice-${Date.now()}` };
}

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

  test('likes a page, claims it, and sends WIKA', async ({ popup }) => {
    test.setTimeout(300_000);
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
    await popup.getByRole('link', { name: 'Like' }).click();
    await popup.getByLabel('Page address').fill('https://example.com/');
    await popup.getByRole('button', { name: 'Review' }).click();
    await popup.getByRole('button', { name: 'Confirm and sign' }).click();
    await expect(popup.getByText(/received 1 like/)).toBeVisible({ timeout: 60_000 });
    await popup.getByRole('button', { name: 'Done' }).click();

    // A second like on the same page is a module error (AlreadyInQueue), decoded for the user.
    await popup.getByRole('link', { name: 'Like' }).click();
    await popup.getByLabel('Page address').fill('https://example.com/');
    await popup.getByRole('button', { name: 'Review' }).click();
    await popup.getByRole('button', { name: 'Confirm and sign' }).click();
    await expect(popup.getByText(/likes\.AlreadyInQueue/)).toBeVisible({ timeout: 60_000 });
    await popup.getByRole('button', { name: 'Done' }).click();

    // Claim a page that carries Alice's mark. The node's verifier fetches it, commits, reveals,
    // and the tally makes Alice the owner about 12 blocks (~72 s) after the request.
    const page = await servePageOwnedByAlice();
    try {
      await popup.getByRole('link', { name: 'Claim' }).click();
      await popup.getByLabel('Page address').fill(page.url);
      await expect(popup.getByText(`wika.network/author/${ALICE_PUBLIC_KEY}`)).toBeVisible();
      await popup.getByRole('button', { name: 'Review' }).click();
      await popup.getByRole('button', { name: 'Confirm and sign' }).click();
      await expect(popup.getByText(/Verifiers will now fetch the page/)).toBeVisible({ timeout: 60_000 });
      await popup.getByRole('button', { name: 'Done' }).click();
      await popup.getByRole('link', { name: 'Claim' }).click();
      await popup.getByLabel('Page address').fill(page.url);
      await expect(popup.getByText('You already own this page.')).toBeVisible({ timeout: 150_000 });
      await expect(popup.getByText(/approved \(1\/1 yes\)/)).toBeVisible();
      await popup.getByRole('button', { name: 'Back' }).click();
    } finally {
      page.server.close();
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
