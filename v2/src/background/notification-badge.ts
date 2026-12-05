import { browser } from 'wxt/browser';
import { notificationBadge } from '@wika/shared/notifications';
import {
  getPrefs,
  getLocal,
  getSession,
  onLocalChanged,
  onSessionChanged,
} from './storage';
import { notificationRequest } from './notifications';
import { discoveryOrigin } from './discovery';
/** One global badge with wallet actions taking priority over inbox unread count.
 * Per-tab auto-like animations remain temporary overrides. Never exposes counts locked. */
let generation = 0;
export async function updateNotificationBadge() {
  const epoch = ++generation;
  const prefs = await getPrefs();
  let text = '',
    color = '#1977a3';
  if (await getSession('vaultKey')) {
    const selected = prefs.selectedAccount;
    const activity = ((await getLocal('activity')) ?? []).filter(
      (e) =>
        e.accountId === selected &&
        e.networkId === prefs.networkId &&
        ['pending', 'sending', 'inBlock', 'unknown'].includes(e.status),
    );
    const selection = await getSession('selectionComments');
    if (activity.length || selection?.length) {
      text = notificationBadge(activity.length + (selection?.length ?? 0));
      color = '#bd6a0a';
    } else {
      const genesis = (await getLocal('activityNetworkGenesis'))?.[
          prefs.networkId
        ],
        account = (await getLocal('accounts'))?.find((a) => a.id === selected);
      if (genesis && account) {
        const scope = JSON.stringify([
            discoveryOrigin(),
            genesis,
            account.publicKey,
          ]),
          cache = (await getLocal('notificationCaches'))?.[scope];
        if (cache?.expiresAt && cache.expiresAt > Date.now())
          text = notificationBadge(cache.view.unreadCount);
      }
    }
  }
  if (epoch !== generation) return;
  if (!(await getSession('vaultKey'))) text = '';
  await browser.action.setBadgeBackgroundColor({ color }).catch(() => {});
  await browser.action.setBadgeText({ text }).catch(() => {});
}
export function registerNotificationSync() {
  const alarm = 'wika-notification-sync';
  browser.alarms.onAlarm.addListener((a) => {
    if (a.name === alarm) void poll();
  });
  onLocalChanged((keys) => {
    if (
      keys.some((k) =>
        ['prefs', 'accounts', 'activity', 'notificationCaches'].includes(k),
      )
    )
      void updateNotificationBadge().catch(() => {});
  });
  onSessionChanged(() => void updateNotificationBadge().catch(() => {}));
  void browser.alarms.create(alarm, { periodInMinutes: 1 });
  async function poll() {
    try {
      if (await getSession('vaultKey'))
        await notificationRequest({ action: 'get', sync: true });
    } catch {
      /* Keep the cached count during an outage. */
    } finally {
      await updateNotificationBadge().catch(() => {});
    }
  }
  void updateNotificationBadge().catch(() => {});
}
