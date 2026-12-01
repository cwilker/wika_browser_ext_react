import { browser } from 'wxt/browser';
import { getPrefs } from './storage';
import { getVaultState, lock } from './vault';

const ALARM = 'autolock';
const TOUCH_THROTTLE_MS = 30_000;
let lastTouch = 0;

/** Push the auto-lock deadline back; called on every request from the user's own UI. */
export async function touch(force = false): Promise<void> {
  const now = Date.now();
  if (!force && now - lastTouch < TOUCH_THROTTLE_MS) return;
  lastTouch = now;
  if ((await getVaultState()) !== 'unlocked') return;
  const { autoLockMinutes } = await getPrefs();
  if (autoLockMinutes === 0) {
    await browser.alarms.clear(ALARM);
    return;
  }
  // Alarms survive worker suspension, unlike setTimeout.
  await browser.alarms.create(ALARM, { delayInMinutes: autoLockMinutes });
}

export function registerAutoLock(): void {
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === ALARM) void getPrefs().then(({ autoLockMinutes }) => {
      if (autoLockMinutes > 0) return lock();
    });
  });
  // storage.session is already cleared on browser exit; lock explicitly too.
  browser.runtime.onStartup.addListener(() => void lock());
}

export async function cancelAutoLock(): Promise<void> {
  lastTouch = 0;
  await browser.alarms.clear(ALARM);
}
