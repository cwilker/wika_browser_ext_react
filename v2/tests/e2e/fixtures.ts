import { test as base, chromium, expect, type BrowserContext, type Page } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const EXTENSION_PATH = resolve('.output/chrome-mv3');

export const PASSWORD = 'correct horse battery';

export const test = base.extend<{ context: BrowserContext; extensionId: string; popup: Page }>({
  context: async ({}, use) => {
    const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'wika-e2e-')), {
      // CHROME_PATH lets platforms without Playwright's Chromium (e.g. macOS 12) use Chrome for Testing.
      ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chromium' }),
      headless: !process.env.HEADED,
      args: [`--disable-extensions-except=${EXTENSION_PATH}`, `--load-extension=${EXTENSION_PATH}`],
    });
    await use(context);
    await context.close();
  },
  extensionId: async ({ context }, use) => {
    let [worker] = context.serviceWorkers();
    worker ??= await context.waitForEvent('serviceworker');
    await use(new URL(worker.url()).host);
  },
  popup: async ({ context, extensionId }, use) => {
    const page = await context.newPage();
    await page.setViewportSize({ width: 360, height: 600 });
    await page.goto(`chrome-extension://${extensionId}/popup.html`);
    await use(page);
  },
});

export { expect };

/** Create a wallet with a generated account, passing the seed confirmation. */
export async function onboard(popup: Page, name = 'Main') {
  await popup.getByRole('button', { name: 'Create new account' }).click();
  await popup.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await popup.getByLabel('Confirm password').fill(PASSWORD);
  await popup.getByRole('button', { name: 'Continue' }).click();

  await popup.getByRole('button', { name: 'Reveal phrase' }).click();
  const words = (await popup.locator('ol li').allInnerTexts()).map((t) => t.replace(/^\d+\.\s*/, '').trim());
  expect(words).toHaveLength(12);
  await popup.getByRole('button', { name: 'I have saved it' }).click();

  const slots = popup.getByRole('button', { name: /Word number/ });
  const positions = await Promise.all(
    (await slots.all()).map(async (s) => Number((await s.getAttribute('aria-label'))!.match(/\d+/)![0])),
  );
  const choices = popup.getByLabel('Word choices');
  for (const pos of positions) await choices.getByRole('button', { name: words[pos - 1], exact: true }).first().click();
  await popup.getByRole('button', { name: 'Next' }).click();

  await popup.getByLabel('Account name').fill(name);
  await popup.getByRole('button', { name: 'Save account' }).click();
  await expect(popup.getByText(name, { exact: true }).first()).toBeVisible();
  return words;
}

