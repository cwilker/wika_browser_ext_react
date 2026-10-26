import AES from 'crypto-js/aes';
import { describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { loadBackground, PASSWORD } from './helpers';

const PHRASE_A = 'bottom drive obey lake curtain smoke basket hold race lonely fit walk';
const ADDRESS_A = '5DfhGyQdFobKM8NsWvEeAKk5EQQgYe9AydgJ7rMB6E1EqRzV';
const PHRASE_B = 'legal winner thank year wave sausage worth useful legal winner thank yellow';

async function seedLegacy(records: Record<string, unknown>) {
  await fakeBrowser.storage.local.set({ accounts: records, accountSelected: 'a1' });
}

async function addressOf(phrase: string) {
  const { Keyring } = await import('@polkadot/keyring');
  return new Keyring({ type: 'sr25519' }).addFromUri(phrase).address;
}

describe('legacy migration', () => {
  it('moves legacy keys aside on startup', async () => {
    await seedLegacy({ a1: { address: ADDRESS_A, phrase: AES.encrypt(PHRASE_A, 'old').toString(), accountName: 'Old' } });
    const bg = await loadBackground();
    await bg.migration.runStartupMigrations();
    const raw = await fakeBrowser.storage.local.get(null);
    expect(raw.accounts).toBeUndefined();
    expect(raw.accountSelected).toBeUndefined();
    expect(raw.schemaVersion).toBe(1);
    expect(await bg.call('legacy.list')).toEqual([{ key: 'a1', name: 'Old', address: ADDRESS_A }]);
    expect((await bg.call<{ legacyCount: number }>('vault.status')).legacyCount).toBe(1);
  });

  it('leaves a fresh install alone', async () => {
    const bg = await loadBackground();
    await bg.migration.runStartupMigrations();
    expect(await fakeBrowser.storage.local.get(null)).toEqual({ schemaVersion: 1 });
  });

  it('upgrades accounts whose password matches and keeps the rest', async () => {
    const addressB = await addressOf(PHRASE_B);
    await seedLegacy({
      a1: { address: await addressOf(PHRASE_A), phrase: AES.encrypt(PHRASE_A, 'old-pass').toString(), accountName: 'First' },
      a2: { address: addressB, phrase: AES.encrypt(PHRASE_B, 'other-pass').toString(), accountName: '<Account Name>' },
      // The old Rename bug: encrypted twice.
      a3: {
        address: addressB,
        phrase: AES.encrypt(AES.encrypt(PHRASE_B, 'old-pass').toString(), 'old-pass').toString(),
        accountName: 'Broken',
      },
    });
    const bg = await loadBackground();
    await bg.migration.runStartupMigrations();

    await expect(bg.call('legacy.migrate', { oldPassword: 'old-pass' })).rejects.toMatchObject({ code: 'BAD_REQUEST' });

    const result = await bg.call<{ migrated: { key: string }[]; failed: { key: string }[] }>('legacy.migrate', {
      oldPassword: 'old-pass',
      newPassword: PASSWORD,
    });
    expect(result.migrated.map((a) => a.key)).toEqual(['a1']);
    expect(result.failed.map((a) => a.key).sort()).toEqual(['a2', 'a3']);

    const status = await bg.call<{ state: string; accounts: { name: string }[]; legacyCount: number }>('vault.status');
    expect(status.state).toBe('unlocked');
    expect(status.accounts.map((a) => a.name)).toEqual(['First']);
    expect(status.legacyCount).toBe(2);

    // A second password picks up the next account into the same vault.
    const second = await bg.call<{ migrated: { key: string }[] }>('legacy.migrate', { oldPassword: 'other-pass' });
    expect(second.migrated.map((a) => a.key)).toEqual(['a2']);
    expect((await bg.call<{ accounts: unknown[] }>('vault.status')).accounts).toHaveLength(2);

    await bg.call('legacy.dismiss', { key: 'a3' });
    expect(await bg.call('legacy.list')).toEqual([]);
  });

  it('does not create a vault when nothing decrypts', async () => {
    await seedLegacy({ a1: { address: ADDRESS_A, phrase: AES.encrypt(PHRASE_A, 'old').toString() } });
    const bg = await loadBackground();
    await bg.migration.runStartupMigrations();
    const result = await bg.call<{ migrated: unknown[] }>('legacy.migrate', { oldPassword: 'wrong', newPassword: PASSWORD });
    expect(result.migrated).toEqual([]);
    expect((await bg.call<{ state: string }>('vault.status')).state).toBe('none');
  });

  it('rejects a phrase that decrypts but does not match the stored address', async () => {
    const bg = await loadBackground();
    const record = { address: await addressOf(PHRASE_B), phrase: AES.encrypt(PHRASE_A, 'pw').toString() };
    expect(bg.migration.decryptLegacyPhrase(record, 'pw')).toBeNull();
    expect(bg.migration.decryptLegacyPhrase({ ...record, address: await addressOf(PHRASE_A) }, 'pw')).toBe(PHRASE_A);
  });
});
