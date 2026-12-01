// @vitest-environment happy-dom
import { screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { client } from '@/ui/client';
import { ApprovalApp } from '@/approval/Approval';
import { baseStatus, createFakeClient } from './fake-client';
import { renderScreen } from './render';
vi.mock('@/ui/client', async () => {
  const { createFakeClient } = await import('./fake-client');
  return { client: createFakeClient(), ClientError: Error };
});
it('renders a purchase review before its nonce is assigned', async () => {
  const fake = client as unknown as ReturnType<typeof createFakeClient>;
  fake.reset();
  window.matchMedia ??= (() => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  })) as never;
  fake.push('status', baseStatus());
  fake.push('connection', {
    state: 'connected',
    networkId: 'local',
    networkName: 'Local',
    decimals: 12,
    symbol: 'WIKA',
    ss58Prefix: 42,
  });
  fake.push('approvals', [
    {
      id: 'purchase-review',
      kind: 'signPayload',
      origin: 'https://store.test',
      address: '5GrwvaEF5zXb26Fz9rcQpDWS64WsoME32pv3PZVzW',
      accountName: 'Test',
      networkName: 'Local',
      networkId: 'local',
      fee: '100',
      genesisMatches: true,
      call: { section: 'purchases', method: 'purchase', args: {} },
      raw: {
        method: '0x0b00',
        genesisHash: '0x' + '01'.repeat(32),
        specVersion: '410',
        nonce: 'automatic',
        tip: '0',
      },
      purchase: {
        version: 1,
        merchant: '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty',
        amount: '1000000000000',
        expiresAt: 100,
        orderRef: '0x' + '02'.repeat(32),
        terms: {
          title: 'An article',
          kind: 'permanent',
          quantity: 1,
          policy: 'https://store.test/policy',
        },
      },
      createdAt: Date.now(),
    },
  ]);
  renderScreen(<ApprovalApp toolbarId="purchase-review" />);
  expect(
    await screen.findByRole('heading', { name: 'Buy An article' }),
  ).toBeInTheDocument();
  expect(screen.getByText('Assigned before signing')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Sign' })).toBeInTheDocument();
  expect(
    screen.getByText(
      'One payment. No automatic renewals. The merchant delivers access after finalization.',
    ),
  ).toBeInTheDocument();
});
