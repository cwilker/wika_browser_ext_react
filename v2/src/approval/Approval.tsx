import { useEffect, useState } from 'react';
import { getNetwork } from '@/shared/networks';
import { formatAmount, shortAddress } from '@/shared/units';
import type { PendingApproval } from '@/shared/types';
import { AccountChip, Button, Card, FullAddress, Identicon, NetworkRow, Notice, Spinner, StatRow } from '@/ui/components';
import { Logo } from '@/ui/icons';
import { useConnection, useRequest, useStatus, useTopic } from '@/ui/hooks';
import { useTheme } from '@/ui/theme';
import { UnlockForm } from '@/popup/screens/unlock';

function Header({ origin, title }: { origin: string; title: string }) {
  return (
    <header className="flex items-center gap-3 border-b border-line bg-surface p-4">
      <Logo size={32} />
      <div className="min-w-0">
        <h1 className="text-base font-semibold">{title}</h1>
        <p className="break-all text-sm text-muted">{origin}</p>
      </div>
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
          <strong className="text-fg">{approval.appName || 'This site'}</strong> wants the addresses of the accounts you
          choose. With an address, anyone can look up its balance and history on-chain. The site can't move funds without
          asking you to sign.
        </p>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-xs font-semibold text-muted">Accounts to share</legend>
          {status?.accounts.map((a) => (
            <label
              key={a.id}
              className="flex cursor-pointer items-center gap-3 rounded-xl border border-line bg-surface p-2.5 focus-within:border-brand-text has-[:checked]:border-brand-text"
            >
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

const SS58 = /^[1-9A-HJ-NP-Za-km-z]{46,48}$/;

function SignRequest({ approval }: { approval: Extract<PendingApproval, { kind: 'signPayload' | 'signRaw' }> }) {
  const resolve = useRequest('approval.resolve');
  const { data: connection } = useConnection();
  const decimals = connection?.decimals ?? 12;
  const symbol = connection?.symbol ?? 'WIKA';
  const fmt = { amount: (v: string, max = 4) => formatAmount(BigInt(v), decimals, symbol, max) };
  return (
    <>
      <Header origin={approval.origin} title={approval.kind === 'signRaw' ? (approval.publishingProof ? 'Sign publishing proof' : 'Sign message') : 'Sign transaction'} />
      <main className="flex flex-1 flex-col gap-3 overflow-y-auto p-4">
        <Card className="flex flex-col">
          {approval.kind === 'signPayload' && (
            <NetworkRow name={approval.networkName} kind={getNetwork(approval.networkId).kind} />
          )}
          <StatRow label="Account" value={<AccountChip name={approval.accountName} address={approval.address} />} />
        </Card>
        {approval.kind === 'signPayload' ? (
          <>
            {!approval.genesisMatches && (
              <Notice tone="warn">
                This transaction is for a different network than the one Wika Wallet is connected to, so it cannot be
                decoded. Only sign if you trust this site.
              </Notice>
            )}
            {approval.call?.section === 'likes' && approval.call.method === 'authorizeHost' && <Notice tone="info">Authorize this public key to sign referral requests for the displayed source page. This does not let the host spend your funds. Reauthorizing a key invalidates its previous generation.</Notice>}
            {approval.call?.section === 'likes' && approval.call.method === 'revokeHost' && <Notice tone="warn">Revoke this host authorization. Outstanding requests from this generation will fail after revocation executes.</Notice>}
            {approval.economics && <Card className="flex flex-col">
              <h2 className="font-semibold">{approval.economics.kind==='payment'?'Payout policy':'Page payout selection'}</h2>
              <StatRow label="Page" value={<span className="break-all">{approval.economics.target}</span>} />
              <StatRow label="Owner / supporters / referrals / protocol" value={`${approval.economics.ownerBps/100}% / ${approval.economics.supporterBps/100}% / ${approval.economics.referralBps/100}% / ${approval.economics.protocolBps/100}%`} />
              <StatRow label="Protocol recipient" value={<FullAddress address={approval.economics.treasury} />} />
              <p className="text-xs">{approval.economics.legacy?'Inherited legacy FIFO policy.':approval.economics.locked?'This payout policy is locked.':'The first successful payment locks this payout policy.'} The supporter allocation pays earlier likers; your future payouts depend on later payments.</p>
              {approval.economics.inheritIfChanged&&<Notice tone="warn">If customization loses a race, this claim may activate ownership using the effective inherited policy.</Notice>}
              {approval.economics.cost&&<>
                <StatRow label="Gross endorsement cost" value={fmt.amount(approval.economics.cost,8)} />
                <StatRow label="Retained owner allocation" value={fmt.amount(approval.economics.retained??'0',8)} />
                <StatRow label={approval.economics.legacy?'Endorsement debit at most':'Endorsement debit'} value={fmt.amount((BigInt(approval.economics.cost)-BigInt(approval.economics.retained??'0')).toString(),8)} />
                <StatRow label="Owner entitlement" value={fmt.amount(approval.economics.ownerAmount??'0',8)} />
                <StatRow label="Supporter budget" value={fmt.amount(approval.economics.supporterBudget??'0',8)} />
                <StatRow label="Referral allocation" value={fmt.amount(approval.economics.referralAmount??'0',8)} />
                <StatRow label="Protocol allocation" value={fmt.amount(approval.economics.protocolAmount??'0',8)} />
                <p className="text-xs">{approval.economics.referralToTarget?'Unused referral funds target-owner entitlement, held in page escrow if unclaimed.':'Referral goes to the named recipient.'} Empty supporter intervals fund the likes pot. Your own owner allocation is retained. Network fees are separate.{approval.economics.legacy?' Legacy rounding may reduce the final debit; the receipt reports the actual amount.':''}</p>
              </>}
            </Card>}
            {approval.referral && <Card className="flex flex-col">
              <h2 className="font-semibold">Give {approval.referral.count} WIKA</h2>
              <StatRow label="Target page" value={<span className="break-all">{approval.referral.target}</span>} />
              <StatRow label="Referral host" value={<span className="break-all">{approval.referral.source}</span>} />
              <StatRow label="Verified host owner" value={<FullAddress address={approval.referral.owner} />} />
              {approval.referral.owner !== approval.referral.recipient && <Notice tone="info">The chain’s eligibility rules direct this allocation to the recipient shown below.</Notice>}
              <StatRow label="Referral recipient" value={<FullAddress address={approval.referral.recipient} />} />
              <StatRow label="Referral allocation" value={fmt.amount(approval.referral.amount, 8)} />
              <StatRow label="Payment cost" value={fmt.amount(approval.referral.cost, 8)} />
            </Card>}
            <Card className="flex flex-col">
              {approval.call ? (
                <>
                  <StatRow label="Call" value={<span className="font-mono">{`${approval.call.section}.${approval.call.method}`}</span>} />
                  {Object.entries(approval.call.args).map(([k, v]) =>
                    SS58.test(v) ? (
                      <div key={k} className="flex flex-col gap-1 py-1">
                        <span className="text-sm text-muted">{k}</span>
                        <FullAddress address={v} />
                      </div>
                    ) : (
                      <StatRow key={k} label={k} value={<span className="break-all font-mono text-xs">{v}</span>} />
                    ),
                  )}
                </>
              ) : (
                <StatRow label="Call data" value={<span className="break-all font-mono text-xs">{approval.raw.method}</span>} />
              )}
              <div className="my-2 h-px bg-line" />
              <StatRow label="Network fee" value={approval.fee ? fmt.amount(approval.fee, 6) : 'Unknown'} />
              {BigInt(approval.raw.tip || '0') > 0n && <StatRow label="Tip to block author" value={fmt.amount(approval.raw.tip, 6)} />}
              <StatRow label="Transaction number (nonce)" value={BigInt(approval.raw.nonce).toString()} />
            </Card>
          </>
        ) : (
          <>
            <Card>
              <p className="mb-1 text-xs font-semibold text-muted">{approval.text !== null ? 'Message' : 'Data (hex)'}</p>
              {approval.publishingProof && <div className="flex flex-col gap-2">
                <p className="text-sm">Authorize a page-bound publishing proof for this wallet. Publish the resulting tag in the server-delivered HTML head. This signature does not itself claim the page or move WIKA.</p>
                <StatRow label="Page" value={<span className="break-all text-xs">{approval.publishingProof.page}</span>} />
                <StatRow label="Chain genesis" value={<code className="break-all text-xs">{approval.publishingProof.genesisHash}</code>} />
                <StatRow label="Initial proof expiry" value={new Date(Number(approval.publishingProof.expiresAt)).toLocaleString()} />
                <p className="text-xs text-muted">The accepted tag remains valid for later checks. Initial expiry applies to the first claim request.</p>
              </div>}
              <details open={!approval.publishingProof}><summary className="text-xs">Exact signed data</summary><p className="whitespace-pre-wrap break-all font-mono text-xs">{approval.text ?? approval.data}</p></details>
            </Card>
            <Notice tone={approval.text !== null ? 'info' : 'warn'}>
              {approval.text !== null
                ? 'Signing proves you control this account. Wika wraps the message so the signature can never authorize a transaction.'
                : "This is raw data, not readable text. Wika wraps it so the signature can't authorize a transaction, but only sign if you trust this site and know why it's asking."}
            </Notice>
          </>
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
      <div className="flex flex-1 items-center justify-center text-brand-text">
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
