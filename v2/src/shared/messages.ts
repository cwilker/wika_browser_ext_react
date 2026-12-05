import {websiteIntentSchema,type WebsiteOperation,type WebsiteIntent,type WebsiteCapabilities} from '@wika/shared/website';
import {workspaceSchema} from './workspace';
import {compatibilityRequestSchema} from '@wika/shared/compatibility';
import {bookmarkInputSchema,collectionSchema} from '@wika/shared/bookmarks';
import { discussionCursor, discussionSort, rankingPeriod, websiteCommentSchema, nativeCommentSchema, commentQuoteSchema, passageQuoteSchema } from './discussion';
import { openExploreSchema, stumbleStartSchema } from './stumble';
import { SHARE_TOKEN_PATTERN } from './share-link';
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

const hash = z.string().regex(/^0x[0-9a-f]{64}$/);
export const purchaseOrderSchema=z.object({
 version:z.literal(1),genesisHash:hash,payer:z.string().min(1).max(66),merchant:z.string().min(1).max(66),amount:z.string().regex(/^[1-9]\d{0,38}$/),expiresAt:z.number().int().positive().max(0xfffffffe),salt:hash,termsHash:hash,orderRef:hash,
 terms:z.object({version:z.literal(1),origin:z.string().max(256),productId:z.string().min(1).max(128),title:z.string().min(1).max(180),resourceId:z.string().min(1).max(128),kind:z.enum(['permanent','timed','membership','credits','item']),durationSeconds:z.number().int().min(0).max(0xffffffff),quantity:z.number().int().positive().max(0xffffffff),policy:z.string().max(512),policyVersion:z.number().int().positive().max(0xffffffff),productVersion:z.number().int().positive().max(0xffffffff)})
});

const u64 = z.string().regex(/^\d{1,20}$/);
export const hostReferralSchema = z.object({
  payload: z.object({
    domain: z.literal('0x57494b415f484f53545f524546455252414c'),
    version: z.literal(1),
    genesisHash: hash,
    sourcePage: z.string().min(1).max(254),
    sourcePeriod: u64,
    authorizationId: u64,
    targetPage: z.string().min(1).max(254),
    payer: z.string().min(1).max(66),
    count: z.literal(1),
    requestId: hash,
    issuedAt: u64,
    expiresAt: u64,
    termsVersion: z.union([z.literal(1), z.literal(2)]),
    termsHash: hash,
  }),
  publicKey: hash,
  signature: z.string().regex(/^0x[0-9a-f]{128}$/),
});
export const autoLikePolicySchema = z.object({
  discovery: z.boolean(),
  registered: z.boolean(),
  perLike: z.string().regex(/^[1-9]\d{0,38}$/),
  daily: z.string().regex(/^[1-9]\d{0,38}$/),
}).refine(value => BigInt(value.perLike) <= BigInt(value.daily), 'The daily limit must cover the per-like limit');

export const txParamsSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('like'),
    url: z.string().min(1),
    referrerUrl: z.string().optional(),
    hostReferral: hostReferralSchema.optional(),
    personalShareToken: z.string().regex(SHARE_TOKEN_PATTERN).optional(),
    expectedGenesisHash: z.string().regex(/^0x[0-9a-f]{64}$/).optional(),
    personalQuoteExpiry: z.string().regex(/^\d{1,20}$/).optional(),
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
    browsingToolbar: z.boolean(),
    showSidebar: z.boolean(),
    autoLockMinutes: z.number().int().min(0).max(24 * 60),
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

  'bookmarks.explore':z.object({collectionId:z.string().optional()}),
  'billing.get':z.object({}),
  'follows.get':z.object({address:z.string().max(128).optional()}),
  'follows.list':z.object({address:z.string().max(128),kind:z.enum(['followers','following']),cursor:z.string().max(2048).optional()}),
  'follows.feed':z.object({cursor:z.string().max(2048).optional()}),
  'follows.quote':z.object({target:z.string().max(128),following:z.boolean()}),
  'follows.send':z.object({accountId,genesis:hash,spec:z.string().regex(/^\d+$/),expiresAt:z.number().int().positive(),target:hash,following:z.boolean(),fee:planck}),
  'profiles.search':z.object({q:z.string().min(1).max(120)}),
  'profiles.get':z.object({account:z.string().regex(/^0x[0-9a-f]{64}$/).optional()}),
  'profiles.quote':z.object({name:z.string().max(64),bio:z.string().max(512),picture:z.string().max(180000).nullable(),location:z.string().max(512).optional(),remove:z.boolean().optional()}),
  'profiles.publish':z.object({input:z.object({name:z.string().max(64),bio:z.string().max(512),picture:z.string().max(180000).nullable(),location:z.string().max(512).optional(),remove:z.boolean().optional()}),expected:z.object({accountId,genesis:hash,revision:z.number().int().nonnegative(),maxFee:planck})}),
  'billing.quote':z.object({id:hash}),
  'billing.cancel':z.object({id:hash,accountId,genesisHash:hash,maxFee:planck}),
  'subscriptions.get':z.object({}),
  'subscriptions.enable':z.object({}),
  'subscriptions.revoke':z.object({}),
  'notifications.request':z.object({action:z.enum(['get','enable','mutate','revoke','deleteData','devices.remove']),sync:z.boolean().optional(),cursor:z.string().max(100).optional(),mutation:z.unknown().optional(),all:z.boolean().optional(),id:z.string().max(64).optional(),current:z.boolean().optional()}),
  'dapp.notifications':z.object({action:z.enum(['get','enable','mutate','revoke','deleteData','devices.remove']),sync:z.boolean().optional(),cursor:z.string().max(100).optional(),mutation:z.unknown().optional(),all:z.boolean().optional(),id:z.string().max(64).optional(),current:z.boolean().optional()}),
  'bookmarks.get':z.object({sync:z.boolean().optional()}),
  'bookmarks.enable':z.object({}),
  'bookmarks.collection':z.object({collection:collectionSchema,remove:z.boolean().default(false)}),
  'bookmarks.set':z.object({item:bookmarkInputSchema,save:z.boolean()}),
  'bookmarks.revoke':z.object({all:z.boolean().optional()}),
  'dapp.bookmarks':z.object({action:z.enum(['list','enable','set','revoke','collection']),item:bookmarkInputSchema.optional(),collection:collectionSchema.optional(),remove:z.boolean().optional(),save:z.boolean().optional(),all:z.boolean().optional(),sync:z.boolean().optional()}),
  'prefs.update': prefsPatch,
  'chain.retry': z.object({}),
  'autoLike.status': z.object({}),
  'autoLike.update': z.object({ accountId, genesisHash: hash, policy: autoLikePolicySchema.nullable() }),

  'tx.estimate': z.object({ accountId, params: txParamsSchema }),
  'activity.history':z.object({address:z.string().regex(/^0x[0-9a-f]{64}$/).optional(),filter:z.enum(['all','money-in','money-out','earnings','publishing','permissions']).optional(),cursor:z.string().max(2048).optional(),offline:z.boolean().optional()}),
  'tx.restoreBilling':z.object({}),
  'tx.restoreComments': z.object({}),
  'tx.submit': z.object({ accountId, params: txParamsSchema }),
  'tx.status': z.object({ id: z.string() }),
  'discussion.get': z.object({target:z.string().regex(/^[1-9]\d{0,19}$/).optional(), page: z.string().min(1).max(254), after: discussionCursor.optional(), sort:discussionSort.optional(), period:rankingPeriod.optional() }),
  'discussion.quote': z.object({ action: nativeCommentSchema }),
  'discussion.submit': z.object({ action: nativeCommentSchema, quote: commentQuoteSchema }),
  'tags.get': z.object({ url: z.string().min(1).max(254) }),
  'tags.quote': z.object({ accountId, url: z.string().min(1).max(254), genesisHash: hash, period: planck, revision: planck,
    topics: z.array(z.number().int().min(1).max(6)).max(3).refine(value => new Set(value).size === value.length), contentLabel: z.number().int().min(0).max(2) }),
  'tags.submit': z.object({ accountId, url: z.string().min(1).max(254), genesisHash: hash, period: planck, revision: planck,
    topics: z.array(z.number().int().min(1).max(6)).max(3).refine(value => new Set(value).size === value.length), contentLabel: z.number().int().min(0).max(2), maxFee: planck }),
  'claims.activity': z.object({}),
  'claims.verification': z.object({ id: z.string().uuid() }),
  'claims.network': z.object({}),
  'referral.resolve': z.object({tabId:z.number().int().nonnegative(),url:z.string().min(1).max(254)}),
  'referral.forget': z.object({token:z.string().regex(SHARE_TOKEN_PATTERN)}),
  'share.create': z.object({ accountId, url: z.string().max(2048) }),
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

  'workspace.read': z.object({scope:z.string().max(512)}),
  'workspace.save': workspaceSchema,
  'dapp.getWebsiteCapabilities': z.object({}),
  'dapp.websiteRequest': websiteIntentSchema,
  'dapp.websiteLikes':z.object({genesisHash:hash,urls:z.array(z.string().min(1).max(2048)).max(50)}),
  'dapp.websiteOperation': z.object({id:z.string().uuid()}),
  'dapp.websiteConnect': z.object({appName:z.string().trim().min(1).max(100),genesisHash:hash,permissions:z.array(z.enum(['accounts','personalLikes'])).min(1).max(2).refine(values=>values.includes('accounts'))}),
  'website.current': z.object({}),
  'website.quote': z.object({id:z.string().uuid(),accountId}),
  'website.execute': z.object({id:z.string().uuid(),accountId,reviewToken:z.string().uuid()}),
  'website.finish': z.object({id:z.string().uuid(),rejected:z.boolean().optional()}),
  'dapp.getCompatibility': compatibilityRequestSchema,
  'dapp.enable': z.object({ appName: z.string().max(100) }),
  'dapp.accounts': z.object({}),
  'dapp.reopenApproval': z.object({}),
  'dapp.startStumble': stumbleStartSchema,
  'dapp.openExplore': openExploreSchema,
  'dapp.discoveryLikes': z.object({ genesisHash: hash, urls: z.array(z.string().min(1).max(2048)).max(50) }),
  'dapp.reviewSharedLike': z.union([
    z.object({ token: z.string().regex(SHARE_TOKEN_PATTERN) }),
    z.object({ url: z.string().min(1).max(2048), genesisHash: hash, hostReferral: hostReferralSchema.optional(), likeClick: z.boolean().optional(), reviewOnly: z.boolean().optional(), displayedPrice: z.string().regex(/^\d{1,39}$/).optional() }),
  ]),
  'dapp.purchase': z.object({order:purchaseOrderSchema}),
  'dapp.signPayload': z.object({ payload: signerPayloadJson }),
  'dapp.submitPageTags': z.object({ payload: signerPayloadJson }),
  'dapp.publishComment': z.object({action:websiteCommentSchema,genesisHash:hash}),
  'dapp.submitComment': z.object({ payload: signerPayloadJson, preview:z.object({page:z.string().min(1).max(254),text:z.string().max(4096).optional(),type:z.enum(['question','critique','correction','extension','kudos']).nullish(),quote:passageQuoteSchema.optional()}).optional() }),
  'dapp.signRaw': z.object({ payload: signerPayloadRaw }),
  'quote.jump': z.object({quote:passageQuoteSchema}),
  'dapp.jumpToQuote': z.object({quote:passageQuoteSchema}),
  'dapp.authorizeCommentUpload': z.object({quote:passageQuoteSchema.optional(),
    address: short, genesisHash: hex(66), expiresAt: z.number().int().positive(),
    text: z.string().min(1).max(4096), type: z.enum(['question', 'critique', 'correction', 'extension', 'kudos']).nullable().optional(), bodyHash: hex(66),
  }),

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
  'bookmarks.explore': {ok:true;count:number};
  'billing.get': Awaited<ReturnType<typeof import('../background/billing').billingGet>>;
  'follows.get': Awaited<ReturnType<typeof import('../background/follows').followsGet>>;
  'follows.list': Awaited<ReturnType<typeof import('../background/follows').followsList>>;
  'follows.feed': Awaited<ReturnType<typeof import('../background/follows').followsFeed>>;
  'follows.quote': Awaited<ReturnType<typeof import('../background/follows').followsQuote>>;
  'follows.send': Awaited<ReturnType<typeof import('../background/follows').followsSend>>;
  'profiles.search': Awaited<ReturnType<typeof import('../background/profiles').profilesSearch>>;
  'profiles.get': Awaited<ReturnType<typeof import('../background/profiles').profilesGet>>;
  'profiles.quote': Awaited<ReturnType<typeof import('../background/profiles').profilesQuote>>;
  'profiles.publish': Awaited<ReturnType<typeof import('../background/profiles').profilesPublish>>;
  'billing.quote': Awaited<ReturnType<typeof import('../background/billing').billingQuote>>;
  'billing.cancel': Awaited<ReturnType<typeof import('../background/billing').billingCancel>>;
  'subscriptions.get': import('../background/subscriptions').SubscriptionView;
  'subscriptions.enable': import('../background/subscriptions').SubscriptionView;
  'subscriptions.revoke': import('../background/subscriptions').SubscriptionView;
  'notifications.request': import('../background/notifications').NotificationResult;
  'dapp.notifications': import('../background/notifications').NotificationResult;
  'bookmarks.get': import('../background/bookmarks').BookmarkResult;
  'bookmarks.enable': import('../background/bookmarks').BookmarkResult;
  'bookmarks.collection': import('../background/bookmarks').BookmarkResult;
  'bookmarks.set': import('../background/bookmarks').BookmarkResult;
  'bookmarks.revoke': import('../background/bookmarks').BookmarkResult;
  'dapp.bookmarks': import('../background/bookmarks').BookmarkResult;
  'prefs.update': Prefs;
  'chain.retry': null;
  'autoLike.status': import('./types').AutoLikeSettings;
  'autoLike.update': null;
  'tx.estimate': TxEstimate;
  'activity.history': {cached:import('@wika/shared/activity').ActivityGroupV1[];page:import('@wika/shared/activity').ActivityPage|null};
  'tx.restoreBilling': null;
  'tx.restoreComments': null;
  'tx.submit': ActivityEntry;
  'tx.status': ActivityEntry;
  'discussion.get': import('./discussion').NativeDiscussion;
  'discussion.quote': import('./discussion').CommentQuote;
  'discussion.submit': { id: string; revision?: string };
  'tags.get': import('./page-tags').PageTagState;
  'tags.quote': { fee: string };
  'tags.submit': { fee: string };
  'claims.activity': import('./claims').NativeClaimOperation[];
  'claims.verification': import('./claims').ClaimVerificationStatus;
  'claims.network': string;
  'referral.resolve': import('../background/referral-cache').PageReferral;
  'referral.forget': void;
  'share.create': string;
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
  'workspace.read': import('../popup/session').PopupWorkspace|null;
  'workspace.save': null;
  'dapp.getWebsiteCapabilities': WebsiteCapabilities;
  'dapp.websiteRequest': WebsiteOperation;
  'dapp.websiteOperation': WebsiteOperation;
  'dapp.websiteLikes':{address:string;genesisHash:string;liked:string[]};
  'dapp.websiteConnect': {accounts:InjectedAccountJson[]};
  'website.current': {operation:WebsiteOperation;intent:WebsiteIntent|null;origin:string}|null;
  'website.quote': TxEstimate&{reviewToken:string};
  'website.execute': ActivityEntry;
  'website.finish': WebsiteOperation;
  'dapp.getCompatibility': import('@wika/shared/compatibility').CompatibilityResponse;
  'dapp.enable': { ok: true };
  'dapp.accounts': InjectedAccountJson[];
  'dapp.reopenApproval': { pending: boolean; opened: boolean };
  'dapp.startStumble': {ok:true;count:number};
  'dapp.openExplore': {ok:true;count:number};
  'dapp.discoveryLikes': { status: 'connect' | 'account' | 'network' | 'ready'; liked: string[]; scope?: string; accountName?: string; address?: string; price?: string; decimals?: number; symbol?: string; requests?: { url: string; state: 'review' | 'pending' | 'unknown' | 'finalized' | 'failed'; error?:string }[]; actions?:import('@wika/shared/optimistic').OptimisticAction[] };
  'dapp.reviewSharedLike': { ok: true; opened: boolean; submitted?: boolean };
  'dapp.purchase': {orderRef:string;blockHash:string;txHash:string;eventIndex:number};
  'dapp.signPayload': { id: number; signature: string };
  'dapp.submitPageTags': { id: number; signature: string; receipt: { id: string; revision?: string } };
  'dapp.publishComment': {id:string;revision?:string};
  'dapp.submitComment': { id: number; signature: string; receipt: { id: string; revision?: string } };
  'dapp.signRaw': { id: number; signature: string };
  'quote.jump': {message:string};
  'dapp.jumpToQuote': {message:string};
  'dapp.authorizeCommentUpload': { id: number; signature: string };
  'debug.snapshot': DebugSnapshot;
}

/** The only requests a web page (via the content script) may make. */
export const DAPP_REQUESTS = new Set<RequestType>(['dapp.notifications','dapp.websiteLikes','dapp.getWebsiteCapabilities','dapp.websiteRequest','dapp.websiteOperation','dapp.websiteConnect','dapp.getCompatibility','dapp.bookmarks','dapp.jumpToQuote','dapp.purchase','dapp.startStumble', 'dapp.openExplore', 'dapp.enable', 'dapp.reopenApproval', 'dapp.accounts', 'dapp.discoveryLikes', 'dapp.reviewSharedLike', 'dapp.signPayload', 'dapp.publishComment', 'dapp.submitComment', 'dapp.submitPageTags', 'dapp.signRaw', 'dapp.authorizeCommentUpload']);

/** Requests whose payloads or responses carry secrets; never logged. */
export const SECRET_REQUESTS = new Set<RequestType>(['follows.get','follows.list','follows.feed','follows.quote','follows.send','profiles.search','profiles.get','profiles.quote','profiles.publish','notifications.request','dapp.notifications','billing.get','billing.quote','billing.cancel','subscriptions.get','subscriptions.enable','subscriptions.revoke','dapp.websiteRequest','website.current','workspace.save','workspace.read','dapp.bookmarks','bookmarks.collection','bookmarks.set','bookmarks.get','bookmarks.enable','bookmarks.revoke',
  'referral.resolve','referral.forget',
  'share.create',
  'discussion.quote',
  'discussion.submit',
  'dapp.publishComment',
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
  claimActivity: z.object({}),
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
  claimActivity: import('./claims').NativeClaimOperation[];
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
