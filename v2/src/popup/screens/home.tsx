import * as Menu from '@radix-ui/react-dropdown-menu';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { NETWORKS, getNetwork, CUSTOM_NETWORK_PREFIX } from '@/shared/networks';
import { shortAddress } from '@/shared/units';
import { MAX_LIKES_PER_TX, type AccountMeta, type ConnectionInfo } from '@/shared/types';
import { Button, Card, CopyButton, Identicon, Input, Notice, Spinner, StatRow } from '@/ui/components';
import { cn } from '@/ui/cn';
import { useConnection, useRequest, useSelectedAccount, useStatus, useTopic } from '@/ui/hooks';
import { useFormat } from '../format';
import { useUi } from '../store';
import { useActiveTabUrl } from '../tab';
import likeIcon from '@/assets/icons/LikeOnly.svg';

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

  return (
    <Menu.Root>
      <Menu.Trigger
        className="flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1 text-xs font-medium"
        aria-label={`Network: ${connection?.networkName ?? ''}, ${state}`}
      >
        <span className={cn('h-2 w-2 rounded-full', DOT[state])} />
        <span className="max-w-28 truncate">{connection?.networkName ?? getNetwork(networkId ?? '').name}</span>
        <span aria-hidden>▾</span>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="center" sideOffset={6} className="z-10 min-w-48 rounded-xl border border-line bg-surface p-1 text-sm text-fg shadow-lg">
          {state !== 'connected' && (
            <>
              <div className="px-3 py-2 text-xs text-muted">
                {state === 'disconnected' ? 'Network unreachable' : 'Connecting…'}
                {connection?.error ? ` · ${connection.error}` : ''}
              </div>
              <Menu.Item className="cursor-pointer rounded-lg px-3 py-2 outline-none data-[highlighted]:bg-bg" onSelect={() => retry.mutate({})}>
                Retry now
              </Menu.Item>
              <Menu.Separator className="my-1 h-px bg-line" />
            </>
          )}
          {[...NETWORKS.map((n) => n.id), ...custom.map((e) => `${CUSTOM_NETWORK_PREFIX}${e}`)].map((id) => (
            <Menu.Item
              key={id}
              className="flex cursor-pointer items-center justify-between gap-3 rounded-lg px-3 py-2 outline-none data-[highlighted]:bg-bg"
              onSelect={() => update.mutate({ networkId: id })}
            >
              <span className="truncate">{getNetwork(id).name}</span>
              {id === networkId && <span aria-label="selected">✓</span>}
            </Menu.Item>
          ))}
          <Menu.Separator className="my-1 h-px bg-line" />
          <Menu.Item
            className="cursor-pointer rounded-lg px-3 py-2 text-brand-deep outline-none data-[highlighted]:bg-bg"
            onSelect={() => void navigate({ to: '/settings/network' })}
          >
            Add custom endpoint…
          </Menu.Item>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}

export function HomeHeader() {
  const account = useSelectedAccount();
  return (
    <header className="flex items-center justify-between border-b border-line bg-surface px-3 py-2.5">
      <Link to="/settings" aria-label="Settings" className="flex items-center gap-2">
        <span className="brand-gradient h-7 w-7 rounded-lg" aria-hidden />
        <span className="text-sm font-bold">Wika</span>
      </Link>
      <NetworkPill />
      <Link to="/accounts" aria-label="Switch account" className="rounded-full ring-brand hover:ring-2">
        {account ? <Identicon address={account.address} size={30} /> : <span className="block h-[30px] w-[30px]" />}
      </Link>
    </header>
  );
}

export function AccountCard({ account }: { account: AccountMeta }) {
  const { data: balance } = useTopic('balance', { address: account.address });
  const fmt = useFormat();
  return (
    <Card className="brand-gradient border-0 text-white">
      <div className="flex items-center justify-between">
        <p className="text-sm font-semibold">{account.name}</p>
        <div className="flex items-center gap-1 text-xs text-white/80">
          <span className="font-mono">{shortAddress(account.address)}</span>
          <CopyButton text={account.address} className="text-white hover:bg-white/15" />
        </div>
      </div>
      <p className="mt-3 text-3xl font-bold tabular-nums" aria-live="polite">
        {balance ? fmt.amount(balance.free, 4) : <Spinner className="h-6 w-6" />}
      </p>
      {balance && BigInt(balance.reserved) > 0n && (
        <p className="text-xs text-white/80">{fmt.amount(balance.reserved)} reserved</p>
      )}
      {/* Fiat is hidden until a price source is configured, rather than faked. */}
    </Card>
  );
}

function ThisPage({ account }: { account: AccountMeta }) {
  const navigate = useNavigate();
  const tab = useActiveTabUrl();
  const fmt = useFormat();
  const { likeDraft, setLikeDraft } = useUi();
  const { data: info, error } = useTopic('urlInfo', { url: tab.url ?? '', address: account.address }, !!tab.url);
  const { data: price } = useTopic('likePrice', {});
  const { data: balance } = useTopic('balance', { address: account.address });
  const [count, setCount] = useState(String(likeDraft.count));

  if (tab.loading) return null;
  if (!tab.url) {
    return (
      <Card>
        <h2 className="text-sm font-semibold">This page</h2>
        <p className="mt-1 text-xs text-muted">Open a website to like it. Browser pages like settings and new tabs cannot be liked.</p>
      </Card>
    );
  }

  const n = Number.parseInt(count, 10);
  const affordable = price && balance && BigInt(price) > 0n ? Number(BigInt(balance.free) / BigInt(price)) : undefined;
  const maxLikes = Math.min(MAX_LIKES_PER_TX, affordable ?? MAX_LIKES_PER_TX);
  const countError =
    !Number.isInteger(n) || n < 1
      ? 'At least 1'
      : n > maxLikes
        ? maxLikes === MAX_LIKES_PER_TX
          ? `At most ${MAX_LIKES_PER_TX} per like`
          : `Your balance covers ${maxLikes}`
        : undefined;
  // The chain allows one like per account per page (AlreadyInQueue).
  const alreadyLiked = !!info?.mine;
  const isOwner = info?.owner === account.address;

  return (
    <Card className="flex flex-col gap-2">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold">This page</h2>
          <p className="truncate text-xs text-muted" title={tab.url}>
            {tab.url}
          </p>
        </div>
        {info && (
          <div className="flex shrink-0 items-center gap-1 text-sm font-semibold tabular-nums">
            <img src={likeIcon} alt="" className="h-4 w-4" />
            {Number(info.likes).toLocaleString()}
          </div>
        )}
      </div>
      {error && <Notice tone="warn">{error.message}</Notice>}
      {info ? (
        <>
          <StatRow
            label="Owner"
            value={info.owner ? (isOwner ? 'You' : <span className="font-mono">{shortAddress(info.owner)}</span>) : 'Unclaimed'}
          />
          {info.mine && <StatRow label="You liked this" value={`${info.mine.count} like${info.mine.count === '1' ? '' : 's'}`} />}
        </>
      ) : (
        !error && <Spinner className="h-4 w-4 text-muted" />
      )}
      <form
        className="mt-1 flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (countError || alreadyLiked) return;
          setLikeDraft({ ...likeDraft, count: n });
          void navigate({ to: '/like', search: { url: tab.url!, count: n, review: true } });
        }}
      >
        <div className="flex w-20 flex-col gap-1">
          <label htmlFor="like-count" className="text-xs text-muted">
            Likes
          </label>
          <Input
            id="like-count"
            type="number"
            min={1}
            max={maxLikes}
            inputMode="numeric"
            value={count}
            aria-invalid={!!countError}
            onChange={(e) => setCount(e.target.value)}
          />
        </div>
        <div className="flex-1 pb-2 text-xs text-muted">
          {price ? (Number.isInteger(n) && n > 0 ? `${fmt.amount(BigInt(price) * BigInt(n))} + fee` : countError) : 'Loading price…'}
          {countError && Number.isInteger(n) && n > 0 && <span className="block text-danger">{countError}</span>}
        </div>
        <Button type="submit" disabled={!!countError || !price || alreadyLiked} title={alreadyLiked ? 'You already liked this page' : undefined}>
          Like
        </Button>
      </form>
    </Card>
  );
}

export function BottomNav() {
  const items = [
    { to: '/like', label: 'Like' },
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
          className="py-3 text-center text-muted hover:text-brand-deep"
          activeProps={{ className: 'text-brand-deep' }}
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
            <Link to="/upgrade" className="font-semibold text-brand-deep">
              Upgrade
            </Link>
          </Notice>
        )}
        <AccountCard account={account} />
        <ThisPage account={account} />
      </main>
      <BottomNav />
    </div>
  );
}
