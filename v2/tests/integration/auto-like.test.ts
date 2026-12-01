import { beforeEach, describe, expect, it, vi } from 'vitest';
import { blake2AsHex } from '@polkadot/util-crypto';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { createWalletWithAccount, loadBackground } from './helpers';

const GENESIS = `0x${'42'.repeat(32)}`;
const BLOCK = `0x${'24'.repeat(32)}`;
const HASH = `0x${'12'.repeat(32)}`;
const number = (value: number) => ({ toNumber: () => value, toString: () => String(value), eq: () => true });
const policy = { discovery: true, registered: true, daily: '15', perLike: '15' };

const request = () => ({
  params: { kind: 'like' as const, count: 1, url: 'https://example.com/post', expectedGenesisHash: GENESIS },
  source: 'https://discovery.example/give',
  discovery: true,
  tabId: 1,
  stillActive: async () => true,
});

async function setup(support = true) {
  const bg = await loadBackground();
  const { account } = await createWalletWithAccount(bg);
  const { chain } = await import('@/background/chain');
  const auto = await import('@/background/auto-like');
  const tx = await import('@/background/tx');
  const prefs = await bg.storage.getPrefs();
  chain.info = { ...chain.info, networkId: prefs.networkId };

  let finalized: ((result: unknown) => void) | undefined;
  const sign = vi.fn();
  const send = vi.fn(async (callback: (result: unknown) => void) => {
    expect((await bg.storage.getLocal('autoLikeLedger'))?.[0]?.hash).toBe(HASH);
    finalized = callback;
    return () => {};
  });
  const extrinsic = {
    hash: { toHex: () => HASH },
    signFake: vi.fn(),
    sign,
    send,
    toHex: () => HASH,
    encodedLength: 500,
  };
  vi.spyOn(tx, 'buildExtrinsic').mockReturnValue(extrinsic as never);
  vi.spyOn(tx, 'nativeEconomicQuote').mockResolvedValue({
    blockHash: BLOCK, terms: { version: 2, cost: '10', price: '10' },
  } as never);
  const runtimeVersion = {
    specVersion: number(406),
    transactionVersion: number(1),
    apis: support ? [[{ toHex: () => blake2AsHex('AutoLikeApi', 64) }, { eqn: (value: number) => value === 1 }]] : [],
  };
  const blockHash = { toHex: () => BLOCK };
  const event = (section: string, method: string, data: unknown[]) => ({
    phase: { isApplyExtrinsic: true, asApplyExtrinsic: { eqn: (index: number) => index === 0 } },
    event: { section, method, data },
  });
  const api = {
    runtimeVersion,
    registry: { createType: () => ({ isSome: true, unwrap: () => number(5) }) },
    genesisHash: { toHex: () => GENESIS },
    query: { system: { account: async () => ({ data: { free: number(100) } }) } },
    rpc: {
      chain: {
        getHeader: async () => ({ number: number(1), hash: blockHash }),
        getBlockHash: async () => blockHash,
        getFinalizedHead: async () => blockHash,
        getBlock: async () => ({ block: { extrinsics: [extrinsic] } }),
      },
      state: { call: vi.fn(async () => HASH), getRuntimeVersion: async () => runtimeVersion },
      system: { accountNextIndex: async () => number(0) },
    },
    at: async () => ({
      query: {
        system: { events: async () => [
          event('system', 'ExtrinsicFailed', []),
          event('transactionPayment', 'TransactionFeePaid', [null, number(4)]),
        ] },
        timestamp: { now: async () => number(Date.now()) },
      },
    }),
  };
  vi.spyOn(chain, 'use').mockResolvedValue();
  vi.spyOn(chain, 'ready').mockResolvedValue(api as never);
  return {
    auto, bg, sign, send, api,
    enable: (limits = policy) => auto.updateAutoLike(account.id, GENESIS, limits),
    finalizeFailure: () => finalized?.({ status: { isFinalized: true, asFinalized: blockHash } }),
  };
}

beforeEach(() => {
  fakeBrowser.action.setBadgeText = vi.fn(async () => {});
  fakeBrowser.action.setBadgeBackgroundColor = vi.fn(async () => {});
});

describe('automatic paid likes', () => {
  it('requires manual review when the displayed unit price no longer matches the authoritative quote', async () => {
    const { auto, enable, sign } = await setup();
    await enable();
    expect(await auto.tryAutoLike({ ...request(), displayedPrice: '9' })).toMatch(/price changed/);
    expect(sign).not.toHaveBeenCalled();
  });
  it('requires opt-in and rejects a network without the fee-bound API', async () => {
    const { auto, enable, sign } = await setup(false);
    expect(await auto.tryAutoLike(request())).toBe(false);
    await expect(enable()).rejects.toThrow('fee bound');
    expect(sign).not.toHaveBeenCalled();
  });

  it('checks the fee-inclusive per-like cap before signing', async () => {
    const { auto, enable, sign } = await setup();
    await enable({ ...policy, perLike: '14' });
    expect(await auto.tryAutoLike(request())).toMatch(/per-like limit/);
    expect(sign).not.toHaveBeenCalled();
  });

  it('opens review if the runtime cannot quote a bound for the exact transaction', async () => {
    const { auto, enable, sign, api } = await setup();
    await enable();
    api.rpc.state.call.mockRejectedValueOnce(new Error('Unavailable'));
    expect(await auto.tryAutoLike(request())).toMatch(/could not guarantee a fee limit/);
    expect(sign).not.toHaveBeenCalled();
  });

  it('reserves one daily allowance across simultaneous requests and settles actual fees', async () => {
    const { auto, bg, enable, send, api, finalizeFailure } = await setup();
    api.rpc.chain.getBlock = async () => ({ block: { extrinsics: [] } });
    await enable();
    expect(await Promise.all([auto.tryAutoLike({ ...request(), displayedPrice: '10' }), auto.tryAutoLike(request())]))
      .toEqual([true, expect.stringMatching(/daily allowance/)]);
    expect(send).toHaveBeenCalledTimes(1);
    api.rpc.chain.getBlock = async () => ({ block: { extrinsics: [{ hash: { toHex: () => HASH } }] } }) as never;
    finalizeFailure();
    await vi.waitFor(async () => {
      expect((await bg.storage.getActivity())[0]).toMatchObject({ status: 'failed', fee: '4' });
    });
    expect((await auto.autoLikeStatus())?.remaining).toBe('11');
  });

  it('cancels signing when the tab navigates or the approval is revoked while quoting', async () => {
    const { auto, enable, sign, api } = await setup();
    await enable();
    expect(await auto.tryAutoLike({ ...request(), stillActive: async () => false })).toBe(false);
    let revoke: Promise<null> | undefined;
    api.rpc.state.call.mockImplementationOnce(async () => {
      revoke = enable({ ...policy, discovery: false, registered: false });
      return HASH;
    });
    expect(await auto.tryAutoLike(request())).toBe(false);
    await revoke;
    expect(sign).not.toHaveBeenCalled();
    expect((await auto.autoLikeStatus())?.policy).toBeUndefined();
  });
});
