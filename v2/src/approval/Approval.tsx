import { useEffect, useState } from 'react';
import { shortAddress } from '@/shared/units';
import type { PendingApproval } from '@/shared/types';
import { Button, Card, Identicon, Notice, Spinner, StatRow } from '@/ui/components';
import { useRequest, useStatus, useTopic } from '@/ui/hooks';
import { useTheme } from '@/ui/theme';
import { UnlockForm } from '@/popup/screens/unlock';

function Header({ origin, title }: { origin: string; title: string }) {
  return (
    <header className="flex flex-col gap-1 border-b border-line bg-surface p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">{title}</p>
      <p className="break-all text-base font-semibold">{origin}</p>
    </header>
  );
}

function EnableRequest({ approval }: { approval: Extract<PendingApproval, { kind: 'enable' }> }) {
  const { data: status } = useStatus();
  const resolve = useRequest('approval.resolve');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (status?.prefs.selectedAccount) setSelected(new Set([status.prefs.selectedAccount]));
  }, [status?.prefs.selectedAccount]);

  return (
    <>
      <Header origin={approval.origin} title="Connection request" />
      <main className="flex flex-1 flex-col gap-3 overflow-y-auto p-4">
        <p className="text-sm text-muted">
          <strong className="text-fg">{approval.appName || 'This site'}</strong> wants to see the addresses of the accounts you
          choose. It cannot move funds without asking you to sign.
        </p>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-xs font-semibold text-muted">Accounts to share</legend>
          {status?.accounts.map((a) => (
            <label key={a.id} className="flex cursor-pointer items-center gap-3 rounded-xl border border-line bg-surface p-2.5">
              <input
                type="checkbox"
                checked={selected.has(a.id)}
                onChange={(e) =>
                  setSelected((prev) => {
                    const next = new Set(prev);
                    if (e.target.checked) next.add(a.id);
                    else next.delete(a.id);
                    return next;
                  })
                }
              />
              <Identicon address={a.address} size={28} />
              <span className="min-w-0">
                <span className="block truncate text-sm font-semibold">{a.name}</span>
                <span className="font-mono text-xs text-muted">{shortAddress(a.address)}</span>
              </span>
            </label>
          ))}
        </fieldset>
      </main>
      <footer className="flex gap-2 border-t border-line bg-surface p-3">
        <Button variant="secondary" onClick={() => resolve.mutate({ id: approval.id, approved: false })}>
          Reject
        </Button>
        <Button
          block
          disabled={selected.size === 0}
          busy={resolve.isPending}
          onClick={() => resolve.mutate({ id: approval.id, approved: true, accounts: [...selected] })}
        >
          Connect
        </Button>
      </footer>
    </>
  );
}

function SignRequest({ approval }: { approval: Extract<PendingApproval, { kind: 'signPayload' | 'signRaw' }> }) {
  const resolve = useRequest('approval.resolve');
  return (
    <>
      <Header origin={approval.origin} title={approval.kind === 'signRaw' ? 'Sign message' : 'Sign transaction'} />
      <main className="flex flex-1 flex-col gap-3 overflow-y-auto p-4">
        <Card className="flex items-center gap-3 p-3">
          <Identicon address={approval.address} />
          <div className="min-w-0">
            <p className="text-sm font-semibold">{approval.accountName}</p>
            <p className="font-mono text-xs text-muted">{shortAddress(approval.address)}</p>
          </div>
        </Card>
        {approval.kind === 'signPayload' ? (
          <>
            {!approval.genesisMatches && (
              <Notice tone="warn">
                This transaction is for a different network than the one Wika Wallet is connected to, so it cannot be
                decoded. Only sign if you trust this site.
              </Notice>
            )}
            <Card className="flex flex-col">
              {approval.call ? (
                <>
                  <StatRow label="Call" value={<span className="font-mono">{`${approval.call.section}.${approval.call.method}`}</span>} />
                  {Object.entries(approval.call.args).map(([k, v]) => (
                    <StatRow key={k} label={k} value={<span className="break-all font-mono text-xs">{v}</span>} />
                  ))}
                </>
              ) : (
                <StatRow label="Call data" value={<span className="break-all font-mono text-xs">{approval.raw.method}</span>} />
              )}
              <div className="my-2 h-px bg-line" />
              <StatRow label="Nonce" value={approval.raw.nonce} />
              <StatRow label="Tip" value={approval.raw.tip} />
            </Card>
          </>
        ) : (
          <Card>
            <p className="mb-1 text-xs font-semibold text-muted">{approval.text !== null ? 'Message' : 'Data (hex)'}</p>
            <p className="whitespace-pre-wrap break-all font-mono text-xs">{approval.text ?? approval.data}</p>
          </Card>
        )}
      </main>
      <footer className="flex gap-2 border-t border-line bg-surface p-3">
        <Button variant="secondary" onClick={() => resolve.mutate({ id: approval.id, approved: false })}>
          Reject
        </Button>
        <Button block busy={resolve.isPending} onClick={() => resolve.mutate({ id: approval.id, approved: true })}>
          Sign
        </Button>
      </footer>
    </>
  );
}

export function ApprovalApp() {
  const { data: status } = useStatus();
  const { data: approvals } = useTopic('approvals', {});
  useTheme(status?.prefs.theme);
  const current = approvals?.[0];

  useEffect(() => {
    // Nothing left to review: the background closes the window, this is a fallback.
    if (approvals && approvals.length === 0) {
      const t = setTimeout(() => window.close(), 800);
      return () => clearTimeout(t);
    }
  }, [approvals]);

  let body: React.ReactNode;
  if (!status || !approvals) {
    body = (
      <div className="flex flex-1 items-center justify-center text-brand">
        <Spinner />
      </div>
    );
  } else if (status.state !== 'unlocked') {
    body = (
      <main className="flex flex-1 flex-col justify-center gap-4 p-6">
        <h1 className="text-lg font-semibold">Unlock to continue</h1>
        <p className="text-sm text-muted">{approvals.length} request{approvals.length === 1 ? '' : 's'} waiting for review.</p>
        <UnlockForm />
      </main>
    );
  } else if (!current) {
    body = <p className="p-6 text-sm text-muted">No pending requests.</p>;
  } else if (current.kind === 'enable') {
    body = <EnableRequest key={current.id} approval={current} />;
  } else {
    body = <SignRequest key={current.id} approval={current} />;
  }

  return (
    <div className="flex h-screen flex-col bg-bg font-sans text-fg">
      {approvals && approvals.length > 1 && (
        <p className="bg-brand/10 px-4 py-1 text-center text-xs">1 of {approvals.length} requests</p>
      )}
      {body}
    </div>
  );
}
