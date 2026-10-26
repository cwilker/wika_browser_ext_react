import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { checkAddress, decodeAddress } from '@polkadot/util-crypto';
import { u8aEq } from '@polkadot/util';
import { useState, type ReactNode } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { explorerBlockUrl } from '@/shared/networks';
import { parseUnits, shortAddress } from '@/shared/units';
import { normalizeUrl } from '@/shared/url';
import { MAX_LIKES_PER_TX, OWNERSHIP_MARK_PREFIX, type AccountMeta, type ActivityEntry, type TxParams } from '@/shared/types';
import { client } from '@/ui/client';
import { Button, Card, CopyButton, Field, Input, Notice, Spinner, StatRow } from '@/ui/components';
import { cn } from '@/ui/cn';
import { useConnection, useRequest, useSelectedAccount, useTopic } from '@/ui/hooks';
import { useFormat } from '../format';
import { Screen } from '../layout';
import { useUi } from '../store';
import { useActiveTabUrl } from '../tab';

// ---- Review ----------------------------------------------------------------

/** form → review (amounts, fee, total) → sign → status, shared by every action. */
function Review({
  account,
  params,
  title,
  rows,
  onBack,
}: {
  account: AccountMeta;
  params: TxParams;
  title: string;
  rows: ReactNode;
  onBack: () => void;
}) {
  const navigate = useNavigate();
  const fmt = useFormat();
  const submit = useRequest('tx.submit');
  const estimate = useQuery({
    queryKey: ['estimate', account.id, params],
    queryFn: () => client.request('tx.estimate', { accountId: account.id, params }),
    retry: false,
    staleTime: 10_000,
  });
  const insufficient = estimate.data && BigInt(estimate.data.total) > BigInt(estimate.data.freeBalance);

  return (
    <Screen title={title} back={false}>
      <Card className="flex flex-col">
        {rows}
        <div className="my-2 h-px bg-line" />
        {estimate.isPending && <Spinner className="h-4 w-4 text-muted" />}
        {estimate.error && <Notice tone="danger">{estimate.error.message}</Notice>}
        {estimate.data && (
          <>
            <StatRow label={params.kind === 'send' ? 'Amount' : 'Cost'} value={fmt.amount(estimate.data.cost, 6)} />
            <StatRow label="Network fee" value={fmt.amount(estimate.data.fee, 6)} />
            <StatRow label="Total" value={fmt.amount(estimate.data.total, 6)} strong />
            <StatRow label="Available" value={fmt.amount(estimate.data.freeBalance)} />
          </>
        )}
      </Card>
      <StatRow label="From" value={account.name} />
      {insufficient && <Notice tone="danger">Your balance does not cover this transaction and its fee.</Notice>}
      {submit.error && <Notice tone="danger">{submit.error.message}</Notice>}
      <div className="mt-auto flex gap-2">
        <Button variant="secondary" onClick={onBack}>
          Back
        </Button>
        <Button
          block
          busy={submit.isPending}
          disabled={!estimate.data || !!insufficient}
          onClick={async () => {
            const entry = await submit.mutateAsync({ accountId: account.id, params });
            await navigate({ to: '/tx/$id', params: { id: entry.id }, replace: true });
          }}
        >
          Confirm and sign
        </Button>
      </div>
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

export function Like({ search }: { search: { url?: string; count?: number; review?: boolean } }) {
  const account = useSelectedAccount();
  const tab = useActiveTabUrl();
  const { likeDraft, setLikeDraft } = useUi();
  const [reviewing, setReviewing] = useState<TxParams | null>(
    search.review && search.url && search.count ? { kind: 'like', url: search.url, count: search.count } : null,
  );
  const schema = z.object({
    url: z.string().refine((v) => !!normalizeUrl(v), 'Enter an http(s) address'),
    count: z.coerce.number().int('Whole likes only').min(1, 'At least 1').max(MAX_LIKES_PER_TX, `At most ${MAX_LIKES_PER_TX} per like`),
    referrerUrl: z
      .string()
      .trim()
      .refine((v) => !v || !!normalizeUrl(v), 'Enter an http(s) address'),
  });
  const form = useForm<z.input<typeof schema>, unknown, z.output<typeof schema>>({
    resolver: zodResolver(schema),
    values: { url: search.url ?? tab.url ?? '', count: search.count ?? likeDraft.count, referrerUrl: likeDraft.referrerUrl },
    resetOptions: { keepDirtyValues: true },
  });

  if (!account) return null;
  if (reviewing?.kind === 'like') {
    return (
      <Review
        account={account}
        params={reviewing}
        title="Review like"
        onBack={() => setReviewing(null)}
        rows={
          <>
            <StatRow label="Page" value={<span className="break-all text-xs">{reviewing.url}</span>} />
            <StatRow label="Likes" value={reviewing.count} />
            {reviewing.referrerUrl && <StatRow label="Referred by" value={<span className="break-all text-xs">{reviewing.referrerUrl}</span>} />}
          </>
        }
      />
    );
  }

  return (
    <Screen title="Like a page">
      <form
        className="flex flex-1 flex-col gap-4"
        onSubmit={form.handleSubmit((v) => {
          setLikeDraft({ count: v.count, referrerUrl: v.referrerUrl });
          setReviewing({
            kind: 'like',
            url: normalizeUrl(v.url)!,
            count: v.count,
            referrerUrl: v.referrerUrl ? normalizeUrl(v.referrerUrl)! : undefined,
          });
        })}
      >
        <Field label="Page address" htmlFor="url" error={form.formState.errors.url?.message} hint="Prefilled from the current tab.">
          <Input id="url" {...form.register('url')} />
        </Field>
        <Field label="Number of likes" htmlFor="count" error={form.formState.errors.count?.message}>
          <Input id="count" type="number" min={1} inputMode="numeric" {...form.register('count')} />
        </Field>
        <Field
          label="Referred by (optional)"
          htmlFor="referrer"
          error={form.formState.errors.referrerUrl?.message}
          hint="The page that sent you here. Its owner earns a share of your like."
        >
          <Input id="referrer" placeholder="https://…" {...form.register('referrerUrl')} />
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

// ---- Send ------------------------------------------------------------------

export function Send() {
  const account = useSelectedAccount();
  const fmt = useFormat();
  const checkAddr = useAddressCheck();
  const { sendDraft, setSendDraft } = useUi();
  const { data: balance } = useTopic('balance', { address: account?.address ?? '' }, !!account);
  const [reviewing, setReviewing] = useState<Extract<TxParams, { kind: 'send' }> | null>(null);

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
  const form = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema), defaultValues: sendDraft, mode: 'onTouched' });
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
        rows={<StatRow label="To" value={<span className="font-mono text-xs">{shortAddress(reviewing.to, 8)}</span>} />}
      />
    );
  }

  return (
    <Screen title="Send WIKA">
      <form
        className="flex flex-1 flex-col gap-4"
        onSubmit={form.handleSubmit((v) => {
          setSendDraft(v);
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
          <Input id="amount" inputMode="decimal" placeholder="0.0" autoComplete="off" {...form.register('amount')} />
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

// ---- Claim -----------------------------------------------------------------

/** The text verifiers look for: the prefix followed by the hex public key, within 128 characters. */
function OwnershipMark({ account }: { account: AccountMeta }) {
  const mark = `${OWNERSHIP_MARK_PREFIX}${account.publicKey.slice(2)}`;
  return (
    <Card className="flex flex-col gap-2">
      <p className="text-sm font-semibold">Before you request a check</p>
      <p className="text-xs text-muted">
        Put this text anywhere in the page's HTML (a meta tag or a footer works). Verifiers fetch the page and vote yes
        only if they find it.
      </p>
      <code className="break-all rounded-lg bg-bg p-2 font-mono text-xs">{mark}</code>
      <CopyButton text={mark} label="Copy mark" className="self-start" />
    </Card>
  );
}

export function Claim() {
  const account = useSelectedAccount();
  const tab = useActiveTabUrl();
  const fmt = useFormat();
  const [input, setInput] = useState<string | null>(null);
  const url = normalizeUrl(input ?? tab.url ?? '');
  const { data: info } = useTopic('urlInfo', { url: url ?? '', address: account?.address }, !!url);
  const { data: price } = useTopic('requestPrice', {});
  const [reviewing, setReviewing] = useState<TxParams | null>(null);

  if (!account) return null;
  if (reviewing) {
    return (
      <Review
        account={account}
        params={reviewing}
        title="Review claim"
        onBack={() => setReviewing(null)}
        rows={<StatRow label="Page" value={<span className="break-all text-xs">{url}</span>} />}
      />
    );
  }

  const ownedByMe = info?.owner === account.address;
  return (
    <Screen title="Claim a page">
      <p className="text-sm text-muted">Prove you own a page to collect the likes it receives.</p>
      <Field label="Page address" htmlFor="claim-url" error={(input ?? tab.url) && !url ? 'Enter an http(s) address' : undefined}>
        <Input id="claim-url" value={input ?? tab.url ?? ''} onChange={(e) => setInput(e.target.value)} />
      </Field>
      {url && (
        <Card className="flex flex-col">
          <StatRow label="Owner" value={info ? (info.owner ? (ownedByMe ? 'You' : shortAddress(info.owner)) : 'Unclaimed') : '…'} />
          <StatRow
            label="Pending request"
            value={!info ? '…' : info.request ? `by ${shortAddress(info.request.requester)} at #${info.request.block}` : 'None'}
          />
          <StatRow
            label="Last check"
            value={
              !info
                ? '…'
                : info.result
                ? `#${info.result.block}: ${info.result.approved ? 'approved' : 'rejected'} (${info.result.votesYes}/${info.result.votes} yes)`
                : 'None'
            }
          />
          <StatRow label="Request price" value={price ? fmt.amount(price) : '…'} />
        </Card>
      )}
      {ownedByMe ? (
        <Notice tone="ok">You already own this page.</Notice>
      ) : (
        <OwnershipMark account={account} />
      )}
      <div className="mt-auto">
        <Button block disabled={!url || ownedByMe || !info} onClick={() => setReviewing({ kind: 'claim', url: url! })}>
          Review
        </Button>
      </div>
    </Screen>
  );
}

// ---- Status and activity ---------------------------------------------------

const STEPS: { status: ActivityEntry['status'][]; label: string }[] = [
  { status: ['pending', 'sending'], label: 'Sending' },
  { status: ['inBlock'], label: 'In block' },
  { status: ['finalized'], label: 'Finalized' },
];

function successText(entry: ActivityEntry, amount: (v: string) => string): string {
  switch (entry.params.kind) {
    case 'like':
      return `Thanks! ${entry.params.url} received ${entry.params.count} like${entry.params.count === 1 ? '' : 's'}.`;
    case 'send':
      return `Sent ${amount(entry.params.amount)} to ${shortAddress(entry.params.to)}.`;
    case 'claim':
      return 'Ownership check requested.';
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
  return (
    <Screen title="Transaction">
      <ol className="flex flex-col gap-2" aria-label="Progress">
        {STEPS.map((step, i) => {
          const done = entry.status === 'finalized' || (stepIndex >= 0 && i < stepIndex);
          const current = i === stepIndex && entry.status !== 'finalized';
          return (
            <li key={step.label} className="flex items-center gap-3 text-sm">
              <span
                className={cn(
                  'flex h-6 w-6 items-center justify-center rounded-full border text-xs',
                  done ? 'border-ok bg-ok text-white' : current ? 'border-brand' : 'border-line text-muted',
                )}
              >
                {done ? '✓' : current ? <Spinner className="h-3 w-3 text-brand" /> : i + 1}
              </span>
              <span className={cn(!done && !current && 'text-muted')}>{step.label}</span>
            </li>
          );
        })}
      </ol>
      {entry.status === 'finalized' && <Notice tone="ok">{successText(entry, (v) => fmt.amount(v))}</Notice>}
      {entry.status === 'failed' && <Notice tone="danger">Failed: {entry.error}</Notice>}
      {entry.status === 'unknown' && <Notice tone="warn">{entry.error}</Notice>}
      {entry.params.kind === 'claim' && entry.status === 'finalized' && (
        <Notice tone="info">
          Verifiers will now fetch the page and look for your ownership mark. The result appears on the Claim screen
          after about ten blocks.
        </Notice>
      )}
      <p className="text-xs text-muted">You can close this window; the wallet keeps tracking the transaction and notifies you when it settles.</p>
      {explorer && (
        <a href={explorer} target="_blank" rel="noreferrer" className="text-sm font-semibold text-brand-deep">
          View in explorer ↗
        </a>
      )}
      <div className="mt-auto">
        <Button block variant="secondary" onClick={() => void navigate({ to: '/home' })}>
          Done
        </Button>
      </div>
    </Screen>
  );
}

const STATUS_LABEL: Record<ActivityEntry['status'], string> = {
  pending: 'Pending',
  sending: 'Sending',
  inBlock: 'In block',
  finalized: 'Finalized',
  failed: 'Failed',
  unknown: 'Unknown',
};

function activityTitle(entry: ActivityEntry, amount: (v: string) => string): string {
  switch (entry.params.kind) {
    case 'like':
      return `Liked ${entry.params.url.replace(/^https?:\/\//, '')} ×${entry.params.count}`;
    case 'send':
      return `Sent ${amount(entry.params.amount)}`;
    case 'claim':
      return `Claim ${entry.params.url.replace(/^https?:\/\//, '')}`;
  }
}

export function Activity() {
  const { data: activity } = useTopic('activity', {});
  const fmt = useFormat();
  return (
    <Screen title="Activity">
      {!activity && <Spinner />}
      {activity?.length === 0 && <p className="text-sm text-muted">Transactions you make with this wallet appear here.</p>}
      <ul className="flex flex-col divide-y divide-line">
        {activity?.map((entry) => (
          <li key={entry.id}>
            <Link to="/tx/$id" params={{ id: entry.id }} className="flex items-center justify-between gap-3 py-2.5">
              <div className="min-w-0">
                <p className="truncate text-sm">{activityTitle(entry, (v) => fmt.amount(v))}</p>
                <p className="text-xs text-muted">{new Date(entry.createdAt).toLocaleString()}</p>
              </div>
              <span
                className={cn(
                  'shrink-0 rounded-full px-2 py-0.5 text-xs',
                  entry.status === 'finalized' && 'bg-ok/15 text-ok',
                  entry.status === 'failed' && 'bg-danger/15 text-danger',
                  !['finalized', 'failed'].includes(entry.status) && 'bg-warn/15 text-warn',
                )}
              >
                {STATUS_LABEL[entry.status]}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </Screen>
  );
}
