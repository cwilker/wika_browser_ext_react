import { getLocal, setLocal } from './storage';
import type { NativeClaimOperation } from '@/shared/claims';
let queue: Promise<unknown> = Promise.resolve();
export async function claimActivity(): Promise<NativeClaimOperation[]> {
  return (await getLocal('claimOperations')) ?? [];
}
export function recordClaimOperation(entry: NativeClaimOperation): Promise<void> {
  const snapshot = structuredClone(entry);
  const work = queue.then(async () => {
    const entries = await claimActivity();
    await setLocal({
      claimOperations: [snapshot, ...entries.filter((item) => item.id !== snapshot.id)]
        .sort((a, b) => b.createdAt - a.createdAt)
        .filter((item,index,list)=>!['finalized','failed'].includes(item.status)||list.slice(0,index+1).filter(row=>['finalized','failed'].includes(row.status)).length<=200),
    });
  });
  queue = work.catch(() => {});
  return work;
}

/** A worker restart cannot prove whether a pending signature reached the chain. Never retry automatically. */
export async function reconcileClaimOperations(): Promise<void> {
  for (const operation of await claimActivity()) {
    if (operation.status === 'pending')
      await recordClaimOperation({
        ...operation,
        status: 'unknown',
        error: 'The wallet restarted before a receipt was saved. Check on-chain state before retrying.',
      });
  }
}
