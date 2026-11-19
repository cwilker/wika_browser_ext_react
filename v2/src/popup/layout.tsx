import { useRouter } from '@tanstack/react-router';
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
  return (
    <div className="flex h-full flex-col">
      {header ??
        (title && (
          <header className="flex items-center gap-2 border-b border-line bg-surface px-3 py-3">
            {back && (
              <button
                type="button"
                aria-label="Back"
                onClick={() => router.history.back()}
                className="rounded-lg p-1.5 text-muted hover:bg-bg hover:text-fg focus-visible:outline-2 focus-visible:outline-brand-text"
              >
                <Icon name="back" className="h-5 w-5" />
              </button>
            )}
            <h1 className="text-base font-semibold">{title}</h1>
          </header>
        ))}
      <main className="flex flex-1 flex-col gap-4 overflow-y-auto p-4">{children}</main>
      {footer && <footer className="border-t border-line bg-surface p-3">{footer}</footer>}
    </div>
  );
}
