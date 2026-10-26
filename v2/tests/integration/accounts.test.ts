import { describe, expect, it } from 'vitest';
import { createWalletWithAccount, loadBackground, PASSWORD } from './helpers';

const MNEMONIC = 'bottom drive obey lake curtain smoke basket hold race lonely fit walk';
const ALICE_PUBLIC = '0x46ebddef8cd9bb167dc30878d7113b7e168e6f0646beffd77d69d39bad76b47a';

describe('accounts', () => {
  it('imports a known mnemonic with the expected key', async () => {
    const bg = await loadBackground();
    await bg.call('vault.create', { password: PASSWORD });
    const account = await bg.call<{ publicKey: string; address: string; source: string }>('account.add', {
      source: 'mnemonic',
      name: 'Imported',
      mnemonic: `  ${MNEMONIC.toUpperCase()}  `,
    });
    expect(account.publicKey).toBe(ALICE_PUBLIC);
    expect(account.address.startsWith('5')).toBe(true);
    expect(account.source).toBe('mnemonic');
  });

  it('rejects invalid phrases and duplicates', async () => {
    const bg = await loadBackground();
    await bg.call('vault.create', { password: PASSWORD });
    await expect(
      bg.call('account.add', { source: 'mnemonic', name: 'x', mnemonic: 'not a real phrase at all' }),
    ).rejects.toMatchObject({ code: 'INVALID' });
    await bg.call('account.add', { source: 'mnemonic', name: 'a', mnemonic: MNEMONIC });
    await expect(bg.call('account.add', { source: 'mnemonic', name: 'b', mnemonic: MNEMONIC })).rejects.toMatchObject({
      code: 'DUPLICATE',
    });
  });

  it('requires an unlocked vault to add accounts', async () => {
    const bg = await loadBackground();
    await bg.call('vault.create', { password: PASSWORD });
    await bg.call('vault.lock');
    await expect(bg.call('account.add', { source: 'mnemonic', name: 'a', mnemonic: MNEMONIC })).rejects.toMatchObject({
      code: 'LOCKED',
    });
  });

  it('renames metadata only, leaving the vault untouched', async () => {
    const bg = await loadBackground();
    const { account } = await createWalletWithAccount(bg);
    const before = await bg.storage.getLocal('vault');
    await bg.call('account.rename', { id: account.id, name: 'Savings' });
    expect(await bg.storage.getLocal('vault')).toEqual(before);
    expect((await bg.storage.getAccounts())[0]!.name).toBe('Savings');
  });

  it('forget removes the secret, metadata, selection and site grants together', async () => {
    const bg = await loadBackground();
    const { account: first } = await createWalletWithAccount(bg, 'One');
    const second = await bg.call<{ id: string }>('account.add', { source: 'mnemonic', name: 'Two', mnemonic: MNEMONIC });
    await bg.storage.setLocal({ sites: { 'https://dapp.test': { accounts: [first.id, second.id], grantedAt: 1 } } });
    expect((await bg.storage.getPrefs()).selectedAccount).toBe(second.id);

    await bg.call('account.forget', { id: second.id });
    expect((await bg.storage.getAccounts()).map((a) => a.id)).toEqual([first.id]);
    expect((await bg.storage.getPrefs()).selectedAccount).toBe(first.id);
    expect((await bg.storage.getSites())['https://dapp.test']!.accounts).toEqual([first.id]);
    await expect(bg.call('account.revealSeed', { id: second.id, password: PASSWORD })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('reveals the seed only with the password', async () => {
    const bg = await loadBackground();
    const { account, mnemonic } = await createWalletWithAccount(bg);
    await expect(bg.call('account.revealSeed', { id: account.id, password: 'wrong-wrong' })).rejects.toMatchObject({
      code: 'WRONG_PASSWORD',
    });
    await bg.storage.removeSession(['unlockFailures']);
    await expect(bg.call('account.revealSeed', { id: account.id, password: PASSWORD })).resolves.toEqual({ mnemonic });
  });

  it('exports a JSON backup that imports back to the same account', async () => {
    const bg = await loadBackground();
    const { account } = await createWalletWithAccount(bg);
    const { json } = await bg.call<{ json: unknown }>('account.exportJson', { id: account.id, password: PASSWORD });
    expect(JSON.stringify(json)).not.toContain('"none"');

    const preview = await bg.call<{ address: string }>('account.preview', { json, password: PASSWORD });
    expect(preview.address).toBe(account.address);

    await bg.call('account.forget', { id: account.id });
    const restored = await bg.call<{ address: string; source: string }>('account.add', {
      source: 'json',
      name: 'Restored',
      json,
      password: PASSWORD,
    });
    expect(restored).toMatchObject({ address: account.address, source: 'json' });
    // JSON-imported accounts have no phrase to reveal.
    const id = (await bg.storage.getAccounts())[0]!.id;
    await expect(bg.call('account.revealSeed', { id, password: PASSWORD })).rejects.toMatchObject({ code: 'INVALID' });
  });

  it('rejects a JSON backup with the wrong password', async () => {
    const bg = await loadBackground();
    const { account } = await createWalletWithAccount(bg);
    const { json } = await bg.call<{ json: unknown }>('account.exportJson', { id: account.id, password: PASSWORD });
    await expect(bg.call('account.preview', { json, password: 'nope' })).rejects.toMatchObject({ code: 'WRONG_PASSWORD' });
  });
});
