import { it, expect, vi } from 'vitest';
const state = vi.hoisted(() => ({
  ready: vi.fn(),
  use: vi.fn(async () => {}),
}));
vi.mock('@/background/chain', () => ({
  chain: { ...state, info: { networkId: 'fixture' } },
}));
vi.mock('@/background/storage', () => ({
  getPrefs: async () => ({ networkId: 'fixture' }),
}));
vi.mock('@/background/claim-activity', () => ({
  claimActivity: async () => [],
  recordClaimOperation: vi.fn(),
}));
vi.mock('@/background/accounts', () => ({ getAccount: vi.fn() }));
vi.mock('@/background/keyring', () => ({ getPair: vi.fn() }));
import { nativeClaims } from '@/background/claims';
it('serializes native approvals before connection waits and releases the guard on definite preparation failure', async () => {
  let fail!: (e: Error) => void;
  state.ready.mockImplementationOnce(
    () =>
      new Promise((_resolve, reject) => {
        fail = reject;
      }),
  );
  const input = {
    accountId: 'fixture',
    genesisHash: '0x' + '01'.repeat(32),
    action: JSON.stringify({
      kind: 'withdraw',
      url: 'https://claim.example/',
      period: '1',
      amount: '1',
    }),
    maxTotal: '1',
  };
  const first = nativeClaims('submit', input);
  void first.catch(() => {});
  await vi.waitFor(() => expect(state.ready).toHaveBeenCalledOnce());
  await expect(nativeClaims('submit', input)).rejects.toThrow(
    /already being prepared/,
  );
  fail(new Error('fixture unavailable'));
  await expect(first).rejects.toThrow('fixture unavailable');
  state.ready.mockRejectedValueOnce(new Error('retry connection failure'));
  await expect(nativeClaims('submit', input)).rejects.toThrow(
    'retry connection failure',
  );
});
