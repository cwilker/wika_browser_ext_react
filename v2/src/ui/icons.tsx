import type { SVGProps } from 'react';
import { cn } from './cn';

/** One stroke set (24 px grid, 2 px stroke, round caps) so every icon matches. */
const LIKE = 'M7.5 10.5v9.5M7.5 10.5 10.8 3.5c1.7 0 3 1.6 2.6 3.3l-.6 2.7h5c1.4 0 2.4 1.2 2.2 2.6l-1.2 6.4a2 2 0 0 1-2 1.5H7.5m0-9.5H5a1.5 1.5 0 0 0-1.5 1.5v6.5A1.5 1.5 0 0 0 5 20h2.5';

const PATHS = {
  like: <path d={LIKE} />,
  edit: <path d="m16 3 5 5M4 20l4-1L21 6a2.1 2.1 0 0 0-3-3L5 16l-1 4Z" />,
  gear: <><path d="m10 3-.5 2-2 .9-1.9-.6-2 3.4 1.4 1.5v2.4l-1.4 1.5 2 3.4 1.9-.6 2 .9.5 2h4l.5-2 2-.9 1.9.6 2-3.4-1.4-1.5v-2.4l1.4-1.5-2-3.4-1.9.6-2-.9L14 3h-4Z" /><circle cx="12" cy="11.4" r="3" /></>,
  bookmark: <path d="M6 4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17l-6-4-6 4V4Z" />,
  back: <path d="M19 12H5m6-6-6 6 6 6" />,
  chevronDown: <path d="m6 9 6 6 6-6" />,
  chevronRight: <path d="m9 6 6 6-6 6" />,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  external: <path d="M14 4h6v6m0-6-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />,
  more: (
    <>
      <circle cx="5" cy="12" r="1.25" />
      <circle cx="12" cy="12" r="1.25" />
      <circle cx="19" cy="12" r="1.25" />
    </>
  ),
  settings: (
    <>
      <path d="M4 7h10m4 0h2M4 17h4m4 0h8" />
      <circle cx="16" cy="7" r="2" />
      <circle cx="10" cy="17" r="2" />
    </>
  ),
  split: <path d="M12 21v-7m0 0L5 7m7 7 7-7M5 7V3m14 4V3M12 14V3" />,
  repay: <path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v4h4M12 8v4l3 2" />,
  claim: <path d="M12 3 5 6v5c0 4.5 3 8.3 7 10 4-1.7 7-5.5 7-10V6l-7-3Zm-3 9 2 2 4-4" />,
  file: <path d="M14 3H7a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V7l-4-4Zm0 0v4h4M12 11v6m-3-3 3-3 3 3" />,
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, className, ...rest }: { name: IconName } & SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={cn('h-4 w-4 shrink-0', className)}
      {...rest}
    >
      {PATHS[name]}
    </svg>
  );
}

/** The Wika mark: the toolbar's thumbs-up, white on the brand gradient. */
export function Logo({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <span
      className={cn('brand-gradient inline-flex shrink-0 items-center justify-center text-white', className)}
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.28) }}
      aria-hidden="true"
    >
      <svg viewBox="0 0 24 24" width={size * 0.6} height={size * 0.6} fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinejoin="round">
        <path d={LIKE} />
      </svg>
    </span>
  );
}
