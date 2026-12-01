import type { ApiPromise } from '@polkadot/api';
import { u8aEq, u8aToString } from '@polkadot/util';
import { decodeAddress } from '@polkadot/util-crypto';
import { browser } from 'wxt/browser';
import { COMMENT_HISTORY_REQUEST } from '@/shared/bridge';
import { z } from 'zod';
import type { AccountMeta, ActivityEntry, Hex } from '@/shared/types';
import { getAccount } from './accounts';
import { chain } from './chain';
import { getActivity, getPrefs } from './storage';
import { restoreActivity } from './tx';

const positions = z.array(z.object({
  block: z.number().int().positive(),
  event: z.number().int().nonnegative(),
})).max(50);

async function finalizedEntries(api: ApiPromise, block: number, indices: number[], account: AccountMeta,
  networkId: string, endpoint: string, recorded: Set<string>): Promise<ActivityEntry[]> {
  const hash = await api.rpc.chain.getBlockHash(block);
  const { block: data } = await api.rpc.chain.getBlock(hash);
  const view = await api.at(hash);
  const events = await view.query.system!.events!() as unknown as {
    phase: { isApplyExtrinsic: boolean; asApplyExtrinsic: { toNumber(): number } };
    event: { section: string; method: string; data: { toString(): string; toU8a(bare?: boolean): Uint8Array; isSome?: boolean }[] };
  }[];
  const timestamp = data.extrinsics.find(tx => tx.method.section === 'timestamp' && tx.method.method === 'set');
  const date = Number(timestamp?.method.args[0]?.toString());
  if (!Number.isSafeInteger(date) || date <= 0) return [];
  const entries: ActivityEntry[] = [];
  const key = decodeAddress(account.address);
  for (const index of indices) {
    const record = events[index];
    if (record?.event.section !== 'comments' || !record.phase.isApplyExtrinsic) continue;
    const tx = data.extrinsics[record.phase.asApplyExtrinsic.toNumber()];
    if (!tx?.isSigned || !u8aEq(decodeAddress(tx.signer.toString()), key)) continue;
    const txHash = tx.hash.toHex() as Hex;
    if (recorded.has(txHash)) continue;
    const { method, data: args } = record.event;
    const commentId = args[0]?.toString();
    if (!commentId || !/^[1-9]\d*$/.test(commentId)) continue;
    let params: Extract<ActivityEntry['params'], { kind: 'comment' }>;
    if (method === 'Published') {
      if (!u8aEq(decodeAddress(args[1]!.toString()), key)) continue;
      params = { kind: 'comment', action: args[3]!.isSome ? 'reply' : 'publish',
        commentId, page: u8aToString(args[2]!.toU8a(true)) };
    } else if (method === 'Edited' || method === 'Deleted') {
      if (tx.method.section !== 'comments' || tx.method.method !== (method === 'Edited' ? 'edit' : 'delete')) continue;
      params = { kind: 'comment', action: method === 'Edited' ? 'edit' : 'delete', commentId };
    } else {
      continue;
    }
    entries.push({
      id: 'comment:' + api.genesisHash.toHex() + ':' + txHash,
      accountId: account.id, address: account.address, networkId, endpoint,
      params, status: 'finalized', txHash, blockHash: hash.toHex() as Hex, createdAt: date, updatedAt: date,
    });
  }
  return entries;
}

async function loadPositions(discovery: string, genesis: string, address: string) {
  const url = new URL('/api/comment-history', discovery);
  url.search = new URLSearchParams({ genesis, address }).toString();
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(5000), credentials: 'omit', redirect: 'error' });
    if (response.status === 404) return [];
    if (response.ok) return positions.parse(await response.json());
  } catch {
    // A LAN certificate exception may apply to an open Discovery tab.
  }
  const tabs = await browser.tabs.query({ url: url.protocol + '//' + url.hostname + '/*' });
  for (const tab of tabs) {
    if (tab.id === undefined || !tab.url || new URL(tab.url).origin !== url.origin) continue;
    const result = await browser.tabs.sendMessage(tab.id, { kind: COMMENT_HISTORY_REQUEST, genesis, address },
      { frameId: 0 }).catch(() => null);
    const parsed = positions.safeParse(result);
    if (parsed.success) return parsed.data;
  }
  throw new Error('Could not reach comment history. Check that Discovery is running and its HTTPS certificate is trusted, then retry.');
}

export async function restoreCommentHistory(): Promise<void> {
  const discovery = import.meta.env.WXT_DISCOVERY_URL;
  const { selectedAccount } = await getPrefs();
  if (!discovery || !selectedAccount) return;
  const account = await getAccount(selectedAccount);
  const api = await chain.ready(5000);
  const { networkId, endpoint } = chain.info;
  const genesis = api.genesisHash.toHex();
  const candidates = await loadPositions(discovery, genesis, account.address);
  if (!candidates.length) return;
  const finalized = await api.rpc.chain.getHeader(await api.rpc.chain.getFinalizedHead());
  const blocks = new Map<number, number[]>();
  for (const { block, event } of candidates) {
    if (block > finalized.number.toNumber()) continue;
    const indices = blocks.get(block) ?? [];
    if (!indices.includes(event)) indices.push(event);
    blocks.set(block, indices);
  }
  const recorded = new Set((await getActivity()).filter(entry => entry.status === 'finalized'
    && entry.params.kind === 'comment' && entry.networkId === networkId).map(entry => entry.txHash ?? ''));
  const recovered: ActivityEntry[] = [];
  const groups = [...blocks];
  for (let i = 0; i < groups.length; i += 4) {
    const batch = await Promise.allSettled(groups.slice(i, i + 4)
      .map(([block, indices]) => finalizedEntries(api, block, indices, account, networkId, endpoint, recorded)));
    for (const result of batch) {
      if (result.status === 'fulfilled') recovered.push(...result.value);
    }
  }
  if (recovered.length && chain.info.networkId === networkId && chain.info.endpoint === endpoint) {
    await restoreActivity(recovered);
  }
}
