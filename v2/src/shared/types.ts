export type AccountId = string;
export type Hex = `0x${string}`;

/** Storage key "accounts": public metadata, readable while locked. */
export type AccountMeta = {
  id: AccountId;
  name: string;
  /** SS58 with the Wika prefix. */
  address: string;
  publicKey: Hex;
  type: 'sr25519';
  source: 'generated' | 'mnemonic' | 'json';
  createdAt: number;
};

export type Theme = 'light' | 'dark' | 'system';

/** Storage key "prefs". */
export type Prefs = {
  selectedAccount?: AccountId;
  theme: Theme;
  autoLockMinutes: number;
  browsingToolbar: boolean;
  showSidebar: boolean;
  networkId: string;
  customEndpoints: string[];
};

/** Storage key "sites": Record<origin, SiteGrant>. */
export type SiteGrant = { accounts: AccountId[]; grantedAt: number; personalLikes?:boolean };

export type VaultState = 'none' | 'locked' | 'unlocked';

export type WalletStatus = {
  state: VaultState;
  accounts: AccountMeta[];
  prefs: Prefs;
  /** Accounts from the pre-2.0 extension still waiting to be upgraded. */
  legacyCount: number;
};

export type ConnectionState = 'connecting' | 'connected' | 'reconnecting' | 'disconnected';

export type ConnectionInfo = {
  state: ConnectionState;
  networkId: string;
  networkName: string;
  endpoint: string;
  decimals: number;
  symbol: string;
  ss58Prefix: number;
  error?: string;
  /** Milliseconds until the next reconnect attempt. */
  retryInMs?: number;
};

/** Balances as decimal planck strings (JSON has no bigint). */
export type Balance = { free: string; reserved: string; frozen: string };

/** Pallet limits from wika_node (pallets/likes, runtime MaxLengthURL). */
export const MAX_LIKES_PER_TX = 100;
export const MAX_URL_BYTES = 254;

/** owners pallet: the page must contain this prefix followed by the hex public key. */
export const OWNERSHIP_MARK_PREFIX = 'wika.network/author/';

/**
 * How a like is paid out (likes pallet storage). Shares are whole percentages of the price;
 * whatever they leave goes to the likes pot. Each liker is owed `rounds` likes' worth of the
 * earlier-likers share for every like they give, paid from later likes.
 */
export type LikeTerms = {
  price: string;
  shareAuthor: number;
  shareReferrer: number;
  sharePreviousLikers: number;
  rounds: number;
  model?:number;
};

/** Pallet defaults, for chains that predate the configurable shares. */
export const DEFAULT_LIKE_SHARES = { shareAuthor: 33, shareReferrer: 33, sharePreviousLikers: 33, rounds: 4 } as const;

export type UrlInfo = {
  url: string;
  likes: string;
  economics?: import("@wika/core").PageEconomics;
  owner: string | null;
  /** Pending ownership check request (owners.requests: block, account). */
  request: { block: string; requester: string } | null;
  /** Last ownership check result (owners.results). */
  result: { block: string; votes: number; votesYes: number; approved: boolean; mark: string } | null;
  /**
   * The given account's like on this URL (likes.likes); one per account per URL. `rounds` is
   * how many likes' worth of the earlier-likers share is still owed to it.
   */
  mine: { likesBefore: string; count: string; rounds: string } | null;
};

export type TxParams =
  /** referrerUrl: the page that sent the user here; its owner earns a share. */
  | { kind: 'like'; url: string; referrerUrl?: string; hostReferral?: import("zod").output<typeof import("./messages").hostReferralSchema>; count: number; personalShareToken?: string; expectedGenesisHash?: string; personalQuoteExpiry?: string; economicTerms?: {version:2;hash:string} }
  | { kind: 'send'; to: string; amount: string }
  | { kind: 'claim'; url: string };

export type TxKind = TxParams['kind'];

export type TxStatus = 'pending' | 'sending' | 'inBlock' | 'finalized' | 'failed' | 'unknown';

/** Storage key "activity": newest first, capped at 200. */
export type ActivityEntry = {
  id: string;
  accountId: AccountId;
  address: string;
  networkId: string;
  endpoint: string;
  params: TxParams | {kind:'generic';origin:string;method:string;call:string;nonce:string;genesisHash:string;fromBlock:number;scannedThrough:number} | {kind:'billing';action:'authorize'|'renewal'|'cancel';mandateId?:string;merchant?:string;amount?:string;cycle?:number;accessUntil?:number;eventIndex?:number;blockNumber?:number;genesisHash:string} | {kind:'purchase';orderRef:string;title:string;merchant:string;amount:string;origin:string;genesisHash:string} | { kind: 'pageTags'; url: string; period: string; revision: string } | {
    kind: 'comment'; action: 'publish' | 'reply' | 'edit' | 'delete'; page?: string; commentId?: string; bodyHash?: string;
  };
  status: TxStatus;
  optimistic?: import("@wika/shared/optimistic").OptimisticAction;
  fee?: string;
  autoLike?: { source: string; cost: string; recipient?: string; reward?: string };
  txHash?: Hex;
  blockHash?: Hex;
  error?: string;
  createdAt: number;
  updatedAt: number;
};

export type TxEstimate = {
  hostQuote?: { recipient: string; reward: string };
  personalQuoteExpiry?: string;
  economicQuote?: import("@wika/core").EconomicTerms;
  economicTerms?: {version:2;hash:string};
  fee: string;
  /** Tokens the action itself costs on top of the fee (likes or claim price, or amount sent). */
  cost: string;
  total: string;
  freeBalance: string;
};

export type LegacyAccount = { key: string; name: string; address: string };

export type DecodedCall = {
  section: string;
  method: string;
  args: Record<string, string>;
};

export type PendingApproval =
  | { id: string; kind: 'enable';
      personalLikes?:boolean; origin: string; appName: string; createdAt: number }
  | {
      id: string;
      kind: 'signPayload';
      origin: string;
      address: string;
      accountName: string;
      call: DecodedCall | null;
      networkName: string;
      networkId: string;
      /** Estimated fee in planck, when the call decodes on the connected chain. */
      fee: string | null;
      raw: { method: string; genesisHash: string; specVersion: string; nonce: string; tip: string };
      genesisMatches: boolean;
      purchase?: import('@wika/core').PurchaseOrder;
      economics?: import('../background/economics').EconomicApproval;
      pageTags?: { url: string; period: string; revision: string; topics: number[]; contentLabel: number };
      nativeComment?: import('./discussion').NativeCommentAction;
      comment?:
        | { action: 'publish'; page: string; parent: string | null; bodyHash: string; charge: string; recipient: string }
        | { action: 'edit'; id: string; revision: string; bodyHash: string; charge: string; recipient: string }
        | { action: 'delete'; id: string; revision: string };
      referral?: { target: string; source: string; owner: string; recipient: string; amount: string; cost: string; count: number };
      createdAt: number;
    }
  | {
      id: string;
      kind: 'signRaw';
      origin: string;
      address: string;
      accountName: string;
      data: string;
      /** UTF-8 rendering of data when it decodes cleanly. */
      text: string | null;
      bookmarkSync?: boolean;
      commentUpload?: { quote?: import('./comment-quote').PassageQuote; text: string; type?: import('./comment-content').CommentType | null; expiresAt: number; genesisHash: string };
      personalShare?: import("@wika/core").PersonalShare;
      publishingProof?: { page: string; genesisHash: string; expiresAt: string; nonce: string };
      createdAt: number;
    };

export type InjectedAccountJson = { address: string; name: string; type: 'sr25519'; genesisHash?: string | null };


export type AutoLikePolicy = { discovery: boolean; registered: boolean; perLike: string; daily: string };
export type AutoLikeSettings = {
  accountId: AccountId;
  genesisHash: string;
  supported: boolean;
  policy?: AutoLikePolicy;
  remaining?: string;
  resetsAt: number;
} | null;
