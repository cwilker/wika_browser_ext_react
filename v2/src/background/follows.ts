import {WalletError} from '@/shared/errors';
import {
  followSummary,
  followList,
  followTransaction,
  followingFeed,
} from '@wika/shared/follows';
import { activityAccount } from '@wika/shared/activity';
import { broadcastProfile } from '@wika/shared/profiles';
import { chain } from './chain';
import { getPrefs, getSession, getActivity } from './storage';
import { getAccount } from './accounts';
import { getPair } from './keyring';
import { discoveryOrigin } from './discovery';
import { genericIntent, observeGeneric } from './generic-activity';
import { patch } from './tx';
import type { Hex } from '@/shared/types';
async function context() {
  if (!(await getSession('vaultKey'))) throw new WalletError('LOCKED','Unlock your wallet.');
  const prefs = await getPrefs();
  if (!prefs.selectedAccount) throw Error('Select a wallet.');
  return {
    account: await getAccount(prefs.selectedAccount),
    api: await chain.ready(),
  };
}
export async function followsGet(address?: string) {
  const { api, account } = await context(),
    target = address ?? account.address,
    summary = await followSummary(api, target, account.address);
  if(!summary.supported)return {summary,operation:null};
  const entries = await getActivity();
  const op = entries
    .filter(
      (e) =>
        e.accountId === account.id &&
        e.networkId === chain.info.networkId &&
        e.params.kind === 'generic' &&
        e.params.call.startsWith('follows.') &&
        e.params.method ===
          followTransaction(
            api,
            target,
            e.params.call === 'follows.follow',
          ).method.toHex(),
    )
    .sort((a, b) => b.createdAt - a.createdAt)[0];
  return {
    summary,
    operation: op
      ? {
          status: op.status,
          following:
            op.params.kind === 'generic' && op.params.call === 'follows.follow',
          error: op.error,
        }
      : null,
  };
}
export async function followsList(
  address: string,
  kind: 'followers' | 'following',
  cursor?: string,
) {
  const { api } = await context();
  return followList(api, address, kind, cursor);
}
export async function followsFeed(cursor?: string) {
  const { api, account } = await context();
  return followingFeed(
    discoveryOrigin(),
    api.genesisHash.toHex(),
    account.publicKey,
    cursor,
  );
}
export async function followsQuote(target: string, following: boolean) {
  const { api, account } = await context();
  const state = await followSummary(api, target, account.address);
  if (state.account === state.viewer)
    throw Error('You cannot follow yourself.');
  if (state.isFollowing === following)
    throw Error('The relationship changed. Refresh and review again.');
  const tx = followTransaction(api, target, following);
  return {
    accountId: account.id,
    genesis: String(api.genesisHash.toHex()),
    spec: api.runtimeVersion.specVersion.toString(),
    expiresAt: Date.now() + 60000,
    target: activityAccount(api, target),
    following,
    fee: (await tx.paymentInfo(account.address)).partialFee.toString(),
  };
}
let submitting = false;
export async function followsSend(
  expected: Awaited<ReturnType<typeof followsQuote>>,
) {
  if (submitting) throw Error('A follow transaction is already being sent.');
  submitting = true;
  let id: string | undefined,
    broadcast = false;
  try {
    const quote = await followsQuote(expected.target, expected.following);
    if (
      Date.now() > expected.expiresAt ||
      quote.spec !== expected.spec ||
      quote.accountId !== expected.accountId ||
      quote.genesis !== expected.genesis ||
      BigInt(quote.fee) > BigInt(expected.fee)
    )
      throw Error('Wallet, network or fee changed. Review again.');
    const { api, account } = await context();
    const tx = followTransaction(api, expected.target, expected.following);
    const unresolved = (await getActivity()).some(
      (e) =>
        e.accountId === account.id &&
        e.networkId === chain.info.networkId &&
        e.params.kind === 'generic' &&
        e.params.call.startsWith('follows.') &&
        !['failed', 'finalized'].includes(e.status),
    );
    if (unresolved)
      throw Error('A follow is pending. Check Activity before retrying.');
    const pair = await getPair(account.id);
    if (
      (await getPrefs()).selectedAccount !== account.id ||
      (await chain.ready()) !== api
    )
      throw Error('Wallet or network changed.');
    await tx.signAsync(pair, { nonce: -1, era: 64 });
    id = await genericIntent(
      api,
      account,
      discoveryOrigin(),
      tx.method.toHex(),
      expected.following ? 'follows.follow' : 'follows.unfollow',
      tx.nonce.toString(),
      quote.fee,
    );
    await patch(id, { txHash: tx.hash.toHex() as Hex });
    void observeGeneric(api, id);
    broadcast = true;
    await broadcastProfile(tx);
    await patch(id, { status: 'finalized' });
    return { id };
  } catch (e) {
    if (id)
      await patch(id, {
        status:
          !broadcast || /transaction failed/i.test((e as Error).message)
            ? 'failed'
            : 'unknown',
        error: (e as Error).message,
      });
    throw e;
  } finally {
    submitting = false;
  }
}
