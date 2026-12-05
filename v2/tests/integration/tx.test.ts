import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import type { ActivityEntry } from '@/shared/types';
import { createWalletWithAccount, loadBackground, type Background } from './helpers';

/**
 * Transactions against a mocked api. The real-chain path is covered by the
 * Playwright suite when WIKA_NODE_URL points at a dev node.
 */

const n = (v: number | string | bigint) => ({ toString: () => String(v) });
const BOB = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';

type Status = Record<string, unknown>;
const status = (type: string, extra: Status = {}): Status => ({
  type,
  isReady: type === 'Ready',
  isBroadcast: type === 'Broadcast',
  isInBlock: type === 'InBlock',
  isFinalized: type === 'Finalized',
  isInvalid: type === 'Invalid',
  isDropped: type === 'Dropped',
  isUsurped: type === 'Usurped',
  asInBlock: { toHex: () => '0xblock' },
  asFinalized: { toHex: () => '0xblock' },
  ...extra,
});

function createApi(opts: { free?: bigint } = {}) {
  let callback: ((r: unknown) => void) | undefined;
  const hooks: { beforeSend?: () => Promise<void> } = {};
  const unsub = vi.fn();
  const extrinsic = {
    hash: { toHex: () => '0xtxhash' },
    paymentInfo: vi.fn(async () => ({ partialFee: n(5) })),
    signAsync:vi.fn(async()=>undefined),
    send:vi.fn(async(cb:(r:unknown)=>void)=>{await hooks.beforeSend?.();callback=cb;return unsub;}),
    signAndSend: vi.fn(async (_pair: unknown, cb: (r: unknown) => void) => {
      await hooks.beforeSend?.();
      callback = cb;
      return unsub;
    }),
  };
  const like = vi.fn(() => extrinsic);
  const events = vi.fn(async () => [] as unknown[]);
  const api = {
    registry: { findMetaError: () => ({ section: 'likes', name: 'TooManyLikes', docs: ['Slow down'] }) },
    query: {
      system: { account: vi.fn(async () => ({ data: { free: n(opts.free ?? 1000n), reserved: n(0), frozen: n(0) } })) },
      likes: { likePrice: vi.fn(async () => n(10)), urls: vi.fn(), likes: vi.fn() },
      owners: { requestPrice: vi.fn(async () => n(100)), owners: vi.fn(), requests: vi.fn(), results: vi.fn() },
    },
    tx: {
      likes: { like },
      owners: { requestUrlCheck: vi.fn(() => extrinsic) },
      balances: { transferKeepAlive: vi.fn(() => extrinsic) },
    },
    rpc: { chain: { getBlock: vi.fn(async () => ({ block: { extrinsics: [{ hash: { toHex: () => '0xother' } }, { hash: { toHex: () => '0xtxhash' } }] } })) } },
    at: vi.fn(async () => ({ query: { system: { events } } })),
  };
  return {
    set beforeSend(fn: () => Promise<void>) {
      hooks.beforeSend = fn;
    },
    api,
    extrinsic,
    events,
    unsub,
    emit: async (s: Status, extra: Status = {}) => {
      callback!({ status: s, ...extra });
      // Let the queued activity writes land.
      await new Promise((r) => setTimeout(r, 20));
    },
  };
}

let bg: Background;
let chainModule: typeof import('@/background/chain');

async function setup(api: ReturnType<typeof createApi>['api'] | null) {
  bg = await loadBackground();
  chainModule = await import('@/background/chain');
  const chain = chainModule.chain;
  vi.spyOn(chain, 'use').mockResolvedValue();
  vi.spyOn(chain, 'ready').mockImplementation(async () => {
    if (!api) throw new Error('down');
    return api as never;
  });
  chain.info = { ...chain.info, state: 'connected', ss58Prefix: 42, networkId: 'wika-testnet', endpoint: 'ws://node' };
  return createWalletWithAccount(bg);
}

const activity = () => bg.storage.getActivity();

beforeEach(() => {
  fakeBrowser.notifications.create = vi.fn(async () => 'id') as never;
});

describe('tx.submit', () => {
  it('likes a page: persists first, then tracks Sending → In block → Finalized', async () => {
    const mock = createApi();
    const { account } = await setup(mock.api);
    let statusAtSend: string | undefined;
    mock.beforeSend = async () => {
      statusAtSend = (await activity())[0]?.status;
    };

    const entry = await bg.call<ActivityEntry>('tx.submit', {
      accountId: account.id,
      params: { kind: 'like', url: 'https://Example.com/post/?utm_source=x', count: 2 },
    });
    expect(entry.params).toEqual({ kind: 'like', url: 'https://example.com/post/?utm_source=x', count: 2, referrerUrl: undefined });
    expect(mock.api.tx.likes.like).toHaveBeenCalledWith('https://example.com/post/?utm_source=x', '', 2);
    // The entry was written before the extrinsic reached the node.
    expect(statusAtSend).toBe('pending');

    await mock.emit(status('Ready'));
    expect((await activity())[0]).toMatchObject({ status: 'sending', txHash: '0xtxhash' });
    await mock.emit(status('InBlock'));
    expect((await activity())[0]).toMatchObject({ status: 'inBlock', blockHash: '0xblock' });
    await mock.emit(status('Finalized'));
    expect((await activity())[0]).toMatchObject({ status: 'finalized', fee: '5' });
    expect(mock.unsub).toHaveBeenCalled();
    expect(fakeBrowser.notifications.create).toHaveBeenCalledWith(
      entry.id,
      expect.objectContaining({ title: 'Transaction finalized', message: 'https://example.com/post/?utm_source=x received 2 likes' }),
    );
  });

  it('passes the normalized referring page as url_ref', async () => {
    const mock = createApi();
    const { account } = await setup(mock.api);
    await bg.call('tx.submit', {
      accountId: account.id,
      params: { kind: 'like', url: 'https://a.com', count: 1, referrerUrl: 'HTTPS://Blog.example/post/?utm_source=x' },
    });
    expect(mock.api.tx.likes.like).toHaveBeenCalledWith('https://a.com/', 'https://blog.example/post/?utm_source=x', 1);
  });

  it('decodes a module error into a failed entry', async () => {
    const mock = createApi();
    const { account } = await setup(mock.api);
    await bg.call('tx.submit', { accountId: account.id, params: { kind: 'claim', url: 'https://a.com' } });
    await mock.emit(status('InBlock'), { dispatchError: { isModule: true, asModule: {}, toString: () => 'Module' } });
    expect((await activity())[0]).toMatchObject({ status: 'failed', error: 'likes.TooManyLikes: Slow down' });
    expect(fakeBrowser.notifications.create).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ title: 'Transaction failed' }));
  });

  it('marks dropped transactions as failed', async () => {
    const mock = createApi();
    const { account } = await setup(mock.api);
    await bg.call('tx.submit', { accountId: account.id, params: { kind: 'send', to: BOB, amount: '1' } });
    expect(mock.api.tx.balances.transferKeepAlive).toHaveBeenCalledWith(BOB, '1');
    await mock.emit(status('Dropped'));
    expect((await activity())[0]).toMatchObject({ status: 'failed', error: 'Transaction dropped' });
  });

  it('records a signing failure', async () => {
    const mock = createApi();
    const { account } = await setup(mock.api);
    mock.extrinsic.signAndSend.mockRejectedValueOnce(new Error('1010: Invalid Transaction'));
    const entry = await bg.call<ActivityEntry>('tx.submit', { accountId: account.id, params: { kind: 'claim', url: 'https://a.com' } });
    expect(entry).toMatchObject({ status: 'failed', error: '1010: Invalid Transaction' });
  });

  it('refuses when the balance does not cover cost and fee, without recording anything', async () => {
    const mock = createApi({ free: 24n });
    const { account } = await setup(mock.api);
    // 2 likes × 10 + fee 5 = 25 > 24
    await expect(
      bg.call('tx.submit', { accountId: account.id, params: { kind: 'like', url: 'https://a.com', count: 2 } }),
    ).rejects.toMatchObject({ code: 'INSUFFICIENT_BALANCE' });
    expect(await activity()).toEqual([]);
    expect(mock.extrinsic.signAndSend).not.toHaveBeenCalled();
  });

  it.each([
    [{ kind: 'send', to: 'garbage', amount: '1' }, 'not a valid address'],
    // Kusama-prefixed address on a prefix-42 network.
    [{ kind: 'send', to: 'HNZata7iMYWmk5RvZRTiAsSDhV8366zq2YGb3tLH5Upf74F', amount: '1' }, 'not for this network'],
    [{ kind: 'send', to: BOB, amount: '0' }, 'greater than zero'],
    [{ kind: 'claim', url: 'chrome://settings' }, 'http(s)'],
    [{ kind: 'like', url: 'https://a.com', count: 1, referrerUrl: 'nope' }, 'http(s)'],
    [{ kind: 'like', url: `https://a.com/${'x'.repeat(250)}`, count: 1 }, 'too long'],
  ])('validates %o in the background', async (params, message) => {
    const mock = createApi();
    const { account } = await setup(mock.api);
    await expect(bg.call('tx.submit', { accountId: account.id, params })).rejects.toThrow(new RegExp(message.replace(/[()]/g, '\\$&'), 'i'));
  });

  it('needs the wallet unlocked to sign', async () => {
    const mock = createApi();
    const { account } = await setup(mock.api);
    await bg.call('vault.lock');
    await expect(
      bg.call('tx.submit', { accountId: account.id, params: { kind: 'claim', url: 'https://a.com' } }),
    ).rejects.toMatchObject({ code: 'LOCKED' });
  });

  it('reports an unreachable network', async () => {
    const { account } = await setup(null);
    await expect(
      bg.call('tx.estimate', { accountId: account.id, params: { kind: 'claim', url: 'https://a.com' } }),
    ).rejects.toMatchObject({ code: 'CHAIN_UNAVAILABLE' });
  });
});

describe('tx.estimate', () => {
  it('adds the action cost to the fee', async () => {
    const mock = createApi();
    const { account } = await setup(mock.api);
    const like = await bg.call('tx.estimate', { accountId: account.id, params: { kind: 'like', url: 'https://a.com', count: 3 } });
    expect(like).toEqual({ fee: '5', cost: '30', total: '35', freeBalance: '1000' });
    const claim = await bg.call('tx.estimate', { accountId: account.id, params: { kind: 'claim', url: 'https://a.com' } });
    expect(claim).toMatchObject({ cost: '100', total: '105' });
  });
});

describe('activity', () => {
  it('caps confirmed cache at 200 while preserving unresolved signing records, newest first', async () => {
    const mock = createApi({ free: 10n ** 18n });
    const { account } = await setup(mock.api);
    const old = Array.from({ length: 200 }, (_, i) => ({
      id: `old-${i}`,
      accountId: account.id,
      address: account.address,
      networkId: 'wika-testnet',
      endpoint: 'ws://node',
      params: { kind: 'claim', url: 'https://a.com/' },
      status: 'finalized',
      createdAt: i,
      updatedAt: i,
    })) as ActivityEntry[];
    await bg.storage.setLocal({ activity: old.reverse() });
    const entry = await bg.call<ActivityEntry>('tx.submit', { accountId: account.id, params: { kind: 'claim', url: 'https://a.com' } });
    const list = await activity();
    expect(list).toHaveLength(201);
    expect(list[0]!.id).toBe(entry.id);
    expect(list.at(-1)!.id).toBe('old-0');
  });

  it('tx.status returns one entry', async () => {
    const mock = createApi();
    const { account } = await setup(mock.api);
    const entry = await bg.call<ActivityEntry>('tx.submit', { accountId: account.id, params: { kind: 'claim', url: 'https://a.com' } });
    await expect(bg.call('tx.status', { id: entry.id })).resolves.toMatchObject({ id: entry.id });
    await expect(bg.call('tx.status', { id: 'missing' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('reconcile after a worker restart', () => {
  async function seed(entries: Partial<ActivityEntry>[]) {
    await bg.storage.setLocal({
      activity: entries.map((e, i) => ({
        id: `e${i}`,
        accountId: 'a',
        address: 'x',
        networkId: 'wika-testnet',
        endpoint: 'ws://node',
        params: { kind: 'claim', url: 'https://a.com/' },
        status: 'inBlock',
        createdAt: i,
        updatedAt: i,
        ...e,
      })) as ActivityEntry[],
    });
  }

  it('settles in-flight entries from their block events', async () => {
    const mock = createApi();
    await setup(mock.api);
    const tx = await import('@/background/tx');
    mock.events.mockResolvedValueOnce([
      { phase: { isApplyExtrinsic: true, asApplyExtrinsic: { eq: (i: number) => i === 1 } }, event: { section: 'system', method: 'ExtrinsicSuccess', data: [] } },
    ]);
    mock.events.mockResolvedValueOnce([
      {
        phase: { isApplyExtrinsic: true, asApplyExtrinsic: { eq: (i: number) => i === 1 } },
        event: { section: 'system', method: 'ExtrinsicFailed', data: [{ isModule: false, asModule: null, toString: () => 'BadOrigin' }] },
      },
    ]);
    await seed([
      { blockHash: '0xb1', txHash: '0xtxhash' },
      { blockHash: '0xb2', txHash: '0xtxhash' },
      { status: 'sending' },
      { status: 'finalized' },
    ]);
    await tx.reconcile();
    const byId = Object.fromEntries((await activity()).map((e) => [e.id, e]));
    expect(byId.e0!.status).toBe('finalized');
    expect(byId.e1).toMatchObject({ status: 'failed', error: 'BadOrigin' });
    expect(byId.e2!.status).toBe('unknown');
    expect(byId.e3!.status).toBe('finalized');
  });

  it('marks entries unknown when the extrinsic is not in its block', async () => {
    const mock = createApi();
    await setup(mock.api);
    const tx = await import('@/background/tx');
    await seed([{ blockHash: '0xb1', txHash: '0xmissing' }]);
    await tx.reconcile();
    expect((await activity())[0]).toMatchObject({ status: 'unknown', error: 'Transaction not found in its block' });
  });

  it('leaves entries alone while the chain is unreachable', async () => {
    await setup(null);
    const tx = await import('@/background/tx');
    await seed([{ status: 'sending' }]);
    await tx.reconcile();
    expect((await activity())[0]!.status).toBe('sending');
  });
});


describe('safe claims capability boundary', () => {
  it('refuses the legacy popup claim on safe-claim nodes before fees or broadcast', async () => {
    const mock = createApi();
    Object.assign(mock.api.query.owners, { currentPeriod: vi.fn() });
    const { account } = await setup(mock.api);
    await expect(bg.call('tx.estimate', {accountId: account.id, params: {kind:'claim', url:'https://a.com/'}})).rejects.toThrow('signed publishing proof');
    await expect(bg.call('tx.submit', {accountId: account.id, params: {kind:'claim', url:'https://a.com/'}})).rejects.toThrow('signed publishing proof');
    expect(mock.api.tx.owners.requestUrlCheck).not.toHaveBeenCalled();
    expect(mock.extrinsic.signAndSend).not.toHaveBeenCalled();
  });
});

describe('comment activity', () => {
  it.each(['Published', 'Edited', 'Deleted'])('waits for a finalized %s receipt', async method => {
    const mock = createApi();
    const { account } = await setup(mock.api);
    const { watchCommentTransaction } = await import('@/background/comment-activity');
    let callback: (result: unknown) => void;
    const stop = vi.fn();
    const send = vi.fn(async (listener: (result: unknown) => void) => {
      expect((await activity())[0]?.status).toBe('pending');
      callback = listener;
      return stop;
    });
    const body = { bodyHash: '0xabc', charge: '0', recipient: account.address };
    const comment = method === 'Published'
      ? { action: 'publish' as const, page: 'https://example.org/', parent: '2', ...body }
      : { action: method === 'Edited' ? 'edit' as const : 'delete' as const, id: '9', revision: '1', ...body };
    const result = watchCommentTransaction({
      api: mock.api as never,
      tx: { hash: { toHex: () => '0xcafe' }, send } as never,
      account, comment, networkId: 'testnet', endpoint: 'ws://node', fee: '5',
    });
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
    callback!({ status: status('InBlock'), events: [] });
    await vi.waitFor(async () => expect((await activity())[0]).toMatchObject({ status: 'inBlock' }));
    callback!({
      status: status('Finalized'),
      events: [{ event: { section: 'comments', method, data: [n(9), n(2)] } }],
    });
    expect(await result).toEqual({ id: '9', revision: method === 'Edited' ? '2' : undefined });
    expect((await activity())[0]).toMatchObject({
      status: 'finalized', txHash: '0xcafe',
      params: { kind: 'comment', action: method === 'Published' ? 'reply' : comment.action, commentId: '9' },
    });
    expect(stop).toHaveBeenCalledOnce();
  });
});

describe('public website transaction recovery',()=>{
 it('persists the signed identity before sending and keeps a dropped outcome unknown',async()=>{
  const mock=createApi(),{account}=await setup(mock.api),{submit}=await import('@/background/tx');
  const id=crypto.randomUUID(),now=Date.now();
  await bg.storage.setLocal({websiteOperations:{version:1,records:[{id,intentId:crypto.randomUUID(),origin:'https://blog.example',digest:'fixture',createdAt:now,updatedAt:now,state:'submitting',revision:1,tabId:1,tabUrl:'https://blog.example/',recoveryRequired:true}]}});
  mock.beforeSend=async()=>{expect((await activity())[0]).toMatchObject({id,txHash:'0xtxhash'});expect((await bg.storage.getLocal('websiteOperations'))?.records[0]?.recovery).toMatchObject({id,txHash:'0xtxhash'});};
  await submit(account.id,{kind:'like',url:'https://example.org',count:1},id,{maxFee:'5',expectedCost:'10'});
  expect(mock.extrinsic.signAndSend).not.toHaveBeenCalled();expect(mock.extrinsic.signAsync).toHaveBeenCalledOnce();
  await mock.emit(status('Dropped'));expect((await activity())[0]).toMatchObject({id,status:'unknown'});expect(mock.extrinsic.send).toHaveBeenCalledOnce();
 });
 it('waits for finality before reporting an included dispatch failure',async()=>{
  const mock=createApi(),{account}=await setup(mock.api),{submit}=await import('@/background/tx');
  await submit(account.id,{kind:'like',url:'https://example.org',count:1},crypto.randomUUID());
  const dispatchError={isModule:true,asModule:{},toString:()=>'Module'};
  await mock.emit(status('InBlock'),{dispatchError});expect((await activity())[0]?.status).toBe('inBlock');
  await mock.emit(status('Finalized'),{dispatchError});expect((await activity())[0]?.status).toBe('failed');
 });
 it('never treats a lost broadcast reply as proof that a signed transaction failed',async()=>{
  const mock=createApi(),{account}=await setup(mock.api),{submit}=await import('@/background/tx');mock.extrinsic.send.mockRejectedValueOnce(Error('Socket closed'));
  const result=await submit(account.id,{kind:'like',url:'https://example.org',count:1},crypto.randomUUID());
  expect(result.status).toBe('unknown');expect(result.txHash).toBe('0xtxhash');expect(mock.extrinsic.send).toHaveBeenCalledOnce();
 });
 it('refuses increased economic terms before signing',async()=>{
  const mock=createApi(),{account}=await setup(mock.api),{submit}=await import('@/background/tx');
  await expect(submit(account.id,{kind:'like',url:'https://example.org',count:1},crypto.randomUUID(),{maxFee:'4',expectedCost:'10'})).rejects.toThrow('increased');
  expect(await activity()).toEqual([]);expect(mock.extrinsic.signAsync).not.toHaveBeenCalled();expect(mock.extrinsic.send).not.toHaveBeenCalled();
 });
});
