import * as Dialog from '@radix-ui/react-dialog';
import { polkadotIcon } from '@polkadot/ui-shared';
import { forwardRef, useEffect, useMemo, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from 'react';
import type { NetworkKind } from '@/shared/networks';
import { shortAddress } from '@/shared/units';
import { cn } from './cn';
import { Icon } from './icons';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';

export const Button = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; busy?: boolean; block?: boolean }
>(function Button({ variant = 'primary', busy, block, className, children, disabled, ...rest }, ref) {
  return (
    <button
      ref={ref}
      disabled={disabled || busy}
      className={cn(
        'inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-text disabled:cursor-not-allowed disabled:opacity-50',
        variant === 'primary' && 'brand-gradient text-white shadow-sm hover:brightness-105',
        variant === 'secondary' && 'border border-line bg-surface text-fg hover:bg-bg',
        variant === 'ghost' && 'text-brand-text hover:bg-brand/10',
        variant === 'danger' && 'bg-danger-fill text-white hover:brightness-110',
        block && 'w-full',
        className,
      )}
      {...rest}
    >
      {busy && <Spinner className="h-4 w-4" />}
      {children}
    </button>
  );
});

export function Spinner({ className }: { className?: string }) {
  return (
    <span
      role="status"
      aria-label="Loading"
      className={cn('inline-block animate-spin rounded-full border-2 border-current border-t-transparent', className ?? 'h-5 w-5')}
    />
  );
}

export function Field({ label, error, hint, children, htmlFor }: { label: string; error?: string; hint?: ReactNode; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={htmlFor} className="text-xs font-semibold text-muted">
        {label}
      </label>
      {children}
      {error ? (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      ) : hint ? (
        <p className="text-xs text-muted">{hint}</p>
      ) : null}
    </div>
  );
}

const inputClass =
  'w-full rounded-xl border border-line bg-surface px-3 py-2.5 text-sm text-fg placeholder:text-muted focus:border-brand-text focus:outline-none focus:ring-1 focus:ring-brand-text aria-[invalid=true]:border-danger aria-[invalid=true]:ring-danger';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...rest }, ref) {
  return <input ref={ref} className={cn(inputClass, className)} {...rest} />;
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea(
  { className, ...rest },
  ref,
) {
  return <textarea ref={ref} className={cn(inputClass, 'resize-none font-mono', className)} {...rest} />;
});

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <section className={cn('rounded-2xl border border-line bg-surface p-4', className)}>{children}</section>;
}

export function Notice({ tone = 'info', children }: { tone?: 'info' | 'warn' | 'danger' | 'ok'; children: ReactNode }) {
  return (
    <div
      role={tone === 'danger' ? 'alert' : 'note'}
      className={cn(
        'rounded-xl border px-3 py-2 text-xs leading-relaxed',
        tone === 'info' && 'border-brand/30 bg-brand/10 text-fg',
        tone === 'warn' && 'border-warn/40 bg-warn/10 text-fg',
        tone === 'danger' && 'border-danger/40 bg-danger/10 text-fg',
        tone === 'ok' && 'border-ok/40 bg-ok/10 text-fg',
      )}
    >
      {children}
    </div>
  );
}

/** Polkadot-style identicon, so users see the same icon as in other Polkadot wallets. */
export function Identicon({ address, size = 32 }: { address: string; size?: number }) {
  const circles = useMemo(() => {
    try {
      return polkadotIcon(address, { isAlternative: false });
    } catch {
      return [];
    }
  }, [address]);
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" className="shrink-0">
      {circles.map(({ cx, cy, fill, r }, i) => (
        <circle key={i} cx={cx} cy={cy} r={r} fill={fill} />
      ))}
    </svg>
  );
}

const CLIPBOARD_CLEAR_MS = 60_000;

/** Copy text; with `sensitive`, clear the clipboard after 60 s if the popup is still open. */
export function CopyButton({ text, label = 'Copy', sensitive, className }: { text: string; label?: string; sensitive?: boolean; className?: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <Button
      type="button"
      variant="ghost"
      className={cn('px-2 py-1 text-xs', className)}
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        clearTimeout(timer.current);
        timer.current = setTimeout(
          () => {
            setCopied(false);
            if (sensitive) void navigator.clipboard.writeText('').catch(() => {});
          },
          sensitive ? CLIPBOARD_CLEAR_MS : 1500,
        );
      }}
    >
      {copied ? (sensitive ? 'Copied · clears in 60 s' : 'Copied') : label}
    </Button>
  );
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  children: ReactNode;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/40" />
        <Dialog.Content className="fixed left-1/2 top-1/2 w-[calc(100%-32px)] max-w-sm max-h-[calc(100dvh-32px)] overflow-y-auto -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-surface p-5 text-fg shadow-xl">
          <Dialog.Title className="mb-3 text-base font-semibold">{title}</Dialog.Title>
          <Dialog.Description asChild>
            <div className="flex flex-col gap-3 text-sm">{children}</div>
          </Dialog.Description>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function StatRow({ label, value, strong }: { label: string; value: ReactNode; strong?: boolean }) {
  return (
    <div className={cn('flex items-baseline justify-between gap-4 py-1 text-sm', strong && 'font-semibold')}>
      <span className="text-muted">{label}</span>
      <span className="text-right tabular-nums">{value}</span>
    </div>
  );
}

const KIND_LABEL: Record<NetworkKind, string> = { mainnet: 'Mainnet', testnet: 'Testnet', local: 'Local', custom: 'Custom' };

/** Which kind of chain a signature lands on; mainnet is the one that carries real value. */
export function NetworkBadge({ kind, className }: { kind: NetworkKind; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center rounded-full px-1.5 py-px text-[10px] font-semibold uppercase leading-4 tracking-wide',
        kind === 'mainnet' && 'bg-ok/10 text-ok',
        kind === 'testnet' && 'bg-warn/10 text-warn',
        (kind === 'local' || kind === 'custom') && 'bg-muted/10 text-muted',
        className,
      )}
    >
      {KIND_LABEL[kind]}
    </span>
  );
}

/** Network name plus its kind, for the top of every review and signing screen. */
export function NetworkRow({ name, kind }: { name: string; kind: NetworkKind }) {
  return (
    <StatRow
      label="Network"
      value={
        <span className="inline-flex items-center gap-1.5">
          {name}
          <NetworkBadge kind={kind} />
        </span>
      }
    />
  );
}

/** An account as the signer sees it: icon, name, short address. */
export function AccountChip({ name, address }: { name: string; address: string }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-2">
      <Identicon address={address} size={20} />
      <span className="truncate">{name}</span>
      <span className="font-mono text-xs text-muted">{shortAddress(address)}</span>
    </span>
  );
}

/** The whole address, grouped in fours so it can be checked against the source character by character. */
export function FullAddress({ address }: { address: string }) {
  return (
    <span className="flex items-start gap-2">
      <Identicon address={address} size={24} />
      <span className="break-all font-mono text-xs leading-5">{address.match(/.{1,4}/g)?.join(' ')}</span>
    </span>
  );
}

/** A file picker that looks like the rest of the form instead of the browser's default control. */
export function FileInput({
  id,
  accept,
  fileName,
  onFile,
}: {
  id: string;
  accept: string;
  fileName?: string;
  onFile: (file: File | undefined) => void;
}) {
  return (
    <label
      htmlFor={id}
      className="flex cursor-pointer items-center gap-2 rounded-xl border border-dashed border-line bg-surface px-3 py-2.5 text-sm hover:border-brand-text focus-within:border-brand-text focus-within:ring-1 focus-within:ring-brand-text"
    >
      <Icon name="file" className="text-muted" />
      <span className={cn('truncate', !fileName && 'text-muted')}>{fileName ?? 'Choose a backup file (.json)'}</span>
      <input id={id} type="file" accept={accept} className="sr-only" onChange={(e) => onFile(e.target.files?.[0])} />
    </label>
  );
}
