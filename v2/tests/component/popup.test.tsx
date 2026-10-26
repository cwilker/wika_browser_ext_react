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
