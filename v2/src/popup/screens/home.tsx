import * as Menu from '@radix-ui/react-dropdown-menu';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { NETWORKS, getNetwork, CUSTOM_NETWORK_PREFIX } from '@/shared/networks';
import { displayUrl, shareOf } from '@/shared/likes';
import { shortAddress } from '@/shared/units';
import type { AccountMeta, ConnectionInfo } from '@/shared/types';
import { Button, Card, CopyButton, Identicon, Input, NetworkBadge, Notice, Spinner } from '@/ui/components';
import { cn } from '@/ui/cn';
import { Icon, Logo } from '@/ui/icons';
import { useConnection, useRequest, useSelectedAccount, useStatus, useTopic } from '@/ui/hooks';
import { useFormat } from '../format';
import { StakeSummary, useLikeCheck } from '../like';
import { useUi } from '../store';
import { useActiveTabUrl } from '../tab';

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
        className="flex min-w-0 items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 text-xs font-medium hover:bg-bg focus-visible:outline-2 focus-visible:outline-brand-text"
        aria-label={`Network: ${connection?.networkName ?? ''}, ${state}`}
      >
        <span className={cn('h-2 w-2 shrink-0 rounded-full', DOT[state])} />
        <span className="max-w-24 truncate">{connection?.networkName ?? getNetwork(networkId ?? '').name}</span>
        <NetworkBadge kind={getNetwork(networkId ?? '').kind} />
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
      <span className="flex items-center gap-2">
        <Logo size={26} />
        <span className="text-sm font-bold">Wika</span>
      </span>
      <NetworkPill />
      <span className="flex items-center gap-1">
        <Link
          to="/settings"
          aria-label="Settings"
          className="rounded-lg p-1.5 text-muted hover:bg-bg hover:text-fg focus-visible:outline-2 focus-visible:outline-brand-text"
        >
          <Icon name="settings" className="h-5 w-5" />
        </Link>
        <Link
          to="/accounts"
          aria-label="Switch account"
          className="rounded-full hover:ring-2 hover:ring-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-text"
        >
          {account ? <Identicon address={account.address} size={28} /> : <span className="block h-7 w-7" />}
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
        <span className="min-w-0 truncate font-semibold">{account.name}</span>
        <span className="font-mono text-white">{shortAddress(account.address)}</span>
        <CopyButton text={account.address} className="-my-1 ml-auto px-1.5 text-white hover:bg-white/15 focus-visible:outline-white" />
      </div>
      <div className="flex items-baseline justify-between gap-3">
        <p className="truncate text-xl font-bold tabular-nums" aria-live="polite">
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
      <h2 className="text-base font-semibold">Nothing to like on this tab</h2>
      <p className="text-sm text-muted">Browser pages such as settings and new tabs can't be liked. Open a website, or like any page by its address.</p>
      <Link to="/like" className="self-start text-sm font-semibold text-brand-text hover:underline">
        Like a page by address
      </Link>
    </Card>
  );
}

function ThisPage({ account }: { account: AccountMeta }) {
  const navigate = useNavigate();
  const tab = useActiveTabUrl();
  const fmt = useFormat();
  const { likeDraft, setLikeDraft } = useUi();
  const { info, error, terms, countError } = useLikeCheck(tab.url, account);
  const [count, setCount] = useState(String(likeDraft.count));

  if (tab.loading) return null;
  if (!tab.url) return <NoPage />;

  const n = Number.parseInt(count, 10);
  const nError = countError(n);
  const isOwner = info?.owner === account.address;
  const [host, ...rest] = displayUrl(tab.url).split('/');
  const path = rest.length ? `/${rest.join('/')}` : '';

  return (
    <Card className="flex flex-col gap-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="truncate text-base font-semibold" title={tab.url}>
            {host}
          </h2>
          {path && (
            <p className="truncate text-xs text-muted" title={tab.url}>
              {path}
            </p>
          )}
        </div>
        <div className="shrink-0 text-right">
          <p className="text-2xl font-bold leading-none tabular-nums">{info ? BigInt(info.likes).toLocaleString() : '–'}</p>
          <p className="mt-0.5 text-xs text-muted">{info && BigInt(info.likes) === 1n ? 'like' : 'likes'}</p>
        </div>
      </div>

      {error && <Notice tone="warn">{error.message}</Notice>}
      {!info && !error && <Spinner className="h-4 w-4 text-muted" />}

      {info && (
        <div className="flex items-center justify-between gap-3 text-sm">
          <span className="text-muted">Owner</span>
          {info.owner ? (
            <span className="inline-flex items-center gap-1.5">
              <Icon name="claim" className="h-3.5 w-3.5 text-ok" aria-label="verified" />
              {isOwner ? 'You' : <span className="font-mono text-xs">{shortAddress(info.owner)}</span>}
            </span>
          ) : (
            <span>
              Unclaimed ·{' '}
              <Link to="/claim" className="font-semibold text-brand-text hover:underline">
                Claim it
              </Link>
            </span>
          )}
        </div>
      )}

      {info?.mine && terms ? (
        <div className="flex flex-col gap-2 border-t border-line pt-3">
          <p className="text-sm">
            You liked this page{' '}
            <span className="font-semibold">
              {info.mine.count} time{info.mine.count === '1' ? '' : 's'}
            </span>
            .
          </p>
          <StakeSummary terms={terms} mine={info.mine} compact />
          <Link to="/earnings" className="self-start text-xs font-semibold text-brand-text hover:underline">
            All your earnings
          </Link>
        </div>
      ) : (
        info && (
          <form
            className="flex flex-col gap-2 border-t border-line pt-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (nError) return;
              setLikeDraft({ ...likeDraft, count: n });
              void navigate({
                to: '/like',
                search: { url: tab.url!, count: n, ref: undefined, review: true },
              });
            }}
          >
            <div className="flex items-end gap-2">
              <div className="flex w-20 flex-col gap-1">
                <label htmlFor="like-count" className="text-xs font-semibold text-muted">
                  Likes
                </label>
                <Input
                  id="like-count"
                  inputMode="numeric"
                  value={count}
                  aria-invalid={!!nError}
                  aria-describedby="like-cost"
                  onChange={(e) => setCount(e.target.value.replace(/\D/g, ''))}
                />
              </div>
              <p id="like-cost" className="flex-1 pb-2.5 text-xs text-muted">
                {nError ? (
                  <span className="text-danger">{nError}</span>
                ) : terms ? (
                  `${fmt.amount(shareOf(terms, n, 100))} + fee`
                ) : (
                  'Loading price…'
                )}
              </p>
              <Button type="submit" disabled={!!nError || !terms}>
                Like
              </Button>
            </div>

          </form>
        )
      )}
      <Link to="/like" search={{ url: '' }} className="self-start text-xs font-semibold text-brand-text hover:underline">
        Like a different page by address
      </Link>
    </Card>
  );
}

export function BottomNav() {
  const items = [
    { to: '/earnings', label: 'Earnings' },
    { to: '/send', label: 'Send' },
    { to: '/claim', label: 'Claim' },
    { to: '/activity', label: 'Activity' },
  ] as const;
  return (
    <nav className="grid grid-cols-4 border-t border-line bg-surface text-xs font-medium" aria-label="Actions">
      {items.map((item) => (
        <Link
          key={item.to}
          to={item.to}
          className="py-3 text-center text-muted hover:bg-bg hover:text-brand-text focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-text"
        >
          {item.label}
        </Link>
      ))}
    </nav>
  );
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
        <BalanceStrip account={account} />
      </main>
      <BottomNav />
    </div>
  );
}
