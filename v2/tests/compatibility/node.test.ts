import { signatureVerify } from '@polkadot/util-crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { decodeClaims, encodeAction } from '@/shared/claims';
import type { ClaimPageInfo, SignedClaimProof, OwnershipQuote } from '@wika/core';
import { createServer } from 'node:http';
import { Keyring } from '@polkadot/keyring';
import { u8aToHex } from '@polkadot/util';
import type { Signer, SignerPayloadJSON } from '@polkadot/types/types';
import { expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import {
  MAX_LIKES_PER_TX,
  MAX_URL_BYTES,
  OWNERSHIP_MARK_PREFIX,
  type AccountMeta,
  type ActivityEntry,
  type LikeTerms,
  type TxEstimate,
  type TxParams,
  type UrlInfo,
} from '@/shared/types';
import { PASSWORD, loadBackground } from '../integration/helpers';

it('wallet background reads private storage, signs dapp calls, likes, claims, transfers and reconciles on the candidate node', async () => {
  const endpoint = process.env.WIKA_NODE_URL;
  if (!endpoint)
    throw new Error(
      'Set WIKA_NODE_URL to an isolated development chain; this test never skips.',
    );
  const bg = await loadBackground();
  const { chain } = await import('@/background/chain');
  const { reconcile } = await import('@/background/tx');
  fakeBrowser.notifications.create = vi.fn(
    async () => 'test-notification',
  ) as never;
  const stops: (() => void)[] = [];
  const alice = new Keyring({ type: 'sr25519' }).addFromUri('//Alice');
  const bob = new Keyring({ type: 'sr25519' }).addFromUri('//Bob');
  const server = createServer((_request, response) =>
    response.end(
      `<title>Wallet compatibility</title>${OWNERSHIP_MARK_PREFIX}${u8aToHex(alice.publicKey).slice(2)}`,
    ),
  );
  const directory = await mkdtemp(join(tmpdir(), 'wika-wallet-live-'));
  let fixture: { publish(proof: SignedClaimProof): Promise<void>; stop(): Promise<void> } | undefined;
  let api: Awaited<ReturnType<typeof chain.ready>> | undefined;
  try {
    await bg.call('vault.create', { password: PASSWORD });
    const account = await bg.call<AccountMeta>('account.add', {
      source: 'json',
      name: 'Compatibility Alice',
      json: alice.toJson(PASSWORD),
      password: PASSWORD,
    });
    await bg.call('prefs.update', { networkId: `custom:${endpoint}` });
    api = await chain.ready(20000);
    expect((await api.rpc.system.chainType()).isDevelopment).toBe(true);
    expect(chain.info).toMatchObject({
      decimals: 12,
      symbol: 'WIKA',
      ss58Prefix: 42,
    });
    expect(Number(api.consts.likes!.maxLengthURL!.toString()) - 1).toBe(
      MAX_URL_BYTES,
    );
    expect(Number((await api.query.likes!.maxLikes!()).toString())).toBe(
      MAX_LIKES_PER_TX,
    );
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    const page = `https://wallet-claims.example/wallet-${Date.now()}?word=caf%C3%A9&list=a,b`;
    const fixturePath = resolve(process.env.WIKA_NODE_CHECKOUT ?? '../../wika_node', 'compatibility/src/claims-fixture.mjs');
    const { claimFixture } = await import(/* @vite-ignore */ pathToFileURL(fixturePath).href);
    fixture = await claimFixture(api, directory, page);
    let info: UrlInfo | undefined;
    let terms: LikeTerms | undefined;
    stops.push(
      chain.subscribeUrlInfo(page, account.address, (value) => {
        info = value as UrlInfo;
      }),
    );
    stops.push(
      chain.subscribeLikeTerms((value) => {
        terms = value as LikeTerms;
      }),
    );
    await vi.waitFor(
      () => {
        expect(info?.likes).toBe('0');
        expect(info?.mine).toBeNull();
        expect(terms?.price).toBeDefined();
      },
      { timeout: 20000 },
    );

    async function transact(params: TxParams): Promise<ActivityEntry> {
      const estimate = await bg.call<TxEstimate>('tx.estimate', {
        accountId: account.id,
        params,
      });
      expect(BigInt(estimate.fee)).toBeGreaterThan(0n);
      expect(BigInt(estimate.total)).toBe(
        BigInt(estimate.cost) + BigInt(estimate.fee),
      );
      const entry = await bg.call<ActivityEntry>('tx.submit', {
        accountId: account.id,
        params,
      });
      let final: ActivityEntry | undefined;
      await vi.waitFor(
        async () => {
          final = await bg.call<ActivityEntry>('tx.status', { id: entry.id });
          if (final.status === 'failed') throw new Error(final.error);
          expect(final.status).toBe('finalized');
        },
        { timeout: 60000, interval: 200 },
      );
      return final!;
    }
    const like = await transact({ kind: 'like', url: page, count: 2 });
    await vi.waitFor(
      () => {
        expect(info?.likes).toBe('2');
        expect(info?.mine?.count).toBe('2');
      },
      { timeout: 20000 },
    );
    expect(info?.mine?.rounds).toBe(String(2 * terms!.rounds));

    // Reconcile the persisted transaction through the wallet's actual historical block/event reads.
    await bg.storage.setLocal({
      activity: (await bg.storage.getActivity()).map((entry) =>
        entry.id === like.id ? { ...entry, status: 'inBlock' } : entry,
      ),
    });
    await reconcile();
    expect(
      (await bg.storage.getActivity()).find((entry) => entry.id === like.id)
        ?.status,
    ).toBe('finalized');

    // Dapp signing uses the candidate's metadata, extension list, payload, and real wallet key.
    const origin = 'https://compatibility.example';
    await bg.storage.setLocal({
      sites: { [origin]: { accounts: [account.id], grantedAt: Date.now() } },
    });
    const signer: Signer = {
      signPayload: async (payload: SignerPayloadJSON) => {
        const signing = bg.page<{ id: number; signature: `0x${string}` }>(
          origin,
          'dapp.signPayload',
          { payload },
        );
        await vi.waitFor(() =>
          expect(bg.sites.listApprovals()).toHaveLength(1),
        );
        const approval = bg.sites.listApprovals()[0]!;
        expect(approval).toMatchObject({
          kind: 'signPayload',
          genesisMatches: true,
          call: { section: 'balances', method: 'transferKeepAlive' },
        });
        await bg.call('approval.resolve', { id: approval.id, approved: true });
        return signing;
      },
    };
    // A submitted extrinsic proves the signed payload is accepted by this runtime.
    await new Promise<void>((resolve, reject) => {
      let stop: (() => void) | undefined;
      let done = false;
      api!.tx.balances!.transferKeepAlive!(bob.address, 1000000000000n)
        .signAndSend(account.address, { signer }, (result) => {
          if (result.dispatchError) {
            done = true;
            stop?.();
            reject(new Error(result.dispatchError.toString()));
          } else if (result.status.isFinalized) {
            done = true;
            stop?.();
            resolve();
          }
        })
        .then((unsubscribe) => {
          stop = unsubscribe;
          stops.push(unsubscribe);
          if (done) unsubscribe();
        }, reject);
    });

    const before = (await api.query.system!.account!(bob.address)).toJSON() as {
      data: { free: string };
    };
    await transact({ kind: 'send', to: bob.address, amount: '1000000000000' });
    const after = (await api.query.system!.account!(bob.address)).toJSON() as {
      data: { free: string };
    };
    expect(BigInt(after.data.free) - BigInt(before.data.free)).toBe(
      1000000000000n,
    );

    await expect(bg.call('tx.estimate', { accountId: account.id, params: { kind: 'claim', url: page } })).rejects.toThrow('signed publishing proof');
    const context = { accountId: account.id, genesisHash: api.genesisHash.toHex() };
    await expect(bg.page(origin, 'claims.proof', { ...context, url: page })).rejects.toThrow('not allowed');
    await expect(bg.call('claims.proof', { ...context, genesisHash: '0x' + '00'.repeat(32), url: page })).rejects.toThrow('Network changed');
    const proof = decodeClaims<SignedClaimProof>(await bg.call<string>('claims.proof', { ...context, url: page }));
    // The injected React ceremony receives a readable prompt decoded from the exact signed bytes.
    const rawProof = '0x' + Buffer.concat([Buffer.from('wika/page-claim/v1\0'), Buffer.from(proof.content.split(':')[1]!.split('.')[0]!, 'hex')]).toString('hex');
    const injectedProof = bg.page<{ signature: string }>(origin, 'dapp.signRaw', { payload: { address: account.address, data: rawProof, type: 'bytes' } });
    await vi.waitFor(() => expect(bg.sites.listApprovals()).toHaveLength(1));
    const proofApproval = bg.sites.listApprovals()[0]!;
    expect(proofApproval).toMatchObject({ kind: 'signRaw', publishingProof: { page, genesisHash: api.genesisHash.toHex() } });
    await bg.call('approval.resolve', { id: proofApproval.id, approved: true });
    expect(signatureVerify(rawProof, (await injectedProof).signature, account.address).isValid).toBe(true);
    await fixture!.publish(proof);
    const action = encodeAction({ kind: 'claim', proof });
    const quote = decodeClaims<OwnershipQuote>(await bg.call<string>('claims.quote', { ...context, action }));
    expect(quote.verificationFee).toBe(5000000000000n);
    await expect(bg.call('claims.submit', { ...context, action, maxTotal: '0' })).rejects.toThrow('Review a new quote');
    const receipt = decodeClaims<{ txHash: string }>(await bg.call<string>('claims.submit', { ...context, action, maxTotal: String(quote.totalRequired * 2n) }));
    expect(receipt.txHash).toMatch(/^0x/);
    let claimed: ClaimPageInfo | undefined;
    await vi.waitFor(async () => {
      claimed = decodeClaims(await bg.call<string>('claims.page', { url: page }));
      expect(claimed?.current?.owner).toBe(account.address);
    }, { timeout: 120000, interval: 1000 });
    expect(claimed!.current!.balance).toBe(660000000000n);
    const withdrawal = encodeAction({ kind: 'withdraw', url: page, period: 1n, amount: 100000000000n });
    const withdrawQuote = decodeClaims<OwnershipQuote>(await bg.call<string>('claims.quote', { ...context, action: withdrawal }));
    await bg.call('claims.submit', { ...context, action: withdrawal, maxTotal: String(withdrawQuote.totalRequired * 2n) });
    const period = decodeClaims<{ balance: bigint }>(await bg.call<string>('claims.period', { url: page, period: '1' }));
    expect(period.balance).toBe(560000000000n);
  } finally {
    await fixture?.stop();
    await rm(directory, { recursive: true, force: true });
    stops.forEach((stop) => stop());
    for (const approval of bg.sites.listApprovals())
      bg.sites.resolveApproval(approval.id, false);
    // Close the real connection without triggering the singleton's reconnect timer.
    await (chain as unknown as { teardown(): Promise<void> }).teardown();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await bg.autolock.cancelAutoLock();
  }
}, 420000);
