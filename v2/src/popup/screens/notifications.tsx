import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import {
  NOTIFICATION_CATEGORIES,
  notificationUnread,
  type NotificationChange,
  type NotificationGroup,
} from '@wika/shared/notifications';
import { client } from '@/ui/client';
import { useSelectedAccount, useStatus } from '@/ui/hooks';
import { Button, Card, Notice, ConfirmDialog } from '@/ui/components';
import { Screen } from '../layout';
import { useUi } from '../store';
const labels = {
  followers: 'New followers',
  replies: 'Replies to my comments',
  following: 'Followed discussions',
  payments: 'Incoming payments',
  renewals: 'Successful renewals',
  subscriptionProblems: 'Subscription problems',
  expiry: 'Expiration reminders',
};
export default function Notifications() {
  const account = useSelectedAccount();
  return <Inbox key={account?.id} />;
}
function Inbox() {
  const account = useSelectedAccount(),
    { data: status } = useStatus(),
    queryKey = ['notification-inbox', account?.id, status?.prefs.networkId];
  const q = useQuery({
    queryKey,
    queryFn: () =>
      client.request('notifications.request', { action: 'get', sync: true }),
    refetchInterval: 30000,
    retry: false,
  });
  const cache = useQueryClient();
  const [settings, setSettings] = useState(false),
    [filter, setFilter] = useState('all'),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [consent, setConsent] = useState(false),
    [confirm, setConfirm] = useState('');
  const navigate = useNavigate(),
    update = useUi((s) => s.updateWorkspace);
  const v = q.data;
  async function run(
    input: Parameters<typeof client.request<'notifications.request'>>[1],
  ) {
    setError('');
    setBusy(true);
    try {
      const data = await client.request('notifications.request', input);
      cache.setQueryData(queryKey, data);
      return data;
    } catch (e) {
      setError((e as Error).message);
      throw e;
    } finally {
      setBusy(false);
    }
  }
  const mutate = (m: NotificationChange) =>
    run({
      action: 'mutate',
      mutation: { ...m, operationId: crypto.randomUUID() },
    });
  const doRun = (f: () => Promise<unknown>) => void f().catch(() => {});
  async function open(g: NotificationGroup) {
    try {
      if(g.destination==='profile'){
        const address='0x'+g.actors[0];await client.request('follows.get',{address});
        await mutate({action:'read',id:g.id,revision:g.revision,stateVersion:g.stateVersion});
        await navigate({to:'/people',search:{address}});
      }else if (g.destination === 'discussion' && g.page) {
        const discussion=await client.request('discussion.get', {
          page: g.page,
          target: g.commentId,
        });
        if(!discussion.enabled||g.commentId&&!discussion.comments.some(c=>c.id===g.commentId))throw Error('This reply is still syncing. It remains unread; try again shortly.');
        await mutate({
          action: 'read',
          id: g.id,
          revision: g.revision,
          stateVersion: g.stateVersion,
        });
        update({
          commentPage: g.page,
          notificationComment: g.commentId,
          screen: '/comments',
        });
        await navigate({ to: '/comments' });
      } else {
        await client.request(
          g.destination === 'subscriptions'
            ? 'subscriptions.get'
            : 'activity.history',
          {},
        );
        await mutate({
          action: 'read',
          id: g.id,
          revision: g.revision,
          stateVersion: g.stateVersion,
        });
        await navigate({
          to:
            g.destination === 'subscriptions' ? '/subscriptions' : '/activity',
        });
      }
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <Screen title="Notifications">
      <p className="text-xs text-muted">
        Private to this wallet · synced across your devices.
      </p>
      {(error || q.error || v?.error) && (
        <Notice tone="warn">{error || q.error?.message || v?.error}</Notice>
      )}
      {!!v?.pending && (
        <Notice tone="info">{v.pending} change(s) waiting to sync.</Notice>
      )}
      {!v?.enabled ? (
        <Card>
          <p className="mb-3 text-sm">
            Collect new replies, payments, and membership updates. Existing
            history stays in Activity.
          </p>
          <Button onClick={() => setConsent(true)}>Enable notifications</Button>
        </Card>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => setSettings(!settings)}>
              {settings ? 'Inbox' : 'Settings'}
            </Button>
            <Button
              variant="secondary"
              busy={busy}
              onClick={() => doRun(() => run({ action: 'get', sync: true }))}
            >
              Refresh
            </Button>
          </div>
          {settings ? (
            <>
              <h2 className="font-semibold">What reaches your inbox</h2>
              {NOTIFICATION_CATEGORIES.map((k) => (
                <label
                  key={k}
                  className="flex min-h-11 items-center gap-3 text-sm"
                >
                  <input
                    type="checkbox"
                    checked={v.preferences.categories[k]}
                    disabled={busy}
                    onChange={(e) =>
                      doRun(() =>
                        mutate({
                          action: 'preferences.patch',
                          revision: v.preferences.revision,
                          patch: { [k]: e.target.checked },
                        }),
                      )
                    }
                  />
                  {labels[k]}
                </label>
              ))}
              <p className="text-xs text-muted">
                Category changes affect future notifications. Payment
                permissions and Activity stay available.
              </p>
              {(['following', 'muted'] as const).map((key) => (
                <Card key={key}>
                  <h2 className="mb-2 font-semibold">
                    {key === 'following' ? 'Following' : 'Muted discussions'}
                  </h2>
                  {!v[key].length && (
                    <p className="text-xs text-muted">None yet.</p>
                  )}
                  {v[key].map((t) => (
                    <div key={JSON.stringify(t)} className="mb-3">
                      <p className="break-all text-xs">
                        {t.page}
                        {t.root ? ' · #' + t.root : ''}
                      </p>
                      <Button
                        variant="secondary"
                        onClick={() =>
                          doRun(() =>
                            mutate({
                              action:
                                key === 'following'
                                  ? 'following.set'
                                  : 'muted.set',
                              target: t,
                              value: false,
                            }),
                          )
                        }
                      >
                        {key === 'following' ? 'Unfollow' : 'Unmute'}
                      </Button>
                    </div>
                  ))}
                </Card>
              ))}
              <Card>
                <h2 className="mb-2 font-semibold">Authorized devices</h2>
                {v.devices.map((d) => (
                  <div className="mb-3" key={d.id}>
                    <p className="text-sm">
                      {d.device}
                      {d.current ? ' · this device' : ''}
                    </p>
                    <p className="text-xs text-muted">
                      Until {new Date(d.expiresAt).toLocaleDateString()}
                    </p>
                    {!d.current && (
                      <Button
                        variant="secondary"
                        onClick={() =>
                          doRun(() =>
                            run({ action: 'devices.remove', id: d.id }),
                          )
                        }
                      >
                        Remove
                      </Button>
                    )}
                  </div>
                ))}
              </Card>
              <p className="text-xs text-muted">
                Browser alerts and phone push are planned. This version collects
                notices in the app.
              </p>
              <Button
                variant="secondary"
                onClick={() => doRun(() => run({ action: 'revoke' }))}
              >
                Disconnect this device
              </Button>
              {(['all', 'delete'] as const).map((key) => (
                <Button
                  key={key}
                  variant="secondary"
                  onClick={() =>
                    confirm === key
                      ? doRun(() =>
                          run(
                            key === 'all'
                              ? { action: 'revoke', all: true }
                              : { action: 'deleteData' },
                          ),
                        )
                      : setConfirm(key)
                  }
                >
                  {confirm === key ? 'Confirm ' : ''}
                  {key === 'all'
                    ? 'Disconnect all devices'
                    : 'Delete notification data'}
                </Button>
              ))}
              <p className="text-xs text-muted">
                Deleting removes inbox, follows, mutes and preferences.
                Blockchain history remains.
              </p>
            </>
          ) : (
            <>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  onClick={() => setFilter(filter === 'all' ? 'unread' : 'all')}
                >
                  {filter === 'all' ? `Unread (${v.unreadCount})` : 'Show all'}
                </Button>
                <Button
                  variant="secondary"
                  disabled={busy || !v.unreadCount}
                  onClick={() =>
                    doRun(() =>
                      mutate({
                        action: 'readAll',
                        snapshotSequence: v.snapshotSequence,
                      }),
                    )
                  }
                >
                  Mark all read
                </Button>
              </div>
              {v.items
                .filter((g) => filter === 'all' || notificationUnread(g))
                .map((g) => (
                  <Card
                    key={g.id}
                    className={
                      notificationUnread(g) ? 'border-l-4 border-l-brand' : ''
                    }
                  >
                    <button
                      className="flex w-full flex-col gap-2 text-left"
                      onClick={() => doRun(() => open(g))}
                    >
                      <span className="text-xs text-brand-text">
                        {labels[g.category]}
                        {g.eventCount > 1
                          ? ' · ' + g.eventCount + ' updates'
                          : ''}
                        {g.muted ? ' · muted' : ''}
                      </span>
                      <strong className="text-sm">{g.preview}</strong>
                      {g.page && (
                        <span className="break-all text-xs text-muted">
                          {g.page}
                        </span>
                      )}
                      <time className="text-xs text-muted">
                        {new Date(g.lastOccurredAt).toLocaleString()}
                      </time>
                    </button>
                    {g.commentContent && <InboxReply content={g.commentContent} />}
                    <div className="mt-3 flex gap-3 text-xs">
                      <button
                        className="min-h-9 text-brand-text"
                        disabled={busy}
                        onClick={() =>
                          doRun(() =>
                            mutate(
                              notificationUnread(g)
                                ? {
                                    action: 'read',
                                    id: g.id,
                                    revision: g.revision,
                                    stateVersion: g.stateVersion,
                                  }
                                : {
                                    action: 'unread',
                                    id: g.id,
                                    stateVersion: g.stateVersion,
                                  },
                            ),
                          )
                        }
                      >
                        {notificationUnread(g) ? 'Mark read' : 'Mark unread'}
                      </button>
                      {g.page && (
                        <button
                          className="text-muted"
                          disabled={busy}
                          onClick={() =>
                            doRun(() =>
                              mutate({
                                action: 'muted.set',
                                target: { page: g.page!, root: g.root },
                                value: true,
                              }),
                            )
                          }
                        >
                          Mute thread
                        </button>
                      )}
                    </div>
                  </Card>
                ))}
              {!v.items.length && (
                <Card>Your inbox is ready. New activity will appear here.</Card>
              )}
              {v.nextCursor && (
                <Button
                  variant="secondary"
                  onClick={() =>
                    doRun(() =>
                      run({ action: 'get', sync: true, cursor: v.nextCursor! }),
                    )
                  }
                >
                  Load older notifications
                </Button>
              )}
            </>
          )}
          <p className="text-xs text-muted">
            {v.coverage} Up to 1,000 groups for 90 days, including unread
            notices.
          </p>
        </>
      )}
      <ConfirmDialog
        open={consent}
        onOpenChange={setConsent}
        title="Enable private notifications?"
      >
        <p>
          Allow this device to read and change your inbox, follows, mutes,
          preferences, and authorized devices for 90 days. Discovery stores this
          information. No permission to spend WIKA.
        </p>
        <p className="text-xs text-muted">Free · no blockchain transaction</p>
        <Button
          busy={busy}
          onClick={() =>
            doRun(async () => {
              await run({ action: 'enable' });
              setConsent(false);
            })
          }
        >
          Enable notifications
        </Button>
      </ConfirmDialog>
    </Screen>
  );
}

function InboxReply({ content }: { content: { status: 'active' | 'deleted' | 'unavailable'; text?: string } }) {
  if (content.status !== 'active') return <p role="status">{content.status === 'deleted' ? 'Comment deleted.' : 'Reply text is temporarily unavailable.'}</p>;
  const text = content.text ?? '';
  const style = { whiteSpace: 'pre-wrap' as const, overflowWrap: 'anywhere' as const };
  return <div className="notification-reply" style={{ marginTop: 12 }}>
    <p style={style}>{text.length > 240 ? text.slice(0, 240) + '…' : text}</p>
    {text.length > 240 && <details><summary>Read full reply</summary><p style={style}>{text}</p></details>}
  </div>;
}
