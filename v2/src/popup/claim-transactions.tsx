import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import type { ClaimVerificationStatus, NativeClaimOperation } from '@/shared/claims';
import { displayUrl } from '@/shared/likes';
import { client } from '@/ui/client';
import { Card } from '@/ui/components';
import { useTopic } from '@/ui/hooks';

export function useClaimTransactions(accountId: string | undefined, genesisHash: string | undefined) {
  const { data, error } = useTopic('claimActivity', {}, !!accountId && !!genesisHash);
  return { rows: data?.filter(entry => entry.accountId === accountId && entry.genesisHash === genesisHash), error };
}

const verificationLabels: Record<ClaimVerificationStatus, string> = {
  pending: 'Claim submitted. Verification pending.',
  Approved: 'Page verification approved.',
  InvalidProof: 'Page verification failed. Check the published proof.',
  Inconclusive: 'Page verification inconclusive. Check the claim for retry options.',
  Expired: 'Page verification expired.',
  unavailable: 'Verification status unavailable.',
};

export function ClaimTransaction({ entry, link = false }: { entry: NativeClaimOperation; link?: boolean }) {
  const isClaim = entry.action === 'claim';
  const monitor = isClaim && entry.status === 'finalized' && !!entry.blockHash && !entry.verification;
  const verification = useQuery({
    queryKey: ['claim-verification', entry.genesisHash, entry.id],
    queryFn: () => client.request('claims.verification', { id: entry.id }),
    enabled: monitor,
    refetchInterval: query => !query.state.data || query.state.data === 'pending' ? 4000 : false,
    staleTime: 4000,
    retry: false,
  });
  let status: string;
  switch (entry.status) {
    case 'pending':
      status = entry.inBlock
        ? isClaim ? 'Claim submitted. Awaiting confirmation.' : 'Included. Awaiting confirmation.'
        : entry.txHash ? 'Submitted. Awaiting inclusion.' : 'Preparing transaction.';
      break;
    case 'failed':
      status = 'Transaction failed.';
      break;
    case 'unknown':
      status = 'Transaction status unknown. Check the page before retrying.';
      break;
    case 'finalized':
      status = entry.verification ? verificationLabels[entry.verification] : monitor
        ? verification.error ? verificationLabels.unavailable : verification.data
          ? verificationLabels[verification.data] : 'Claim submitted. Checking verification status…'
        : 'Transaction finalized.';
  }
  return (
    <Card>
      {link && (
        <Link to="/claim" search={{ url: entry.url }} className="break-all text-sm font-semibold text-brand-text">
          {displayUrl(entry.url)}
        </Link>
      )}
      <p className="text-xs capitalize">{isClaim ? 'Page claim' : entry.action}</p>
      <p role="status" className="text-sm">{status}</p>
      {entry.txHash && link && <code className="break-all text-[10px]">{entry.txHash}</code>}
      {entry.error && <p className="text-xs text-danger">{entry.error}</p>}
    </Card>
  );
}
