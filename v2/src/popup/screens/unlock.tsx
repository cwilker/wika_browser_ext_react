import { useNavigate } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { PASSWORD_MIN_LENGTH } from '@/shared/messages';
import { shortAddress } from '@/shared/units';
import type { LegacyAccount } from '@/shared/types';
import { client } from '@/ui/client';
import { Button, Card, ConfirmDialog, Field, Identicon, Input, Notice } from '@/ui/components';
import { Logo } from '@/ui/icons';
import { useRequest, useStatus } from '@/ui/hooks';
import { PasswordStrength } from '@/ui/PasswordStrength';
import { Screen } from '../layout';
import { useUi } from '../store';

export function UnlockForm({ onUnlocked }: { onUnlocked?: () => void }) {
  const unlock = useRequest('vault.unlock');
  const [password, setPassword] = useState('');
  const [retryAt, setRetryAt] = useState(0);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    if (retryAt <= now) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [retryAt, now]);

  const waiting = retryAt > now;
  const error = unlock.error;

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          await unlock.mutateAsync({ password });
          setPassword('');
          onUnlocked?.();
        } catch (err) {
          const retryAfterMs = (err as { data?: { retryAfterMs?: number } }).data?.retryAfterMs;
          // After a wrong password the next attempt is delayed; show the countdown up front.
          setRetryAt(Date.now() + (retryAfterMs ?? 1000));
          setNow(Date.now());
        }
      }}
    >
      <Field label="Password" htmlFor="unlock-pw">
        <Input
          id="unlock-pw"
          type="password"
          autoFocus
          autoComplete="current-password"
          value={password}
          aria-invalid={!!error}
          onChange={(e) => setPassword(e.target.value)}
        />
      </Field>
      {error && (
        <p role="alert" className="text-xs text-danger">
          {error.code === 'WRONG_PASSWORD' ? 'Incorrect password' : error.message}
          {waiting && ` · try again in ${Math.ceil((retryAt - now) / 1000)} s`}
        </p>
      )}
      <Button block type="submit" busy={unlock.isPending} disabled={!password || waiting}>
        Unlock
      </Button>
    </form>
  );
}

export function Unlock() {
  const navigate = useNavigate();
  const reset = useRequest('vault.reset');
  const [forgotOpen, setForgotOpen] = useState(false);
  const [understood, setUnderstood] = useState(false);
  return (
    <Screen>
      <div className="flex flex-1 flex-col justify-center gap-6">
        <div className="text-center">
          <div className="mb-3 flex justify-center"><Logo size={52} /></div>
          <h1 className="text-xl font-bold">Welcome back</h1>
          <p className="text-sm text-muted">Enter your password to unlock Wika Wallet.</p>
        </div>
        <UnlockForm onUnlocked={() => void navigate({ to: '/' })} />
        <Button variant="ghost" onClick={() => setForgotOpen(true)}>
          Forgot password?
        </Button>
      </div>
      <ConfirmDialog open={forgotOpen} onOpenChange={setForgotOpen} title="Forgot your password?">
        <p>
          Wika cannot recover your password. To regain access, reset the wallet, which removes every account from this
          browser, then import each account again with its recovery phrase.
        </p>
        <label className="flex items-start gap-2 text-xs">
          <input type="checkbox" checked={understood} onChange={(e) => setUnderstood(e.target.checked)} />
          I have the recovery phrases for my accounts, or accept losing access to them.
        </label>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={() => setForgotOpen(false)}>
            Cancel
          </Button>
          <Button
            block
            variant="danger"
            disabled={!understood}
            busy={reset.isPending}
            onClick={async () => {
              await reset.mutateAsync({});
              setForgotOpen(false);
              await navigate({ to: '/welcome' });
            }}
          >
            Reset wallet
          </Button>
        </div>
      </ConfirmDialog>
    </Screen>
  );
}

/** One-time upgrade of accounts created by the pre-2.0 extension. */
export function Upgrade() {
  const navigate = useNavigate();
  const { data: status } = useStatus();
  const dismiss = useUi((s) => s.dismissUpgrade);
  const migrate = useRequest('legacy.migrate');
  const dismissOne = useRequest('legacy.dismiss');
  const [legacy, setLegacy] = useState<LegacyAccount[] | null>(null);
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [failedKeys, setFailedKeys] = useState<Set<string>>(new Set());
  const [migratedCount, setMigratedCount] = useState(0);

  const refresh = () => void client.request('legacy.list', {}).then(setLegacy);
  useEffect(refresh, []);

  const needsVault = status?.state === 'none';
  const newPasswordError =
    needsVault && newPassword && newPassword.length < PASSWORD_MIN_LENGTH
      ? `At least ${PASSWORD_MIN_LENGTH} characters`
      : needsVault && confirm && confirm !== newPassword
        ? 'Passwords do not match'
        : undefined;
  const canSubmit = !!oldPassword && (!needsVault || (newPassword.length >= PASSWORD_MIN_LENGTH && confirm === newPassword));

  const finish = async () => {
    dismiss();
    await navigate({ to: '/' });
  };

  if (legacy && legacy.length === 0) {
    return (
      <Screen title="Upgrade complete" back={false}>
        <Notice tone="ok">
          {migratedCount ? `${migratedCount} account${migratedCount === 1 ? '' : 's'} upgraded.` : 'Nothing left to upgrade.'}
        </Notice>
        <div className="mt-auto">
          <Button block onClick={finish}>
            Continue
          </Button>
        </div>
      </Screen>
    );
  }

  return (
    <Screen title="Upgrade your wallet" back={false}>
      <p className="text-sm text-muted">
        This version stores accounts with stronger encryption. Enter the password you used in the previous version to
        move these accounts over.
      </p>
      <div className="flex flex-col gap-2">
        {legacy?.map((a) => (
          <Card key={a.key} className="flex items-center gap-3 p-3">
            <Identicon address={a.address} />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold">{a.name}</p>
              <p className="font-mono text-xs text-muted">{shortAddress(a.address)}</p>
            </div>
            {failedKeys.has(a.key) && (
              <Button
                variant="ghost"
                className="px-2 py-1 text-xs"
                onClick={async () => {
                  await dismissOne.mutateAsync({ key: a.key });
                  refresh();
                }}
              >
                Remove
              </Button>
            )}
          </Card>
        ))}
      </div>
      <Field label="Previous password" htmlFor="old-pw">
        <Input id="old-pw" type="password" value={oldPassword} onChange={(e) => setOldPassword(e.target.value)} />
      </Field>
      {needsVault && (
        <>
          <Field label="New password (at least 8 characters)" htmlFor="new-pw" error={newPasswordError}>
            <Input id="new-pw" type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
          </Field>
          <PasswordStrength password={newPassword} />
          <Field label="Confirm new password" htmlFor="new-pw2">
            <Input id="new-pw2" type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          </Field>
        </>
      )}
      {failedKeys.size > 0 && (
        <Notice tone="warn">
          {failedKeys.size} account{failedKeys.size === 1 ? '' : 's'} could not be opened with that password. Try the
          password you used when creating {failedKeys.size === 1 ? 'it' : 'them'}, or import with the recovery phrase
          and remove the old copy.
        </Notice>
      )}
      {migrate.error && <Notice tone="danger">{migrate.error.message}</Notice>}
      <div className="mt-auto flex gap-2">
        <Button variant="secondary" onClick={finish}>
          Later
        </Button>
        <Button
          block
          disabled={!canSubmit}
          busy={migrate.isPending}
          onClick={async () => {
            const result = await migrate.mutateAsync({ oldPassword, newPassword: needsVault ? newPassword : undefined });
            setMigratedCount((n) => n + result.migrated.length);
            setFailedKeys(new Set(result.failed.map((f) => f.key)));
            setOldPassword('');
            refresh();
          }}
        >
          Upgrade
        </Button>
      </div>
    </Screen>
  );
}
