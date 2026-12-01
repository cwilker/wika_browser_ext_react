import { expect, it, vi } from 'vitest';
import { stringToHex } from '@polkadot/util';
import { loadBackground } from './helpers';

it('persists native claim results and marks interrupted operations unknown without resubmitting', async () => {
  const bg = await loadBackground();
  const { recordClaimOperation, reconcileClaimOperations } = await import('@/background/claim-activity');
  const base = { accountId: 'acc1', address: 'alice', genesisHash: '0xgenesis', url: 'https://example.com/', action: 'withdraw' as const, createdAt: Date.now() };
  await Promise.all([
    recordClaimOperation({ ...base, id: 'first', status: 'pending' }),
    recordClaimOperation({ ...base, id: 'second', status: 'finalized', txHash: '0xreceipt' }),
  ]);
  await reconcileClaimOperations();
  const rows = await bg.call<import('@/shared/claims').NativeClaimOperation[]>('claims.activity');
  expect(rows).toHaveLength(2);
  expect(rows.find(row => row.id === 'first')).toMatchObject({ status: 'unknown', error: expect.stringContaining('Check on-chain state') });
  expect(rows.find(row => row.id === 'second')).toMatchObject({ status: 'finalized', txHash: '0xreceipt' });
  await expect(bg.page('https://untrusted.example', 'claims.activity')).rejects.toThrow('not allowed');
});

it('tracks the finalized tally for the recorded claim and caches its outcome', async () => {
  const bg = await loadBackground();
  const { recordClaimOperation } = await import('@/background/claim-activity');
  const { chain } = await import('@/background/chain');
  const id = crypto.randomUUID();
  const url = 'https://example.com/author';
  const genesisHash = '0x' + 'ab'.repeat(32);
  await recordClaimOperation({
    id, url, genesisHash, accountId: 'acc1', address: 'alice', action: 'claim',
    status: 'finalized', blockHash: '0xreceipt', createdAt: Date.now(),
  });
  let finalizedHeight = 20;
  const getBlockHash = vi.fn(async () => '0xtally');
  const at = vi.fn(async (hash: string) => hash === '0xreceipt' ? {
    query: { owners: { rounds: async () => ({ toJSON: () => ({ revealEnd: 20 }) }) } },
  } : {
    query: { system: { events: async () => [
      { event: { section: 'owners', method: 'ClaimVerificationFinished', data: [{ toHex: () => stringToHex(url + '/other') }, null, 'InvalidProof'] } },
      { event: { section: 'owners', method: 'ClaimVerificationFinished', data: [{ toHex: () => stringToHex(url) }, null, 'Approved'] } },
    ] } },
  });
  vi.spyOn(chain, 'use').mockResolvedValue();
  vi.spyOn(chain, 'ready').mockResolvedValue({
    genesisHash: { toHex: () => genesisHash }, at,
    rpc: { chain: { getFinalizedHead: async () => '0xfinal', getHeader: async () => ({
      number: { toNumber: () => finalizedHeight },
    }), getBlockHash } },
  } as never);
  try {
    await expect(bg.page('https://untrusted.example', 'claims.verification', { id })).rejects.toThrow('not allowed');
    await expect(bg.call('claims.verification', { id })).resolves.toBe('pending');
    expect(getBlockHash).not.toHaveBeenCalled();
    finalizedHeight = 21;
    await expect(bg.call('claims.verification', { id })).resolves.toBe('Approved');
    expect(getBlockHash).toHaveBeenCalledWith(21);
    await expect(bg.call('claims.verification', { id })).resolves.toBe('Approved');
    expect(getBlockHash).toHaveBeenCalledTimes(1);
  } finally {
    vi.restoreAllMocks();
    await bg.autolock.cancelAutoLock();
  }
});
