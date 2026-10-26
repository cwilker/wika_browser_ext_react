import { CONTENT_SOURCE, PAGE_SOURCE, type ContentResponse, type PageRequest } from '@/shared/bridge';

/**
 * window.injectedWeb3.wika, compatible with @polkadot/extension-dapp. Runs in
 * the page's world, so it holds nothing secret and trusts nothing it receives
 * beyond matching ids; every decision is made in the background.
 */
export default defineContentScript({
  matches: ['http://*/*', 'https://*/*'],
  runAt: 'document_start',
  world: 'MAIN',
  main() {
    const pending = new Map<string, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
    let counter = 0;

    window.addEventListener('message', (event: MessageEvent<ContentResponse>) => {
      if (event.source !== window || event.data?.source !== CONTENT_SOURCE) return;
      const handler = pending.get(event.data.id);
      if (!handler) return;
      pending.delete(event.data.id);
      if (event.data.ok) handler.resolve(event.data.data);
      else handler.reject(new Error(event.data.error?.message ?? 'Request failed'));
    });

    function send<T>(type: string, payload: unknown = {}): Promise<T> {
      const id = `${Date.now()}.${++counter}`;
      return new Promise<T>((resolve, reject) => {
        pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
        const message: PageRequest = { source: PAGE_SOURCE, id, type, payload };
        window.postMessage(message, window.location.origin);
      });
    }

    type Account = { address: string; name?: string; type?: string };

    const injected = {
      accounts: {
        get: () => send<Account[]>('dapp.accounts'),
        subscribe: (cb: (accounts: Account[]) => void) => {
          let active = true;
          send<Account[]>('dapp.accounts').then((a) => active && cb(a), () => active && cb([]));
          return () => {
            active = false;
          };
        },
      },
      signer: {
        signPayload: (payload: unknown) => send<{ id: number; signature: string }>('dapp.signPayload', { payload }),
        signRaw: (payload: unknown) => send<{ id: number; signature: string }>('dapp.signRaw', { payload }),
      },
    };

    const w = window as unknown as { injectedWeb3?: Record<string, unknown> };
    w.injectedWeb3 = w.injectedWeb3 ?? {};
    w.injectedWeb3.wika = {
      // The page world has no extension APIs, so the version is baked in at build time.
      version: import.meta.env.WIKA_VERSION ?? '2',
      enable: async (appName: string) => {
        await send('dapp.enable', { appName: String(appName ?? '').slice(0, 100) });
        return injected;
      },
    };
  },
});
