import { fakeBrowser } from 'wxt/testing/fake-browser';
import { vi } from 'vitest';

export const PASSWORD = 'correct horse battery';

/** Fresh background modules, as after an MV3 worker restart. Storage persists. */
export async function loadBackground() {
  vi.resetModules();
  const vault = await import('@/background/vault');
  vault.setKdfParamsForTesting({ N: 1024, r: 8, p: 1 });
  const router = await import('@/background/router');
  const autolock = await import('@/background/autolock');
  const sites = await import('@/background/sites');
  const migration = await import('@/background/migration');
  const storage = await import('@/background/storage');
  const call = <T = unknown>(type: string, payload: unknown = {}) =>
    router.dispatch(type, payload, { trusted: true }) as Promise<T>;
  const page = async <T = unknown>(origin: string, type: string, payload: unknown = {},
    context?: { tabId: number; frameId: number; url: string }) => {
    if (!context && ['dapp.enable', 'dapp.signPayload', 'dapp.signRaw'].includes(type)) {
      const tab = await fakeBrowser.tabs.create({ url: origin + '/', active: true });
      context = { tabId: tab.id!, frameId: 0, url: tab.url! };
    }
    return router.dispatch(type, payload, { trusted: false, origin, ...context }) as Promise<T>;
  };
  return { vault, router, autolock, sites, migration, storage, call, page };
}

export type Background = Awaited<ReturnType<typeof loadBackground>>;

export async function createWalletWithAccount(bg: Background, name = 'Main') {
  await bg.call('vault.create', { password: PASSWORD });
  const { mnemonic } = await bg.call<{ mnemonic: string }>('account.generateMnemonic');
  const account = await bg.call<{ id: string; address: string }>('account.add', { source: 'generated', name, mnemonic });
  return { mnemonic, account };
}
