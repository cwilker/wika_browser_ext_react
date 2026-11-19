import { expect, it } from 'vitest';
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
