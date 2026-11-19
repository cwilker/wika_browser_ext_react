import * as Menu from '@radix-ui/react-dropdown-menu';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { shortAddress } from '@/shared/units';
import type { AccountMeta } from '@/shared/types';
import { Button, ConfirmDialog, CopyButton, Field, Identicon, Input, Notice } from '@/ui/components';
import { cn } from '@/ui/cn';
import { Icon } from '@/ui/icons';
import { useRequest, useStatus, useTopic } from '@/ui/hooks';
import { useFormat } from '../format';
import { Screen } from '../layout';

type Action = 'rename' | 'export' | 'reveal' | 'forget';

function AccountRow({ account, selected, onAction }: { account: AccountMeta; selected: boolean; onAction: (a: Action) => void }) {
  const navigate = useNavigate();
  const select = useRequest('account.select');
  const { data: balance } = useTopic('balance', { address: account.address });
  const fmt = useFormat();
  return (
    <li className={cn('flex items-center gap-3 rounded-xl border p-2.5', selected ? 'border-brand-text bg-brand/5' : 'border-line bg-surface')}>
      <button
        type="button"
        aria-current={selected || undefined}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-lg text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-text"
        onClick={async () => {
          await select.mutateAsync({ id: account.id });
          await navigate({ to: '/home' });
        }}
      >
        <Identicon address={account.address} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{account.name}</p>
          <p className="whitespace-nowrap font-mono text-xs text-muted">{shortAddress(account.address)}</p>
        </div>
        <span className="shrink-0 whitespace-nowrap text-xs tabular-nums text-muted">{balance ? fmt.amount(balance.free, 2) : ''}</span>
      </button>
      <Menu.Root>
        <Menu.Trigger
          aria-label={`Options for ${account.name}`}
          className="rounded-lg p-1.5 text-muted hover:bg-bg hover:text-fg focus-visible:outline-2 focus-visible:outline-brand-text"
        >
          <Icon name="more" className="h-5 w-5" />
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Content align="end" className="z-10 min-w-44 rounded-xl border border-line bg-surface p-1 text-sm text-fg shadow-lg">
            {(
              [
                ['rename', 'Rename'],
                ['export', 'Export JSON backup'],
                ...(account.source !== 'json' ? [['reveal', 'Show recovery phrase']] : []),
                ['forget', 'Forget account'],
              ] as [Action, string][]
            ).map(([action, label]) => (
              <Menu.Item
                key={action}
                onSelect={() => onAction(action)}
                className={cn(
                  'cursor-pointer rounded-lg px-3 py-2 outline-none data-[highlighted]:bg-brand/15',
                  action === 'forget' && 'text-danger',
                )}
              >
                {label}
              </Menu.Item>
            ))}
          </Menu.Content>
        </Menu.Portal>
      </Menu.Root>
    </li>
  );
}

function RenameDialog({ account, onClose }: { account: AccountMeta; onClose: () => void }) {
  const rename = useRequest('account.rename');
  const [name, setName] = useState(account.name);
  const trimmed = name.trim();
  return (
    <ConfirmDialog open onOpenChange={(o) => !o && onClose()} title="Rename account">
      <form
        className="flex flex-col gap-3"
        onSubmit={async (e) => {
          e.preventDefault();
          await rename.mutateAsync({ id: account.id, name: trimmed });
          onClose();
        }}
      >
        <Field label="Name" htmlFor="rename" error={trimmed.length > 32 ? 'At most 32 characters' : rename.error?.message}>
          <Input id="rename" autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Button type="submit" busy={rename.isPending} disabled={!trimmed || trimmed.length > 32}>
          Save
        </Button>
      </form>
    </ConfirmDialog>
  );
}

function PasswordGate({
  title,
  action,
  busy,
  error,
  onSubmit,
  children,
}: {
  title: string;
  action: string;
  busy: boolean;
  error?: string;
  onSubmit: (password: string) => void;
  children?: React.ReactNode;
}) {
  const [password, setPassword] = useState('');
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(password);
      }}
    >
      {children}
      <Field label="Wallet password" htmlFor="gate-pw" error={error}>
        <Input id="gate-pw" type="password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
      </Field>
      <Button type="submit" busy={busy} disabled={!password} aria-label={`${action}: ${title}`}>
        {action}
      </Button>
    </form>
  );
}

function ExportDialog({ account, onClose }: { account: AccountMeta; onClose: () => void }) {
  const exportJson = useRequest('account.exportJson');
  return (
    <ConfirmDialog open onOpenChange={(o) => !o && onClose()} title="Export JSON backup">
      <PasswordGate
        title={account.name}
        action="Download backup"
        busy={exportJson.isPending}
        error={exportJson.error?.message}
        onSubmit={async (password) => {
          const { json } = await exportJson.mutateAsync({ id: account.id, password });
          const blob = new Blob([JSON.stringify(json, null, 2)], { type: 'application/json' });
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = `${account.address}.json`;
          a.click();
          URL.revokeObjectURL(a.href);
          onClose();
        }}
      >
        <p>The file is encrypted with your wallet password and can be imported into any Polkadot-compatible wallet.</p>
      </PasswordGate>
    </ConfirmDialog>
  );
}

function RevealDialog({ account, onClose }: { account: AccountMeta; onClose: () => void }) {
  const reveal = useRequest('account.revealSeed');
  // Held only while the dialog is open.
  const [mnemonic, setMnemonic] = useState<string | null>(null);
  return (
    <ConfirmDialog open onOpenChange={(o) => !o && onClose()} title="Recovery phrase">
      {mnemonic ? (
        <>
          <p className="rounded-xl bg-bg p-3 font-mono text-xs leading-relaxed">{mnemonic}</p>
          <CopyButton text={mnemonic} sensitive className="self-start" />
          <Notice tone="warn">Anyone with this phrase controls the account.</Notice>
          <Button variant="secondary" onClick={onClose}>
            Done
          </Button>
        </>
      ) : (
        <PasswordGate
          title={account.name}
          action="Show phrase"
          busy={reveal.isPending}
          error={reveal.error?.message}
          onSubmit={async (password) => setMnemonic((await reveal.mutateAsync({ id: account.id, password })).mnemonic)}
        >
          <p>Make sure nobody can see your screen.</p>
        </PasswordGate>
      )}
    </ConfirmDialog>
  );
}

function ForgetDialog({ account, onClose }: { account: AccountMeta; onClose: () => void }) {
  const forget = useRequest('account.forget');
  const [typed, setTyped] = useState('');
  return (
    <ConfirmDialog open onOpenChange={(o) => !o && onClose()} title={`Forget ${account.name}?`}>
      <p>
        This removes the account from this browser. You can only restore it with its recovery phrase or a JSON backup.
      </p>
      <Field label={`Type "${account.name}" to confirm`} htmlFor="forget-confirm">
        <Input id="forget-confirm" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
      </Field>
      {forget.error && <Notice tone="danger">{forget.error.message}</Notice>}
      <Button
        variant="danger"
        disabled={typed !== account.name}
        busy={forget.isPending}
        onClick={async () => {
          await forget.mutateAsync({ id: account.id });
          onClose();
        }}
      >
        Forget account
      </Button>
    </ConfirmDialog>
  );
}

export function Accounts() {
  const navigate = useNavigate();
  const { data: status } = useStatus();
  const [dialog, setDialog] = useState<{ action: Action; account: AccountMeta } | null>(null);
  const close = () => setDialog(null);
  return (
    <Screen
      title="Accounts"
      footer={
        <div className="flex gap-2">
          <Button block onClick={() => navigate({ to: '/create' })}>
            Create
          </Button>
          <Button block variant="secondary" onClick={() => navigate({ to: '/import' })}>
            Import
          </Button>
        </div>
      }
    >
      <ul className="flex flex-col gap-2">
        {status?.accounts.map((a) => (
          <AccountRow
            key={a.id}
            account={a}
            selected={a.id === status.prefs.selectedAccount}
            onAction={(action) => setDialog({ action, account: a })}
          />
        ))}
      </ul>
      {dialog?.action === 'rename' && <RenameDialog account={dialog.account} onClose={close} />}
      {dialog?.action === 'export' && <ExportDialog account={dialog.account} onClose={close} />}
      {dialog?.action === 'reveal' && <RevealDialog account={dialog.account} onClose={close} />}
      {dialog?.action === 'forget' && <ForgetDialog account={dialog.account} onClose={close} />}
    </Screen>
  );
}
