import { z } from 'zod';
import type { SerializedError } from './errors';
import { MAX_LIKES_PER_TX } from './types';
import type {
  AccountMeta,
  ActivityEntry,
  Balance,
  ConnectionInfo,
  InjectedAccountJson,
  LegacyAccount,
  LikeTerms,
  PendingApproval,
  Prefs,
  SiteGrant,
  TxEstimate,
  UrlInfo,
  WalletStatus,
} from './types';

export const PASSWORD_MIN_LENGTH = 8;

const password = z.string().min(1, 'Password is required');
const newPassword = z.string().min(PASSWORD_MIN_LENGTH, `At least ${PASSWORD_MIN_LENGTH} characters`);
const accountId = z.string().min(1);
const accountName = z.string().trim().min(1, 'Name is required').max(32, 'At most 32 characters');
const planck = z.string().regex(/^\d+$/, 'Amount must be an integer planck string');
const origin = z.string().min(1);

export const txParamsSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('like'),
    url: z.string().min(1),
    referrerUrl: z.string().optional(),
    economicTerms:z.object({version:z.literal(2),hash:z.string().regex(/^0x[0-9a-f]{64}$/)}).optional(),
    count: z.number().int().min(1).max(MAX_LIKES_PER_TX),
  }),
  z.object({ kind: z.literal('send'), to: z.string().min(1), amount: planck }),
  z.object({ kind: z.literal('claim'), url: z.string().min(1) }),
]);

const prefsPatch = z
  .object({
    selectedAccount: accountId,
    theme: z.enum(['light', 'dark', 'system']),
    autoLockMinutes: z.number().int().min(1).max(24 * 60),
    networkId: z.string().min(1),
    customEndpoints: z.array(z.string()).max(20),
  })
  .partial();

// Pages are untrusted: bound every string and collection they can send.
const short = z.string().max(256);
const hex = (max: number) => z.string().max(max).regex(/^0x[0-9a-fA-F]*$/);
const MAX_CALL_HEX = 2 * 1024 * 1024;

const signerPayloadJson = z.looseObject({
  address: short,
  blockHash: short,
  blockNumber: short,
  era: short,
  genesisHash: short,
  method: hex(MAX_CALL_HEX),
  nonce: short,
  specVersion: short,
  tip: short,
  transactionVersion: short,
  signedExtensions: z.array(z.string().max(64)).max(32),
  version: z.number().int().min(0).max(255),
});

const signerPayloadRaw = z.object({
  address: short,
  data: hex(MAX_CALL_HEX),
  type: z.enum(['bytes', 'payload']),
});

/** Payload schemas for every request, validated at the background boundary. */
export const requestSchemas = {
  'vault.status': z.object({}),
  'vault.create': z.object({ password: newPassword }),
  'vault.unlock': z.object({ password }),
  'vault.lock': z.object({}),
  'vault.changePassword': z.object({ oldPassword: password, newPassword }),
  'vault.reset': z.object({}),

  'account.generateMnemonic': z.object({}),
  'account.preview': z.union([
    z.object({ mnemonic: z.string() }),
    z.object({ json: z.unknown(), password: z.string() }),
  ]),
  'account.add': z.discriminatedUnion('source', [
    z.object({ source: z.enum(['generated', 'mnemonic']), name: accountName, mnemonic: z.string() }),
    z.object({ source: z.literal('json'), name: accountName, json: z.unknown(), password: z.string() }),
  ]),
  'account.rename': z.object({ id: accountId, name: accountName }),
  'account.forget': z.object({ id: accountId }),
  'account.select': z.object({ id: accountId }),
  'account.exportJson': z.object({ id: accountId, password }),
  'account.revealSeed': z.object({ id: accountId, password }),

  'prefs.update': prefsPatch,
  'chain.retry': z.object({}),

  'tx.estimate': z.object({ accountId, params: txParamsSchema }),
  'tx.submit': z.object({ accountId, params: txParamsSchema }),
  'tx.status': z.object({ id: z.string() }),
  'claims.activity': z.object({}),
  'claims.network': z.object({}),
  'claims.recover':z.object({accountId,genesisHash:hex(66),url:z.string().min(1).max(254)}),
  'claims.page': z.object({ url: z.string().min(1).max(254) }),
  'claims.period': z.object({ url: z.string().min(1).max(254), period: planck }),
  'claims.proof': z.object({ accountId, url: z.string().min(1).max(254), genesisHash: hex(66) }),
  'claims.quote': z.object({ accountId, action: z.string().max(16000), genesisHash: hex(66) }),
  'claims.submit': z.object({ accountId, action: z.string().max(16000), maxTotal: planck, genesisHash: hex(66) }),

  'site.list': z.object({}),
  'site.revoke': z.object({ origin }),

  'legacy.list': z.object({}),
  'legacy.migrate': z.object({ oldPassword: z.string(), newPassword: newPassword.optional() }),
  'legacy.dismiss': z.object({ key: z.string() }),

  'approval.resolve': z.object({
    id: z.string(),
    approved: z.boolean(),
    accounts: z.array(accountId).optional(),
  }),

  'dapp.enable': z.object({ appName: z.string().max(100) }),
  'dapp.accounts': z.object({}),
  'dapp.signPayload': z.object({ payload: signerPayloadJson }),
  'dapp.signRaw': z.object({ payload: signerPayloadRaw }),

  'debug.snapshot': z.object({}),
} as const;

export type RequestType = keyof typeof requestSchemas;
export type RequestPayload<T extends RequestType> = z.input<(typeof requestSchemas)[T]>;
export type ParsedPayload<T extends RequestType> = z.output<(typeof requestSchemas)[T]>;

export type DebugSnapshot = {
  connection: ConnectionInfo;
  messages: { at: number; source: string; type: string; payload: unknown; ok?: boolean }[];
  storage: Record<string, unknown>;
};

export interface ResponseMap {
  'vault.status': WalletStatus;
  'vault.create': WalletStatus;
  'vault.unlock': WalletStatus;
  'vault.lock': WalletStatus;
  'vault.changePassword': null;
  'vault.reset': WalletStatus;
  'account.generateMnemonic': { mnemonic: string };
  'account.preview': { address: string; publicKey: string };
  'account.add': AccountMeta;
  'account.rename': AccountMeta;
  'account.forget': null;
  'account.select': null;
  'account.exportJson': { json: unknown };
  'account.revealSeed': { mnemonic: string };
  'prefs.update': Prefs;
  'chain.retry': null;
  'tx.estimate': TxEstimate;
  'tx.submit': ActivityEntry;
  'tx.status': ActivityEntry;
  'claims.activity': import('./claims').NativeClaimOperation[];
  'claims.network': string;
  'claims.recover':string;
  'claims.page': string;
  'claims.period': string;
  'claims.proof': string;
  'claims.quote': string;
  'claims.submit': string;
  'site.list': Record<string, SiteGrant>;
  'site.revoke': null;
  'legacy.list': LegacyAccount[];
  'legacy.migrate': { migrated: LegacyAccount[]; failed: LegacyAccount[] };
  'legacy.dismiss': null;
  'approval.resolve': null;
  'dapp.enable': { ok: true };
  'dapp.accounts': InjectedAccountJson[];
  'dapp.signPayload': { id: number; signature: string };
  'dapp.signRaw': { id: number; signature: string };
  'debug.snapshot': DebugSnapshot;
}

/** The only requests a web page (via the content script) may make. */
export const DAPP_REQUESTS = new Set<RequestType>(['dapp.enable', 'dapp.accounts', 'dapp.signPayload', 'dapp.signRaw']);

/** Requests whose payloads or responses carry secrets; never logged. */
export const SECRET_REQUESTS = new Set<RequestType>([
  'vault.create',
  'vault.unlock',
  'vault.changePassword',
  'account.generateMnemonic',
  'account.preview',
  'account.add',
  'account.exportJson',
  'account.revealSeed',
  'legacy.migrate',
]);

/** Subscription topics and their params / event data. */
export const subscriptionSchemas = {
  status: z.object({}),
  connection: z.object({}),
  balance: z.object({ address: z.string().min(1) }),
  likePrice: z.object({}),
  likeTerms: z.object({}),
  requestPrice: z.object({}),
  urlInfo: z.object({ url: z.string().min(1), address: z.string().optional() }),
  activity: z.object({}),
  approvals: z.object({}),
} as const;

export type Topic = keyof typeof subscriptionSchemas;
export type TopicParams<T extends Topic> = z.input<(typeof subscriptionSchemas)[T]>;

export interface TopicDataMap {
  status: WalletStatus;
  connection: ConnectionInfo;
  balance: Balance;
  likePrice: string;
  likeTerms: LikeTerms;
  requestPrice: string;
  urlInfo: UrlInfo;
  activity: ActivityEntry[];
  approvals: PendingApproval[];
}

/** Client → background over a Port (or runtime.sendMessage for content scripts). */
export const clientMessageSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('req'), id: z.string(), type: z.string(), payload: z.unknown() }),
  z.object({ kind: z.literal('sub'), id: z.string(), topic: z.string(), params: z.unknown() }),
  z.object({ kind: z.literal('unsub'), id: z.string() }),
]);
export type ClientMessage = z.infer<typeof clientMessageSchema>;

/** Background → client. */
export type ServerMessage =
  | { kind: 'res'; id: string; ok: true; data: unknown }
  | { kind: 'res'; id: string; ok: false; error: SerializedError }
  | { kind: 'event'; id: string; data: unknown }
  | { kind: 'eventError'; id: string; error: SerializedError };

export function isRequestType(type: string): type is RequestType {
  return Object.prototype.hasOwnProperty.call(requestSchemas, type);
}

export function isTopic(topic: string): topic is Topic {
  return Object.prototype.hasOwnProperty.call(subscriptionSchemas, topic);
}
