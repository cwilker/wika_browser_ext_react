import { reconcileClaimOperations } from "@/background/claim-activity";
import { registerAutoLock } from '@/background/autolock';
import { bus } from '@/background/bus';
import { ensureCrypto } from '@/background/keyring';
import { runStartupMigrations } from '@/background/migration';
import { ensureChain, gateOnStartup, registerRouter } from '@/background/router';
import { registerApprovalWindowCleanup } from '@/background/sites';
import { getActivity, onLocalChanged, restrictSessionAccess } from '@/background/storage';
import { reconcile } from '@/background/tx';

export default defineBackground({
  type: 'module',
  main() {
    // Listeners must be registered synchronously so a wake-up event is not missed.
    registerRouter();
    registerAutoLock();
    registerApprovalWindowCleanup();
    onLocalChanged((keys) => {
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

    void startup.then(async () => {
      const inFlight = (await getActivity()).some((e) => ['pending', 'sending', 'inBlock'].includes(e.status));
      if (inFlight) {
        await ensureChain();
        await reconcile();
      }
    });
  },
});
