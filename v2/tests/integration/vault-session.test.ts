import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { createWalletWithAccount, loadBackground, PASSWORD } from './helpers';

afterEach(() => vi.useRealTimers());

describe('vault lifecycle', () => {
  it('starts with no vault, then create → lock → unlock', async () => {
    const bg = await loadBackground();
    expect((await bg.call<{ state: string }>('vault.status')).state).toBe('none');
    await createWalletWithAccount(bg);
    expect((await bg.call<{ state: string }>('vault.status')).state).toBe('unlocked');

    await bg.call('vault.lock');
    expect((await bg.call<{ state: string }>('vault.status')).state).toBe('locked');
    await expect(bg.call('account.revealSeed', { id: 'x', password: PASSWORD })).rejects.toMatchObject({ code: 'LOCKED' });

    const status = await bg.call<{ state: string; accounts: unknown[] }>('vault.unlock', { password: PASSWORD });
    expect(status.state).toBe('unlocked');
    expect(status.accounts).toHaveLength(1);
  });

  it('refuses a second vault', async () => {
    const bg = await loadBackground();
    await bg.call('vault.create', { password: PASSWORD });
    await expect(bg.call('vault.create', { password: PASSWORD })).rejects.toMatchObject({ code: 'VAULT_EXISTS' });
  });

  it('rejects short passwords at the boundary', async () => {
    const bg = await loadBackground();
    await expect(bg.call('vault.create', { password: '' })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await expect(bg.call('vault.create', { password: '1234567' })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('backs off exponentially after wrong passwords', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const bg = await loadBackground();
    await createWalletWithAccount(bg);
    await bg.call('vault.lock');

    await expect(bg.call('vault.unlock', { password: 'nope-nope' })).rejects.toMatchObject({ code: 'WRONG_PASSWORD' });
    await expect(bg.call('vault.unlock', { password: PASSWORD })).rejects.toMatchObject({ code: 'RATE_LIMITED' });

    vi.advanceTimersByTime(1100);
    await expect(bg.call('vault.unlock', { password: 'nope-nope' })).rejects.toMatchObject({ code: 'WRONG_PASSWORD' });
    vi.advanceTimersByTime(1100);
    // Second failure waits 2 s, not 1 s.
    await expect(bg.call('vault.unlock', { password: PASSWORD })).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    vi.advanceTimersByTime(1000);
    await expect(bg.call('vault.unlock', { password: PASSWORD })).resolves.toMatchObject({ state: 'unlocked' });
  });

  it('caps the backoff at 60 s', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const bg = await loadBackground();
    await bg.storage.setSession({ unlockFailures: { count: 20, until: 0 } });
    await createWalletWithAccount(bg);
    await bg.call('vault.lock');
    await expect(bg.call('vault.unlock', { password: 'nope-nope' })).rejects.toMatchObject({ code: 'WRONG_PASSWORD' });
    const failures = await bg.storage.getSession('unlockFailures');
    expect(failures!.until - Date.now()).toBe(60_000);
  });

  it('survives a worker restart within the session', async () => {
    let bg = await loadBackground();
    const { account } = await createWalletWithAccount(bg);
    bg = await loadBackground();
    expect((await bg.call<{ state: string }>('vault.status')).state).toBe('unlocked');
    // Secrets are usable without re-entering the password.
    await expect(bg.call('account.exportJson', { id: account.id, password: PASSWORD })).resolves.toBeTruthy();
  });

  it('stays locked while the session key is being removed', async () => {
    const bg = await loadBackground();
    await createWalletWithAccount(bg);
    const remove = fakeBrowser.storage.session.remove.bind(fakeBrowser.storage.session);
    let finishRemoval!: () => void;
    const removal = new Promise<void>(resolve => { finishRemoval = resolve; });
    const delayed = vi.spyOn(fakeBrowser.storage.session, 'remove').mockImplementationOnce(async keys => {
      await removal;
      await remove(keys);
    });
    const locking = bg.vault.lock();
    try {
      expect(await bg.storage.getSession('vaultKey')).toBeTruthy();
      expect(await bg.vault.getVaultState()).toBe('locked');
      await expect(bg.vault.requireUnlocked()).rejects.toMatchObject({ code: 'LOCKED' });
    } finally {
      finishRemoval();
      await locking;
      delayed.mockRestore();
    }
  });

  it('locks after a browser restart (session storage cleared)', async () => {
    let bg = await loadBackground();
    await createWalletWithAccount(bg);
    await fakeBrowser.storage.session.clear();
    bg = await loadBackground();
    expect((await bg.call<{ state: string }>('vault.status')).state).toBe('locked');
  });

  it('auto-locks when the alarm fires', async () => {
    const bg = await loadBackground();
    bg.autolock.registerAutoLock();
    await createWalletWithAccount(bg);
    const alarm = await fakeBrowser.alarms.get('autolock');
    expect(alarm).toBeDefined();
    await fakeBrowser.alarms.onAlarm.trigger(alarm!);
    await vi.waitFor(async () => expect((await bg.call<{ state: string }>('vault.status')).state).toBe('locked'));
  });

  it('honors the auto-lock preference', async () => {
    const bg = await loadBackground();
    await createWalletWithAccount(bg);
    await bg.call('prefs.update', { autoLockMinutes: 5 });
    const alarm = await fakeBrowser.alarms.get('autolock');
    expect(alarm!.scheduledTime - Date.now()).toBeLessThanOrEqual(5 * 60_000);
    expect(alarm!.scheduledTime - Date.now()).toBeGreaterThan(4 * 60_000);
  });

  it('changes the password', async () => {
    const bg = await loadBackground();
    await createWalletWithAccount(bg);
    await bg.call('vault.changePassword', { oldPassword: PASSWORD, newPassword: 'a brand new one' });
    await bg.call('vault.lock');
    await expect(bg.call('vault.unlock', { password: 'a brand new one' })).resolves.toMatchObject({ state: 'unlocked' });
  });

  it('reset wipes everything', async () => {
    const bg = await loadBackground();
    await createWalletWithAccount(bg);
    const status = await bg.call<{ state: string; accounts: unknown[] }>('vault.reset');
    expect(status).toMatchObject({ state: 'none', accounts: [] });
    expect(await bg.storage.getSession('vaultKey')).toBeUndefined();
  });
});
