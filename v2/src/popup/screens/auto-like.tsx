import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import { formatAmount, formatUnits, parseUnits } from '@/shared/units';
import type { AutoLikeSettings } from '@/shared/types';
import { client } from '@/ui/client';
import { Button, Card, Field, Input, Notice } from '@/ui/components';
import { useConnection, useRequest, useStatus } from '@/ui/hooks';

export function AutoLikeSettingsCard() {
  const { data: connection } = useConnection();
  const { data: wallet } = useStatus();
  const query = useQuery({
    queryKey: ['autoLike', wallet?.prefs.selectedAccount, wallet?.prefs.networkId],
    queryFn: () => client.request('autoLike.status', {}),
    enabled: connection?.state === 'connected' && !!wallet?.prefs.selectedAccount,
    retry: false,
    refetchInterval: 5_000,
  });
  const account = wallet?.accounts.find(item => item.id === query.data?.accountId);
  return (
    <Card className="flex flex-col gap-3">
      <h2 className="font-semibold">Automatic likes</h2>
      {query.data && connection && account && query.data.accountId === wallet?.prefs.selectedAccount
        ? <><p className="text-xs text-muted">{account.name} · {connection.networkName}</p><AutoLikeForm key={`${query.data.accountId}:${query.data.genesisHash}`} settings={query.data}
            decimals={connection.decimals} symbol={connection.symbol} refresh={() => void query.refetch()} /></>
        : <p className="text-xs text-muted">Connect to a Wika network and select an account to manage automatic likes.</p>}
    </Card>
  );
}

function AutoLikeForm({ settings, decimals, symbol, refresh }: {
  settings: NonNullable<AutoLikeSettings>;
  decimals: number;
  symbol: string;
  refresh: () => void;
}) {
  const perLikeId = useId();
  const dailyId = useId();
  const [discovery, setDiscovery] = useState(settings.policy?.discovery ?? false);
  const [registered, setRegistered] = useState(settings.policy?.registered ?? false);
  const [perLike, setPerLike] = useState(settings.policy ? formatUnits(BigInt(settings.policy.perLike), decimals, decimals) : '');
  const [daily, setDaily] = useState(settings.policy ? formatUnits(BigInt(settings.policy.daily), decimals, decimals) : '');
  const [message, setMessage] = useState('');
  const update = useRequest('autoLike.update');
  const enabled = discovery || registered;

  async function save(event: FormEvent) {
    event.preventDefault();
    setMessage('');
    const max = parseUnits(perLike, decimals);
    const budget = parseUnits(daily, decimals);
    if (enabled && (max === null || budget === null || max <= 0n || budget < max)) {
      setMessage('Enter a positive per-like limit and a daily limit at least as large.');
      return;
    }
    try {
      await update.mutateAsync({
        accountId: settings.accountId, genesisHash: settings.genesisHash,
        policy: enabled ? { discovery, registered, perLike: max!.toString(), daily: budget!.toString() } : null,
      });
      setMessage(enabled ? 'Automatic like settings saved.' : 'Automatic likes turned off.');
      refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    }
  }

  return (
    <form className="flex flex-col gap-3" onSubmit={save}>
      <p className="text-xs text-muted">Allow one paid like per click while this wallet is unlocked. Approved sites choose the like target. Limits apply to this account and network and include network fees.</p>
      {!settings.supported && <Notice>This network does not guarantee a fee limit. Likes will open for review.</Notice>}
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" checked={discovery} disabled={!settings.supported && !discovery}
          onChange={event => setDiscovery(event.target.checked)} />
        Allow Wika Discovery
      </label>
      {discovery && <p className="text-xs text-muted">Includes pages selected in your active Discovery Explore session.</p>}
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" checked={registered} disabled={!settings.supported && !registered}
          onChange={event => setRegistered(event.target.checked)} />
        Allow all Wika-registered referral sites
      </label>
      {registered && <p className="text-xs text-muted">This includes newly registered referral pages. A share of the payment can go to the referring page.</p>}
      {enabled && <>
        <Field label={`Maximum per like (${symbol})`} htmlFor={perLikeId}><Input id={perLikeId} inputMode="decimal" maxLength={40} value={perLike} onChange={event => setPerLike(event.target.value)} /></Field>
        <Field label={`Daily limit (${symbol})`} htmlFor={dailyId}><Input id={dailyId} inputMode="decimal" maxLength={40} value={daily} onChange={event => setDaily(event.target.value)} /></Field>
      </>}
      {settings.remaining !== undefined && <p className="text-xs text-muted">
        {formatAmount(BigInt(settings.remaining), decimals, symbol, decimals)} remaining. Resets at 00:00 UTC.
      </p>}
      <Button type="submit" variant="secondary" busy={update.isPending} disabled={!settings.supported && enabled}>Save automatic likes</Button>
      {message && <p className="text-xs" role="status">{message}</p>}
    </form>
  );
}
