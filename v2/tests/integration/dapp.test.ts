import { describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { createWalletWithAccount, loadBackground } from './helpers';

const ORIGIN = 'https://dapp.test';

async function connectedPayloadChain(genesis: string, extensions: string[], method: string) {
  const { chain } = await import('@/background/chain');
  const { TypeRegistry } = await import('@polkadot/types');
  const registry = new TypeRegistry(); registry.setSignedExtensions(extensions);
  const create = registry.createType.bind(registry);
  vi.spyOn(registry, 'createType').mockImplementation(((name: string,...args: unknown[]) => name === 'Call'
    ? { section:'system',method:'remark',args:[],meta:{args:[]},toHex:()=>method }
    : create(name,...args)) as typeof registry.createType);
  chain.info={...chain.info,state:'connected'};
  vi.spyOn(chain,'ready').mockResolvedValue({genesisHash:{toHex:()=>genesis},registry,tx:()=>({paymentInfo:async()=>({partialFee:1n})})} as never);
}

describe('dapp boundary', () => {
  it('pages may only call dapp.*', async () => {
    const bg = await loadBackground();
    await expect(bg.page(ORIGIN, 'vault.status')).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(bg.page(ORIGIN, 'account.revealSeed', { id: 'a', password: 'b' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('extension pages may not impersonate a dapp', async () => {
    const bg = await loadBackground();
    await expect(bg.call('dapp.accounts')).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('requires an origin', async () => {
    const bg = await loadBackground();
    await expect(bg.router.dispatch('dapp.accounts', {}, { trusted: false })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('hides accounts from origins that are not connected', async () => {
    const bg = await loadBackground();
    await createWalletWithAccount(bg);
    await expect(bg.page(ORIGIN, 'dapp.accounts')).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('enable opens an approval and stores only the chosen accounts', async () => {
    const bg = await loadBackground();
    const { account } = await createWalletWithAccount(bg);
    const createWindow = vi.spyOn(fakeBrowser.windows, 'create');

    const enabling = bg.page(ORIGIN, 'dapp.enable', { appName: 'Test dapp' });
    await vi.waitFor(() => expect(bg.sites.listApprovals()).toHaveLength(1));
    const [approval] = bg.sites.listApprovals();
    expect(approval).toMatchObject({ kind: 'enable', origin: ORIGIN, appName: 'Test dapp' });
    expect(createWindow).toHaveBeenCalled();

    await bg.call('approval.resolve', { id: approval!.id, approved: true, accounts: [account.id] });
    await expect(enabling).resolves.toEqual({ ok: true });

    const accounts = await bg.page<{ address: string }[]>(ORIGIN, 'dapp.accounts');
    expect(accounts).toEqual([{ address: account.address, name: 'Main', type: 'sr25519' }]);
    // A different origin still sees nothing.
    await expect(bg.page('https://evil.test', 'dapp.accounts')).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('a rejected enable stores nothing', async () => {
    const bg = await loadBackground();
    await createWalletWithAccount(bg);
    const enabling = bg.page(ORIGIN, 'dapp.enable', { appName: 'x' });
    await vi.waitFor(() => expect(bg.sites.listApprovals()).toHaveLength(1));
    await bg.call('approval.resolve', { id: bg.sites.listApprovals()[0]!.id, approved: false });
    await expect(enabling).rejects.toMatchObject({ code: 'REJECTED' });
    expect(await bg.storage.getSites()).toEqual({});
  });

  it('signRaw needs approval and produces a verifiable signature', async () => {
    const bg = await loadBackground();
    const { account } = await createWalletWithAccount(bg);
    await bg.storage.setLocal({ sites: { [ORIGIN]: { accounts: [account.id], grantedAt: 1 } } });

    const message = '0x' + Buffer.from('hello wika').toString('hex');
    const signing = bg.page<{ signature: `0x${string}` }>(ORIGIN, 'dapp.signRaw', {
      payload: { address: account.address, data: message, type: 'bytes' },
    });
    await vi.waitFor(() => expect(bg.sites.listApprovals()).toHaveLength(1));
    const approval = bg.sites.listApprovals()[0]!;
    expect(approval).toMatchObject({ kind: 'signRaw', origin: ORIGIN, text: 'hello wika' });
    await bg.call('approval.resolve', { id: approval.id, approved: true });

    const { signature } = await signing;
    const { signatureVerify } = await import('@polkadot/util-crypto');
    const { u8aWrapBytes, hexToU8a } = await import('@polkadot/util');
    expect(signatureVerify(u8aWrapBytes(hexToU8a(message)), signature, account.address).isValid).toBe(true);
  });

  it('signPayload shows the request and signs the exact payload once approved', async () => {
    const bg = await loadBackground();
    const { account } = await createWalletWithAccount(bg);
    await bg.storage.setLocal({ sites: { [ORIGIN]: { accounts: [account.id], grantedAt: 1 } } });
    const payload = {
      address: account.address,
      blockHash: '0x' + '11'.repeat(32),
      blockNumber: '0x00000001',
      era: '0x00',
      genesisHash: '0x' + '22'.repeat(32),
      method: '0x0001081234',
      nonce: '0x00000003',
      specVersion: '0x00000064',
      tip: '0x00000000000000000000000000000000',
      transactionVersion: '0x00000001',
      signedExtensions: ['CheckSpecVersion', 'CheckTxVersion', 'CheckGenesis', 'CheckMortality', 'CheckNonce', 'ChargeTransactionPayment'],
      version: 4,
    };
    await connectedPayloadChain(payload.genesisHash,payload.signedExtensions,payload.method);
    const signing = bg.page<{ id: number; signature: `0x${string}` }>(ORIGIN, 'dapp.signPayload', { payload });
    await vi.waitFor(() => expect(bg.sites.listApprovals()).toHaveLength(1));
    const approval = bg.sites.listApprovals()[0]!;
    expect(approval).toMatchObject({ kind:'signPayload',origin:ORIGIN,call:{section:'system',method:'remark'},genesisMatches:true });
    expect(approval.kind === 'signPayload' && approval.raw.method).toBe(payload.method);
    await bg.call('approval.resolve', { id: approval.id, approved: true });

    const { signature, id } = await signing;
    expect(id).toBeGreaterThan(0);
    const { TypeRegistry } = await import('@polkadot/types');
    const { signatureVerify } = await import('@polkadot/util-crypto');
    const registry = new TypeRegistry();
    registry.setSignedExtensions(payload.signedExtensions);
    const encoded = registry.createType('ExtrinsicPayload', payload, { version: 4 }).toU8a({ method: true });
    expect(signatureVerify(encoded, signature, account.address).isValid).toBe(true);
  });

  it('an offline signPayload is refused before approval', async () => {
    const bg = await loadBackground();
    const { account } = await createWalletWithAccount(bg);
    await bg.storage.setLocal({ sites: { [ORIGIN]: { accounts: [account.id], grantedAt: 1 } } });
    const signing = bg.page(ORIGIN, 'dapp.signPayload', {
      payload: {
        address: account.address, blockHash: '0x', blockNumber: '0x0', era: '0x00', genesisHash: '0x', method: '0x00',
        nonce: '0x0', specVersion: '0x0', tip: '0x0', transactionVersion: '0x0', signedExtensions: [], version: 4,
      },
    });
    await expect(signing).rejects.toMatchObject({ code:'INVALID' });
    expect(bg.sites.listApprovals()).toHaveLength(0);
  });

  it('already-connected sites enable without a prompt', async () => {
    const bg = await loadBackground();
    const { account } = await createWalletWithAccount(bg);
    await bg.storage.setLocal({ sites: { [ORIGIN]: { accounts: [account.id], grantedAt: 1 } } });
    await expect(bg.page(ORIGIN, 'dapp.enable', { appName: 'x' })).resolves.toEqual({ ok: true });
    expect(bg.sites.listApprovals()).toHaveLength(0);
  });

  it('enable is rejected when the wallet has no accounts', async () => {
    const bg = await loadBackground();
    await expect(bg.page(ORIGIN, 'dapp.enable', { appName: 'x' })).rejects.toMatchObject({ code: 'REJECTED' });
  });

  it('refuses to sign for accounts the site was not given', async () => {
    const bg = await loadBackground();
    const { account } = await createWalletWithAccount(bg);
    await bg.storage.setLocal({ sites: { [ORIGIN]: { accounts: [], grantedAt: 1 } } });
    await expect(
      bg.page(ORIGIN, 'dapp.signRaw', { payload: { address: account.address, data: '0x00', type: 'bytes' } }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('closing the approval window rejects pending requests', async () => {
    const bg = await loadBackground();
    bg.sites.registerApprovalWindowCleanup();
    await createWalletWithAccount(bg);
    const enabling = bg.page(ORIGIN, 'dapp.enable', { appName: 'x' });
    await vi.waitFor(() => expect(bg.sites.listApprovals()).toHaveLength(1));
    const windows = await fakeBrowser.windows.getAll();
    await fakeBrowser.windows.remove(windows.at(-1)!.id!);
    await expect(enabling).rejects.toMatchObject({ code: 'REJECTED' });
  });

  it('revoking a site removes access', async () => {
    const bg = await loadBackground();
    const { account } = await createWalletWithAccount(bg);
    await bg.storage.setLocal({ sites: { [ORIGIN]: { accounts: [account.id], grantedAt: 1 } } });
    await bg.call('site.revoke', { origin: ORIGIN });
    await expect(bg.page(ORIGIN, 'dapp.accounts')).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('derives the origin from the sender, not the payload', async () => {
    const bg = await loadBackground();
    expect(bg.router.senderOrigin({ origin: 'https://a.test', url: 'https://b.test/x' } as never)).toBe('https://a.test');
    expect(bg.router.senderOrigin({ tab: { url: 'https://c.test/page?q=1' } } as never)).toBe('https://c.test');
    expect(bg.router.senderOrigin({ url: 'chrome-extension://abc/popup.html' } as never)).toBeUndefined();
  });
});
