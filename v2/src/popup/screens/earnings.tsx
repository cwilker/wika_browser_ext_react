import { useQuery } from '@tanstack/react-query';
import { client } from '@/ui/client';
import { Link } from '@tanstack/react-router';
import { useCallback, useEffect, useState } from 'react';
import { displayUrl, likesLabel, stakeOf, type Stake } from '@/shared/likes';
import type { ActivityEntry, LikeTerms } from '@/shared/types';
import { Card, Spinner } from '@/ui/components';
import { Icon } from '@/ui/icons';
import { useConnection, useSelectedAccount, useTopic } from '@/ui/hooks';
import { useFormat } from '../format';
import { Screen } from '../layout';
import { StakeSummary } from '../like';

/** Each page is one subscription; past this many, the oldest likes stay in Activity. */
const MAX_PAGES = 20;

function LikedPage({ url, address, terms, onStake }: { url: string; address: string; terms: LikeTerms; onStake: (url: string, stake: Stake | null) => void }) {
  const { data: info } = useTopic('urlInfo', { url, address });
  const mine = info?.mine ?? null;
  const loaded = !!info;
  const key = JSON.stringify(mine);
  // Report up so the summary can add every page.
  useEffect(() => {
    if (loaded) onStake(url, mine ? stakeOf(terms, mine) : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` stands in for `mine`
  }, [loaded, key, terms, url, onStake]);
  return (
    <li className="flex flex-col gap-2 py-3">
      <div className="flex items-baseline justify-between gap-3">
        <p className="min-w-0 truncate text-sm font-semibold" title={url}>
          {displayUrl(url)}
        </p>
        {info && <span className="shrink-0 text-xs text-muted tabular-nums">{likesLabel(info.likes)}</span>}
      </div>
      {!info ? <Spinner className="h-4 w-4 text-muted" /> : mine ? <StakeSummary terms={terms} mine={mine} compact /> : (
        <p className="text-xs text-muted">This account's like isn't on this network.</p>
      )}
    </li>
  );
}

function ClaimedPage({ url, address }: { url: string; address: string }) {
  const { data: info } = useTopic('urlInfo', { url });
  const owned = info?.owner === address;
  return (
    <li className="flex items-center justify-between gap-3 py-2.5">
      <p className="min-w-0 truncate text-sm" title={url}>
        {displayUrl(url)}
      </p>
      {!info ? (
        <Spinner className="h-4 w-4 text-muted" />
      ) : owned ? (
        <span className="inline-flex shrink-0 items-center gap-1 text-xs text-ok">
          <Icon name="claim" className="h-3.5 w-3.5" />
          Yours · {likesLabel(info.likes)}
        </span>
      ) : (
        <span className="shrink-0 text-xs text-muted">{info.request ? 'Check pending' : 'Not verified'}</span>
      )}
    </li>
  );
}

function uniqueUrls(entries: ActivityEntry[], kind: 'like' | 'claim'): string[] {
  const urls: string[] = [];
  for (const e of entries) {
    if (e.params.kind === kind && e.status === 'finalized' && !urls.includes(e.params.url)) urls.push(e.params.url);
  }
  return urls.slice(0, MAX_PAGES);
}

export function Earnings() {
  const account = useSelectedAccount();
  const fmt = useFormat();
  const { data: connection } = useConnection();
  const { data: activity } = useTopic('activity', {});
  const { data: terms } = useTopic('likeTerms', {});
  const [stakes, setStakes] = useState<Record<string, Stake | null>>({});
  const onStake = useCallback(
    (url: string, stake: Stake | null) =>
      setStakes((prev) => (JSON.stringify(prev[url], replacer) === JSON.stringify(stake, replacer) ? prev : { ...prev, [url]: stake })),
    [],
  );

  if (!account) return null;
  const mine = (activity ?? []).filter((e) => e.address === account.address && e.networkId === connection?.networkId);
  const liked = uniqueUrls(mine, 'like');
  const claimed = uniqueUrls(mine, 'claim');
  const known = Object.values(stakes).filter((s): s is Stake => !!s);
  const repaid = known.reduce((sum, s) => sum + s.repaid, 0n);
  const max = known.reduce((sum, s) => sum + s.max, 0n);

  return (
    <Screen title="Earnings">
      <Card className="flex flex-col gap-1">
        <p className="text-sm text-muted">Paid back from your likes</p>
        <p className="text-2xl font-bold tabular-nums">≈ {fmt.amount(repaid, 4)}</p>
        <p className="text-xs text-muted">
          {max > repaid ? `Up to ${fmt.amount(max - repaid, 4)} more can come from later likes. Not guaranteed.` : liked.length ? 'Everything you were owed has been repaid.' : ''}
        </p>
      </Card>

      <Link to="/claim" className="font-semibold text-brand-text">Manage page claims, challenges & author withdrawals</Link>
      <NativeClaimHistory address={account.address} />
      <section aria-labelledby="liked-heading" className="flex flex-col">
        <h2 id="liked-heading" className="text-sm font-semibold">
          Pages you liked
        </h2>
        {!activity || !terms ? (
          <Spinner className="mt-2 h-4 w-4 text-muted" />
        ) : liked.length === 0 ? (
          <p className="mt-1 text-sm text-muted">
            Like a page and you join its queue: later likes on it repay you, front of the queue first.{' '}
            <Link to="/home" className="font-semibold text-brand-text hover:underline">
              Find a page to like
            </Link>
          </p>
        ) : (
          <ul className="flex flex-col divide-y divide-line">
            {liked.map((url) => (
              <LikedPage key={url} url={url} address={account.address} terms={terms} onStake={onStake} />
            ))}
          </ul>
        )}
      </section>

      {claimed.length > 0 && (
        <section aria-labelledby="claimed-heading" className="flex flex-col">
          <h2 id="claimed-heading" className="text-sm font-semibold">
            Pages you claimed
          </h2>
          <p className="text-xs text-muted">Author shares are held in escrow for their ownership period. Open Page claims to verify and withdraw them.</p>
          <ul className="flex flex-col divide-y divide-line">
            {claimed.map((url) => (
              <ClaimedPage key={url} url={url} address={account.address} />
            ))}
          </ul>
        </section>
      )}

      <p className="mt-auto text-xs text-muted">
        Covers likes and claims made from this wallet on {connection?.networkName ?? 'this network'}. Amounts use today's like
        price; each repayment was paid at the price of its day. Referral shares aren't tracked yet.
      </p>
    </Screen>
  );
}

function replacer(_key: string, value: unknown) {
  return typeof value === 'bigint' ? value.toString() : value;
}


function NativeClaimHistory({ address }: { address: string }) {
  const { data: connection } = useConnection();
  const { data: network } = useQuery({ queryKey: ['claims-network', connection?.networkId], queryFn: async () => JSON.parse(await client.request('claims.network', {})) as { genesisHash: string }, retry: false });
  const { data, error } = useQuery({ queryKey: ['claims-activity'], queryFn: () => client.request('claims.activity', {}), refetchInterval: 6000 });
  const rows = data?.filter(entry => entry.address === address && entry.genesisHash === network?.genesisHash);
  return <section aria-label="Native claim activity" className="flex flex-col gap-2"><h2 className="font-semibold">Author claim activity</h2>
    {error && <p role="alert">{error.message}</p>}
    {!rows?.length && <p className="text-xs text-muted">Claim and reward operations from this wallet appear here. This is a local history, not a complete portfolio.</p>}
    {rows?.map(entry => <Card key={entry.id}><Link to="/claim" search={{ url: entry.url }} className="break-all text-sm font-semibold text-brand-text">{displayUrl(entry.url)}</Link><p className="text-xs">{entry.action} · {entry.status}</p>{entry.status === 'pending' && <p className="text-xs text-muted">Awaiting a receipt. If the wallet restarted, open the page and check on-chain state before retrying.</p>}{entry.error && <p className="text-xs text-danger">{entry.error}</p>}{entry.txHash && <code className="break-all text-[10px]">{entry.txHash}</code>}</Card>)}
  </section>;
}
