import { expect, onboard, PASSWORD, test } from './fixtures';

const MNEMONIC = 'bottom drive obey lake curtain smoke basket hold race lonely fit walk';

test('creates a wallet, locks, and unlocks', async ({ popup }) => {
  await expect(popup.getByText('Welcome to Wika')).toBeVisible();
  await onboard(popup);

  // The home screen paints without a chain: balance shows a spinner, not a crash.
  await expect(popup.getByRole('navigation', { name: 'Actions' })).toBeVisible();

  await popup.getByRole('link', { name: 'Settings' }).click();
  await popup.getByRole('button', { name: 'Lock wallet' }).click();
  await expect(popup.getByText('Welcome back')).toBeVisible();

  await popup.getByLabel('Password').fill('wrong password');
  await popup.getByRole('button', { name: 'Unlock' }).click();
  await expect(popup.getByRole('alert')).toContainText('Incorrect password');

  await popup.waitForTimeout(1100);
  await popup.getByLabel('Password').fill(PASSWORD);
  await popup.getByRole('button', { name: 'Unlock' }).click();
  await expect(popup.getByRole('navigation', { name: 'Actions' })).toBeVisible();
});

test('state survives closing and reopening the popup', async ({ popup, context, extensionId }) => {
  await onboard(popup, 'Persisted');
  await popup.close();
  const again = await context.newPage();
  await again.goto(`chrome-extension://${extensionId}/popup.html`);
  // Still unlocked within the session, so it goes straight home.
  await expect(again.getByRole('navigation', { name: 'Actions' })).toBeVisible();
});

test('imports by recovery phrase and manages accounts', async ({ popup }) => {
  await popup.getByRole('button', { name: 'Import existing account' }).click();
  await popup.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await popup.getByLabel('Confirm password').fill(PASSWORD);
  await popup.getByRole('button', { name: 'Continue' }).click();

  await popup.getByLabel('Recovery phrase').fill('bottom drive obey');
  await expect(popup.getByText(/3 words/)).toBeVisible();
  await popup.getByLabel('Recovery phrase').fill(MNEMONIC);
  await expect(popup.getByText('5DfhGyQdFobKM8NsWvEeAKk5EQQgYe9AydgJ7rMB6E1EqRzV')).toBeVisible();
  await popup.getByRole('button', { name: 'Continue' }).click();
  await popup.getByLabel('Account name').fill('Alice');
  await popup.getByRole('button', { name: 'Save account' }).click();
  await expect(popup.getByText('Alice').first()).toBeVisible();

  await popup.getByRole('link', { name: 'Switch account' }).click();
  await popup.getByRole('button', { name: 'Options for Alice' }).click();
  await popup.getByRole('menuitem', { name: 'Rename' }).click();
  await popup.getByLabel('Name', { exact: true }).fill('Alice 2');
  await popup.getByRole('button', { name: 'Save' }).click();
  await expect(popup.getByText('Alice 2')).toBeVisible();

  await popup.getByRole('button', { name: 'Options for Alice 2' }).click();
  await popup.getByRole('menuitem', { name: 'Show recovery phrase' }).click();
  await popup.getByLabel('Wallet password').fill(PASSWORD);
  await popup.getByRole('button', { name: /Show phrase/ }).click();
  await expect(popup.getByText(MNEMONIC)).toBeVisible();
});
