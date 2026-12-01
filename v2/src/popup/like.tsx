import { displayUrl, likesLabel, maxRepayment, potPercent, shareOf, stakeOf } from '@/shared/likes';
import { shortAddress } from '@/shared/units';
import { MAX_LIKES_PER_TX, type AccountMeta, type LikeTerms, type UrlInfo } from '@/shared/types';
import { Spinner } from '@/ui/components';
import { cn } from '@/ui/cn';
import { useTopic } from '@/ui/hooks';
import { useFormat } from './format';

/**
 * Everything both like paths (Home's inline form and the Like screen) need to agree on:
 * the page's state, the terms, and which counts the account can actually sign.
 */
export function useLikeCheck(url: string | null, account: AccountMeta | undefined) {
  const enabled = !!url && !!account;
  const { data: info, error } = useTopic('urlInfo', { url: url ?? '', address: account?.address }, enabled);
  const { data: globals } = useTopic('likeTerms', {});
  const p=info?.economics?.policy;
  const terms=p?{price:info!.economics!.price,shareAuthor:p.ownerBps/100,shareReferrer:p.referralBps/100,sharePreviousLikers:p.supporterBps/100,rounds:p.rounds,model:p.model}:globals;
  const { data: balance } = useTopic('balance', { address: account?.address ?? '' }, !!account);

  const price = terms ? BigInt(terms.price) : 0n;
  const affordable = price > 0n && balance ? Number(BigInt(balance.free) / price) : undefined;
  const maxLikes = Math.min(MAX_LIKES_PER_TX, affordable ?? MAX_LIKES_PER_TX);
  // The chain allows one like per account per page (AlreadyInQueue).
  const alreadyLiked = !!info?.mine;

  const countError = (n: number): string | undefined => {
    if (!Number.isInteger(n) || n < 1) return 'At least 1';
    if (n > maxLikes) return maxLikes === MAX_LIKES_PER_TX ? `At most ${MAX_LIKES_PER_TX} per like` : `Your balance covers ${maxLikes}`;
    return undefined;
  };

  return { info, error, terms, balance, maxLikes, alreadyLiked, countError };
}

function Recipient({ who, note }: { who: string; note?: string }) {
  return (
    <span className="block break-words text-xs text-muted">
      {who}
      {note && <span> · {note}</span>}
    </span>
  );
}

function SplitRow({ label, pct, amount, children }: { label: string; pct: number; amount: string; children: React.ReactNode }) {
  return (
    <li className="flex items-start justify-between gap-3 py-1.5">
      <span className="min-w-0">
        <span className="block text-sm">
          {label} <span className="text-muted">{pct}%</span>
        </span>
        {children}
      </span>
      <span className="shrink-0 text-sm tabular-nums">{amount}</span>
    </li>
  );
}

/**
 * Where a like's payment goes, recipient by recipient, as the pallet will pay it. The owner's
 * and referrer's shares fall to the owners' pot when nobody can take them; earlier likers'
 * share falls to the likes pot when nobody is owed.
 */
export function WhereItGoes({
  account,
  info,
  terms,
  count,
  referrerUrl,
}: {
  account: AccountMeta;
  info: UrlInfo | undefined;
  terms: LikeTerms;
  count: number;
  referrerUrl?: string;
}) {
  const fmt = useFormat();
  const { data: referrer } = useTopic('urlInfo', { url: referrerUrl ?? '' }, !!referrerUrl);
  const amount = (pct: number) => fmt.amount(shareOf(terms, count, pct), 6);
  const pot = potPercent(terms);
  const me = account.address;

  const owner = info?.owner;
  const refOwner = referrer?.owner;

  return (
    <section aria-labelledby="split-heading" className="flex flex-col">
      <h2 id="split-heading" className="text-sm font-semibold">
        Where it goes
      </h2>
      <ul className="flex flex-col divide-y divide-line">
        <SplitRow label="Page owner" pct={terms.shareAuthor} amount={amount(terms.shareAuthor)}>
          {!info ? (
            <Spinner className="h-3 w-3 text-muted" />
          ) : !owner ? (
            <Recipient who="Unclaimed" note="held in the owners' pot" />
          ) : owner === me ? (
            <Recipient who="You" note="stays in your account" />
          ) : (
            <Recipient who={shortAddress(owner)} />
          )}
        </SplitRow>
        {(terms.model === 1 || terms.model === 2) ? <SplitRow label="Target-owner referral fallback" pct={terms.shareReferrer} amount={amount(terms.shareReferrer)}>Direct payments add this to target-owner entitlement; unclaimed rewards are held in funded page escrow.</SplitRow>:<SplitRow label="Referrer" pct={terms.shareReferrer} amount={amount(terms.shareReferrer)}>
          {!referrerUrl ? (
            <Recipient who="No referring page" note="goes to the owners' pot" />
          ) : !referrer ? (
            <Spinner className="h-3 w-3 text-muted" />
          ) : !refOwner ? (
            <Recipient who={displayUrl(referrerUrl)} note="unclaimed, so the owners' pot" />
          ) : refOwner === me ? (
            <Recipient who="Your own page" note="no self-referral, so the owners' pot" />
          ) : (
            <Recipient who={`${shortAddress(refOwner)} (${displayUrl(referrerUrl)})`} />
          )}
        </SplitRow>
        }
        {terms.model !== 2 && <SplitRow label="Earlier likers" pct={terms.sharePreviousLikers} amount={amount(terms.sharePreviousLikers)}>
          {!info ? (
            <Spinner className="h-3 w-3 text-muted" />
          ) : BigInt(info.likes) === 0n ? (
            <Recipient who="Nobody yet" note="goes to the likes pot" />
          ) : (
            <Recipient who={`${likesLabel(info.likes)} ahead of you`} note="front of the queue first" />
          )}
        </SplitRow>}
        {pot > 0 && (
          <SplitRow label={terms.model === 2 ? "Protocol" : "Likes pot"} pct={pot} amount={amount(pot)}>
            <Recipient who="Kept by the network" />
          </SplitRow>
        )}
      </ul>
    </section>
  );
}

/** What a like of `count` can earn back; never presented as certain. */
export function PaysBack({ terms, count, className }: { terms: LikeTerms; count: number; className?: string }) {
  const fmt = useFormat();
  if (terms.model === 2) return null;
  return (
    <p className={cn('text-xs leading-relaxed text-muted', className)}>
      <span className="font-semibold text-fg">Up to {fmt.amount(maxRepayment(terms, count), 6)} back</span> from people who like
      this page after you: {count * terms.rounds} likes' worth of their earlier-likers share. Not guaranteed; it depends on
      later likes.
    </p>
  );
}

/** The account's place in a page's queue and how much of its repayment has arrived. */
export function StakeSummary({ terms, mine, compact }: { terms: LikeTerms; mine: NonNullable<UrlInfo['mine']>; compact?: boolean }) {
  const fmt = useFormat();
  if (terms.model === 2) return null;
  const stake = stakeOf(terms, mine);
  const done = stake.owedLikes === 0n;
  const pct = stake.max > 0n ? Number((stake.repaid * 100n) / stake.max) : 0;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="text-muted">{compact ? 'Paid back' : 'Paid back so far'}</span>
        <span className="tabular-nums">
          <span className="font-semibold">≈ {fmt.amount(stake.repaid, 4)}</span>
          <span className="text-muted"> of {fmt.amount(stake.max, 4)}</span>
        </span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-line" aria-hidden>
        <div className={cn('h-full rounded-full', done ? 'bg-ok' : 'bg-brand')} style={{ width: `${pct}%` }} />
      </div>
      {!compact && (
        <p className="text-xs text-muted">
          {done
            ? 'Fully repaid.'
            : `${stake.likesBefore === 0n ? 'You were the first to like this page.' : `${likesLabel(stake.likesBefore)} came before yours.`} ${likesLabel(stake.owedLikes)}' worth still to come from later likes.`}
        </p>
      )}
    </div>
  );
}
