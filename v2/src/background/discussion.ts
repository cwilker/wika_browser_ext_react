import {persistCurrentWorkspace} from './workspaces';
import { commentUploadMessage, COMMENT_UPLOAD_AUTH_MS } from "@wika/shared/protocol/comment-upload";
import type { ApiPromise } from '@polkadot/api';
import { blake2AsHex, decodeAddress } from '@polkadot/util-crypto';
import { u8aEq, u8aToHex, u8aToString, u8aWrapBytes, stringToU8a } from '@polkadot/util';
import { canonicalPageUrl } from '@wika/core';
import { chain } from './chain';
import { getAccount } from './accounts';
import { getPair } from './keyring';
import { getActivity, getPrefs, getSession, setSessionValue } from './storage';
import { watchCommentTransaction } from './comment-activity';
import { discoveryFetch, discoveryOrigin } from './discovery';
import { quoteBytes, quoteText } from '@/shared/comment-quote';
import { encodeCommentContent } from '@/shared/comment-content';
import { discussionSchema, type CommentQuote, type NativeCommentAction, type NativeDiscussion } from '@/shared/discussion';
import { WalletError } from '@/shared/errors';

type Value = { toString(): string; toU8a(bare?: boolean): Uint8Array };
type State = { page: Value; author: Value; parent: { isSome: boolean; unwrap(): Value }; revision: Value; deleted: { isTrue: boolean } };
const hashBody = (body: string) => blake2AsHex(new TextEncoder().encode(body), 256);
export const sameAccount = (a: string, b: string) => { try { return u8aEq(decodeAddress(a), decodeAddress(b)); } catch { return false; } };
const option = <T>(value: unknown) => (value as { unwrapOr(fallback: null): T | null }).unwrapOr(null);

async function context() {
  const prefs = await getPrefs();
  await chain.use(prefs.networkId);
  const api = await chain.ready(10000);
  const config = await discoveryFetch({ route: 'config' });
  if (!config || typeof config !== 'object' || !('genesisHash' in config) || config.genesisHash !== api.genesisHash.toHex()) {
    throw new WalletError('INVALID', 'Discovery serves a different network. Switch to its network before viewing comments.');
  }
  return { api, networkId: prefs.networkId, endpoint: chain.info.endpoint, genesisHash: api.genesisHash.toHex() };
}

export async function readDiscussion(rawPage: string, after?: string, sort?: 'oldest'|'newest'|'active'|'discussed', period?: 'day'|'week'|'month'|'year'|'all',target?:string): Promise<NativeDiscussion> {
  const page = canonicalPageUrl(rawPage);
  const { api, genesisHash, networkId } = await context();
  const result = discussionSchema.parse(await discoveryFetch({ route: 'discussion', page, after, sort, period,target }));
  if (!result.enabled) { result.comments = []; result.nextCursor = null; result.canPublish = false; }
  const view = await api.at(await api.rpc.chain.getFinalizedHead());
  if (result.enabled && (!view.query.comments?.comments || !view.query.comments.revisions)) throw new WalletError('INVALID', 'Comments are unavailable on this network.');
  if (result.comments.length) {
    const values = await view.queryMulti(result.comments.flatMap(comment => [
      [view.query.comments!.comments!, comment.id], [view.query.comments!.revisions!, [comment.id, comment.revision]],
    ]));
    result.comments = result.comments.map((comment, index) => {
      const state = option<State>(values[index * 2]);
      const commitment = option<{ toHex(): string }>(values[index * 2 + 1]);
      const valid = state && u8aToString(state.page.toU8a(true)) === page && sameAccount(state.author.toString(), comment.author) &&
        (state.parent.isSome ? state.parent.unwrap().toString() : null) === comment.parentId;
      const hidden = { ...comment, status: 'unavailable' as const, text: undefined, type: null, quote: undefined };
      if (!valid || (comment.quote && comment.quote.source !== page)) return hidden;
      if (state.deleted.isTrue) return { ...hidden, status: 'deleted' as const };
      if (state.revision.toString() !== comment.revision || !commitment || comment.status !== 'active' || typeof comment.text !== 'string') return hidden;
      const text = comment.text;
      const currentHash = commitment.toHex();
      const matches = hashBody(encodeCommentContent(text, comment.type ?? null, comment.quote)) === currentHash ||
        (!comment.quote && comment.type == null && hashBody(text) === currentHash);
      return matches ? comment : hidden;
    });
  }
  if ((await getPrefs()).networkId !== networkId) throw new WalletError('INVALID', 'Network changed. Refresh the discussion.');
  return { ...result, page, genesisHash, fullUrl: discoveryOrigin() + '/?' + new URLSearchParams({ page, ...(sort && (sort !== 'oldest' || period !== 'all') ? {threadSort:sort, threadPeriod:period ?? 'all'} : {}) }) + '#discussion' };
}

async function prepare(input: NativeCommentAction) {
  const ctx = await context();
  const { api } = ctx;
  const account = await getAccount(input.accountId);
  const page = canonicalPageUrl(input.page);
  const view = await api.at(await api.rpc.chain.getFinalizedHead());
  if (!view.query.comments?.comments) throw new WalletError('INVALID', 'Comments are unavailable on this network.');
  if (input.action !== 'publish') {
    const existing = option<State>(await view.query.comments.comments(input.id));
    if (!existing || existing.deleted.isTrue || !sameAccount(existing.author.toString(), account.address) ||
        u8aToString(existing.page.toU8a(true)) !== page || existing.revision.toString() !== input.revision) {
      throw new WalletError('INVALID', 'This comment changed or belongs to another account. Refresh before editing.');
    }
  } else if (input.parent) {
    const parent = option<State>(await view.query.comments.comments(input.parent));
    if (!parent || parent.deleted.isTrue || u8aToString(parent.page.toU8a(true)) !== page) throw new WalletError('INVALID', 'The parent comment is unavailable. Refresh the discussion.');
  }
  let body: string | undefined;
  let charge = '0'; let recipient: string | null = null;
  let tx;
  let comment;
  if (input.action === 'delete') {
    tx = api.tx.comments!.delete!(input.id, input.revision);
    comment = { action: 'delete' as const, page, id: input.id, revision: input.revision };
  } else {
    if (!input.text.isWellFormed() || !input.text.trim() || quoteBytes(input.text) + (input.quote ? quoteBytes(quoteText(input.quote)) : 0) > 4096) throw new WalletError('INVALID', 'Enter a comment within 4096 UTF-8 bytes.');
    if (input.quote && input.quote.source !== page) throw new WalletError('INVALID', 'The quote belongs to a different page.');
    if (input.action === 'edit') {
      const current = await readDiscussion(page, (BigInt(input.id) - 1n).toString() === '0' ? undefined : (BigInt(input.id) - 1n).toString());
      const prior = current.comments.find(row => row.id === input.id);
      if (!prior || prior.status !== 'active' || JSON.stringify(prior.quote ?? null) !== JSON.stringify(input.quote ?? null)) throw new WalletError('INVALID', 'Keep the original source quote when editing this response.');
    }
    body = encodeCommentContent(input.text, input.type, input.quote);
    const hash = hashBody(body);
    const terms = option<[Value, Value]>(await view.query.comments.publishingTerms!());
    if (!terms) throw new WalletError('INVALID', 'Comment publishing and editing are paused.');
    charge = terms[0].toString(); recipient = terms[1].toString();
    tx = input.action === 'publish'
      ? api.tx.comments!.publish!(page, input.parent, hash, terms)
      : api.tx.comments!.edit!(input.id, input.revision, hash, terms);
    comment = input.action === 'publish'
      ? { action: 'publish' as const, page, parent: input.parent, bodyHash: hash, charge, recipient }
      : { action: 'edit' as const, page, id: input.id, revision: input.revision, bodyHash: hash, charge, recipient };
  }
  const fee = (await tx.paymentInfo(account.address)).partialFee.toString();
  const quote: CommentQuote = { method: tx.method.toHex(), genesisHash: ctx.genesisHash,
    specVersion: api.runtimeVersion.specVersion.toString(), fee, charge, recipient };
  return { ...ctx, account, tx, body, comment, quote };
}
export async function quoteComment(input: NativeCommentAction): Promise<CommentQuote> {
  return (await prepare(input)).quote;
}

// Serializes native submissions for an account/network, including approval races
// from two extension views. Watcher state is persisted before broadcasting.
const active = new Set<string>();
export async function submitNativeComment(input: NativeCommentAction, approved: CommentQuote, operationId?:string) {
  const key = input.accountId + ':' + approved.genesisHash;
  if (active.has(key)) throw new WalletError('INVALID', 'A comment transaction is already being submitted. Check Activity.');
  active.add(key);
  try {
    const ctx = await prepare(input);
    const { api, account, tx, quote, body, comment, networkId, endpoint } = ctx;
    if (quote.genesisHash !== approved.genesisHash || quote.specVersion !== approved.specVersion || quote.method !== approved.method ||
        quote.charge !== approved.charge || quote.recipient !== approved.recipient || BigInt(quote.fee) > BigInt(approved.fee)) {
      throw new WalletError('INVALID', 'The comment, network, or cost changed. Check the updated price and sign again.', {reason:'comment-quote-changed'});
    }
    const pending = (await getActivity()).some(entry => {
      const previous = entry.params;
      if (entry.accountId !== account.id || entry.networkId !== networkId || previous.kind !== 'comment') return false;
      if (['pending', 'sending', 'inBlock'].includes(entry.status)) return true;
      if (entry.status !== 'unknown') return false;
      if (input.action === 'delete') return previous.action === 'delete' && previous.commentId === input.id;
      return previous.bodyHash === (body === undefined ? undefined : hashBody(body)) && (input.action === 'publish' ? previous.page === canonicalPageUrl(input.page) : previous.commentId === input.id);
    });
    if (pending) throw new WalletError('INVALID', 'An earlier comment transaction is unresolved. Check Activity before publishing again.');
    const pair = await getPair(account.id);
    if (body !== undefined) {
      const hash = hashBody(body);
      const expiresAt = Date.now() + COMMENT_UPLOAD_AUTH_MS;
      const message = commentUploadMessage({origin:discoveryOrigin(),genesisHash:quote.genesisHash,hash,expiresAt});
      const signature = u8aToHex(pair.sign(u8aWrapBytes(stringToU8a(message))));
      const staged = await discoveryFetch({ route: 'upload', body, address: account.address, expiresAt, signature });
      if (!staged || typeof staged !== 'object' || !('hash' in staged) || staged.hash !== hash) throw new WalletError('INVALID', 'Uploaded comment fingerprint did not match.');
    }
    await assertContext(api, networkId, quote);
    await tx.signAsync(pair, { nonce: -1, era: 64 });
    await assertContext(api, networkId, quote);
    const receipt = await watchCommentTransaction({ operationId, api, tx, account, networkId, endpoint, fee: quote.fee, comment, optimistic: {
      author:account.address, network:quote.genesisHash, page:canonicalPageUrl(input.page), kind:input.action,
      ...(input.action === 'delete' ? {} : {text:input.text,type:input.type,quote:input.quote ?? undefined}),
      ...(input.action === 'publish' ? {parentId:input.parent} : {commentId:input.id,revision:(BigInt(input.revision)+(input.action === 'edit'?1n:0n)).toString()})
    } });
    const scope = JSON.stringify([account.id, networkId]);
    for (const storageKey of ['popupWorkspace', `popupWorkspace:${scope}`] as const) {
      const workspace = await getSession(storageKey);
      if (workspace?.scope !== scope) continue;
      const draft = workspace.commentDraft?.page === input.page ? workspace.commentDraft : workspace.commentDrafts?.[input.page];
      if (draft?.page === input.page && (input.action === 'delete' ? draft.edit?.id === input.id || draft.reply?.id === input.id :
          draft.text === input.text && draft.type === input.type && JSON.stringify(draft.quote ?? null) === JSON.stringify(input.quote ?? null) && (input.action === 'publish' ? !draft.edit && (draft.reply?.id ?? null) === input.parent : draft.edit?.id === input.id))) {
        const drafts = { ...workspace.commentDrafts }; delete drafts[input.page];
        await setSessionValue(storageKey, { ...workspace, commentDraft: workspace.commentDraft?.page === input.page ? undefined : workspace.commentDraft, commentDrafts: drafts });
      }
    }
    await persistCurrentWorkspace(scope).catch(()=>{}); // A storage failure cannot turn a confirmed payment into a failed submission.
    return receipt;
  } finally { active.delete(key); }
}
async function assertContext(api: ApiPromise, networkId: string, quote: CommentQuote) {
  if ((await getPrefs()).networkId !== networkId || chain.info.networkId !== networkId || api !== await chain.ready(5000) || api.genesisHash.toHex() !== quote.genesisHash ||
      api.runtimeVersion.specVersion.toString() !== quote.specVersion) throw new WalletError('INVALID', 'Network changed. Review the comment again.');
}
