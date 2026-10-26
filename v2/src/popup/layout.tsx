import { useRouter } from '@tanstack/react-router';
import type { ReactNode } from 'react';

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
                className="rounded-lg px-2 py-1 text-lg leading-none text-muted hover:bg-bg"
              >
                ←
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
