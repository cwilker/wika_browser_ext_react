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
  notificationCaches: Record<string, import('@wika/shared/notification-client').NotificationCache>;
  activityNetworkGenesis: Record<string,string>;
  finalizedActivity: import('@wika/shared/activity-client').ActivityCache;
  websiteOperations: {version:number;records:import('./website').WebsiteRecord[]};
  schemaVersion: number;
  billingTransactions: Record<string,{hash:string;signed?:string;createdAt?:number;status:string}>;
  subscriptionSessions: Record<string,import("@wika/shared/subscriptions").SubscriptionSession>;
  bookmarkCaches: Record<string, import('@wika/shared/bookmarks').BookmarkCache>;
  bookmarkService: Record<string,string>;
  personalReferrals: Record<string, import('./referral-cache').SavedReferral>;
  discoveryContentPreferences: Record<string, import('@/shared/feed-preferences').FeedPreferences>;
  /** Wallet signing secrets; bookmark access tokens above authorize only saved pages. */
  vault: Vault;
  accounts: AccountMeta[];
  prefs: Prefs;
  sites: Record<string, SiteGrant>;
  activity: ActivityEntry[];
  autoLikePolicies: Record<string, import('@/shared/types').AutoLikePolicy>;
  autoLikeLedger: import('./auto-like').AutoLikeReservation[];
  claimOperations: import('@/shared/claims').NativeClaimOperation[];
  /** Pre-2.0 accounts awaiting the upgrade screen, keyed by their old slot ("a1"). */
  legacyAccounts: Record<string, LegacyRecord>;
  /** Last known balances so the popup can paint before the chain answers. */
  balanceCache: Record<string, Balance>;
};

export type SessionSchema = {
  [key: `websitePayload:${string}`]: import('@wika/shared/website').WebsiteIntent;
  [key: `websitePopup:${number}`]: {id:string;tabUrl:string};
  [key: `referralNavigation:${number}`]: import('./referral-cache').ReferralPending;
  selectionComments: import('./selection-comments').SelectionRequest[];
  [key: `stumble:${number}`]: import('@/shared/stumble').StumbleSession;
  [key: `bookmarkPopup:${number}`]: {tabUrl:string;expiresAt:number};
  [key: `commentPopup:${number}`]: { tabUrl: string; expiresAt: number };
  popupWorkspace: import('../popup/session').PopupWorkspace;
  popupClosedAt: number;
  [key: `toolbarDismissed:${number}`]: boolean;
  [key: `popupWorkspace:${string}`]: import('../popup/session').PopupWorkspace;
  [key: `toolbarApproval:${number}`]: { id: string; tabUrl: string; expiresAt: number };
  [key: `sharedLikeReview:${number}`]: { tabUrl: string; search: string; expiresAt: number; scope?: string };
  /** Base64 AES key derived from the password; memory-only, cleared on browser exit. */
  vaultKey: string;
  unlockFailures: { count: number; until: number };
};

export const SCHEMA_VERSION = 1;

export const DEFAULT_PREFS: Prefs = {
  theme: 'system',
  autoLockMinutes: 15,
  browsingToolbar: false,
  showSidebar: false,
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

export function setSessionValue<K extends keyof SessionSchema>(key: K, value: SessionSchema[K]): Promise<void> {
  return browser.storage.session.set({ [key]: value });
}

export async function removeSession(keys: (keyof SessionSchema)[]): Promise<void> {
  await browser.storage.session.remove<SessionSchema>(keys);
}

/** Forget must also stop an unopened share review from restoring the old token. */
export async function removePersonalReferralReviews(token:string):Promise<void> {
  const values=await browser.storage.session.get(null);
  const keys=Object.entries(values).filter(([key,value])=>key.startsWith('sharedLikeReview:')&&value&&
    typeof value==='object'&&'search' in value&&typeof value.search==='string'&&
    new URLSearchParams(value.search).get('personal')?.toLowerCase()===token.toLowerCase()).map(([key])=>key);
  if(keys.length)await browser.storage.session.remove(keys);
}

export async function restrictSessionAccess(): Promise<void> {
  // Content scripts must never read the session key. TRUSTED_CONTEXTS is the
  // default, but set it explicitly in case a future change loosens it.
  await browser.storage.local.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' }).catch(() => {});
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
  const [activity,website]=await Promise.all([getLocal('activity'),getLocal('websiteOperations')]);
  const values=activity??[],ids=new Set(values.map(entry=>entry.id));
  const retained=website?.version===1?website.records.flatMap(record=>record.recovery&&!['finalized','failed','rejected','completed'].includes(record.state)&&!ids.has(record.id)?[record.recovery]:[]):[];
  return retained.length?[...values,...retained].sort((a,b)=>b.createdAt-a.createdAt):values;
}

export function onLocalChanged(listener: (keys: string[]) => void): void {
  browser.storage.onChanged.addListener((changes, area) => {
    if (area === 'local') listener(Object.keys(changes));
  });
}

/** Re-enabling ordinary browsing starts a fresh opt-in for dismissed tabs. */
export async function clearToolbarDismissals(): Promise<void> {
  const values=await browser.storage.session.get(null);
  await removeSession(Object.keys(values).filter((key): key is `toolbarDismissed:${number}`=>/^toolbarDismissed:\d+$/.test(key)));
}

/** Serialize public signed billing records through the wallet storage boundary. */
let billingWrite:Promise<unknown>=Promise.resolve();
export function saveBillingTransaction(key:string,value:LocalSchema['billingTransactions'][string]) {
 const next=billingWrite.catch(()=>{}).then(async()=>{const records={...(await getLocal('billingTransactions')),[key]:value};const entries=Object.entries(records);await setLocal({billingTransactions:Object.fromEntries(entries.slice(-200))});});billingWrite=next;return next;
}

/** Session changes include lock/unlock; consumers never access raw storage. */
export function onSessionChanged(listener:()=>void):void {
 browser.storage.onChanged.addListener((_changes,area)=>{if(area==='session')listener();});
}
