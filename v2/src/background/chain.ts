import {getPageEconomics} from "@wika/core";
import { ApiPromise, WsProvider } from '@polkadot/api';
import { unwrapStorageType } from '@polkadot/types';
import type { StorageEntry } from '@polkadot/types/primitive/types';
import { getNetwork } from '@/shared/networks';
import { DEFAULT_LIKE_SHARES, type Balance, type ConnectionInfo, type LikeTerms, type UrlInfo } from '@/shared/types';
import { readPrivately, type Rpc } from './bucket';
import { getLocal, setLocal } from './storage';
import { wikaQuery } from './wika-api';

/**
 * One chain connection per worker, reconnecting with exponential backoff.
 * Subscriptions are reference-counted across ports and dropped when the last
 * listener goes away; they are re-established on every new connection.
 */

const BACKOFF_START_MS = 1000;
const BACKOFF_CAP_MS = 30_000;

type Listener = (data: unknown) => void;
type Unsub = () => void;

type Entry = {
  key: string;
  start: (api: ApiPromise, emit: (data: unknown) => void) => Promise<Unsub>;
  listeners: Set<Listener>;
  last?: unknown;
  unsub?: Unsub;
  generation: number;
};

// ---- Decoders --------------------------------------------------------------
// Structural decoders over codec-like values, so they are unit-testable without
// a node. Replace with typegen'd types once chain metadata is available.

type CodecLike = { toString(): string; isNone?: boolean; isSome?: boolean; unwrap?: () => unknown; isEmpty?: boolean };

function unwrapOption(value: unknown): unknown | null {
  const v = value as CodecLike | null | undefined;
  if (v == null) return null;
  if (v.isNone) return null;
  if (v.isSome && v.unwrap) return v.unwrap();
  return v;
}

function str(value: unknown): string {
  return value == null ? '0' : String((value as CodecLike).toString());
}

function tuple(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [value];
}

const ZERO_ACCOUNT_RE = /^(0x0*|5C4hrfjw9DjXZTzV3MwzrrAr9P1MJhSrvWGWqi1eSuyUpnhM)$/;

function account(value: unknown): string | null {
  const v = unwrapOption(value);
  if (v == null) return null;
  if ((v as CodecLike).isEmpty) return null;
  const s = str(v);
  // ValueQuery storage returns the all-zero account when unset.
  return ZERO_ACCOUNT_RE.test(s) ? null : s;
}

export function decodeBalance(info: unknown): Balance {
  const data = (info as { data?: Record<string, unknown> }).data ?? {};
  return {
    free: str(data.free),
    reserved: str(data.reserved),
    frozen: str(data.frozen ?? data.miscFrozen),
  };
}

function utf8(value: unknown): string {
  const v = value as { toUtf8?: () => string; toHuman?: () => unknown } | null;
  if (v?.toUtf8) {
    try {
      return v.toUtf8();
    } catch {
      // not valid UTF-8; fall through
    }
  }
  return v == null ? '' : str(v);
}

function bool(value: unknown): boolean {
  const v = value as { isTrue?: boolean; valueOf?: () => unknown } | boolean | null;
  if (typeof v === 'boolean') return v;
  if (v && typeof v === 'object' && 'isTrue' in v) return !!v.isTrue;
  return str(v) === 'true';
}

/**
 * Storage shapes. wika_node 2.x used ValueQuery, so unset entries decoded as zeros; 4.x uses
 * OptionQuery, so they decode as None. Both are handled.
 *  likes.urls(url)          → (u64 likes, AccountId currentLiker, AccountId lastLiker)
 *  likes.likes(acct, url)   → (u64 likesBefore, u32 numLikes, u32 rounds, AccountId nextLiker)
 *  owners.owners(url)       → AccountId
 *  owners.requests(url)     → (BlockNumber, AccountId)
 *  owners.results(url)      → (BlockNumber, u32 votes, u32 yes, u32 majority, Vec<u8> intro, Vec<u8> mark, bool)
 */
export function decodeUrlInfo(
  url: string,
  [urls, owner, request, result, likes]: [unknown, unknown, unknown, unknown, unknown | undefined],
): UrlInfo {
  const urlTuple = tuple(unwrapOption(urls));
  const req = unwrapOption(request);
  const reqTuple = req == null ? null : tuple(req);
  const res = unwrapOption(result);
  const resTuple = res == null ? null : tuple(res);
  const mine = likes === undefined ? null : unwrapOption(likes);
  const mineTuple = mine == null ? null : tuple(mine);

  const requester = reqTuple ? account(reqTuple[1]) : null;
  return {
    url,
    likes: str(urlTuple[0]),
    owner: account(owner),
    request: reqTuple && requester && str(reqTuple[0]) !== '0' ? { block: str(reqTuple[0]), requester } : null,
    result:
      resTuple && str(resTuple[0]) !== '0'
        ? {
            block: str(resTuple[0]),
            votes: Number(str(resTuple[1])),
            votesYes: Number(str(resTuple[2])),
            mark: utf8(resTuple[5]),
            approved: bool(resTuple[6]),
          }
        : null,
    mine:
      mineTuple && str(mineTuple[1]) !== '0'
        ? { likesBefore: str(mineTuple[0]), count: str(mineTuple[1]), rounds: str(mineTuple[2]) }
        : null,
  };
}

// ---- Connection ------------------------------------------------------------

class Chain {
  private api: ApiPromise | null = null;
  private apiReady = false;
  private provider: WsProvider | null = null;
  private networkId = '';
  private endpointIndex = 0;
  private attempt = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private generation = 0;
  private readyWaiters: ((api: ApiPromise) => void)[] = [];
  private readonly entries = new Map<string, Entry>();
  private readonly connectionListeners = new Set<Listener>();
  info: ConnectionInfo = this.initialInfo('');

  private initialInfo(networkId: string): ConnectionInfo {
    const network = getNetwork(networkId);
    return {
      state: 'connecting',
      networkId: network.id,
      networkName: network.name,
      endpoint: network.endpoints[0] ?? '',
      decimals: network.decimals,
      symbol: network.symbol,
      ss58Prefix: network.ss58Prefix,
    };
  }

  private setInfo(patch: Partial<ConnectionInfo>): void {
    this.info = { ...this.info, ...patch };
    this.connectionListeners.forEach((l) => l(this.info));
  }

  onConnection(listener: Listener): Unsub {
    this.connectionListeners.add(listener);
    listener(this.info);
    return () => this.connectionListeners.delete(listener);
  }

  /** Connect to a network, tearing down any previous connection. */
  async use(networkId: string): Promise<void> {
    if (networkId === this.networkId && this.provider) return;
    await this.teardown();
    this.networkId = networkId;
    this.endpointIndex = 0;
    this.attempt = 0;
    this.info = this.initialInfo(networkId);
    this.setInfo({});
    this.connect();
  }

  private connect(): void {
    const network = getNetwork(this.networkId);
    const endpoint = network.endpoints[this.endpointIndex % network.endpoints.length]!;
    const generation = ++this.generation;
    this.setInfo({ state: this.attempt ? 'reconnecting' : 'connecting', endpoint, retryInMs: undefined });

    // Reconnection is ours (autoConnect off) so we can back off exponentially.
    const provider = new WsProvider(endpoint, false);
    this.provider = provider;
    provider.on('disconnected', () => {
      if (generation !== this.generation) return;
      this.scheduleReconnect('Connection lost');
    });
    provider.on('error', () => {
      if (generation !== this.generation) return;
      this.setInfo({ error: `Cannot reach ${endpoint}` });
    });
    provider.on('connected', () => {
      if (generation !== this.generation) return;
      this.attempt = 0;
      // After a reconnect the api stays initialized and only the socket comes back.
      if (this.apiReady && this.api) this.markConnected(this.api);
    });

    provider.connect().catch(() => this.scheduleReconnect(`Cannot reach ${endpoint}`));

    if (!this.api) {
      const api = new ApiPromise({ provider, noInitWarn: true, throwOnConnect: false });
      this.api = api;
      api.on('ready', () => {
        if (this.api !== api) return;
        this.apiReady = true;
        void this.onReady(api);
      });
    }
  }

  private markConnected(api: ApiPromise): void {
    // Wika's genesis declares no token properties, and the registry would then
    // report "Unit"; only trust values the chain actually declares.
    const network = getNetwork(this.networkId);
    const props = api.registry.getChainProperties();
    const declared = <T>(opt: { isSome: boolean; unwrap(): { [i: number]: T } } | undefined) => (opt?.isSome ? opt.unwrap()[0] : undefined);
    const decimals = Number(declared(props?.tokenDecimals) ?? network.decimals);
    const symbol = String(declared(props?.tokenSymbol) ?? network.symbol);
    this.setInfo({
      state: 'connected',
      error: undefined,
      retryInMs: undefined,
      decimals,
      symbol,
      ss58Prefix: api.registry.chainSS58 ?? this.info.ss58Prefix,
    });
    this.readyWaiters.splice(0).forEach((w) => w(api));
  }

  private async onReady(api: ApiPromise): Promise<void> {
    this.markConnected(api);
    for (const entry of this.entries.values()) {
      if (!entry.unsub) await this.startEntry(api, entry);
    }
  }

  private scheduleReconnect(reason: string): void {
    if (this.retryTimer) return;
    const delay = Math.min(BACKOFF_START_MS * 2 ** this.attempt, BACKOFF_CAP_MS);
    this.attempt += 1;
    this.endpointIndex += 1;
    this.setInfo({ state: this.attempt > 3 ? 'disconnected' : 'reconnecting', error: reason, retryInMs: delay });
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (!this.provider) return;
      if (this.provider.isConnected) return;
      this.provider.connect().catch(() => this.scheduleReconnect(reason));
      this.setInfo({ state: 'reconnecting', retryInMs: undefined });
    }, delay);
  }

  /** User-pressed retry: skip the remaining backoff. */
  retry(): void {
    if (this.info.state === 'connected') return;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.attempt = 0;
    if (this.provider && !this.provider.isConnected) {
      this.setInfo({ state: 'reconnecting', retryInMs: undefined });
      this.provider.connect().catch(() => this.scheduleReconnect(this.info.error ?? 'Unreachable'));
    }
  }

  private async teardown(): Promise<void> {
    this.generation += 1;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    for (const entry of this.entries.values()) {
      entry.unsub?.();
      entry.unsub = undefined;
      entry.last = undefined;
    }
    const api = this.api;
    this.api = null;
    this.apiReady = false;
    this.provider = null;
    await api?.disconnect().catch(() => {});
  }

  /** Resolve with a ready api, or reject after timeoutMs. */
  ready(timeoutMs = 15_000): Promise<ApiPromise> {
    if (this.api?.isConnected && this.info.state === 'connected') return Promise.resolve(this.api);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Chain unavailable')), timeoutMs);
      this.readyWaiters.push((api) => {
        clearTimeout(timer);
        resolve(api);
      });
    });
  }

  private async startEntry(api: ApiPromise, entry: Entry): Promise<void> {
    const generation = (entry.generation += 1);
    try {
      const unsub = await entry.start(api, (data) => {
        entry.last = data;
        entry.listeners.forEach((l) => l(data));
      });
      // The last listener may have left while we were subscribing.
      if (entry.generation !== generation || entry.listeners.size === 0) unsub();
      else entry.unsub = unsub;
    } catch (err) {
      console.warn('[chain] subscription failed', entry.key, err);
    }
  }

  /** Reference-counted subscription; the returned function releases this listener. */
  subscribe(key: string, start: Entry['start'], listener: Listener): Unsub {
    let entry = this.entries.get(key);
    if (!entry) {
      entry = { key, start, listeners: new Set(), generation: 0 };
      this.entries.set(key, entry);
    }
    entry.listeners.add(listener);
    if (entry.last !== undefined) listener(entry.last);
    if (entry.listeners.size === 1 && this.api && this.info.state === 'connected') void this.startEntry(this.api, entry);
    const e = entry;
    return () => {
      e.listeners.delete(listener);
      if (e.listeners.size === 0) {
        e.generation += 1;
        e.unsub?.();
        this.entries.delete(key);
      }
    };
  }

  subscribeBalance(address: string, listener: Listener): Unsub {
    // Paint the last known balance before the chain answers.
    void getLocal('balanceCache').then((cache) => {
      const cached = cache?.[`${this.networkId}:${address}`];
      if (cached && !this.entries.get(`balance:${address}`)?.last) listener(cached);
    });
    return this.subscribe(
      `balance:${address}`,
      async (api, emit) =>
        wikaQuery(api).system.account(address, (info) => {
          const balance = decodeBalance(info);
          emit(balance);
          void getLocal('balanceCache').then((cache) =>
            setLocal({ balanceCache: { ...cache, [`${this.networkId}:${address}`]: balance } }),
          );
        }) as unknown as Promise<Unsub>,
      listener,
    );
  }

  subscribeLikePrice(listener: Listener): Unsub {
    return this.subscribe(
      'likePrice',
      async (api, emit) => wikaQuery(api).likes.likePrice((v) => emit(str(v))) as unknown as Promise<Unsub>,
      listener,
    );
  }

  /** The price with the split and repayment rounds, read once per connection (they change by governance only). */
  subscribeLikeTerms(listener: Listener): Unsub {
    return this.subscribe(
      'likeTerms',
      async (api, emit) => {
        const likes = api.query.likes as unknown as Record<string, unknown>;
        const read = async (storage: string, fallback: number): Promise<number> => {
          const query = likes[storage];
          return typeof query === 'function' ? Number(str(await (query as () => Promise<unknown>)())) : fallback;
        };
        const d = DEFAULT_LIKE_SHARES;
        const [shareAuthor, shareReferrer, sharePreviousLikers, rounds] = await Promise.all([
          read('shareAuthor', d.shareAuthor),
          read('shareReferrer', d.shareReferrer),
          read('sharePreviousLikers', d.sharePreviousLikers),
          read('numRoundsToRewardLikers', d.rounds),
        ]);
        const cutoff = api.query.likes?.supporterRewardsRetiredAt;
        if (!cutoff) return wikaQuery(api).likes.likePrice((v) =>
          emit({ price: str(v), shareAuthor, shareReferrer, sharePreviousLikers, rounds } satisfies LikeTerms),
        ) as unknown as Promise<Unsub>;
        return api.queryMulti([api.query.likes!.likePrice!, cutoff], ([price, retiredAt]) => {
          const retired = (retiredAt as unknown as { isSome: boolean }).isSome;
          emit(retired
            ? { price: str(price), shareAuthor: 90, shareReferrer: 9, sharePreviousLikers: 0, rounds: 0, model: 2 }
            : { price: str(price), shareAuthor, shareReferrer, sharePreviousLikers, rounds });
        });
      },
      listener,
    );
  }

  subscribeRequestPrice(listener: Listener): Unsub {
    return this.subscribe(
      'requestPrice',
      async (api, emit) => wikaQuery(api).owners.requestPrice((v) => emit(str(v))) as unknown as Promise<Unsub>,
      listener,
    );
  }

  /**
   * Re-read a URL's likes, owner and claim status at every new block. The URL never goes to the
   * node: each map is read through its hash bucket (see bucket.ts), which also means no storage
   * subscription, since subscribing to a key would name it.
   */
  subscribeUrlInfo(url: string, address: string | undefined, listener: Listener): Unsub {
    return this.subscribe(
      `urlInfo:${url}:${address ?? ''}`,
      async (api, emit) => {
        const q = wikaQuery(api);
        const provider = this.provider;
        if (!provider) throw new Error('Not connected');
        const rpc: Rpc = (method, params) => provider.send(method, params);
        const decode = (entry: StorageEntry, raw: string | null): unknown =>
          raw == null ? null : api.registry.createType(unwrapStorageType(api.registry, entry.meta.type), raw);
        const lookups: [StorageEntry, string][] = [
          [q.likes.urls.creator, q.likes.urls.key(url)],
          [q.owners.owners.creator, q.owners.owners.key(url)],
          [q.owners.requests.creator, q.owners.requests.key(url)],
          [q.owners.results.creator, q.owners.results.key(url)],
          ...(address ? [[q.likes.likes.creator, q.likes.likes.key(address, url)] as [StorageEntry, string]] : []),
        ];

        let latest = 0;
        let last = '';
        return api.rpc.chain.subscribeFinalizedHeads(async (header) => {
          const run = ++latest;
          try {
            const at = header.hash.toHex();
            const raws = await Promise.all(lookups.map(([, key]) => readPrivately(rpc, key, url, at)));
            if (run !== latest) return;
            const values = raws.map((raw, i) => decode(lookups[i]![0], raw));
            const info = decodeUrlInfo(url, [values[0], values[1], values[2], values[3], address ? values[4] : undefined]);
            if(api.query.likes?.economicsActive) info.economics=await getPageEconomics(api as unknown as Parameters<typeof getPageEconomics>[0],url,at);
            if(run!==latest)return;
            const json = JSON.stringify(info);
            if (json !== last) {
              last = json;
              emit(info);
            }
          } catch (err) {
            console.warn('[chain] url lookup failed', err);
          }
        }) as unknown as Promise<Unsub>;
      },
      listener,
    );
  }
}

export const chain = new Chain();
export { str as codecToString };
