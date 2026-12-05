import { useEffect, useRef } from 'react';
import { useLocation, useRouter } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { Icon } from '@/ui/icons';

export function Screen({
  title,
  back = true,
  children,
  footer,
  header,
}: {
  title?: string;
  back?: boolean;
  children: ReactNode;
  footer?: ReactNode;
  header?: ReactNode;
}) {
  const router = useRouter();
  const { pathname } = useLocation();
  const parent = pathname === '/subscriptions' ? {to:'/settings' as const,label:'Settings'} : pathname.startsWith('/settings/') ? { to: '/settings' as const, label: 'Settings' }
    : ['/send','/earnings','/claim','/settings','/accounts'].includes(pathname) ? { to: '/wallet' as const, label: 'Wallet' }
    : pathname.startsWith('/tx/') ? { to: '/activity' as const, label: 'Activity' }
    : ['/like','/activity','/notifications'].includes(pathname) ? { to: '/home' as const, label: 'Page' } : null;
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, [title]);
  return (
    <div className="flex h-full min-h-0 flex-col">
      {header ??
        (title && (
          <header className="flex items-center gap-2 border-b border-line bg-surface px-3 py-3">
            {back && (
              <button
                type="button"
                aria-label={parent ? `Back to ${parent.label}` : 'Back to previous screen'}
                title={parent ? `Back to ${parent.label}` : 'Back'}
                onClick={() => {
                  if (parent) void router.navigate({ to: parent.to });
                  else if (router.history.canGoBack()) router.history.back();
                  else void router.navigate({ to: '/home' });
                }}
                className="rounded-lg p-1.5 text-muted hover:bg-bg hover:text-fg focus-visible:outline-2 focus-visible:outline-brand-text"
              >
                <Icon name="back" className="h-5 w-5" />
              </button>
            )}
            <h1 ref={heading} tabIndex={-1} className="text-lg font-semibold">{title}</h1>
          </header>
        ))}
      <main className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-3">{children}</main>
      {footer && <footer className="shrink-0 border-t border-line bg-surface p-3">{footer}</footer>}
    </div>
  );
}
