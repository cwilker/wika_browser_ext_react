import { browser } from 'wxt/browser';
import { DEFAULT_NETWORK_ID } from '@/shared/networks';
import type { AccountMeta, ActivityEntry, Balance, Prefs, SiteGrant } from '@/shared/types';
import type { Vault } from './vault';

/**
 * The only module that touches browser.storage (enforced by ESLint).
 * Every key is listed here so the schema is in one place.
 */

export type LegacyRecord = {
  address: string;
  addressRaw?: string;
  phrase: string;
  accountName?: string;
};

export type LocalSchema = {
  schemaVersion: number;
  /** The only secret-bearing record. */
  vault: Vault;
  accounts: AccountMeta[];
  prefs: Prefs;
  sites: Record<string, SiteGrant>;
  activity: ActivityEntry[];
  claimOperations: import('@/shared/claims').NativeClaimOperation[];
  /** Pre-2.0 accounts awaiting the upgrade screen, keyed by their old slot ("a1"). */
  legacyAccounts: Record<string, LegacyRecord>;
  /** Last known balances so the popup can paint before the chain answers. */
  balanceCache: Record<string, Balance>;
};

export type SessionSchema = {
  /** Base64 AES key derived from the password; memory-only, cleared on browser exit. */
  vaultKey: string;
  unlockFailures: { count: number; until: number };
};

export const SCHEMA_VERSION = 1;

export const DEFAULT_PREFS: Prefs = {
  theme: 'system',
  autoLockMinutes: 15,
  networkId: DEFAULT_NETWORK_ID,
  customEndpoints: [],
};

export async function getLocal<K extends keyof LocalSchema>(key: K): Promise<LocalSchema[K] | undefined> {
  const result = await browser.storage.local.get(key);
  return result[key] as LocalSchema[K] | undefined;
}

export async function setLocal(values: Partial<LocalSchema>): Promise<void> {
  await browser.storage.local.set(values);
}

export async function removeLocal(keys: (keyof LocalSchema | string)[]): Promise<void> {
  await browser.storage.local.remove(keys);
}

/** Untyped read of keys outside the schema, for migration only. */
export async function getRawLocal(keys?: string[] | null): Promise<Record<string, unknown>> {
  return browser.storage.local.get(keys ?? null);
}

export async function getSession<K extends keyof SessionSchema>(key: K): Promise<SessionSchema[K] | undefined> {
  const result = await browser.storage.session.get(key);
  return result[key] as SessionSchema[K] | undefined;
}

export async function setSession(values: Partial<SessionSchema>): Promise<void> {
  await browser.storage.session.set(values);
}

export async function removeSession(keys: (keyof SessionSchema)[]): Promise<void> {
  await browser.storage.session.remove(keys);
}

export async function restrictSessionAccess(): Promise<void> {
  // Content scripts must never read the session key. TRUSTED_CONTEXTS is the
  // default, but set it explicitly in case a future change loosens it.
  await browser.storage.session.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' }).catch(() => {});
}

export async function getAccounts(): Promise<AccountMeta[]> {
  return (await getLocal('accounts')) ?? [];
}

export async function getPrefs(): Promise<Prefs> {
  return { ...DEFAULT_PREFS, ...(await getLocal('prefs')) };
}

export async function getSites(): Promise<Record<string, SiteGrant>> {
  return (await getLocal('sites')) ?? {};
}

export async function getActivity(): Promise<ActivityEntry[]> {
  return (await getLocal('activity')) ?? [];
}

export function onLocalChanged(listener: (keys: string[]) => void): void {
  browser.storage.onChanged.addListener((changes, area) => {
    if (area === 'local') listener(Object.keys(changes));
  });
}
