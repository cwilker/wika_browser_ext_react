import AES from 'crypto-js/aes';
import Utf8 from 'crypto-js/enc-utf8';
import { decodeAddress } from '@polkadot/util-crypto';
import { u8aEq } from '@polkadot/util';
import { WalletError } from '@/shared/errors';
import type { LegacyAccount } from '@/shared/types';
import { nextAccountName, storeAccount } from './accounts';
import { ensureCrypto, publicInfo, secretFromMnemonic } from './keyring';
import { getLocal, getRawLocal, removeLocal, SCHEMA_VERSION, setLocal, type LegacyRecord } from './storage';
import { createVault, getVaultState } from './vault';

/**
 * Pre-2.0 builds stored {a1: {address, addressRaw, phrase, accountName}} under
 * "accounts", with phrase encrypted by crypto-js AES in passphrase mode, plus
 * "accountSelected". crypto-js is bundled only for this module.
 */

function isLegacyAccounts(value: unknown): value is Record<string, LegacyRecord> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.values(value).every(
    (v) => v && typeof v === 'object' && typeof (v as LegacyRecord).phrase === 'string' && typeof (v as LegacyRecord).address === 'string',
  );
}

/** Runs on worker startup: move legacy keys aside so they never collide with the v1 schema. */
export async function runStartupMigrations(): Promise<void> {
  const version = await getLocal('schemaVersion');
  if (version !== undefined) return;
  const raw = await getRawLocal(['accounts', 'accountSelected']);
  if (isLegacyAccounts(raw.accounts) && Object.keys(raw.accounts).length > 0) {
    // Write the copy before removing the original so nothing is lost on a crash.
    await setLocal({ legacyAccounts: raw.accounts });
    await removeLocal(['accounts', 'accountSelected']);
  }
  await setLocal({ schemaVersion: SCHEMA_VERSION });
}

function toLegacyAccount(key: string, record: LegacyRecord): LegacyAccount {
  const name = record.accountName && record.accountName !== '<Account Name>' ? record.accountName : key;
  return { key, name, address: record.address };
}

export async function listLegacy(): Promise<LegacyAccount[]> {
  const legacy = (await getLocal('legacyAccounts')) ?? {};
  return Object.entries(legacy).map(([key, record]) => toLegacyAccount(key, record));
}

/** Decrypt one legacy phrase; null when the password is wrong or the record is corrupt. */
export function decryptLegacyPhrase(record: LegacyRecord, password: string): string | null {
  let phrase: string;
  try {
    phrase = AES.decrypt(record.phrase, password).toString(Utf8);
  } catch {
    return null;
  }
  if (!phrase) return null;
  try {
    const secret = secretFromMnemonic(phrase);
    // The derived key must match the stored address, or we decrypted garbage.
    return u8aEq(decodeAddress(publicInfo(secret).address), decodeAddress(record.address)) ? secret.mnemonic! : null;
  } catch {
    return null;
  }
}

export async function migrateLegacy(oldPassword: string, newPassword?: string) {
  await ensureCrypto();
  const legacy = (await getLocal('legacyAccounts')) ?? {};
  const decrypted = Object.entries(legacy).map(([key, record]) => ({
    key,
    record,
    phrase: decryptLegacyPhrase(record, oldPassword),
  }));
  const ok = decrypted.filter((d) => d.phrase);
  const failed = decrypted.filter((d) => !d.phrase).map((d) => toLegacyAccount(d.key, d.record));
  if (ok.length === 0) return { migrated: [], failed };

  const state = await getVaultState();
  if (state === 'locked') throw new WalletError('LOCKED', 'Unlock the wallet first');
  if (state === 'none') {
    if (!newPassword) throw new WalletError('BAD_REQUEST', 'Choose a password for the new wallet');
    await createVault(newPassword);
  }

  const migrated: LegacyAccount[] = [];
  const remaining = { ...legacy };
  for (const { key, record, phrase } of ok) {
    const info = toLegacyAccount(key, record);
    try {
      await storeAccount({ mnemonic: phrase!, derivePath: '' }, info.name === key ? await nextAccountName() : info.name, 'mnemonic');
    } catch (err) {
      // Already imported: the legacy copy is redundant either way.
      if (!(err instanceof WalletError && err.code === 'DUPLICATE')) throw err;
    }
    delete remaining[key];
    migrated.push(info);
  }
  // Legacy records that failed (wrong password, or double-encrypted by the old Rename) are kept.
  if (Object.keys(remaining).length) await setLocal({ legacyAccounts: remaining });
  else await removeLocal(['legacyAccounts']);
  return { migrated, failed };
}

export async function dismissLegacy(key: string): Promise<void> {
  const legacy = (await getLocal('legacyAccounts')) ?? {};
  delete legacy[key];
  if (Object.keys(legacy).length) await setLocal({ legacyAccounts: legacy });
  else await removeLocal(['legacyAccounts']);
}
