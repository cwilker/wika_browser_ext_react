import { describe, it, expect, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import {
  hashPurchaseTerms,
  purchaseReference,
  type PurchaseOrder,
} from '@wika/core';
import { createWalletWithAccount, loadBackground } from './helpers';
const origin = 'https://store.test';
async function setup() {
  const bg = await loadBackground(),
    { account } = await createWalletWithAccount(bg);
  await bg.storage.setLocal({
    sites: { [origin]: { accounts: [account.id], grantedAt: Date.now() } },
  });
  const tab = await fakeBrowser.tabs.create({
      url: origin + '/',
      active: true,
    }),
    context = { tabId: tab.id!, frameId: 0, url: tab.url! };
  const terms = {
    version: 1 as const,
    origin,
    productId: 'article',
    title: 'An article',
    resourceId: 'article',
    kind: 'permanent' as const,
    durationSeconds: 0,
    quantity: 1,
    policy: origin + '/policy',
    policyVersion: 1,
    productVersion: 1,
  };
  const order = {
    version: 1 as const,
    genesisHash: '0x' + '01'.repeat(32),
    payer: account.address,
    merchant: '0x' + '03'.repeat(32),
    amount: '1000000000000',
    expiresAt: 100,
    salt: '0x' + '04'.repeat(32),
    termsHash: hashPurchaseTerms(terms),
    terms,
    orderRef: '',
  };
  order.orderRef = purchaseReference(order);
  const tx = {
    paymentInfo: vi.fn(async () => ({ partialFee: 100n })),
    method: { toHex: () => '0x0b00' },
    signAsync: vi.fn(async () => {}),
    hash: { toHex: () => '0x' + '08'.repeat(32) },
    send: vi.fn(),
  };
  const api = {
    genesisHash: { toHex: () => order.genesisHash },
    tx: { purchases: { purchase: () => tx } },
    rpc: {
      chain: { getHeader: async () => ({ number: { toNumber: () => 20 } }) },
    },
    consts: { purchases: { maxOrderLifetime: 100 } },
    runtimeVersion: { specVersion: 410 },
  };
  const { chain } = await import('@/background/chain');
  chain.info = { ...chain.info, state: 'connected' };
  vi.spyOn(chain, 'ready').mockResolvedValue(api as never);
  return { bg, account, tab, context, order: order as PurchaseOrder, tx };
}
describe('explicit purchase approvals', () => {
  it('opens only the native popup with complete terms and never signs a rejected purchase', async () => {
    const { bg, context, order, tx } = await setup();
    const popup = vi.spyOn(fakeBrowser.action, 'openPopup'),
      window = vi.spyOn(fakeBrowser.windows, 'create');
    const pending = bg.page(origin, 'dapp.purchase', { order }, context);
    const outcome = pending.catch((e) => e);
    await vi.waitFor(() => expect(bg.sites.listApprovals()).toHaveLength(1));
    const approval = bg.sites.listApprovals()[0]!;
    expect(approval).toMatchObject({
      kind: 'signPayload',
      purchase: { orderRef: order.orderRef, terms: { title: 'An article' } },
      fee: '100',
    });
    await vi.waitFor(() => expect(popup).toHaveBeenCalled());
    expect(window).not.toHaveBeenCalled();
    await bg.call('approval.resolve', { id: approval.id, approved: false });
    expect(await outcome).toMatchObject({ code: 'REJECTED' });
    expect(tx.signAsync).not.toHaveBeenCalled();
  });
  it('rejects altered terms, foreign storefronts and cross-origin frames before signing', async () => {
    const { bg, context, order, tx } = await setup();
    await expect(
      bg.page(
        origin,
        'dapp.purchase',
        { order: { ...order, terms: { ...order.terms, title: 'Changed' } } },
        context,
      ),
    ).rejects.toThrow();
    await expect(
      bg.page('https://foreign.test', 'dapp.purchase', { order }, context),
    ).rejects.toThrow();
    await expect(
      bg.page(origin, 'dapp.purchase', { order }, { ...context, frameId: 2 }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(tx.signAsync).not.toHaveBeenCalled();
  });
  it('blocks concurrent reviews and rechecks the actual tab before signing', async () => {
    const { bg, context, order, tx, tab } = await setup();
    const pending = bg
      .page(origin, 'dapp.purchase', { order }, context)
      .catch((e) => e);
    await vi.waitFor(() => expect(bg.sites.listApprovals()).toHaveLength(1));
    await expect(
      bg.page(origin, 'dapp.purchase', { order }, context),
    ).rejects.toThrow(/already/);
    await fakeBrowser.tabs.update(tab.id!, { url: 'https://other.test/' });
    await bg.call('approval.resolve', {
      id: bg.sites.listApprovals()[0]!.id,
      approved: true,
    });
    expect(await pending).toMatchObject({ code: 'INVALID' });
    expect(tx.signAsync).not.toHaveBeenCalled();
  });
});
