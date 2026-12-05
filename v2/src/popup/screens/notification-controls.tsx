import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { client } from '@/ui/client';
import { useSelectedAccount } from '@/ui/hooks';
export function NotificationControls({
  page,
  root,
}: {
  page: string;
  root?: string;
}) {
  const account = useSelectedAccount(),
    q = useQuery({
      queryKey: ['notification-controls', account?.id, page],
      enabled: !!account,
      queryFn: () => client.request('notifications.request', { action: 'get' }),
      retry: false,
    });
  const [error, setError] = useState('');
  if (!q.data?.enabled) return null;
  const target = { page, root },
    same = (t: { page: string; root?: string }) =>
      t.page === page && t.root === root;
  const following = q.data.following.some(same),
    muted = q.data.muted.some(same);
  const controls = (
    <div className="flex flex-wrap gap-2 text-xs">
      <button
        className="min-h-9 text-brand-text"
        onClick={() =>
          void client
            .request('notifications.request', {
              action: 'mutate',
              mutation: {
                action: 'following.set',
                operationId: crypto.randomUUID(),
                target,
                value: !following,
              },
            })
            .then(
              () => q.refetch(),
              (e) => setError(e.message),
            )
        }
      >
        {following ? 'Following' : 'Follow'} {root ? 'thread' : 'discussion'}
      </button>
      <button
        className="min-h-9 text-muted"
        onClick={() =>
          void client
            .request('notifications.request', {
              action: 'mutate',
              mutation: {
                action: 'muted.set',
                operationId: crypto.randomUUID(),
                target,
                value: !muted,
              },
            })
            .then(
              () => q.refetch(),
              (e) => setError(e.message),
            )
        }
      >
        {muted ? 'Unmute' : 'Mute'}
      </button>
      {error && <span role="alert">{error}</span>}
    </div>
  );
  return root ? (
    <details>
      <summary className="min-h-11 cursor-pointer py-3 text-xs text-muted">
        Notifications
      </summary>
      {controls}
    </details>
  ) : (
    controls
  );
}
