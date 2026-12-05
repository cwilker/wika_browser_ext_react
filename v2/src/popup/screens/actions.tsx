import type {LocalHistoryRow} from './activity-history';
import {ActionStatus} from '@/ui/ActionStatus';
import { browser } from 'wxt/browser';
import { getSession, removeSession } from '@/background/storage';
import { sharedLikeReviewKey } from '@/shared/share-link';
import {usePageReferral} from '../referral';
import { shareTokenFromUrl } from '@/shared/share-link';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { checkAddress, decodeAddress } from '@polkadot/util-crypto';
import { u8aEq } from '@polkadot/util';
import { lazy,Suspense,useEffect, useState, type ReactNode } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { explorerBlockUrl, getNetwork } from '@/shared/networks';
import { displayUrl, likesLabel } from '@/shared/likes';
import { formatUnits, parseUnits, shortAddress } from '@/shared/units';
import { normalizeUrl } from '@/shared/url';
import { MAX_LIKES_PER_TX, type AccountMeta, type ActivityEntry, type TxParams } from '@/shared/types';
import { client } from '@/ui/client';
import { AccountChip, Button, Card, Field, FullAddress, Input, NetworkRow, Notice, Spinner, StatRow } from '@/ui/components';
import { cn } from '@/ui/cn';
import { Icon } from '@/ui/icons';
import { useConnection, useRequest, useSelectedAccount, useTopic } from '@/ui/hooks';
import { useFormat } from '../format';
import { Screen } from '../layout';
import { PaysBack, StakeSummary, useLikeCheck, WhereItGoes } from '../like';
import { useUi } from '../store';
import { useActiveTabUrl } from '../tab';
import { ClaimTransaction, useClaimTransactions } from '../claim-transactions';

const History=lazy(()=>import('./activity-history').then(module=>({default:module.History})));

// ---- Review ----------------------------------------------------------------

const COST_LABEL: Record<TxParams['kind'], string> = { send: 'Amount', like: 'Like payment', claim: 'Ownership check fee' };

/** form → review (network, signer, amounts, fee, total) → sign → status, shared by every action. */
export function Review({
  account,
  params,
  title,
  rows,
  extra,
  referralControl,
  onBack,
  onSubmitted,
  websiteOperationId,
}: {
  account: AccountMeta;
  params: TxParams;
  title: string;
  rows: ReactNode;
  /** Shown under the receipt, e.g. where a like's payment goes. */
  extra?: ReactNode;
  referralControl?: ReactNode;
  onBack: () => void;
  onSubmitted?: () => Promise<void>;
  websiteOperationId?:string;
}) {
  const navigate = useNavigate();
  const fmt = useFormat();
  const { data: connection } = useConnection();
  const submit = useRequest('tx.submit');
  const websiteSubmit=useRequest('website.execute');
  const updateWorkspace = useUi((s) => s.updateWorkspace);
  const estimate = useQuery({
    queryKey: ['estimate', account.id, params,websiteOperationId],
    queryFn: () => websiteOperationId ? client.request('website.quote',{id:websiteOperationId,accountId:account.id}) : client.request('tx.estimate', { accountId: account.id, params }),
    retry: false,
    staleTime: 10_000,
  });
  const insufficient = estimate.data && BigInt(estimate.data.total) > BigInt(estimate.data.freeBalance);
  const network = connection ? getNetwork(connection.networkId) : null;

  return (
    <Screen
      title={title}
      back={false}
      footer={
        <div className="flex gap-2">
          <Button variant="secondary" disabled={submit.isPending||websiteSubmit.isPending} onClick={onBack}>
            Back
          </Button>
          <Button
            block
            busy={submit.isPending||websiteSubmit.isPending}
            disabled={!estimate.data || !!insufficient}
            onClick={async () => {
              const reviewed = params.kind === 'like' && estimate.data?.economicTerms
                ? { ...params, economicTerms: estimate.data.economicTerms, personalQuoteExpiry: estimate.data.personalQuoteExpiry }
                : params;
              const entry = websiteOperationId ? await websiteSubmit.mutateAsync({id:websiteOperationId,accountId:account.id,reviewToken:estimate.data&&'reviewToken' in estimate.data&&typeof estimate.data.reviewToken==='string'?estimate.data.reviewToken:''}) : await submit.mutateAsync({ accountId: account.id, params:reviewed });
              await onSubmitted?.().catch(() => {});
              if (params.kind === 'send') updateWorkspace({ send: undefined });
              if (params.kind === 'like') updateWorkspace({ likeUrl: undefined, likeCount: undefined });
              await navigate({ to: '/tx/$id', params: { id: entry.id }, replace: true });
            }}
          >
            {params.kind === 'like' ? 'Approve like' : 'Confirm and sign'}
          </Button>
        </div>
      }
    >
      <Card className="flex flex-col">
        {connection && network && <NetworkRow name={connection.networkName} kind={network.kind} />}
        <StatRow label="From" value={<AccountChip name={account.name} address={account.address} />} />
        {rows}
        <div className="my-2 h-px bg-line" />
        {estimate.isPending && <Spinner className="h-4 w-4 text-muted" />}
        {estimate.error && <Notice tone="danger">{estimate.error.message}</Notice>}
        {estimate.data && (
          <>
            <StatRow label={COST_LABEL[params.kind]} value={fmt.amount(estimate.data.cost, fmt.decimals)} />
            <StatRow label="Network fee" value={fmt.amount(estimate.data.fee, fmt.decimals)} />
            <StatRow label="Total" value={fmt.amount(estimate.data.total, fmt.decimals)} strong />
            <StatRow label="Available" value={fmt.amount(estimate.data.freeBalance)} />
          </>
        )}
      </Card>
      {estimate.data?.hostQuote && <Card>
        <StatRow label="Host referral recipient" value={<FullAddress address={estimate.data.hostQuote.recipient} />} />
        <StatRow label="Host referral allocation" value={fmt.amount(estimate.data.hostQuote.reward, 8)} />
      </Card>}
      {referralControl}
      {insufficient && <Notice tone="danger">Your balance does not cover this transaction and its fee.</Notice>}
      {(submit.error||websiteSubmit.error) && <Notice tone="danger">{(submit.error||websiteSubmit.error)?.message}</Notice>}
      {estimate.data?.economicQuote ? <Card>
        <h2 className="font-semibold">Page payout policy</h2>
        <p>{estimate.data.economicQuote.policy.ownerBps/100}% owner · {estimate.data.economicQuote.policy.supporterBps > 0 && `${estimate.data.economicQuote.policy.supporterBps/100}% supporters · `}{estimate.data.economicQuote.policy.referralBps/100}% referrals · {estimate.data.economicQuote.policy.protocolBps/100}% protocol.</p>
        <StatRow label="Retained owner allocation" value={fmt.amount(estimate.data.economicQuote.retainedOwner,8)} />
        <StatRow label={estimate.data.economicQuote.policy.model===0?'Endorsement debit at most':'Endorsement debit'} value={fmt.amount((BigInt(estimate.data.economicQuote.cost)-BigInt(estimate.data.economicQuote.retainedOwner)).toString(),8)} />
        {params.kind === 'like' && params.personalShareToken && <>
          <StatRow label="Personal referral recipient" value={<FullAddress address={estimate.data.economicQuote.recipient} />} />
          <StatRow label="Referral allocation" value={fmt.amount(estimate.data.economicQuote.referralAmount, 8)} />
        </>}
        {estimate.data.economicQuote.policy.model !== 2 && <StatRow label="Supporter budget" value={fmt.amount(estimate.data.economicQuote.supporterBudget,8)} />}
        <StatRow label="Protocol credit" value={fmt.amount(estimate.data.economicQuote.protocolAmount,8)} />
        <p className="text-xs">{params.kind === 'like' && params.personalShareToken ? 'The personal referral goes to the wallet shown above.' : estimate.data.economicQuote.referralToTarget ? 'Unused referrals fund the target owner; unclaimed rewards are held in page escrow.' : 'Legacy referral routing applies.'} Self-owner allocations are retained.{estimate.data.economicQuote.policy.model !== 2 && ' Empty supporter intervals fund the likes pot.'}</p>
      </Card>:extra}
    </Screen>
  );
}

// ---- Like ------------------------------------------------------------------

function useAddressCheck() {
  const { data: connection } = useConnection();
  return (value: string): string | undefined => {
    try {
      decodeAddress(value);
    } catch {
      return 'Not a valid address';
    }
    const [ok] = checkAddress(value, connection?.ss58Prefix ?? 42);
    return ok ? undefined : 'This address is for a different network';
  };
}

function LikeReview({
  account,
  params,
  onBack,
  onSubmitted,
  reason,
  source,
}: {
  account: AccountMeta;
  reason?: string;
  source?: string;
  onSubmitted?: () => Promise<void>;
  params: Extract<TxParams, { kind: 'like' }>;
  onBack: () => void;
}) {
  const { info, terms } = useLikeCheck(params.url, account);
  const [withoutReferral, setWithoutReferral] = useState(false);
  const forget=useRequest('referral.forget');
  const referralQueries=useQueryClient();
  const [forgotten,setForgotten]=useState(false);
  const payment = withoutReferral ? { ...params, personalShareToken: undefined } : params;
  return (
    <Review
      account={account}
      params={payment}
      referralControl={params.personalShareToken && (
        <Card>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={withoutReferral} onChange={(event) => setWithoutReferral(event.target.checked)} />
            Pay without personal referral
          </label>
          <Button variant="ghost" disabled={forgotten||forget.isPending} onClick={()=>{
            void forget.mutateAsync({token:params.personalShareToken!}).then(()=>{setForgotten(true);setWithoutReferral(true);referralQueries.setQueriesData({queryKey:['page-referral']},{token:null});void referralQueries.invalidateQueries({queryKey:['page-referral']});}).catch(()=>{});
          }}>{forgotten?'Saved referral forgotten':'Forget this page’s saved referral'}</Button>
          {forget.error&&<Notice tone="danger">{forget.error.message}</Notice>}
        </Card>
      )}
      title="Review like"
      onBack={onBack}
      onSubmitted={onSubmitted}
      rows={
        <>
          <StatRow label="Page" value={<span className="break-all text-xs">{params.url}</span>} />
          <StatRow label="Likes" value={params.count} />
          {source && <StatRow label="Requested by" value={<span className="break-all text-xs">{source}</span>} />}
          {reason && <p className="py-2 text-xs text-muted">{reason}</p>}
          {params.hostReferral && <StatRow label="Referring page" value={<span className="break-all text-xs">{params.hostReferral.payload.sourcePage}</span>} />}
          {params.referrerUrl && <StatRow label="Referred by" value={<span className="break-all text-xs">{params.referrerUrl}</span>} />}
        </>
      }
      extra={
        terms ? (
          <Card className="flex flex-col gap-3">
            <WhereItGoes account={account} info={info} terms={terms} count={params.count} referrerUrl={params.referrerUrl} />
            <PaysBack terms={terms} count={params.count} className="border-t border-line pt-3" />
          </Card>
        ) : null
      }
    />
  );
}

export function Like({ search }: { search: { url?: string; count?: number; ref?: string; review?: boolean; personal?: string; genesisHash?: string; reason?: string; source?: string; reviewId?: string; host?: Extract<TxParams, { kind: "like" }>["hostReferral"] } }) {
  const account = useSelectedAccount();
  const tab = useActiveTabUrl();
  const { likeDraft, setLikeDraft, workspace, updateWorkspace } = useUi();
  const [reviewing, setReviewing] = useState<Extract<TxParams, { kind: 'like' }> | null>(
    search.review && search.url && search.count
      ? { kind: 'like', url: search.url, count: search.count, referrerUrl: undefined, personalShareToken: search.personal, hostReferral: search.host, expectedGenesisHash: search.genesisHash }
      : null,
  );
  const schema = z.object({
    url: z.string().refine((v) => !!normalizeUrl(v), 'Enter an http(s) address'),
    count: z.coerce.number().int('Whole likes only').min(1, 'At least 1').max(MAX_LIKES_PER_TX, `At most ${MAX_LIKES_PER_TX} per like`),
    referrerUrl: z
      .string()
      .trim()
      .refine((v) => !v || !!normalizeUrl(v), 'Enter an http(s) address'),
  });
  const startUrl = search.url ?? workspace?.likeUrl ?? tab.url ?? '';
  // The tab's referrer only describes the tab's own page.
  const startRef = '';
  // Referral credit is requested by registered hosts through signed dapp payments.
  const form = useForm<z.input<typeof schema>, unknown, z.output<typeof schema>>({
    resolver: zodResolver(schema),
    values: { url: startUrl, count: search.count ?? workspace?.likeCount ?? likeDraft.count, referrerUrl: startRef },
    resetOptions: { keepDirtyValues: true },
  });
  useEffect(() => {
    if (search.url) updateWorkspace({ likeUrl: search.url.slice(0, 2048), likeCount: search.count });
  }, [search.url, search.count, updateWorkspace]);
  useEffect(() => {
    const subscription = form.watch((draft, { name }) => {
      if (name === 'url') updateWorkspace({ likeUrl: draft.url?.slice(0, 2048) });
      if (name === 'count') {
        const count = Number(draft.count);
        updateWorkspace({ likeCount: Number.isInteger(count) && count >= 1 && count <= MAX_LIKES_PER_TX ? count : undefined });
      }
    });
    return () => subscription.unsubscribe();
  }, [form, updateWorkspace]);
  const url = normalizeUrl(form.watch('url') ?? '');
  const referral=usePageReferral(tab,url);
  const check = useLikeCheck(url, account);

  if (!account) return null;
  if (reviewing) {
    const dismiss = async () => {
      if (!search.reviewId) return;
      const [active] = await browser.tabs.query({ active: true, currentWindow: true });
      if (active?.id === undefined) return;
      const key = sharedLikeReviewKey(active.id);
      const saved = await getSession(key);
      if (saved && new URLSearchParams(saved.search).get('reviewId') === search.reviewId) await removeSession([key]);
    };
    return <LikeReview source={search.source} reason={search.reason} account={account} params={reviewing}
      onSubmitted={dismiss} onBack={() => { void dismiss().catch(() => {}); setReviewing(null); }} />;
  }

  const count = Number(form.watch('count'));
  const countError = form.formState.errors.count?.message ?? (form.formState.isSubmitted ? check.countError(count) : undefined);
  return (
    <Screen title="Like a page">
      <form
        className="flex flex-1 flex-col gap-4"
        onSubmit={form.handleSubmit((v) => {
          if (check.alreadyLiked || check.countError(v.count)) return;
          setLikeDraft({ count: v.count, referrerUrl: v.referrerUrl });
          setReviewing({
            kind: 'like',
            url: normalizeUrl(v.url)!,
            count: v.count,
            referrerUrl: v.referrerUrl ? normalizeUrl(v.referrerUrl)! : undefined,
            personalShareToken: shareTokenFromUrl(v.url)
              ?? (normalizeUrl(v.url) === search.url ? search.personal : undefined)
              ?? (normalizeUrl(v.url) === tab.url ? referral.token : undefined),
          });
        })}
      >
        <Field
          label="Page address"
          htmlFor="url"
          error={form.formState.errors.url?.message ?? (check.alreadyLiked ? 'You already liked this page. Each account can like a page once.' : undefined)}
          hint={startUrl && startUrl === tab.url ? 'Prefilled from the current tab.' : undefined}
        >
          <Input id="url" placeholder="https://…" aria-invalid={check.alreadyLiked || undefined} {...form.register('url')} />
        </Field>
        {url && check.info && !check.alreadyLiked && (
          <p className="-mt-2 text-xs text-muted">
            {likesLabel(check.info.likes)} so far · {check.info.owner ? `owner ${shortAddress(check.info.owner)}` : 'unclaimed'}
          </p>
        )}
        <details><summary className="py-2 text-sm text-brand-text">Change quantity · {count} like{count === 1 ? '' : 's'}</summary>
          <Field label="Number of likes" htmlFor="count" error={countError} hint={`Up to ${check.maxLikes} from this account.`}>
            <Input id="count" inputMode="numeric" {...form.register('count')} />
          </Field>
        </details>
        <div className="mt-auto">
          <Button block type="submit" disabled={check.alreadyLiked||referral.pending}>
            Review
          </Button>
        </div>
      </form>
    </Screen>
  );
}

// ---- Send ------------------------------------------------------------------

export function Send() {
  const account = useSelectedAccount();
  const fmt = useFormat();
  const checkAddr = useAddressCheck();
  const { workspace, updateWorkspace } = useUi();
  const { data: balance } = useTopic('balance', { address: account?.address ?? '' }, !!account);
  const [reviewing, setReviewing] = useState<Extract<TxParams, { kind: 'send' }> | null>(null);
  const { data: estimate } = useQuery({
    queryKey: ['estimate-max', account?.id],
    queryFn: () => client.request('tx.estimate', { accountId: account!.id, params: { kind: 'send', to: account!.address, amount: '1' } }),
    enabled: !!account,
    retry: false,
    staleTime: 30_000,
  });

  const schema = z
    .object({
      to: z.string().trim().min(1, 'Enter a recipient').superRefine((v, ctx) => {
        const err = checkAddr(v);
        if (err) ctx.addIssue({ code: 'custom', message: err });
      }),
      amount: z.string().refine((v) => {
        const p = parseUnits(v, fmt.decimals);
        return p !== null && p > 0n;
      }, 'Enter an amount greater than zero'),
    })
    .refine((v) => !balance || (parseUnits(v.amount, fmt.decimals) ?? 0n) <= BigInt(balance.free), {
      path: ['amount'],
      message: 'More than your available balance',
    });
  const form = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema), defaultValues: workspace?.send ?? { to: '', amount: '' }, mode: 'onTouched' });
  useEffect(() => {
    const subscription = form.watch((draft) => {
      updateWorkspace({ send: { to: draft.to?.slice(0, 256) ?? '', amount: draft.amount?.slice(0, 128) ?? '' } });
    });
    return () => subscription.unsubscribe();
  }, [form, updateWorkspace]);
  const to = form.watch('to');
  let isSelf = false;
  try {
    isSelf = !!account && !!to && u8aEq(decodeAddress(to), decodeAddress(account.address));
  } catch {
    // invalid addresses are reported by the schema
  }

  if (!account) return null;
  if (reviewing) {
    return (
      <Review
        account={account}
        params={reviewing}
        title="Review transfer"
        onBack={() => setReviewing(null)}
        rows={
          <div className="flex flex-col gap-1 py-1">
            <span className="text-sm text-muted">To</span>
            <FullAddress address={reviewing.to} />
          </div>
        }
      />
    );
  }

  return (
    <Screen title="Send WIKA">
      <form
        className="flex flex-1 flex-col gap-4"
        onSubmit={form.handleSubmit((v) => {
          setReviewing({ kind: 'send', to: v.to.trim(), amount: parseUnits(v.amount, fmt.decimals)!.toString() });
        })}
      >
        <Field label="Recipient" htmlFor="to" error={form.formState.errors.to?.message}>
          <Input id="to" placeholder="Address" autoComplete="off" spellCheck={false} {...form.register('to')} />
        </Field>
        {isSelf && <Notice tone="warn">This is your own address.</Notice>}
        <Field
          label={`Amount (${fmt.symbol})`}
          htmlFor="amount"
          error={form.formState.errors.amount?.message}
          hint={balance ? `Available: ${fmt.amount(balance.free)}` : undefined}
        >
          <div className="relative">
            <Input id="amount" inputMode="decimal" placeholder="0.0" autoComplete="off" className="pr-16" {...form.register('amount')} />
            {balance && estimate && (
              <button
                type="button"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-lg px-2 py-1 text-xs font-semibold text-brand-text hover:bg-brand/10 focus-visible:outline-2 focus-visible:outline-brand-text"
                onClick={() => {
                  // Keep-alive transfers must leave the fee (doubled for headroom) behind.
                  const max = BigInt(balance.free) - 2n * BigInt(estimate.fee);
                  if (max > 0n) form.setValue('amount', formatUnits(max, fmt.decimals, fmt.decimals).replace(/,/g, ''), { shouldValidate: true });
                }}
              >
                Max
              </button>
            )}
          </div>
        </Field>
        <div className="mt-auto">
          <Button block type="submit">
            Review
          </Button>
        </div>
      </form>
    </Screen>
  );
}

// ---- Status and activity ---------------------------------------------------

const STEPS: { status: ActivityEntry['status'][]; label: string }[] = [
  { status: ['pending', 'sending'], label: 'Sending' },
  { status: ['inBlock'], label: 'In block' },
  { status: ['finalized'], label: 'Finalized' },
];

const COMMENT_ACTIVITY_LABELS = {
  publish: 'Published comment',
  reply: 'Published reply',
  edit: 'Edited comment',
  delete: 'Deleted comment',
};

function successText(entry: ActivityEntry, amount: (v: string) => string): string {
  switch (entry.params.kind) {
    case 'generic': return `Website transaction · ${entry.params.call}`;
    case 'billing': return entry.params.action==='authorize'?'Approved automatic renewal':entry.params.action==='cancel'?'Turned off automatic renewal':`Subscription renewal${entry.params.amount?' · '+amount(entry.params.amount):''}`;
    case 'purchase': return `Purchased ${entry.params.title}`;
    case 'like':
      return `You liked ${displayUrl(entry.params.url)} ${entry.params.count === 1 ? 'once' : `${entry.params.count} times`}.`;
    case 'send':
      return `Sent ${amount(entry.params.amount)} to ${shortAddress(entry.params.to)}.`;
    case 'claim':
      return 'Ownership check requested.';
    case 'pageTags':
      return `Updated tags for ${displayUrl(entry.params.url)}`;
    case 'comment':
      return COMMENT_ACTIVITY_LABELS[entry.params.action] + '.';
  }
}

/** Chain errors the user can act on, in their words; the raw code stays visible for support. */
function failureText(entry: ActivityEntry): string {
  const error = entry.error ?? '';
  if (error.includes('likes.AlreadyInQueue')) return 'This account has already liked this page. Each account can like a page once.';
  if (error.includes('NotEnoughBalance') || error.includes('InsufficientBalance') || error.includes('FundsUnavailable'))
    return 'Your balance did not cover it by the time it reached a block.';
  if (error.includes('UrlTooLong')) return 'That address is too long for the chain (254 bytes at most).';
  return 'The chain rejected the transaction.';
}

/** After a like lands: the page's new total and the account's place in its queue. */
function LikeOutcome({ entry }: { entry: ActivityEntry & { params: { kind: 'like' } } }) {
  const { data: info } = useTopic('urlInfo', { url: entry.params.url, address: entry.address });
  const { data: terms } = useTopic('likeTerms', {});
  if (!info?.mine || !terms) return null;
  return (
    <Card className="flex flex-col gap-2">
      <p className="text-sm">
        The page now has <span className="font-semibold">{likesLabel(info.likes)}</span>.
      </p>
      <StakeSummary terms={terms} mine={info.mine} />
    </Card>
  );
}

function retryRoute(entry: ActivityEntry) {
  switch (entry.params.kind) {
    case 'like':
      if (entry.params.hostReferral || entry.autoLike) return undefined;
      return { to: '/like', search: { url: entry.params.url, count: entry.params.count, ref: entry.params.referrerUrl, personal: entry.params.personalShareToken } } as const;
    case 'send':
      return { to: '/send' } as const;
    case 'claim':
      return { to: '/claim' } as const;
  }
}

export function TxStatusScreen({ id }: { id: string }) {
  const navigate = useNavigate();
  const { data: activity } = useTopic('activity', {});
  const fmt = useFormat();
  const entry = activity?.find((e) => e.id === id);
  if (!activity) return <Screen title="Transaction"><Spinner /></Screen>;
  if (!entry) return <Screen title="Transaction"><Notice tone="danger">Transaction not found.</Notice></Screen>;

  const stepIndex = STEPS.findIndex((s) => s.status.includes(entry.status));
  const explorer = entry.blockHash ? explorerBlockUrl(entry.endpoint, entry.blockHash) : null;
  const settled = entry.status === 'finalized' || entry.status === 'failed';
  const retry = retryRoute(entry);
  return (
    <Screen
      title="Transaction"
      footer={
        <div className="flex gap-2">
          {entry.status === 'failed' && retry && (
            <Button variant="secondary" onClick={() => void navigate(retry)}>
              Try again
            </Button>
          )}
          <Button block variant="secondary" onClick={() => void navigate({ to: '/home' })}>
            Done
          </Button>
        </div>
      }
    >
      <ol className="flex flex-col gap-2" aria-label="Progress">
        {STEPS.map((step, i) => {
          const done = entry.status === 'finalized' || (stepIndex >= 0 && i < stepIndex);
          const current = i === stepIndex && entry.status !== 'finalized';
          return (
            <li key={step.label} className="flex items-center gap-3 text-sm">
              <span
                className={cn(
                  'flex h-6 w-6 items-center justify-center rounded-full border text-xs',
                  done ? 'border-ok bg-ok/15 text-ok' : current ? 'border-brand' : 'border-line text-muted',
                )}
              >
                {done ? <Icon name="check" className="h-3.5 w-3.5" /> : current ? <Spinner className="h-3 w-3 text-brand-text" /> : i + 1}
              </span>
              <span className={cn(!done && !current && 'text-muted')}>{step.label}</span>
            </li>
          );
        })}
      </ol>
      <ActionStatus state={entry.status === 'failed' || entry.status === 'finalized' || entry.status === 'unknown' ? entry.status : 'pending'}/>
      {entry.status === 'finalized' && <Notice tone="ok">{successText(entry, (v) => fmt.amount(v))}</Notice>}
      {entry.params.kind==='generic'&&<Card><StatRow label="Website" value={<span className="break-all">{entry.params.origin}</span>}/><StatRow label="Call" value={entry.params.call}/><StatRow label="Nonce" value={entry.params.nonce}/><details><summary className="text-xs text-muted">Signed call bytes</summary><p className="break-all text-xs">{entry.params.method}</p></details></Card>}
      {entry.params.kind==='billing'&&<Card><p className="text-sm">{entry.params.action==='authorize'?'Approved fixed-price automatic payments.':entry.params.action==='cancel'?'Future payments are off after confirmation. Paid access is preserved.':'Automatic subscription payment.'}</p>{entry.params.merchant&&<p className="break-all text-xs">Merchant: {entry.params.merchant}</p>}{entry.params.mandateId&&<p className="break-all text-xs">Permission: {entry.params.mandateId}</p>}{entry.params.amount&&<p>{fmt.amount(entry.params.amount)}</p>}{entry.params.accessUntil&&<p>Paid access through {new Date(entry.params.accessUntil*1000).toLocaleString()}</p>}</Card>}
      {entry.params.kind === 'purchase'  && <Card>
        <StatRow label="Purchase" value={entry.params.title} />
        <StatRow label="Merchant" value={<span className="break-all font-mono text-xs">{entry.params.merchant}</span>} />
        <StatRow label="Price" value={fmt.amount(entry.params.amount, 8)} />
        {entry.fee && <StatRow label="Estimated network fee" value={fmt.amount(entry.fee, 8)} />}
        <StatRow label="Order" value={<span className="break-all font-mono text-xs">{entry.params.orderRef}</span>} />
        <a className="mt-2 block py-2 text-sm text-brand-text underline" href={entry.params.origin} target="_blank" rel="noopener noreferrer">Return to merchant to view or recover access</a>
      </Card>}
      {entry.params.kind === 'comment' && <Card>
        <StatRow label="Action" value={activityTitle(entry, (v) => fmt.amount(v))} />
        {entry.params.page && <StatRow label="Page" value={<span className="break-all">{entry.params.page}</span>} />}
        {entry.params.commentId && <StatRow label="Comment ID" value={entry.params.commentId} />}
        {entry.params.page && import.meta.env.WXT_DISCOVERY_URL && <a className="mt-2 block py-2 text-sm text-brand-text underline" href={new URL('/?' + new URLSearchParams({ page: entry.params.page, ...(entry.params.commentId ? { comment: entry.params.commentId } : {}) }) + '#discussion', import.meta.env.WXT_DISCOVERY_URL).href} target="_blank" rel="noreferrer">Open discussion ↗</a>}
        {entry.fee && <StatRow label="Estimated network fee" value={fmt.amount(entry.fee, 8)} />}
      </Card>}
      {entry.autoLike && <Card>
        <StatRow label="Approval" value={<Link to="/settings">Automatic likes</Link>} />
        <StatRow label="Requested by" value={<span className="break-all text-xs">{entry.autoLike.source}</span>} />
        <StatRow label="Like price" value={fmt.amount(entry.autoLike.cost, 8)} />
        {entry.fee && <StatRow label="Network fee" value={fmt.amount(entry.fee, 8)} />}
        {entry.autoLike.recipient && <StatRow label="Host referral recipient" value={<FullAddress address={entry.autoLike.recipient} />} />}
        {entry.autoLike.reward && <StatRow label="Host referral allocation" value={fmt.amount(entry.autoLike.reward, 8)} />}
      </Card>}
      {entry.params.kind === 'like' && entry.status === 'finalized' && (
        <LikeOutcome entry={entry as ActivityEntry & { params: { kind: 'like' } }} />
      )}
      {entry.status === 'failed' && (
        <Notice tone="danger">
          {failureText(entry)}
          {entry.error && <span className="mt-1 block font-mono text-[11px] opacity-80">{entry.error}</span>}
        </Notice>
      )}
      {entry.status === 'unknown' && <Notice tone="warn">{entry.error}</Notice>}
      {entry.params.kind === 'claim' && entry.status === 'finalized' && (
        <Notice tone="info">
          Verifiers will now fetch the page and look for your ownership mark. The result appears on the Claim screen
          for this page after about ten blocks (about a minute), and you'll get a notification.
        </Notice>
      )}
      {!settled && (
        <p className="text-xs text-muted">You can close the popup. The wallet keeps tracking the transaction in Activity.</p>
      )}
      {explorer && (
        <a
          href={explorer}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 self-start text-sm font-semibold text-brand-text hover:underline"
        >
          View in explorer
          <Icon name="external" className="h-3.5 w-3.5" />
        </a>
      )}
    </Screen>
  );
}

function activityTitle(entry: ActivityEntry, amount: (v: string) => string): string {
  switch (entry.params.kind) {
    case 'generic': return `Website transaction · ${entry.params.call}`;
    case 'billing': return entry.params.action==='authorize'?'Approved automatic renewal':entry.params.action==='cancel'?'Turned off automatic renewal':`Subscription renewal${entry.params.amount?' · '+amount(entry.params.amount):''}`;
    case 'purchase': return `Purchased ${entry.params.title}`;
    case 'like':
      return `Liked ${displayUrl(entry.params.url)} ×${entry.params.count}`;
    case 'send':
      return `Sent ${amount(entry.params.amount)}`;
    case 'claim':
      return `Claim ${displayUrl(entry.params.url)}`;
    case 'pageTags':
      return `Updated tags for ${displayUrl(entry.params.url)}`;
    case 'comment':
      return COMMENT_ACTIVITY_LABELS[entry.params.action];
  }
}

const TIME = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function ActivityList({ entries }: { entries: ActivityEntry[] }) {
  const fmt = useFormat();
  return (
      <ul className="flex flex-col divide-y divide-line">
        {entries.map((entry) => (
          <li key={entry.id}>
            <Link
              to="/tx/$id"
              params={{ id: entry.id }}
              className="-mx-2 flex items-center justify-between gap-3 rounded-lg px-2 py-2.5 hover:bg-surface focus-visible:outline-2 focus-visible:outline-brand-text"
            >
              <div className="min-w-0">
                <p className="truncate text-sm">{activityTitle(entry, (v) => fmt.amount(v))}</p>
                <p className="text-xs text-muted">{TIME.format(entry.createdAt)}</p>
              </div>
              <span
                className={cn(
                  'shrink-0 rounded-full px-2 py-0.5 text-xs',
                  entry.status === 'finalized' && 'bg-ok/10 text-ok',
                  entry.status === 'failed' && 'bg-danger/10 text-danger',
                  !['finalized', 'failed'].includes(entry.status) && 'bg-warn/10 text-warn',
                )}
              >
                <ActionStatus state={entry.status === 'failed' || entry.status === 'finalized' || entry.status === 'unknown' ? entry.status : 'pending'}/>
              </span>
            </Link>
          </li>
        ))}
      </ul>
  );
}

export function Activity() {
  const { data: activity } = useTopic('activity', {});
  const { data: connection } = useConnection();
  const account = useSelectedAccount();
  const { data: network } = useQuery({
    queryKey: ['claims-network', connection?.networkId, connection?.endpoint],
    queryFn: async () => JSON.parse(await client.request('claims.network', {})) as { genesisHash: string },
    enabled: !!account && !!connection?.networkId,
    retry: false,
  });
  const { rows: claims, error } = useClaimTransactions(account?.id, network?.genesisHash);
  const scoped=activity?.filter(entry=>entry.accountId===account?.id&&entry.networkId===connection?.networkId);
  const pending = scoped?.filter(entry => ['pending', 'sending', 'inBlock','unknown'].includes(entry.status)) ?? [];
  const history = scoped?.filter(entry => !['pending', 'sending', 'inBlock','unknown'].includes(entry.status)) ?? [];
  const claimHashes=new Set(claims?.map(row=>row.txHash));
  const local:LocalHistoryRow[]=[...history.filter(entry=>!entry.txHash||!claimHashes.has(entry.txHash)).map(entry=>({id:entry.id,time:entry.createdAt,txHash:entry.txHash,receiptId:entry.id,origin:'origin' in entry.params?entry.params.origin:undefined,category:(entry.params.kind==='send'||entry.params.kind==='purchase'?'money-out':entry.params.kind==='billing'||entry.params.kind==='claim'?'permissions':entry.params.kind==='generic'?'all':'publishing') as LocalHistoryRow['category'],node:<ActivityList entries={[entry]}/>})),...(claims??[]).map(entry=>({id:entry.id,time:entry.createdAt,txHash:entry.txHash,category:'permissions' as const,pending:entry.status==='pending'||entry.status==='unknown',node:<ClaimTransaction entry={entry} link/>}))];
  return (
    <Screen title="Activity">
      {!activity && <Spinner />}
      <section aria-labelledby="pending-transactions">
        <h2 id="pending-transactions" className="text-sm font-semibold">Pending transactions</h2>
        {pending.length ? <ActivityList entries={pending} /> :
          activity && <p className="text-sm text-muted">No transactions pending.</p>}
      </section>
      {error&&<p role="alert">{error.message}</p>}
      {account&&<Suspense fallback={<Spinner/>}><History key={account.id+connection?.networkId+connection?.endpoint} scope={account.id+connection?.networkId+connection?.endpoint} local={local}/></Suspense>}
    </Screen>
  );
}
