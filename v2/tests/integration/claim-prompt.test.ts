import { expect, it, vi } from 'vitest';
import { claimProofMessage } from '@wika/core';
import { u8aToHex } from '@polkadot/util';
import { createWalletWithAccount, loadBackground } from './helpers';

it('starts the configured chain before approving a publishing proof after a background wakeup', async () => {
  const bg = await loadBackground();
  const { account } = await createWalletWithAccount(bg);
  const { chain } = await import('@/background/chain');
  const genesisHash = '0x' + 'ab'.repeat(32);
  const use = vi.spyOn(chain, 'use').mockResolvedValue();
  const ready = vi.spyOn(chain, 'ready').mockResolvedValue({ genesisHash: { toHex: () => genesisHash } } as never);
  const origin = 'https://publisher.example';
  await bg.storage.setLocal({ sites: { [origin]: { accounts: [account.id], grantedAt: Date.now() } } });
  try {
    const { message } = claimProofMessage(account.address, { genesisHash, page: origin + '/post', nonce: '0x' + 'cd'.repeat(32), expiresAt: BigInt(Date.now()) + 3600000n });
    const signing = bg.page(origin, 'dapp.signRaw', { payload: { address: account.address, data: u8aToHex(message), type: 'bytes' } });
    // Attach rejection before declining, so the expected error is always observed.
    const rejected = expect(signing).rejects.toThrow('Signing rejected');
    await vi.waitFor(() => expect(bg.sites.listApprovals()).toHaveLength(1));
    expect(use).toHaveBeenCalledWith((await bg.storage.getPrefs()).networkId);
    expect(bg.sites.listApprovals()[0]).toMatchObject({ kind: 'signRaw', publishingProof: { page: origin + '/post', genesisHash } });
    await bg.call('approval.resolve', { id: bg.sites.listApprovals()[0]!.id, approved: false });
    await rejected;
  } finally { use.mockRestore(); ready.mockRestore(); await bg.autolock.cancelAutoLock(); }
});
