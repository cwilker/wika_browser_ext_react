// @vitest-environment happy-dom
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { client } from '@/ui/client';
import { baseStatus, createFakeClient } from './fake-client';
import { renderPopup } from './render';

vi.mock('@/ui/client', async () => {
  const { createFakeClient } = await import('./fake-client');
  return { client: createFakeClient(), ClientError: Error };
});

const fake = client as unknown as ReturnType<typeof createFakeClient>;

beforeEach(() => {
  fake.reset();
  window.matchMedia ??= (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as never;
});

describe('popup routing', () => {
  it('paints a placeholder immediately and routes once status arrives', async () => {
    renderPopup('/');
    expect(await screen.findByRole('status', { name: 'Loading' })).toBeInTheDocument();
    act(() => fake.push('status', baseStatus({ state: 'none', accounts: [] })));
    expect(await screen.findByText('Welcome to Wika')).toBeInTheDocument();
  });

  it('sends a locked wallet to Unlock', async () => {
    fake.push('status', baseStatus({ state: 'locked' }));
    renderPopup('/home');
    expect(await screen.findByText('Welcome back')).toBeInTheDocument();
  });

  it('moves to Unlock when the wallet auto-locks', async () => {
    fake.push('status', baseStatus());
    fake.push('connection', { state: 'connected', networkName: 'Wika Testnet', decimals: 12, symbol: 'WIKA', ss58Prefix: 42 });
    renderPopup('/settings');
    expect(await screen.findByText('Theme')).toBeInTheDocument();
    act(() => fake.push('status', baseStatus({ state: 'locked' })));
    expect(await screen.findByText('Welcome back')).toBeInTheDocument();
  });

  it('offers the upgrade screen when legacy accounts exist', async () => {
    fake.on('legacy.list', () => [{ key: 'a1', name: 'Old', address: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY' }]);
    fake.push('status', baseStatus({ state: 'none', accounts: [], legacyCount: 1 }));
    renderPopup('/');
    expect(await screen.findByText('Upgrade your wallet')).toBeInTheDocument();
    expect(await screen.findByText('Old')).toBeInTheDocument();
    // A fresh vault needs a new password too.
    expect(screen.getByLabelText(/New password/)).toBeInTheDocument();
  });
});

describe('set password', () => {
  it('requires matching passwords of at least 8 characters', async () => {
    const user = userEvent.setup();
    fake.push('status', baseStatus({ state: 'none', accounts: [] }));
    renderPopup('/password?next=create');
    const submit = await screen.findByRole('button', { name: 'Continue' });

    await user.type(screen.getByLabelText('Password'), 'short');
    await user.type(screen.getByLabelText('Confirm password'), 'short');
    await waitFor(() => expect(screen.getByText('At least 8 characters')).toBeInTheDocument());
    expect(submit).toBeDisabled();

    await user.clear(screen.getByLabelText('Password'));
    await user.type(screen.getByLabelText('Password'), 'long enough pw');
    await user.clear(screen.getByLabelText('Confirm password'));
    await user.type(screen.getByLabelText('Confirm password'), 'long enough pX');
    await waitFor(() => expect(screen.getByText('Passwords do not match')).toBeInTheDocument());
    expect(submit).toBeDisabled();

    await user.clear(screen.getByLabelText('Confirm password'));
    await user.type(screen.getByLabelText('Confirm password'), 'long enough pw');
    await waitFor(() => expect(submit).toBeEnabled());
  });
});

describe('unlock', () => {
  it('shows a wrong-password error and disables retry during backoff', async () => {
    const user = userEvent.setup();
    fake.on('vault.unlock', () => {
      throw Object.assign(new Error('Incorrect password'), { code: 'WRONG_PASSWORD' });
    });
    fake.push('status', baseStatus({ state: 'locked' }));
    renderPopup('/unlock');
    await user.type(await screen.findByLabelText('Password'), 'nope');
    await user.click(screen.getByRole('button', { name: 'Unlock' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Incorrect password · try again in 1 s/);
    expect(screen.getByRole('button', { name: 'Unlock' })).toBeDisabled();
  });
});

describe('send form', () => {
  it('validates the recipient and amount against the balance', async () => {
    const user = userEvent.setup();
    fake.push('status', baseStatus());
    fake.push('connection', { state: 'connected', networkName: 'Wika Testnet', decimals: 12, symbol: 'WIKA', ss58Prefix: 42 });
    fake.push('balance', { free: '5000000000000', reserved: '0', frozen: '0' });
    renderPopup('/send');

    await user.type(await screen.findByLabelText('Recipient'), 'not-an-address');
    await user.type(screen.getByLabelText('Amount (WIKA)'), '6');
    await user.click(screen.getByRole('button', { name: 'Review' }));
    expect(await screen.findByText('Not a valid address')).toBeInTheDocument();
    expect(screen.getByText('More than your available balance')).toBeInTheDocument();

    await user.clear(screen.getByLabelText('Recipient'));
    await user.type(screen.getByLabelText('Recipient'), '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY');
    expect(await screen.findByText('This is your own address.')).toBeInTheDocument();
  });
});

describe('like review', () => {
  it('shows where every share of the like goes, and what can come back', async () => {
    const UNIT = '1000000000000';
    fake.push('status', baseStatus());
    fake.push('connection', { state: 'connected', networkId: 'wika-testnet', networkName: 'Wika Testnet', decimals: 12, symbol: 'WIKA', ss58Prefix: 42 });
    fake.push('likeTerms', { price: UNIT, shareAuthor: 33, shareReferrer: 33, sharePreviousLikers: 33, rounds: 4 });
    fake.push('balance', { free: `${100n * 10n ** 12n}`, reserved: '0', frozen: '0' });
    fake.push('urlInfo', { url: 'https://example.com/', likes: '5', owner: null, request: null, result: null, mine: null });
    fake.on('tx.estimate', () => ({ fee: '1000000000', cost: UNIT, total: '1001000000000', freeBalance: `${100n * 10n ** 12n}` }));
    renderPopup('/like?url=https%3A%2F%2Fexample.com%2F&count=1&review=true');

    expect(await screen.findByText('Where it goes')).toBeInTheDocument();
    expect(screen.getByText('Testnet')).toBeInTheDocument();
    expect(screen.getByText('Unclaimed')).toBeInTheDocument();
    expect(screen.getByText('No referring page')).toBeInTheDocument();
    expect(screen.getByText('5 likes ahead of you')).toBeInTheDocument();
    expect(screen.getByText('Up to 1.32 WIKA back')).toBeInTheDocument();
  });
});

describe('native safe page claims', () => {
  it('signs a publishing tag and requires an explicit financial review before submitting', async () => {
    const { encodeClaims } = await import('@/shared/claims');
    const user = userEvent.setup();
    const url = 'https://example.com/author';
    const genesisHash = '0x' + 'ab'.repeat(32);
    fake.push('status', baseStatus());
    fake.push('connection', { state: 'connected', networkId: 'dev', networkName: 'Wika Dev', decimals: 12, symbol: 'WIKA', ss58Prefix: 42 });
    fake.on('claims.network', () => encodeClaims({ genesisHash, name: 'Wika Dev', decimals: 12, symbol: 'WIKA' }));
    fake.on('claims.page', () => encodeClaims({ url, atBlock: '0xblock', chainTime: 1000n, unclaimed: 123n, current: null, pending: null, verificationPending: false, lastVerification: null, retry: null }));
    const proof = { page: url, content: 'wika-claim-v1:signed-test-proof', proofDigest: '0x' + 'cd'.repeat(32) };
    fake.on('claims.proof', () => encodeClaims(proof));
    fake.on('claims.quote', (payload) => encodeClaims({ account: baseStatus().accounts[0]!.address, action: JSON.parse((payload as { action: string }).action), networkFee: 1n, verificationFee: 5n, refundableBond: 0n, totalRequired: 6n, affordable: true, atBlock: '0xblock' }));
    let submissions = 0;
    fake.on('claims.submit', () => { submissions++; return encodeClaims({ txHash: '0xreceipt', blockHash: '0xfinal' }); });
    renderPopup(`/claim?url=${encodeURIComponent(url)}`);
    await act(async () => { await vi.dynamicImportSettled(); });
    await user.click(await screen.findByRole('button', { name: 'Connect wallet' }, { timeout: 10000 }));
    await user.click(await screen.findByRole('button', { name: 'Sign publishing proof' }));
    expect(await screen.findByDisplayValue(`<meta name="wika-claim" content="${proof.content}">`)).toBeInTheDocument();
    expect(submissions).toBe(0);
    await user.click(screen.getByRole('button', { name: 'Published the tag — review claim' }));
    expect(await screen.findByRole('heading', { name: 'Review before signing' })).toBeInTheDocument();
    expect(submissions).toBe(0);
    await user.click(screen.getByRole('button', { name: 'Submit for wallet approval' }));
    expect(await screen.findByText(/Transaction finalized: 0xreceipt/)).toBeInTheDocument();
    expect(submissions).toBe(1);
  });
});

it('shows live transaction and claim status in Activity', async () => {
  const { encodeClaims } = await import('@/shared/claims');
  const status = baseStatus();
  const account = status.accounts[0]!;
  const genesisHash = '0x' + 'ab'.repeat(32);
  const entry = {
    id: 'claim-test', accountId: account.id, address: account.address, genesisHash,
    url: 'https://example.com/author', action: 'claim', status: 'pending', inBlock: true,
  };
  fake.push('status', status);
  fake.push('connection', { state: 'connected', networkId: 'dev', networkName: 'Dev', decimals: 12, symbol: 'WIKA', ss58Prefix: 42 });
  const payment = {
    id: 'payment-test', accountId: account.id, address: account.address,
    networkId: 'dev', endpoint: 'ws://localhost', params: { kind: 'send', to: account.address, amount: '1000000000000' },
    status: 'inBlock', createdAt: 0, updatedAt: 0,
  };
  fake.push('activity', [payment]);
  fake.push('claimActivity', [entry, { ...entry, id: 'other', accountId: 'another-wallet' }]);
  fake.on('claims.network', () => encodeClaims({ genesisHash }));
  fake.on('claims.verification', () => 'pending');
  renderPopup('/activity');
  expect(await screen.findByText('Claim submitted. Awaiting confirmation.')).toBeVisible();
  expect(screen.getByText('Pending')).toBeVisible();
  act(() => fake.push('activity', [{ ...payment, status: 'finalized' }]));
  expect(await screen.findByText('Confirmed')).toBeVisible();
  act(() => fake.push('claimActivity', [{ ...entry, status: 'finalized', blockHash: '0xblock' }]));
  expect(await screen.findByText('Claim submitted. Verification pending.')).toBeVisible();
  act(() => fake.push('claimActivity', [{ ...entry, status: 'finalized', blockHash: '0xblock', verification: 'Approved' }]));
  expect(await screen.findByText('Page verification approved.')).toBeVisible();
});
