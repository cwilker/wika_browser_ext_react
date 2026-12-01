import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { compactAddLength, stringToU8a, u8aToHex } from '@polkadot/util';

type Handler = (...args: unknown[]) => void;

class Emitter {
  handlers = new Map<string, Handler[]>();
  on(event: string, handler: Handler) {
    this.handlers.set(event, [...(this.handlers.get(event) ?? []), handler]);
    return this;
  }
  emit(event: string, ...args: unknown[]) {
    this.handlers.get(event)?.forEach((h) => h(...args));
  }
}

const providers: FakeProvider[] = [];
const apis: FakeApi[] = [];

// URL-keyed storage for the bucketed lookups: full key -> [raw value, decoded value].
const store = new Map<string, [string, unknown]>();
const n = (v: string) => ({ toString: () => v });
const storageKey = (map: string, ...parts: string[]) => {
  const url = parts.at(-1)!;
  const scale = u8aToHex(compactAddLength(stringToU8a(url))).slice(2);
  return `0x${map.padEnd(64, '0')}${parts.length > 1 ? 'aa'.repeat(48) : ''}${'bb'.repeat(16)}${scale}`;
};

const entry = (key: (...args: string[]) => string) => Object.assign(vi.fn(), { key, creator: { meta: {} } });

class FakeProvider extends Emitter {
  isConnected = false;
  connect = vi.fn(async () => {});
  sent: [string, unknown[]][] = [];
  send = vi.fn(async (method: string, params: unknown[]) => {
    this.sent.push([method, params]);
    if (method === 'state_getKeysPaged') return [...store.keys()].filter((k) => k.startsWith(params[0] as string));
    return [{ changes: (params[0] as string[]).map((k) => [k, store.get(k)![0]]) }];
  });
  constructor(readonly endpoint: string) {
    super();
    providers.push(this);
  }
  up() {
    this.isConnected = true;
    this.emit('connected');
  }
  down() {
    this.isConnected = false;
    this.emit('disconnected');
  }
}

class FakeApi extends Emitter {
  isConnected = true;
  properties: unknown = {
    tokenDecimals: { isSome: true, unwrap: () => [10] },
    tokenSymbol: { isSome: true, unwrap: () => ['TWIKA'] },
  };
  registry = {
    chainSS58: 42,
    getChainProperties: () => this.properties,
    createType: (_type: string, raw: string) => [...store.values()].find(([r]) => r === raw)![1],
  };
  rpc = {
    chain: {
      subscribeFinalizedHeads: vi.fn(async (cb: (h: unknown) => void) => {
        cb({ hash: { toHex: () => '0xhead' } });
        return vi.fn();
      }),
    },
  };
  disconnect = vi.fn(async () => {});
  likePriceSubs = 0;
  likePriceUnsub = vi.fn();
  account = vi.fn(async (_address: string, cb: (v: unknown) => void) => {
    cb({ data: { free: { toString: () => '77' }, reserved: { toString: () => '1' }, frozen: { toString: () => '0' } } });
    return vi.fn();
  });
  query = {
    system: { account: this.account },
    likes: {
      likePrice: vi.fn(async (cb: (v: unknown) => void) => {
        this.likePriceSubs += 1;
        cb({ toString: () => '10' });
        return this.likePriceUnsub;
      }),
      urls: entry((url: string) => storageKey('01', url)),
      likes: entry((who: string, url: string) => storageKey('02', who, url)),
    },
    owners: {
      requestPrice: vi.fn(async (cb: (v: unknown) => void) => (cb({ toString: () => '100' }), vi.fn())),
      owners: entry((url: string) => storageKey('03', url)),
      requests: entry((url: string) => storageKey('04', url)),
      results: entry((url: string) => storageKey('05', url)),
    },
  };
  constructor(readonly opts: { provider: FakeProvider }) {
    super();
    apis.push(this);
  }
  get genesisHash() {
    return { toHex: () => '0xgenesis' };
  }
}

vi.mock('@polkadot/api', () => ({ WsProvider: FakeProvider, ApiPromise: FakeApi }));
vi.mock('@polkadot/types', () => ({ unwrapStorageType: () => 'Raw' }));

async function freshChain() {
  vi.resetModules();
  providers.length = 0;
  apis.length = 0;
  const { chain } = await import('@/background/chain');
  return chain;
}

function bringUp() {
  providers.at(-1)!.up();
  apis.at(-1)!.emit('ready');
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('chain connection', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }));
  afterEach(() => vi.useRealTimers());

  it('connects to the selected network and adopts registry values', async () => {
    const chain = await freshChain();
    const states: string[] = [];
    chain.onConnection((info) => states.push((info as { state: string }).state));
    await chain.use('local');
    expect(providers[0]!.endpoint).toBe('ws://127.0.0.1:9944');
    expect(chain.info.state).toBe('connecting');
    bringUp();
    expect(chain.info).toMatchObject({ state: 'connected', decimals: 10, symbol: 'TWIKA', networkId: 'local' });
    expect(states).toContain('connected');
    await expect(chain.ready()).resolves.toBe(apis[0]);
  });

  it('falls back to WIKA when the chain declares no token properties', async () => {
    const chain = await freshChain();
    await chain.use('local');
    apis[0]!.properties = { tokenDecimals: { isSome: false }, tokenSymbol: { isSome: false } };
    bringUp();
    expect(chain.info).toMatchObject({ state: 'connected', decimals: 12, symbol: 'WIKA' });
  });

  it('backs off exponentially and reports the delay', async () => {
    const chain = await freshChain();
    await chain.use('local');
    const provider = providers[0]!;
    provider.down();
    expect(chain.info).toMatchObject({ state: 'reconnecting', retryInMs: 1000 });
    vi.advanceTimersByTime(1000);
    expect(provider.connect).toHaveBeenCalledTimes(2);
    provider.down();
    expect(chain.info.retryInMs).toBe(2000);
    vi.advanceTimersByTime(2000);
    provider.down();
    expect(chain.info.retryInMs).toBe(4000);
    vi.advanceTimersByTime(4000);
    provider.down();
    // After several failures the pill turns red.
    expect(chain.info).toMatchObject({ state: 'disconnected', retryInMs: 8000 });
  });

  it('caps the backoff at 30 s and lets the user retry immediately', async () => {
    const chain = await freshChain();
    await chain.use('local');
    const provider = providers[0]!;
    for (let i = 0; i < 8; i++) {
      provider.down();
      vi.advanceTimersByTime(chain.info.retryInMs ?? 0);
    }
    provider.down();
    expect(chain.info.retryInMs).toBe(30_000);
    const calls = provider.connect.mock.calls.length;
    chain.retry();
    expect(provider.connect).toHaveBeenCalledTimes(calls + 1);
    expect(chain.info.state).toBe('reconnecting');
  });

  it('returns to connected when the socket comes back', async () => {
    const chain = await freshChain();
    await chain.use('local');
    bringUp();
    providers[0]!.down();
    expect(chain.info.state).toBe('reconnecting');
    providers[0]!.up();
    expect(chain.info.state).toBe('connected');
  });

  it('ready() rejects after its timeout', async () => {
    const chain = await freshChain();
    await chain.use('local');
    const ready = chain.ready(500);
    vi.advanceTimersByTime(500);
    await expect(ready).rejects.toThrow('Chain unavailable');
  });
});

describe('chain subscriptions', () => {
  it('shares one underlying subscription and drops it with the last listener', async () => {
    const chain = await freshChain();
    await chain.use('local');
    bringUp();
    const a = vi.fn();
    const b = vi.fn();
    const offA = chain.subscribeLikePrice(a);
    await flush();
    const offB = chain.subscribeLikePrice(b);
    expect(apis[0]!.likePriceSubs).toBe(1);
    expect(a).toHaveBeenCalledWith('10');
    // A late listener gets the last value immediately.
    expect(b).toHaveBeenCalledWith('10');
    offA();
    expect(apis[0]!.likePriceUnsub).not.toHaveBeenCalled();
    offB();
    expect(apis[0]!.likePriceUnsub).toHaveBeenCalledOnce();
  });

  it('starts subscriptions made before the api is ready', async () => {
    const chain = await freshChain();
    await chain.use('local');
    const listener = vi.fn();
    chain.subscribeRequestPrice(listener);
    expect(listener).not.toHaveBeenCalled();
    bringUp();
    await flush();
    expect(listener).toHaveBeenCalledWith('100');
  });

  it('re-subscribes on the new api after a network switch', async () => {
    const chain = await freshChain();
    await chain.use('local');
    bringUp();
    const listener = vi.fn();
    chain.subscribeLikePrice(listener);
    await flush();
    await chain.use('wika-testnet');
    expect(apis[0]!.disconnect).toHaveBeenCalled();
    expect(apis[0]!.likePriceUnsub).toHaveBeenCalled();
    expect(providers[1]!.endpoint).toBe('wss://testnode3.wika.network:443');
    bringUp();
    await flush();
    expect(apis[1]!.likePriceSubs).toBe(1);
  });

  it('reads url info through hash buckets without sending the URL', async () => {
    const url = 'https://a.com/';
    store.clear();
    store.set(storageKey('01', url), ['0x01', [n('9'), n('0x00'), n('0x00')]]);
    store.set(storageKey('02', '5Grw', url), ['0x02', [n('1'), n('2'), n('3'), n('0x00')]]);
    store.set(storageKey('01', 'https://b.com/'), ['0x03', [n('4'), n('0x00'), n('0x00')]]);
    const chain = await freshChain();
    await chain.use('local');
    bringUp();
    const listener = vi.fn();
    chain.subscribeUrlInfo(url, '5Grw', listener);
    await flush();
    expect(listener).toHaveBeenCalledWith(
      expect.objectContaining({ url, likes: '9', owner: null, request: null, mine: { likesBefore: '1', count: '2', rounds: '3' } }),
    );
    // The URL goes out only inside keys the node itself just listed for the bucket.
    const sent = providers[0]!.sent;
    const listings = sent.filter(([method]) => method === 'state_getKeysPaged');
    expect(listings).toHaveLength(5);
    expect(JSON.stringify(listings)).not.toContain(u8aToHex(stringToU8a(url)).slice(2));
    const reads = sent.filter(([method]) => method === 'state_queryStorageAt').flatMap(([, params]) => params[0] as string[]);
    expect(reads.every((key) => store.has(key))).toBe(true);
    // The other page in the bucket is read too, so the node can't tell which one we wanted.
    expect(reads).toContain(storageKey('01', 'https://b.com/'));
  });

  it('sends nothing that names a URL nobody has liked', async () => {
    store.clear();
    const chain = await freshChain();
    await chain.use('local');
    bringUp();
    const listener = vi.fn();
    chain.subscribeUrlInfo('https://private.example/', undefined, listener);
    await flush();
    expect(listener).toHaveBeenCalledWith(expect.objectContaining({ likes: '0', owner: null, mine: null }));
    expect(JSON.stringify(providers[0]!.sent)).not.toContain(u8aToHex(stringToU8a('private.example')).slice(2));
    expect(providers[0]!.sent.every(([method]) => method === 'state_getKeysPaged')).toBe(true);
  });

  it('caches balances so the popup can paint before the chain answers', async () => {
    let chain = await freshChain();
    await chain.use('local');
    bringUp();
    chain.subscribeBalance('5Grw', vi.fn());
    await flush();
    await flush();

    chain = await freshChain();
    await chain.use('local');
    const listener = vi.fn();
    chain.subscribeBalance('5Grw', listener);
    await vi.waitFor(() => expect(listener).toHaveBeenCalledWith({ free: '77', reserved: '1', frozen: '0' }));
  });
});
