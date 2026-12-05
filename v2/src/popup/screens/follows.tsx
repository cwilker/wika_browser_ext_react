import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearch } from '@tanstack/react-router';
import { client } from '@/ui/client';
import { useSelectedAccount, useStatus } from '@/ui/hooks';
import { Button, Card, Field, Input, Notice } from '@/ui/components';
import { Screen } from '../layout';
import { useUi } from '../store';
import { formatAmount } from '@/shared/units';
import { activityLabel, mergeActivity } from '@wika/shared/activity';
import type { FollowList, FollowingPage } from '@wika/shared/follows';
import { PublicAuthor } from './profile';
export function Follows() {
  const updateWorkspace = useUi((s) => s.updateWorkspace);
  const search = useSearch({ strict: false }) as { address?: string };
  const account = useSelectedAccount(),
    { data: status } = useStatus();
  const [address, setAddress] = useState(
      search.address ?? account?.address ?? '',
    ),
    [input, setInput] = useState(address),
    [list, setList] = useState<FollowList | null>(null),
    [feed, setFeed] = useState<FollowingPage | null>(null),
    [quote, setQuote] = useState<Awaited<
      ReturnType<typeof client.request<'follows.quote'>>
    > | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const query = useQuery({
    queryKey: ['follows', account?.id, status?.prefs.networkId, address],
    queryFn: () => client.request('follows.get', { address }),
    refetchInterval: 3000,
  });
  const identity = useQuery({
    queryKey: [
      'publicProfileAuthor',
      status?.prefs.networkId,
      query.data?.summary.account,
    ],
    enabled: !!query.data?.summary.account,
    queryFn: () =>
      client.request('profiles.get', { account: query.data!.summary.account }),
    staleTime: 30000,
  });
  const summary = query.data?.summary,
    op = query.data?.operation,
    pending = op && !['finalized', 'failed'].includes(op.status),
    active = pending ? op.following : summary?.isFollowing;
  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function show(kind: 'followers' | 'following', more = false) {
    const next = await client.request('follows.list', {
      address,
      kind,
      ...(more && list?.nextCursor ? { cursor: list.nextCursor } : {}),
    });
    setList((old) => ({
      ...next,
      accounts: more
        ? [...(old?.accounts ?? []), ...next.accounts]
        : next.accounts,
    }));
  }
  async function loadFeed(more = false) {
    const next = await client.request(
      'follows.feed',
      more && feed?.nextCursor ? { cursor: feed.nextCursor } : {},
    );
    setFeed((old) => ({
      ...next,
      groups: more
        ? mergeActivity(old?.groups ?? [], next.groups)
        : next.groups,
    }));
  }
  return (
    <Screen title="People & following">
      <Card className="space-y-3">
        {identity.data?.profile && (
          <div className="flex items-center gap-3">
            {identity.data.profile.picture && (
              <img
                src={identity.data.profile.picture}
                alt="Profile"
                className="h-12 w-12 rounded-full"
              />
            )}
            <div className="min-w-0">
              <h2 className="font-semibold">{identity.data.profile.name}</h2>
              <p className="break-words text-xs text-muted">
                {identity.data.profile.bio}
              </p>
            </div>
          </div>
        )}
        {summary && !summary.supported && (
          <Notice>This network does not support public follows yet.</Notice>
        )}
        <Field label="Wallet address">
          <Input
            aria-label="Wallet address"
            value={input}
            disabled={busy}
            onChange={(e) => setInput(e.target.value)}
          />
        </Field>
        <Button
          variant="secondary"
          disabled={busy}
          onClick={() => {
            setAddress(input);
            setQuote(null);
            setList(null);
          }}
        >
          View wallet
        </Button>
        {summary?.supported && (
          <>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                onClick={() => void run(() => show('followers'))}
              >
                {summary.followers +
                  (pending && active !== summary.isFollowing
                    ? active
                      ? 1
                      : -1
                    : 0)}{' '}
                followers
              </Button>
              <Button
                variant="secondary"
                onClick={() => void run(() => show('following'))}
              >
                {summary.following} following
              </Button>
            </div>
            {summary.account !== summary.viewer && (
              <Button
                block
                disabled={busy || !!pending}
                onClick={() =>
                  void run(async () =>
                    setQuote(
                      await client.request('follows.quote', {
                        target: address,
                        following: !active,
                      }),
                    ),
                  )
                }
              >
                {active ? 'Following · Unfollow' : 'Follow'}
              </Button>
            )}
            <p className="text-xs text-muted">
              Follows and their history are public. A network fee applies.
              Notifications stay separate.
            </p>
          </>
        )}
        {op && (
          <p
            className={
              'text-xs ' +
              (pending
                ? 'text-amber-600'
                : op.status === 'failed'
                  ? 'text-danger'
                  : 'text-green-700')
            }
          >
            ●{' '}
            {pending
              ? 'Pending'
              : op.status === 'failed'
                ? 'Failed'
                : 'Confirmed'}
          </p>
        )}
        {quote && (
          <section className="space-y-3 rounded-lg border border-line p-3">
            <h3 className="font-semibold">
              {quote.following ? 'Follow wallet?' : 'Unfollow wallet?'}
            </h3>
            <p className="break-all text-xs">{quote.target}</p>
            <p className="text-sm">
              Network fee: {formatAmount(BigInt(quote.fee), 12, 'WIKA')}
            </p>
            <Button
              block
              busy={busy}
              onClick={() =>
                void run(async () => {
                  const sending = client.request('follows.send', quote);
                  setQuote(null);
                  const timer = setInterval(() => void query.refetch(), 500);
                  try {
                    await sending;
                  } finally {
                    clearInterval(timer);
                    await query.refetch();
                  }
                })
              }
            >
              Approve and sign
            </Button>
            <Button variant="ghost" onClick={() => setQuote(null)}>
              Cancel
            </Button>
          </section>
        )}
      </Card>
      {(error || query.error) && (
        <Notice tone="danger">{error || query.error?.message}</Notice>
      )}
      {list && (
        <Card className="space-y-3">
          <h2 className="font-semibold">
            {list.kind === 'followers' ? 'Followers' : 'Following'}
          </h2>
          {!list.accounts.length && (
            <p className="text-sm text-muted">No wallets yet.</p>
          )}
          {list.accounts.map((a) => (
            <button
              key={a}
              className="flex min-h-10 items-center text-brand-text"
              onClick={() => {
                setAddress(a);
                setInput(a);
                setList(null);
                setQuote(null);
              }}
            >
              <PublicAuthor
                account={a}
                fallback={a.slice(0, 8) + '…' + a.slice(-6)}
              />
            </button>
          ))}
          {list.nextCursor && (
            <Button
              disabled={busy}
              variant="secondary"
              onClick={() => void run(() => show(list.kind, true))}
            >
              Load more
            </Button>
          )}
          <Button variant="ghost" onClick={() => setList(null)}>
            Close list
          </Button>
        </Card>
      )}
      <Card className="space-y-3">
        <h2 className="font-semibold">Your Following feed</h2>
        <Button
          variant="secondary"
          disabled={busy}
          onClick={() => void run(() => loadFeed())}
        >
          {feed ? 'Refresh' : 'Show activity'}
        </Button>
        {feed && !feed.coverage.complete && (
          <Notice>Older activity is still indexing.</Notice>
        )}
        {feed?.groups.map((g) => {
          const page = g.effects.find((e) => e.page)?.page;
          return (
            <article className="space-y-2 border-b border-line py-3" key={g.id}>
              <button
                onClick={() => {
                  setAddress(g.account);
                  setInput(g.account);
                  setList(null);
                }}
              >
                <PublicAuthor
                  account={g.account}
                  fallback={g.account.slice(0, 8) + '…' + g.account.slice(-6)}
                />
              </button>
              <p className="text-sm">{activityLabel(g)}</p>
              <p className="text-xs text-muted">
                {new Date(g.timestamp).toLocaleString()}
              </p>
              {page && (
                <Link
                  to="/comments"
                  onClick={() => updateWorkspace({ commentPage: page })}
                  className="block break-all text-xs text-brand-text"
                >
                  View discussion · {page}
                </Link>
              )}
            </article>
          );
        })}
        {feed && !feed.groups.length && (
          <p className="text-sm text-muted">
            Follow a commenter or page owner to see their activity.
          </p>
        )}
        {feed?.nextCursor && (
          <Button
            disabled={busy}
            variant="secondary"
            onClick={() => void run(() => loadFeed(true))}
          >
            Load more
          </Button>
        )}
      </Card>
      <Link to="/profile" className="text-sm text-brand-text">
        Your public profile
      </Link>
    </Screen>
  );
}
