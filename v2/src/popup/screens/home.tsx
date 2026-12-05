import {NotificationBell} from './notification-bell';
import {SavePageButton} from './bookmarks';
import { ActionStatus } from '@/ui/ActionStatus';
import { discussionPageForTab } from '@/shared/discussion';
import {usePageReferral} from '../referral';
import * as Menu from '@radix-ui/react-dropdown-menu';
import { Link, useNavigate } from '@tanstack/react-router';
import { lazy, Suspense, useState } from 'react';
import { NETWORKS, getNetwork, CUSTOM_NETWORK_PREFIX } from '@/shared/networks';
import { displayUrl } from '@/shared/likes';
import { shortAddress } from '@/shared/units';
import type { AccountMeta, ConnectionInfo } from '@/shared/types';
import { Button, Card, CopyButton, Identicon, Input, NetworkBadge, Notice, Spinner } from '@/ui/components';
import { cn } from '@/ui/cn';
import { Icon, Logo } from '@/ui/icons';
import { useConnection, useRequest, useSelectedAccount, useStatus, useTopic } from '@/ui/hooks';
import { useFormat } from '../format';
import { useLikeCheck } from '../like';
import { useUi } from '../store';
import { useActiveTabUrl } from '../tab';

const AccountName=lazy(()=>import('../account-identity').then(m=>({default:m.AccountName})));
const AccountPicture=lazy(()=>import('../account-identity').then(m=>({default:m.AccountPicture})));

const DOT: Record<ConnectionInfo['state'], string> = {
  connected: 'bg-ok',
  connecting: 'bg-warn',
  reconnecting: 'bg-warn',
  disconnected: 'bg-danger',
};

export function NetworkPill() {
  const navigate = useNavigate();
  const { data: connection } = useConnection();
  const { data: status } = useStatus();
  const update = useRequest('prefs.update');
  const retry = useRequest('chain.retry');
  const state = connection?.state ?? 'connecting';
  const networkId = status?.prefs.networkId;
  const custom = status?.prefs.customEndpoints ?? [];
  const item = 'flex cursor-pointer items-center justify-between gap-3 rounded-lg px-3 py-2 outline-none data-[highlighted]:bg-brand/15';

  return (
    <Menu.Root>
      <Menu.Trigger
        className="flex min-w-0 flex-1 items-center gap-1.5 whitespace-nowrap rounded-full border border-line bg-surface px-2.5 py-1 text-xs font-medium hover:bg-bg focus-visible:outline-2 focus-visible:outline-brand-text"
        aria-label={`Network: ${connection?.networkName ?? ''}, ${state}`}
      >
        <span className={cn('h-2 w-2 shrink-0 rounded-full', DOT[state])} />
        <span className="max-w-24 truncate">{connection?.networkName ?? getNetwork(networkId ?? '').name}</span>
        <span className="shrink-0"><NetworkBadge kind={getNetwork(networkId ?? '').kind} /></span>
        <Icon name="chevronDown" className="h-3 w-3 text-muted" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="center" sideOffset={6} className="z-10 min-w-48 rounded-xl border border-line bg-surface p-1 text-sm text-fg shadow-lg">
          {state !== 'connected' && (
            <>
              <div className="px-3 py-2 text-xs text-muted">
                {state === 'disconnected' ? 'Network unreachable' : 'Connecting…'}
                {connection?.error ? ` · ${connection.error}` : ''}
              </div>
              <Menu.Item className={item} onSelect={() => retry.mutate({})}>
                Retry now
              </Menu.Item>
              <Menu.Separator className="my-1 h-px bg-line" />
            </>
          )}
          {[NETWORKS.map((n) => n.id), custom.map((e) => `${CUSTOM_NETWORK_PREFIX}${e}`)]
            .filter((group) => group.length > 0)
            .map((group, g) => (
              <Menu.Group key={g}>
                {g > 0 && <Menu.Separator className="my-1 h-px bg-line" />}
                {group.map((id) => {
                  const network = getNetwork(id);
                  return (
                    <Menu.Item key={id} className={item} onSelect={() => update.mutate({ networkId: id })}>
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="truncate">{network.name}</span>
                        <NetworkBadge kind={network.kind} />
                      </span>
                      {id === networkId && <Icon name="check" className="text-brand-text" aria-label="selected" />}
                    </Menu.Item>
                  );
                })}
              </Menu.Group>
            ))}
          <Menu.Separator className="my-1 h-px bg-line" />
          <Menu.Item className={cn(item, 'text-brand-text')} onSelect={() => void navigate({ to: '/settings/network' })}>
            Add or remove endpoints…
          </Menu.Item>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}

export function HomeHeader() {
  const account = useSelectedAccount();
  return (
    <header className="flex items-center justify-between gap-2 border-b border-line bg-surface px-3 py-2.5">
      <span className="flex shrink-0 items-center gap-2">
        <Logo size={26} />
        <span className="text-sm font-bold">Wika</span>
      </span>
      <NetworkPill />
      <span className="flex shrink-0 items-center gap-1">
        <NotificationBell/><Link to="/saved" aria-label="Saved pages" title="Saved pages" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-bg hover:text-brand-text focus-visible:outline-2 focus-visible:outline-brand-text">
          <Icon name="bookmark" className="h-5 w-5" />
        </Link>
        <Link to="/settings" aria-label="Settings" title="Settings" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-bg hover:text-brand-text focus-visible:outline-2 focus-visible:outline-brand-text"><Icon name="gear" className="h-5 w-5" /></Link>
        <Link
          to="/profile" search={{address:account?.publicKey}}
          aria-label="Your profile"
          className="rounded-full hover:ring-2 hover:ring-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-text"
        >
          {account ? <Suspense fallback={<Identicon address={account.address} size={28}/>}><AccountPicture account={account} size={28}/></Suspense> : <span className="block h-7 w-7" />}
        </Link>
      </span>
    </header>
  );
}

/** The account's balance, compact: the page comes first on Home. */
export function BalanceStrip({ account }: { account: AccountMeta }) {
  const { data: balance } = useTopic('balance', { address: account.address });
  const fmt = useFormat();
  return (
    <section aria-label="Balance" className="brand-gradient flex flex-col gap-1 rounded-2xl px-4 py-3 text-white">
      <div className="flex items-center gap-2 text-xs">
        <Link to="/profile" search={{address:account.publicKey}} aria-label="View wallet profile" className="min-w-0 truncate font-semibold underline-offset-2 hover:underline"><Suspense fallback={account.name}><AccountName account={account}/></Suspense></Link>
        <span className="font-mono text-white">{shortAddress(account.address)}</span>
        <CopyButton text={account.address} className="-my-1 ml-auto px-1.5 text-white hover:bg-white/15 focus-visible:outline-white" />
      </div>
      <div className="flex items-baseline justify-between gap-3">
        <p className="break-all text-xl font-bold tabular-nums" aria-live="polite">
          {balance ? fmt.amount(balance.free, 4) : <Spinner className="h-5 w-5" />}
        </p>
        {balance && BigInt(balance.reserved) > 0n && (
          <p className="shrink-0 text-xs text-white">{fmt.amount(balance.reserved)} reserved</p>
        )}
        {/* Fiat is hidden until a price source is configured, rather than faked. */}
      </div>
    </section>
  );
}

function NoPage() {
  return (
    <Card className="flex flex-col gap-2">
      <h2 className="text-base font-semibold">No page on this tab</h2>
      <p className="text-sm text-muted">Browser pages such as settings and new tabs can't be liked. Open a website to like it or join its discussion.</p>
      <Link to="/wallet" className="self-start py-2 text-sm font-semibold text-brand-text">Open Wallet</Link>
      <Link to="/like" className="self-start text-sm font-semibold text-brand-text hover:underline">
        Like a page by address
      </Link>
    </Card>
  );
}

function ThisPage({ account }: { account: AccountMeta }) {
  const navigate = useNavigate();
  const tab = useActiveTabUrl();
  const page = tab.discussionPage === undefined ? discussionPageForTab(tab.raw, import.meta.env.WXT_DISCOVERY_URL) : tab.discussionPage;
  const fmt = useFormat();
  const referral=usePageReferral(tab,page);
  const { setLikeDraft } = useUi();
  const { info, error, terms } = useLikeCheck(page, account);
  const { data: activity } = useTopic('activity', {});
  const { data: connection } = useConnection();
  const share = useRequest('share.create');
  const [link, setLink] = useState<{ page: string; address: string; url: string }>();
  const [copiedLink, setCopiedLink] = useState<string>();
  const shareLink = link?.page === page && link.address === account.address ? link.url : null;
  const pending = activity?.find(entry => entry.accountId === account.id && entry.networkId === connection?.networkId && entry.params.kind === 'like' && entry.params.url === page && ['sending','pending','inBlock','unknown'].includes(entry.status));
  const liked = !!pending || info?.mine || activity?.some(entry => entry.accountId === account.id && entry.networkId === connection?.networkId && entry.params.kind === 'like' && entry.params.url === page && entry.status === 'finalized');
  if (tab.loading) return <p role="status">Reading this tab…</p>;
  if (!page) return <NoPage />;
  const isOwner = info?.owner === account.address;
  const [host] = displayUrl(page).split('/');
  return <section className="flex flex-col gap-3" aria-labelledby="current-page-heading">
    <div>
      <p className="mb-1 text-xs font-semibold text-muted">THIS PAGE</p>
      <h1 id="current-page-heading" className="break-words text-xl font-semibold leading-snug">{tab.url === page && tab.title?.trim() || displayUrl(page)}</h1>
      <details className="mt-1 text-xs text-muted"><summary className="py-2">{host} · Inspect address</summary><p className="break-all py-2">{page}</p></details>
    </div>
    <div className="grid grid-cols-2 gap-2">
      {liked ? <span role="status" className="liked-state flex min-h-11 items-center justify-center gap-2 rounded-xl px-3 text-sm font-semibold">✓ Liked {pending ? <ActionStatus state={pending.status === 'unknown' ? 'unknown' : 'pending'}/> : <ActionStatus state="finalized"/>}</span> :
        <Button disabled={!terms || !!pending || referral.pending} onClick={() => {
          setLikeDraft({ count: 1, referrerUrl: '' });
          void navigate({ to: '/like', search: { url: page, count: 1, review: true, personal: referral.token } });
        }}>{referral.pending ? 'Checking referral…' : terms ? `Like · ${fmt.amount(terms.price, fmt.decimals)}` : 'Loading price…'}</Button>}
      <Link to="/comments" className="flex min-h-11 items-center justify-center rounded-xl border border-line bg-surface px-3 text-sm font-semibold text-brand-text">Comments</Link>
    </div>
    <SavePageButton item={{url:page,title:tab.title??''}}/>
    {!liked && <p className="text-xs text-muted">Network fee extra · review the total before approval.</p>}
    {pending && <Link to="/tx/$id" params={{ id: pending.id }} className="text-sm text-brand-text underline">View in Activity</Link>}
    {activity?.find(e => e.accountId === account.id && e.networkId === connection?.networkId && e.params.kind === 'like' && e.params.url === page)?.status === 'failed' && <Notice tone="danger"><ActionStatus state="failed"/> Like failed. Your like was rolled back; check Activity.</Notice>}
    {error && <Notice tone="warn">{error.message}</Notice>}
    <div className="flex items-center justify-between border-b border-line pb-3">
      <p className="text-xs text-muted">{info ? BigInt(info.likes).toLocaleString() : '–'} community likes</p>
      <Button variant="ghost" disabled={share.isPending} onClick={() => {
        void share.mutateAsync({ accountId: account.id, url: tab.url === page ? tab.raw ?? page : page }).then(url => setLink({ page, address: account.address, url })).catch(() => {});
      }}>Share</Button>
    </div>
    {share.error && <p role="alert" className="text-sm">{share.error.message}</p>}
    {shareLink && <div className="flex flex-col gap-2">
      <label className="text-xs text-muted">Your referral link<Input readOnly value={shareLink} onFocus={event => event.target.select()} /></label>
      <Button variant="secondary" onClick={() => void navigator.clipboard.writeText(shareLink).then(() => setCopiedLink(shareLink)).catch(() => {})}>{copiedLink === shareLink ? 'Link copied' : 'Copy link'}</Button>
      {copiedLink === shareLink && <p role="status" className="text-xs">Referral link copied.</p>}
    </div>}
    {info && <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <span className="text-muted">{isOwner ? 'Owned by you' : info.owner ? 'Claimed page' : 'Unclaimed'}</span>
      {(!info.owner || isOwner) && <Link to="/claim" search={{ url: page }} className="py-2 font-semibold text-brand-text">{isOwner ? 'Manage claim & tags' : 'Claim this page'}</Link>}
    </div>}
    <Link to="/like" search={{ url: '' }} className="py-2 text-sm text-brand-text">Like a page by address</Link>
  </section>;
}

export function Wallet() {
  const account = useSelectedAccount();
  if (!account) return null;
  return <div className="flex h-full flex-col"><HomeHeader /><main className="flex flex-1 flex-col gap-4 overflow-y-auto p-3">
    <h1 className="text-xl font-semibold">Wallet</h1><BalanceStrip account={account} />
    <Link to="/send" className="brand-gradient rounded-xl px-4 py-3 text-center text-sm font-semibold text-white">Send WIKA</Link>
    <div className="flex flex-col divide-y divide-line">
      <Link to="/earnings" className="py-4 text-sm font-semibold">Earnings and withdrawals →</Link>
      <Link to="/claim" className="py-4 text-sm font-semibold">Page claims and pending claims →</Link>
      <Link to="/like" search={{ url: '' }} className="py-4 text-sm font-semibold">Like a page by address →</Link>
      <Link to="/settings" className="py-4 text-sm font-semibold">Settings and lock →</Link>
    </div>
  </main></div>;
}

export function Home() {
  const account = useSelectedAccount();
  const { data: status } = useStatus();
  const upgradeDismissed = useUi((s) => s.upgradeDismissed);
  if (!account) return null;
  return (
    <div className="flex h-full flex-col">
      <HomeHeader />
      <main className="flex flex-1 flex-col gap-3 overflow-y-auto p-3">
        {!!status?.legacyCount && upgradeDismissed && (
          <Notice tone="info">
            {status.legacyCount} account{status.legacyCount === 1 ? '' : 's'} from the previous version still need upgrading.{' '}
            <Link to="/upgrade" className="font-semibold text-brand-text">
              Upgrade
            </Link>
          </Notice>
        )}
        <ThisPage account={account} />

      </main>

    </div>
  );
}
