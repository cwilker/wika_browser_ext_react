import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

class FakeProvider extends Emitter {
  isConnected = false;
  connect = vi.fn(async () => {});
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
  registry = { chainSS58: 42, getChainProperties: () => this.properties };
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
      urls: vi.fn(),
      likes: vi.fn(),
    },
    owners: { requestPrice: vi.fn(async (cb: (v: unknown) => void) => (cb({ toString: () => '100' }), vi.fn())), owners: vi.fn(), requests: vi.fn(), results: vi.fn() },
  };
  queryMulti = vi.fn(async (_q: unknown[], cb: (v: unknown[]) => void) => {
    const n = (v: string) => ({ toString: () => v });
    cb([[n('9')], n('0x00'), [n('0'), n('0x00')], [n('0')], [n('1'), n('2'), n('3'), n('0x00')]]);
    return vi.fn();
  });
  constructor(readonly opts: { provider: FakeProvider }) {
    super();
    apis.push(this);
  }
  get genesisHash() {
    return { toHex: () => '0xgenesis' };
  }
}

vi.mock('@polkadot/api', () => ({ WsProvider: FakeProvider, ApiPromise: FakeApi }));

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

  it('decodes url info through queryMulti', async () => {
    const chain = await freshChain();
    await chain.use('local');
    bringUp();
    const listener = vi.fn();
    chain.subscribeUrlInfo('https://a.com/', '5Grw', listener);
    await flush();
    expect(listener).toHaveBeenCalledWith(
      expect.objectContaining({ url: 'https://a.com/', likes: '9', owner: null, request: null, mine: { likesBefore: '1', count: '2', rounds: '3' } }),
    );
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
