import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { browser } from 'wxt/browser';
import { PASSWORD_MIN_LENGTH } from '@/shared/messages';
import { CUSTOM_NETWORK_PREFIX, getNetwork, isValidEndpoint, NETWORKS } from '@/shared/networks';
import type { AccountMeta, Theme } from '@/shared/types';
import { client } from '@/ui/client';
import { Button, Card, Field, Input, Notice, Spinner } from '@/ui/components';
import { cn } from '@/ui/cn';
import { useConnection, useRequest, useStatus } from '@/ui/hooks';
import { PasswordStrength } from '@/ui/PasswordStrength';
import { Screen } from '../layout';

const selectClass = 'rounded-lg border border-line bg-surface px-2 py-1.5 text-sm';

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 py-2">
      <span className="text-sm">{label}</span>
      {children}
    </div>
  );
}

function NavRow({ to, label, detail }: { to: '/settings/network' | '/settings/sites' | '/settings/password'; label: string; detail?: string }) {
  return (
    <Link to={to} className="flex items-center justify-between gap-3 py-2.5 text-sm">
      <span>{label}</span>
      <span className="flex items-center gap-1 text-xs text-muted">
        {detail}
        <span aria-hidden>›</span>
      </span>
    </Link>
  );
}

const AUTO_LOCK = [1, 5, 15, 30, 60, 240];

export function Settings() {
  const navigate = useNavigate();
  const { data: status } = useStatus();
  const { data: connection } = useConnection();
  const update = useRequest('prefs.update');
  const lock = useRequest('vault.lock');
  if (!status) return null;
  const { prefs } = status;
  return (
    <Screen title="Settings">
      <Card className="divide-y divide-line py-1">
        <Row label="Theme">
          <select
            aria-label="Theme"
            className={selectClass}
            value={prefs.theme}
            onChange={(e) => update.mutate({ theme: e.target.value as Theme })}
          >
            <option value="system">System</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </Row>
        <Row label="Auto-lock after">
          <select
            aria-label="Auto-lock after"
            className={selectClass}
            value={prefs.autoLockMinutes}
            onChange={(e) => update.mutate({ autoLockMinutes: Number(e.target.value) })}
          >
            {AUTO_LOCK.map((m) => (
              <option key={m} value={m}>
                {m < 60 ? `${m} min` : `${m / 60} h`}
              </option>
            ))}
          </select>
        </Row>
        <NavRow to="/settings/network" label="Network" detail={connection?.networkName} />
        <NavRow to="/settings/sites" label="Connected sites" />
        <NavRow to="/settings/password" label="Change password" />
      </Card>
      <Button
        variant="secondary"
        busy={lock.isPending}
        onClick={async () => {
          await lock.mutateAsync({});
          await navigate({ to: '/unlock' });
        }}
      >
        Lock wallet
      </Button>
      <p className="mt-auto text-center text-xs text-muted">
        Wika Wallet {browser.runtime.getManifest().version} · Keys never leave this browser.
      </p>
    </Screen>
  );
}

export function NetworkSettings() {
  const { data: status } = useStatus();
  const { data: connection } = useConnection();
  const update = useRequest('prefs.update');
  const [endpoint, setEndpoint] = useState('');
  if (!status) return null;
  const { prefs } = status;
  const ids = [...NETWORKS.map((n) => n.id), ...prefs.customEndpoints.map((e) => `${CUSTOM_NETWORK_PREFIX}${e}`)];
  const error = endpoint && !isValidEndpoint(endpoint) ? 'Use a ws:// or wss:// address' : undefined;

  return (
    <Screen title="Network">
      <ul className="flex flex-col gap-2" role="radiogroup" aria-label="Network">
        {ids.map((id) => {
          const network = getNetwork(id);
          const selected = id === prefs.networkId;
          const custom = id.startsWith(CUSTOM_NETWORK_PREFIX);
          return (
            <li key={id} className={cn('flex items-center gap-2 rounded-xl border p-3', selected ? 'border-brand' : 'border-line')}>
              <button
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => update.mutate({ networkId: id })}
                className="min-w-0 flex-1 text-left"
              >
                <p className="text-sm font-semibold">{network.name}</p>
                <p className="truncate text-xs text-muted">{network.endpoints[0]}</p>
                {selected && connection && (
                  <p className={cn('text-xs', connection.state === 'connected' ? 'text-ok' : 'text-warn')}>{connection.state}</p>
                )}
              </button>
              {custom && (
                <Button
                  variant="ghost"
                  className="px-2 py-1 text-xs"
                  onClick={() =>
                    update.mutate({
                      customEndpoints: prefs.customEndpoints.filter((e) => `${CUSTOM_NETWORK_PREFIX}${e}` !== id),
                      ...(selected ? { networkId: NETWORKS[0]!.id } : {}),
                    })
                  }
                >
                  Remove
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (error || !endpoint) return;
          const trimmed = endpoint.trim();
          update.mutate({
            customEndpoints: [...new Set([...prefs.customEndpoints, trimmed])],
            networkId: `${CUSTOM_NETWORK_PREFIX}${trimmed}`,
          });
          setEndpoint('');
        }}
      >
        <Field label="Custom endpoint" htmlFor="endpoint" error={error}>
          <Input id="endpoint" placeholder="wss://…" value={endpoint} onChange={(e) => setEndpoint(e.target.value)} />
        </Field>
        <Button type="submit" variant="secondary" disabled={!endpoint || !!error}>
          Add and connect
        </Button>
      </form>
    </Screen>
  );
}

export function ConnectedSites() {
  const { data: status } = useStatus();
  const revoke = useRequest('site.revoke');
  const sites = useQuery({ queryKey: ['sites'], queryFn: () => client.request('site.list', {}) });
  const byId = new Map<string, AccountMeta>(status?.accounts.map((a) => [a.id, a]));
  return (
    <Screen title="Connected sites">
      {sites.isPending && <Spinner />}
      {sites.data && Object.keys(sites.data).length === 0 && (
        <p className="text-sm text-muted">No sites are connected. Sites ask for access when you use them with Wika Wallet.</p>
      )}
      <ul className="flex flex-col gap-2">
        {Object.entries(sites.data ?? {}).map(([origin, grant]) => (
          <li key={origin} className="flex items-center gap-3 rounded-xl border border-line bg-surface p-3">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold">{origin}</p>
              <p className="truncate text-xs text-muted">
                {grant.accounts.map((id) => byId.get(id)?.name).filter(Boolean).join(', ') || 'No accounts'}
              </p>
            </div>
            <Button
              variant="ghost"
              className="px-2 py-1 text-xs text-danger"
              onClick={async () => {
                await revoke.mutateAsync({ origin });
                await sites.refetch();
              }}
            >
              Revoke
            </Button>
          </li>
        ))}
      </ul>
    </Screen>
  );
}

export function ChangePassword() {
  const navigate = useNavigate();
  const change = useRequest('vault.changePassword');
  const [oldPassword, setOld] = useState('');
  const [newPassword, setNew] = useState('');
  const [confirm, setConfirm] = useState('');
  const newError = newPassword && newPassword.length < PASSWORD_MIN_LENGTH ? `At least ${PASSWORD_MIN_LENGTH} characters` : undefined;
  const confirmError = confirm && confirm !== newPassword ? 'Passwords do not match' : undefined;
  return (
    <Screen title="Change password">
      <form
        className="flex flex-1 flex-col gap-4"
        onSubmit={async (e) => {
          e.preventDefault();
          await change.mutateAsync({ oldPassword, newPassword });
          await navigate({ to: '/settings' });
        }}
      >
        <Field label="Current password" htmlFor="cur">
          <Input id="cur" type="password" value={oldPassword} onChange={(e) => setOld(e.target.value)} />
        </Field>
        <Field label="New password" htmlFor="new" error={newError}>
          <Input id="new" type="password" value={newPassword} onChange={(e) => setNew(e.target.value)} />
        </Field>
        <PasswordStrength password={newPassword} />
        <Field label="Confirm new password" htmlFor="confirm" error={confirmError}>
          <Input id="confirm" type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </Field>
        {change.error && (
          <Notice tone="danger">{change.error.code === 'WRONG_PASSWORD' ? 'Current password is incorrect' : change.error.message}</Notice>
        )}
        <div className="mt-auto">
          <Button
            block
            type="submit"
            busy={change.isPending}
            disabled={!oldPassword || newPassword.length < PASSWORD_MIN_LENGTH || confirm !== newPassword}
          >
            Change password
          </Button>
        </div>
      </form>
    </Screen>
  );
}
