import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { notificationBadge } from '@wika/shared/notifications';
import { client } from '@/ui/client';
import { useSelectedAccount, useStatus } from '@/ui/hooks';
export function NotificationBell() {
  const account = useSelectedAccount(),
    { data: status } = useStatus();
  const q = useQuery({
    queryKey: ['notifications-badge', account?.id, status?.prefs.networkId],
    enabled: !!account && status?.state === 'unlocked',
    queryFn: () =>
      client.request('notifications.request', { action: 'get', sync: true }),
    refetchInterval: 30000,
    retry: false,
  });
  return (
    <Link
      to="/notifications"
      className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-bg"
      aria-label={`Notifications${q.data?.enabled ? ', ' + q.data.unreadCount + ' unread' : ''}`}
      title="Notifications"
    >
      <svg
        aria-hidden="true"
        className="h-5 w-5"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
      >
        <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" />
      </svg>
      {!!q.data?.enabled && q.data.unreadCount > 0 && (
        <span className="absolute -right-1 -top-1 rounded-full bg-brand px-1 text-[9px] text-white">
          {notificationBadge(q.data.unreadCount)}
        </span>
      )}
    </Link>
  );
}
