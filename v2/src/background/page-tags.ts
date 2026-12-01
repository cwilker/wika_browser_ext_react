import { canonicalPageUrl } from '@wika/core';
import { hexToU8a, u8aEq } from '@polkadot/util';
import { decodeAddress } from '@polkadot/util-crypto';
import { chain } from './chain';
import { getPrefs, getActivity } from './storage';
import { getAccount } from './accounts';
import { getPair } from './keyring';
import { watchCommentTransaction } from './comment-activity';
import { WalletError } from '@/shared/errors';
import type { PageTagState } from '@/shared/page-tags';
import type { ParsedPayload } from '@/shared/messages';

export async function readPageTags(url: string): Promise<PageTagState> {
  const network = (await getPrefs()).networkId;
  await chain.use(network);
  const api = await chain.ready(10000);
  const page = canonicalPageUrl(url);
  const view = await api.at(await api.rpc.chain.getFinalizedHead());
  const result: PageTagState = { supported: false, owner: null, period: null, revision: '0', topics: [], contentLabel: 0, genesisHash: api.genesisHash.toHex() };
  if (!view.query.owners?.pageTags) return result;
  // Runtime metadata supplies these bounded records. Use decimal codec strings,
  // never human-formatted values or JS numbers for period/revision counters.
  const [current, owner, metadata] = await Promise.all([view.query.owners.currentPeriod!(page), view.query.owners.owners!(page), view.query.owners.pageTags(page)]);
  const period = current.toJSON() as string | number | null;
  const tags = metadata.toJSON() as { period: string | number; revision: string | number; topics: number[] | `0x${string}`; contentLabel: number } | null;
  result.supported = true;
  result.owner = owner.toJSON() as string | null;
  result.period = period === null ? null : BigInt(period).toString();
  if (tags && BigInt(tags.period).toString() === result.period) {
    result.revision = BigInt(tags.revision).toString(); result.topics = typeof tags.topics === 'string' ? Array.from(hexToU8a(tags.topics)) : tags.topics; result.contentLabel = tags.contentLabel;
  }
  return result;
}

export async function nativePageTags(input: ParsedPayload<'tags.quote'>, maxFee?: string) {
  const networkId = (await getPrefs()).networkId;
  const state = await readPageTags(input.url);
  const api = await chain.ready(10000);
  const account = await getAccount(input.accountId);
  if (!state.supported || state.genesisHash !== input.genesisHash || state.period !== input.period || state.revision !== input.revision || !state.owner ||
      !u8aEq(decodeAddress(state.owner), decodeAddress(account.address))) throw new WalletError('INVALID', 'Ownership or tags changed. Refresh before reviewing again.');
  const topics = [...input.topics].sort((a,b) => a-b);
  if (JSON.stringify(state.topics) === JSON.stringify(topics) && state.contentLabel === input.contentLabel) throw new WalletError('INVALID', 'Choose different tags before saving.');
  const tx = api.tx.owners!.setPageTags!(canonicalPageUrl(input.url), input.period, input.revision, topics, input.contentLabel);
  const fee = (await tx.paymentInfo(account.address)).partialFee.toString();
  if (maxFee === undefined) return { fee };
  if (BigInt(fee) > BigInt(maxFee)) throw new WalletError('INVALID', 'The network fee increased. Review again.');
  const previous = (await getActivity()).find(entry => entry.accountId === account.id && entry.networkId === networkId && entry.params.kind === 'pageTags' && entry.params.url === input.url && !['finalized', 'failed'].includes(entry.status) && entry.params.period === state.period && BigInt(entry.params.revision) >= BigInt(state.revision));
  if (previous) throw new WalletError('INVALID', 'An earlier tag update is unresolved. Check Activity and refresh the page before retrying.');
  const pair = await getPair(account.id);
  if ((await getPrefs()).networkId !== networkId || chain.info.networkId !== networkId || api.genesisHash.toHex() !== input.genesisHash) throw new WalletError('INVALID', 'Network changed. Review again.');
  await tx.signAsync(pair, { nonce: -1, era: 64 });
  await watchCommentTransaction({ api, tx, account, networkId, endpoint: chain.info.endpoint, fee,
    comment: { action: 'pageTags', url: input.url, period: input.period, revision: input.revision, topics, contentLabel: input.contentLabel } });
  return { fee };
}
