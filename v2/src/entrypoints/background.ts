import {registerWalletDisplay} from '@/background/wallet-display';
import {registerNotificationSync} from '@/background/notification-badge';
import {registerReferralCache} from '@/background/referral-cache';
import { registerSelectionComments } from '@/background/selection-comments';
import { reconcileAutoLikes, registerAutoLikeReconciliation } from '@/background/auto-like';
import { reconcileClaimOperations } from "@/background/claim-activity";
import { registerAutoLock } from '@/background/autolock';
import { bus } from '@/background/bus';
import { ensureCrypto } from '@/background/keyring';
import { runStartupMigrations } from '@/background/migration';
import { ensureChain, gateOnStartup, registerRouter } from '@/background/router';
import { getActivity, onLocalChanged, restrictSessionAccess } from '@/background/storage';
import { reconcile } from '@/background/tx';

export default defineBackground({
  type: 'module',
  main() {
    // Listeners must be registered synchronously so a wake-up event is not missed.
    registerRouter();
    registerWalletDisplay();
    registerNotificationSync();
    registerReferralCache();
    registerSelectionComments();
    registerAutoLock();
    registerAutoLikeReconciliation();
    onLocalChanged((keys) => {
      if (keys.includes('claimOperations')) bus.emit('claimActivity');
      if (keys.some((k) => ['vault', 'accounts', 'prefs', 'legacyAccounts'].includes(k))) bus.emit('status');
    });

    const startup = (async () => {
      await restrictSessionAccess();
      await runStartupMigrations();
      await ensureCrypto();
      await reconcileClaimOperations();
    })();
    // Requests wait for migrations so they never see the legacy schema.
    gateOnStartup(startup);

    void startup.then(reconcileAutoLikes).catch(() => {});
    void startup.then(async () => {
      const inFlight = (await getActivity()).some((e) => ['pending', 'sending', 'inBlock'].includes(e.status)||(e.params.kind==='generic'&&e.status==='unknown'));
      if (inFlight) {
        await ensureChain();
        await reconcile();
      }
    });
  },
});
