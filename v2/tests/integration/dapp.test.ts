import { describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { createWalletWithAccount, loadBackground } from './helpers';

const ORIGIN = 'https://dapp.test';

async function connectedPayloadChain(genesis: string, extensions: string[], method: string,
  decoded = { section: 'system', method: 'remark', args: [] as object[] }) {
  const { chain } = await import('@/background/chain');
  const { TypeRegistry } = await import('@polkadot/types');
  const registry = new TypeRegistry(); registry.setSignedExtensions(extensions);
  const create = registry.createType.bind(registry);
  vi.spyOn(registry, 'createType').mockImplementation(((name: string,...args: unknown[]) => name === 'Call'
    ? { ...decoded, meta:{args:[]},toHex:()=>method }
    : create(name,...args)) as typeof registry.createType);
  chain.info={...chain.info,state:'connected'};
  vi.spyOn(chain,'ready').mockResolvedValue({runtimeVersion:{specVersion:decoded.section==='purchases'?411:100},genesisHash:{toHex:()=>genesis},registry,rpc:{chain:{getFinalizedHead:async()=> 'finalized',getHeader:async()=>({number:{toNumber:()=>42}}),subscribeFinalizedHeads:async()=>{throw Error('Test observer disconnected');}}},tx:()=>({paymentInfo:async()=>({partialFee:1n}),addSignature:vi.fn(),hash:{toHex:()=> '0x'+'ab'.repeat(32)}})} as never);
}

describe('dapp boundary', () => {
  it('pages may only call dapp.*', async () => {
    const bg = await loadBackground();
    await expect(bg.page(ORIGIN, 'tags.get', { url: 'https://example.com/' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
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
    const tab = await fakeBrowser.tabs.create({ url: ORIGIN + '/', active: true });
    const context = { tabId: tab.id!, frameId: 0, url: tab.url! };
    const createWindow = vi.spyOn(fakeBrowser.windows, 'create');
    const openPopup = vi.spyOn(fakeBrowser.action, 'openPopup');

    const enabling = bg.page(ORIGIN, 'dapp.enable', { appName: 'Test dapp' }, context);
    await vi.waitFor(() => expect(bg.sites.listApprovals()).toHaveLength(1));
    const [approval] = bg.sites.listApprovals();
    expect(approval).toMatchObject({ kind: 'enable', origin: ORIGIN, appName: 'Test dapp' });
    await vi.waitFor(() => expect(openPopup).toHaveBeenCalledWith({ windowId: tab.windowId }));
    expect(createWindow).not.toHaveBeenCalled();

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

  it.each([undefined, null, 'correction'] as const)('reviews text and type %s and refuses a mismatched fingerprint', async type => {
    vi.stubEnv('WXT_DISCOVERY_URL', ORIGIN);
    try {
      const bg = await loadBackground();
      const { account } = await createWalletWithAccount(bg);
      const genesisHash = '0x' + '12'.repeat(32);
      await connectedPayloadChain(genesisHash, [], '0x');
      const { chain } = await import('@/background/chain');
      vi.spyOn(chain, 'use').mockResolvedValue(undefined);
      await bg.storage.setLocal({ sites: { [ORIGIN]: { accounts: [account.id], grantedAt: 1 } } });
      const tab = await fakeBrowser.tabs.create({ url: ORIGIN + '/', active: true });
      const context = { tabId: tab.id!, frameId: 0, url: tab.url! };
      const { blake2AsHex, signatureVerify } = await import('@polkadot/util-crypto');
      const { stringToHex, u8aWrapBytes } = await import('@polkadot/util');
      const text = 'First line\nSecond line 🐧';
      const { encodeCommentContent } = await import('@/shared/comment-content');
      const body = type === undefined ? text : encodeCommentContent(text, type);
      const bodyHash = blake2AsHex(new TextEncoder().encode(body), 256);
      const expiresAt = Date.now() + 60_000;
      const payload = { address: account.address, genesisHash, expiresAt, text, type, bodyHash };
      const message = [
        'Wika Discovery comment upload v1',
        'Authorize staging this comment text. This does not submit a transaction.',
        ORIGIN, genesisHash, bodyHash, String(expiresAt),
      ].join('\n');

      await expect(bg.page('https://other.test', 'dapp.authorizeCommentUpload', payload))
        .rejects.toMatchObject({ code: 'FORBIDDEN' });
      await expect(bg.page(ORIGIN, 'dapp.authorizeCommentUpload', { ...payload, text: 'Different text' }, context))
        .rejects.toMatchObject({ code: 'INVALID' });
      await expect(bg.page(ORIGIN, 'dapp.signRaw', {
        payload: { address: account.address, data: stringToHex('<Bytes>' + message + '</Bytes>'), type: 'bytes' },
      }, context)).rejects.toMatchObject({ code: 'INVALID' });
      if (type !== undefined) await expect(bg.page(ORIGIN, 'dapp.authorizeCommentUpload', { ...payload, type: 'kudos' }, context)).rejects.toMatchObject({ code: 'INVALID' });
      expect(bg.sites.listApprovals()).toHaveLength(0);

      const signing = bg.page<{ signature: string }>(ORIGIN, 'dapp.authorizeCommentUpload', payload, context);
      await vi.waitFor(() => expect(bg.sites.listApprovals()).toHaveLength(1));
      const [approval] = bg.sites.listApprovals();
      expect(approval).toMatchObject({ kind: 'signRaw', commentUpload: { text, type }, text: message });
      await bg.call('approval.resolve', { id: approval!.id, approved: true });
      const { signature } = await signing;
      expect(signatureVerify(u8aWrapBytes(stringToHex(message)), signature, account.address).isValid).toBe(true);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it.each(['transaction', 'publish', 'edit', 'delete'])('reviews the %s in the toolbar and signs the exact payload', async kind => {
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
    const bodyHash = '0x' + '33'.repeat(32);
    const bodyAndTerms = [
      { toHex: () => bodyHash },
      { toJSON: () => [0, account.address] },
    ];
    const decoded = kind === 'transaction' ? undefined : {
      section: 'comments', method: kind, toHex: () => payload.method,
      args: kind === 'publish' ? [
        { toU8a: () => new TextEncoder().encode('https://example.org/') },
        { toJSON: () => 7 },
        ...bodyAndTerms,
      ] : [
        { toString: () => '9007199254740993' },
        { toString: () => '7' },
        ...(kind === 'edit' ? bodyAndTerms : []),
      ],
    };
    await connectedPayloadChain(payload.genesisHash, payload.signedExtensions, payload.method, decoded);
    const tab = await fakeBrowser.tabs.create({ url: ORIGIN + '/', active: true });
    const createWindow = vi.spyOn(fakeBrowser.windows, 'create');
    const openPopup = vi.spyOn(fakeBrowser.action, 'openPopup');
    const signing = bg.page<{ id: number; signature: `0x${string}` }>(ORIGIN, 'dapp.signPayload', { payload }, {
      tabId: tab.id!, frameId: 0, url: tab.url!,
    });
    await vi.waitFor(() => expect(openPopup).toHaveBeenCalledWith({ windowId: tab.windowId }));
    expect(createWindow).not.toHaveBeenCalled();
    const approval = bg.sites.listApprovals()[0]!;
    expect(approval).toMatchObject({ kind: 'signPayload', origin: ORIGIN, genesisMatches: true });
    if (kind === 'publish') expect(approval).toMatchObject({
      call: { section: 'comments', method: 'publish' },
      comment: { action: 'publish', page: 'https://example.org/', parent: '7', bodyHash, charge: '0', recipient: account.address },
    });
    else if (kind === 'edit' || kind === 'delete') expect(approval).toMatchObject({
      call: { section: 'comments', method: kind },
      comment: { action: kind, id: '9007199254740993', revision: '7',
        ...(kind === 'edit' ? { bodyHash, charge: '0', recipient: account.address } : {}) },
    });
    else expect(approval).toMatchObject({ call: { section: 'system', method: 'remark' } });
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
    expect(await bg.storage.getActivity()).toEqual([expect.objectContaining({txHash:'0x'+'ab'.repeat(32),params:expect.objectContaining({kind:'generic',origin:ORIGIN,method:payload.method,genesisHash:payload.genesisHash})})]);
  });

  it('reviews owner page tags in the toolbar and rejects stale revisions before approval', async () => {
    vi.stubEnv('WXT_DISCOVERY_URL', ORIGIN);
    try {
      const bg = await loadBackground();
      const { account } = await createWalletWithAccount(bg);
      await bg.storage.setLocal({ sites: { [ORIGIN]: { accounts: [account.id], grantedAt: 1 } } });
      const payload = { address: account.address, blockHash: '0x' + '11'.repeat(32), blockNumber: '0x01', era: '0x00',
        genesisHash: '0x' + '22'.repeat(32), method: '0x0001081234', nonce: '0x0', specVersion: '0x64',
        tip: '0x0', transactionVersion: '0x01', signedExtensions: [], version: 4 };
      const text = (value: string) => ({ toString: () => value });
      const decoded = { section: 'owners', method: 'setPageTags', args: [
        { toU8a: () => new TextEncoder().encode('https://example.org/') }, text('1'), text('0'),
        { toU8a: () => new Uint8Array([1,3]) }, text('2'),
      ] };
      await connectedPayloadChain(payload.genesisHash, [], payload.method, decoded);
      const { chain } = await import('@/background/chain');
      const api = await chain.ready();
      let revision: null | { period: number; revision: number } = null;
      Object.assign(api, {
      runtimeVersion: { specVersion: text('100') },
      rpc: { chain: { getFinalizedHead: async () => '0xfinalized' } },
      at: async () => ({ query: { owners: {
        currentPeriod: async () => ({ toJSON: () => 1 }), owners: async () => ({ toJSON: () => account.address }),
        pageTags: async () => ({ toJSON: () => revision }),
      } } }),
      });
      const tab = await fakeBrowser.tabs.create({ url: ORIGIN + '/', active: true });
      const context = { tabId: tab.id!, frameId: 0, url: tab.url! };
      const windows = vi.spyOn(fakeBrowser.windows, 'create');
      const popup = vi.spyOn(fakeBrowser.action, 'openPopup');
      const review = bg.page(ORIGIN, 'dapp.submitPageTags', { payload }, context);
      const rejected = expect(review).rejects.toMatchObject({ code: 'REJECTED' });
      await vi.waitFor(() => expect(bg.sites.listApprovals()).toHaveLength(1));
      const approval = bg.sites.listApprovals()[0]!;
      expect(approval).toMatchObject({ pageTags: { url: 'https://example.org/', period: '1', revision: '0', topics: [1,3], contentLabel: 2 } });
      await vi.waitFor(() => expect(popup).toHaveBeenCalledWith({ windowId: tab.windowId }));
      expect(windows).not.toHaveBeenCalled();
      await bg.call('approval.resolve', { id: approval.id, approved: false }); await rejected;
      revision = { period: 1, revision: 1 };
      await expect(bg.page(ORIGIN, 'dapp.submitPageTags', { payload }, context)).rejects.toMatchObject({ code: 'INVALID' });
      expect(bg.sites.listApprovals()).toHaveLength(0);
    } finally { vi.unstubAllEnvs(); }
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

  it('reopens a blocked popup for the original tab and request only', async () => {
    const bg = await loadBackground();
    await createWalletWithAccount(bg);
    const tab = await fakeBrowser.tabs.create({ url: ORIGIN + '/', active: true });
    const context = { tabId: tab.id!, frameId: 0, url: tab.url! };
    const createWindow = vi.spyOn(fakeBrowser.windows, 'create');
    const openPopup = vi.spyOn(fakeBrowser.action, 'openPopup').mockRejectedValueOnce(new Error('Blocked'));
    const enabling = bg.page(ORIGIN, 'dapp.enable', { appName: 'Test dapp' }, context);
    const rejected = expect(enabling).rejects.toMatchObject({ code: 'REJECTED' });
    await vi.waitFor(() => expect(openPopup).toHaveBeenCalledTimes(1));
    const [approval] = bg.sites.listApprovals();
    await expect(bg.page(ORIGIN, 'dapp.reopenApproval', {}, { ...context, frameId: 1 }))
      .rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(bg.page(ORIGIN, 'dapp.reopenApproval', {}, context)).resolves.toEqual({ pending: true, opened: true });
    expect(bg.sites.listApprovals()).toHaveLength(1);
    expect(bg.sites.listApprovals()[0]!.id).toBe(approval!.id);
    expect(createWindow).not.toHaveBeenCalled();
    await bg.call('approval.resolve', { id: approval!.id, approved: false });
    await rejected;
    await expect(bg.page(ORIGIN, 'dapp.reopenApproval', {}, context)).resolves.toEqual({ pending: false, opened: false });
  });

  it('manually reviews a like from a long Discovery URL without opening a window', async () => {
    vi.stubEnv('WXT_DISCOVERY_URL', ORIGIN);
    try {
      const bg = await loadBackground();
      const tab = await fakeBrowser.tabs.create({ url: ORIGIN + '/?page=' + 'a'.repeat(300), active: true });
      const openPopup = vi.spyOn(fakeBrowser.action, 'openPopup').mockRejectedValueOnce(new Error('Blocked'));
      const createWindow = vi.spyOn(fakeBrowser.windows, 'create');
      vi.spyOn(fakeBrowser.windows, 'get').mockImplementation((async () => ({ focused: true, alwaysOnTop: false, incognito: false })) as typeof fakeBrowser.windows.get);
      const { sharedLikeReviewKey } = await import('@/shared/share-link');
      await expect(bg.page(ORIGIN, 'dapp.reviewSharedLike', {
        url: 'https://example.org/', genesisHash: '0x' + '11'.repeat(32),
      }, { tabId: tab.id!, frameId: 0, url: tab.url! })).resolves.toEqual({ ok: true, opened: false });
      expect(openPopup).toHaveBeenCalledWith({ windowId: tab.windowId });
      expect(createWindow).not.toHaveBeenCalled();
      const saved = await bg.storage.getSession(sharedLikeReviewKey(tab.id!));
      expect(new URLSearchParams(saved?.search).get('url')).toBe('https://example.org/');
      await expect(bg.page(ORIGIN, 'dapp.reviewSharedLike', { url: 'https://example.org/', genesisHash: '0x' + '11'.repeat(32) }, { tabId: tab.id!, frameId: 0, url: tab.url! })).resolves.toEqual({ ok: true, opened: true });
      expect((await bg.storage.getSession(sharedLikeReviewKey(tab.id!)))?.search).toBe(saved?.search);
      expect(createWindow).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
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


describe('explicit subscription payment permissions',()=>{
 it.each(['authorizeSubscription','cancelSubscription'])('reviews %s in the native popup and supports rejection',async method=>{
  const bg=await loadBackground(),{account}=await createWalletWithAccount(bg),genesis='0x'+'22'.repeat(32),encoded='0x0001081234';
  const value=(text:string)=>({toString:()=>text});
  const args=method==='authorizeSubscription'?[value(account.address),value('20000000000000'),value('0x'+'33'.repeat(32)),value('1796400000'),value('2592000'),value('86400'),value('12')]:[value('0x'+'44'.repeat(32))];
  await connectedPayloadChain(genesis,[],encoded,{section:'purchases',method,args});
  await bg.storage.setLocal({sites:{[ORIGIN]:{accounts:[account.id],grantedAt:1}}});
  const tab=await fakeBrowser.tabs.create({url:ORIGIN+'/',active:true}),context={tabId:tab.id!,frameId:0,url:tab.url!};
  const popup=vi.spyOn(fakeBrowser.action,'openPopup'),windows=vi.spyOn(fakeBrowser.windows,'create');
  const payload={address:account.address,blockHash:'0x'+'11'.repeat(32),blockNumber:'0x00000001',era:'0x00',genesisHash:genesis,method:encoded,nonce:'0x00000000',specVersion:'0x0000019b',transactionVersion:'0x00000001',tip:'0x00',version:4,signedExtensions:[]};
  const pending=bg.page(ORIGIN,'dapp.signPayload',{payload},context).catch(e=>e);
  await vi.waitFor(()=>expect(bg.sites.listApprovals()).toHaveLength(1));
  const approval=bg.sites.listApprovals()[0]!;
  expect(approval).toMatchObject({kind:'signPayload',call:{section:'purchases',method}});
  if(approval.kind==='signPayload'&&method==='authorizeSubscription'){
   expect(approval.call?.args['Each payment']).toContain('20');expect(approval.call?.args['Maximum total']).toContain('240');expect(approval.call?.args['Payment limit']).toBe('12');expect(approval.call?.args.Permission).toContain('locked');
  }
  await vi.waitFor(()=>expect(popup).toHaveBeenCalled());expect(windows).not.toHaveBeenCalled();
  await bg.call('approval.resolve',{id:approval.id,approved:false});expect(await pending).toMatchObject({code:'REJECTED'});
 });
});
