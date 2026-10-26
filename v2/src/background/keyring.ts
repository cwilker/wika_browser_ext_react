import { Keyring } from '@polkadot/keyring';
import type { KeyringPair, KeyringPair$Json } from '@polkadot/keyring/types';
import { u8aToHex } from '@polkadot/util';
import { cryptoWaitReady, mnemonicValidate } from '@polkadot/util-crypto';
import { WalletError } from '@/shared/errors';
import { WIKA_SS58_PREFIX } from '@/shared/networks';
import type { AccountId, Hex } from '@/shared/types';
import { requireUnlocked, type VaultSecret } from './vault';

/** Only this module and vault.ts see secrets. */

let ready: Promise<boolean> | null = null;
export function ensureCrypto(): Promise<boolean> {
  ready ??= cryptoWaitReady();
  return ready;
}

function newKeyring(): Keyring {
  return new Keyring({ type: 'sr25519', ss58Format: WIKA_SS58_PREFIX });
}

/** Collapse whitespace and case so a pasted phrase validates the same as a typed one. */
export function normalizeMnemonic(mnemonic: string): string {
  return mnemonic.trim().toLowerCase().split(/\s+/).join(' ');
}

const WORD_COUNTS = new Set([12, 15, 18, 21, 24]);

export function assertValidMnemonic(mnemonic: string): string {
  const normalized = normalizeMnemonic(mnemonic);
  if (!WORD_COUNTS.has(normalized.split(' ').length) || !mnemonicValidate(normalized)) {
    throw new WalletError('INVALID', 'That recovery phrase is not valid');
  }
  return normalized;
}

function pairFromSecret(secret: VaultSecret): KeyringPair {
  const keyring = newKeyring();
  if (secret.mnemonic) return keyring.addFromUri(`${secret.mnemonic}${secret.derivePath}`);
  if (secret.json) {
    const pair = keyring.addFromJson(secret.json);
    pair.decodePkcs8();
    return pair;
  }
  throw new WalletError('INTERNAL', 'Vault entry has no key material');
}

/** Turn an imported keystore file into an unencrypted one for storage inside the vault. */
export function secretFromJson(json: unknown, password: string): VaultSecret {
  let pair: KeyringPair;
  try {
    pair = newKeyring().addFromJson(json as KeyringPair$Json);
  } catch {
    throw new WalletError('INVALID', 'That file is not a Polkadot-JS account backup');
  }
  if (pair.type !== 'sr25519') throw new WalletError('INVALID', `Unsupported key type ${pair.type}; only sr25519 is supported`);
  try {
    pair.decodePkcs8(password);
  } catch {
    throw new WalletError('WRONG_PASSWORD', 'Incorrect password for this backup file');
  }
  return { json: pair.toJson(), derivePath: '' };
}

export function secretFromMnemonic(mnemonic: string): VaultSecret {
  return { mnemonic: assertValidMnemonic(mnemonic), derivePath: '' };
}

export function publicInfo(secret: VaultSecret): { address: string; publicKey: Hex } {
  const pair = pairFromSecret(secret);
  return { address: pair.address, publicKey: u8aToHex(pair.publicKey) };
}

export async function getPair(accountId: AccountId): Promise<KeyringPair> {
  await ensureCrypto();
  const plain = await requireUnlocked();
  const secret = plain.accounts[accountId];
  if (!secret) throw new WalletError('NOT_FOUND', 'Account not found');
  return pairFromSecret(secret);
}

export async function getMnemonic(accountId: AccountId): Promise<string> {
  const plain = await requireUnlocked();
  const secret = plain.accounts[accountId];
  if (!secret) throw new WalletError('NOT_FOUND', 'Account not found');
  if (!secret.mnemonic) throw new WalletError('INVALID', 'This account was imported from a backup file and has no recovery phrase');
  return secret.mnemonic;
}

/** Polkadot-JS compatible keystore JSON, encrypted with the given password. */
export async function exportJson(accountId: AccountId, password: string, name: string): Promise<KeyringPair$Json> {
  const pair = await getPair(accountId);
  pair.setMeta({ name });
  return pair.toJson(password);
}
