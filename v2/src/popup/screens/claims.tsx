import { NativePageTags } from '../page-tags';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { WikaClaim } from '@wika/react';
import type { OwnershipPeriodInfo, OwnershipQuote, WikaClaimsApi, WalletAdapter, NetworkInfo } from '@wika/core';
import { decodeClaims } from '@/shared/claims';
import { normalizeUrl } from '@/shared/url';
import { client } from '@/ui/client';
import { useConnection, useSelectedAccount } from '@/ui/hooks';
import { Button, Card, Field, Input, Notice } from '@/ui/components';
import { useActiveTabUrl } from '../tab';
import { useFormat } from '../format';
import { Screen } from '../layout';
import { nativeClaimAdapter } from '../claims-client';
import { ClaimTransaction, useClaimTransactions } from '../claim-transactions';
import '@wika/react/styles.css';

import { useUi } from '../store';

export function NativeClaim({ initialUrl }: { initialUrl?: string }) {
  const account = useSelectedAccount();
  const { data: connection } = useConnection();
  const tab = useActiveTabUrl();
  const { workspace, updateWorkspace } = useUi();
  const [input, setInput] = useState<string | null>(initialUrl ?? workspace?.claimUrl ?? null);
  const [network, setNetwork] = useState<NetworkInfo | null>(null);
  const [error, setError] = useState('');
  const url = normalizeUrl(input ?? tab.url ?? '');
  useEffect(() => {
    let live = true;
    setNetwork(null);
    setError('');
    client.request('claims.network', {}).then(
      (raw) => {
        if (live) setNetwork(decodeClaims(raw));
      },
      (err) => {
        if (live) setError(err.message);
      },
    );
    return () => {
      live = false;
    };
  }, [connection?.networkId, connection?.endpoint]);
  const { rows } = useClaimTransactions(account?.id, network?.genesisHash);
  const knownPages = [...new Set(rows?.filter(entry => entry.action === 'claim').map(entry => entry.url) ?? [])];
  const latestClaim = rows?.find(entry => entry.url === url && entry.action === 'claim');
  const adapter = useMemo(
    () => (account && network ? nativeClaimAdapter(account, network.genesisHash) : null),
    [account, network],
  );
  return (
    <Screen title="Page claims & rewards">
      <Field label="Page address" htmlFor="claim-url">
        <Input id="claim-url" value={input ?? tab.url ?? ''} onChange={(e) => {
          setInput(e.target.value);
          updateWorkspace({ claimUrl: e.target.value.slice(0, 2048) });
        }} />
      </Field>
      {error && <Notice tone="danger">{error}</Notice>}
      {!url && <p>Enter the final public HTTPS page address.</p>}
      {knownPages.length > 0 && <details><summary className="py-2 text-sm font-semibold">Your recent page claims</summary>
        <ul className="divide-y divide-line">{knownPages.map(page => <li key={page}><Button variant="ghost" className="w-full justify-start break-all text-left" onClick={() => { setInput(page); updateWorkspace({ claimUrl: page }); }}>{page}</Button></li>)}</ul>
      </details>}
      {latestClaim && (
        <>
          <ClaimTransaction entry={latestClaim} />
          <Link to="/activity" className="text-sm font-semibold text-brand-text">View transaction activity</Link>
        </>
      )}
      {url && adapter && account && (
        <div key={`${account.id}:${network!.genesisHash}:${url}`} className="native-claims">
          <WikaClaim client={adapter.claims} wallet={adapter.wallet} url={url} appName="Wika Wallet" />
          <NativePageTags url={url} account={account} />
          <HistoricalRewards client={adapter.claims} wallet={adapter.wallet} address={account.address} url={url} />
        </div>
      )}
      <p className="text-xs text-muted">
        Keep the signed tag published. You can close the popup and check the claim again in Activity.
      </p>
    </Screen>
  );
}

function HistoricalRewards({
  client,
  wallet,
  address,
  url,
}: {
  client: WikaClaimsApi;
  wallet: WalletAdapter;
  address: string;
  url: string;
}) {
  const fmt = useFormat();
  const live = useRef(true);
  const monitor = useRef<AbortController | null>(null);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      monitor.current?.abort();
    };
  }, []);
  const [end, setEnd] = useState<bigint | null>(null),
    [periods, setPeriods] = useState<OwnershipPeriodInfo[]>([]);
  const [quote, setQuote] = useState<OwnershipQuote | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState('');
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let live = true;
    setQuote(null);
    setError('');
    setPeriods([]);
    void (async () => {
      const page = await client.getPage(url);
      const last = end ?? (page.current?.id ?? 1n) - 1n;
      const rows: OwnershipPeriodInfo[] = [];
      for (let id = last; id > 0n && rows.length < 5 && id > last - 5n; id--) {
        const p = await client.getPeriod(url, id);
        if (p && client.isSameAccount(p.owner, address)) rows.push(p);
      }
      if (live) {
        setPeriods(rows);
        if (end === null) setEnd(last);
      }
    })().catch((e) => {
      if (live) setError(e.message);
    });
    return () => {
      live = false;
    };
  }, [client, address, url, end, reload]);
  return (
    <section className="mt-4 flex flex-col gap-2" aria-label="Earlier ownership earnings">
      <h2 className="font-semibold">Earlier ownership periods</h2>
      <p className="text-xs text-muted">
        Five periods per batch. Earlier rewards stay with their original wallet. Pending replacements hold page
        withdrawals.
      </p>
      {periods.map((p) => (
        <Card key={String(p.id)}>
          <p>
            Period {String(p.id)} · {fmt.amount(p.balance)} reserved
          </p>
          <Button
            disabled={busy || p.withdrawable === 0n}
            onClick={() => {
              setBusy(true);
              setError('');
              void client
                .quote(address, { kind: 'withdraw', url, period: p.id, amount: p.withdrawable })
                .then((value) => {
                  if (live.current) setQuote(value);
                })
                .catch((e) => {
                  if (live.current) setError(e.message);
                })
                .finally(() => {
                  if (live.current) setBusy(false);
                });
            }}
          >
            Review period {String(p.id)} withdrawal
          </Button>
        </Card>
      ))}
      {end !== null && end > 5n && (
        <Button variant="secondary" disabled={busy} onClick={() => setEnd(end - 5n)}>
          Older periods
        </Button>
      )}
      <Button
        variant="secondary"
        disabled={busy}
        onClick={() => {
          setEnd(null);
          setReload((n) => n + 1);
        }}
      >
        Newest periods / refresh
      </Button>
      {quote && (
        <Card>
          <p>
            Withdraw {quote.action.kind === 'withdraw' ? fmt.amount(quote.action.amount) : ''} · period{' '}
            {quote.action.kind === 'withdraw' ? String(quote.action.period) : ''}
          </p>
          <p>
            Network fee {fmt.amount(quote.networkFee)} · verification {fmt.amount(quote.verificationFee)} · bond{' '}
            {fmt.amount(quote.refundableBond)}
          </p>
          <Button
            disabled={busy || !quote.affordable}
            onClick={() => {
              setBusy(true);
              setError('');
              void (async () => {
                const account = (await wallet.connect('Wika Wallet'))[0]!;
                const signer = await wallet.getSigner(account);
                if (!live.current) return;
                monitor.current = new AbortController();
                const receipt = await client.submit(account, signer, quote.action, {
                  maxTotal: quote.totalRequired,
                  signal: monitor.current.signal,
                });
                if (!live.current) return;
                setNotice(`Finalized: ${receipt.txHash}`);
                setQuote(null);
                setReload((n) => n + 1);
              })()
                .catch((e) => {
                  if (live.current) setError(e.message);
                })
                .finally(() => {
                  if (live.current) setBusy(false);
                });
            }}
          >
            Confirm historical withdrawal
          </Button>
          <Button variant="secondary" disabled={busy} onClick={() => setQuote(null)}>
            Cancel
          </Button>
        </Card>
      )}
      {error && <Notice tone="danger">{error}</Notice>}
      {notice && <Notice tone="ok">{notice}</Notice>}
    </section>
  );
}
