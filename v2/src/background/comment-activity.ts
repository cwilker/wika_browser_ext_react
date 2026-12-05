import {bindWorkspaceSubmission} from './workspaces';
import type { ApiPromise } from '@polkadot/api';
import type { SubmittableExtrinsic } from '@polkadot/api/types';
import { decodeDispatchError, WalletError, type DispatchErrorLike } from '@/shared/errors';
import type { AccountMeta, ActivityEntry, Hex, PendingApproval } from '@/shared/types';
import { patch, upsert } from './tx';

type Comment = (NonNullable<Extract<PendingApproval, { kind: 'signPayload' }>['comment']> & { page?: string }) | { action: 'pageTags'; url: string; period: string; revision: string; topics: number[]; contentLabel: number };
type Outcome = { changes: Partial<ActivityEntry>; receipt?: { id: string; revision?: string } };

export async function watchCommentTransaction({ api, tx, account, networkId, endpoint, fee, comment, optimistic, operationId }: {
  operationId?:string;
  api: ApiPromise;
  tx: SubmittableExtrinsic<'promise'>;
  account: Pick<AccountMeta, 'id' | 'address'>;
  networkId: string;
  endpoint: string;
  fee: string | null;
  comment: Comment;
  optimistic?: Omit<import("@wika/shared/optimistic").OptimisticAction, "id" | "status" | "createdAt">;
}) {
  const params: ActivityEntry['params'] = comment.action === 'pageTags'
    ? { kind: 'pageTags', url: comment.url, period: comment.period, revision: comment.revision }
    : comment.action === 'publish'
    ? { kind: 'comment', action: comment.parent ? 'reply' : 'publish', page: comment.page, bodyHash: comment.bodyHash }
    : { kind: 'comment', action: comment.action, page: comment.page, commentId: comment.id, ...(comment.action === 'edit' ? { bodyHash: comment.bodyHash } : {}) };
  const now = Date.now();
  const id = operationId ?? crypto.randomUUID();
  const entry = await upsert({
    id, optimistic: optimistic ? {...optimistic,id,status:"pending",createdAt:now} : undefined, accountId: account.id, address: account.address,
    networkId, endpoint, params, status: 'pending', fee: fee ?? undefined,
    txHash: tx.hash.toHex() as Hex, createdAt: now, updatedAt: now,
  });

  if(entry.optimistic) {
    try{await bindWorkspaceSubmission(JSON.stringify([account.id,networkId]),entry.optimistic);}
    catch(error){await patch(entry.id,{status:'failed',error:'Draft recovery could not be saved. Transaction was not broadcast.'});throw error;}
  }
  const method = { pageTags: 'PageTagsUpdated', publish: 'Published', edit: 'Edited', delete: 'Deleted' }[comment.action];
  const outcome = await new Promise<Outcome>(resolve => {
    let finished = false;
    let stop: (() => void) | undefined;
    function finish(changes: Partial<ActivityEntry>, receipt?: Outcome['receipt']) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      stop?.();
      resolve({ changes, receipt });
    }
    const error = 'Finalization could not be confirmed. Check Activity and refresh Discovery before trying again.';
    const timer = setTimeout(() => finish({ status: 'unknown', error }), 90_000);
    tx.send(({ status, dispatchError, events }) => {
      if (finished) return;
      if (status.isReady || status.isBroadcast) {
        void patch(entry.id, { status: 'sending', blockHash: undefined });
      } else if (status.isInBlock) {
        void patch(entry.id, { status: 'inBlock', blockHash: status.asInBlock.toHex() as Hex });
      } else if (status.isRetracted) {
        void patch(entry.id, { status: 'sending', blockHash: undefined });
      } else if (status.isFinalized) {
        const blockHash = status.asFinalized.toHex() as Hex;
        if (dispatchError) {
          const reason = decodeDispatchError(dispatchError as unknown as DispatchErrorLike, api.registry);
          finish({ status: 'failed', blockHash, error: reason });
          return;
        }
        const event = events.find(({ event }) => event.section === (comment.action === 'pageTags' ? 'owners' : 'comments') && event.method === method)?.event;
        if (!event) {
          finish({ status: 'unknown', blockHash, error: 'The finalized transaction has no comment receipt.' });
          return;
        }
        const id = event.data[0]!.toString();
        const revision = method === 'PageTagsUpdated' ? event.data[3]!.toString() : method === 'Edited' ? event.data[1]!.toString() : undefined;
        finish({ status: 'finalized', blockHash, params: params.kind === 'comment' ? { ...params, commentId: id } : { ...params, revision: revision! } }, { id, revision });
      } else if (status.isFinalityTimeout || status.isUsurped || status.isDropped) {
        finish({ status: 'unknown', error });
      } else if (status.isInvalid) {
        finish({ status: 'failed', error: 'Transaction invalid' });
      }
    }).then(unsubscribe => {
      if (finished) unsubscribe();
      else stop = unsubscribe;
    }).catch(() => finish({ status: 'unknown', error }));
  });

  await patch(entry.id, {...outcome.changes, optimistic:entry.optimistic ? {...entry.optimistic,
    status:outcome.changes.status === "finalized" ? "finalized" : outcome.changes.status === "failed" ? "failed" : "unknown",
    commentId: outcome.receipt?.id ?? entry.optimistic.commentId, revision:outcome.receipt?.revision ?? entry.optimistic.revision,
    error:outcome.changes.error} : undefined});
  if (outcome.receipt) return outcome.receipt;
  const error = outcome.changes.error ?? 'Comment transaction failed';
  if (error.includes('StaleRevision') || error.includes('CommentDeleted')) {
    throw new WalletError('INVALID', 'This comment changed. Refresh Discovery before trying again.');
  }
  throw new WalletError('INVALID', error, outcome.changes.status === 'unknown' ? {reason:'comment-outcome-unknown'} : undefined);
}
