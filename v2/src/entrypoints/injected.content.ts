import type { ResponseMap } from '@/shared/messages';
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
    const pending = new Map<string, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: number }>();
    let counter = 0;

    window.addEventListener('message', (event: MessageEvent<ContentResponse>) => {
      if (event.source !== window || event.data?.source !== CONTENT_SOURCE) return;
      const handler = pending.get(event.data.id);
      if (!handler) return;
      pending.delete(event.data.id);
      window.clearTimeout(handler.timer);
      if (event.data.ok) handler.resolve(event.data.data);
      else handler.reject(new Error(event.data.error?.message ?? 'Request failed'));
    });

    function send<T>(type: string, payload: unknown = {}): Promise<T> {
      const id = `${Date.now()}.${++counter}`;
      return new Promise<T>((resolve, reject) => {
        const comment = type === 'dapp.publishComment' || type === 'dapp.purchase' || type === 'dapp.submitComment' || type === 'dapp.submitPageTags';
        const approval = type === 'dapp.bookmarks' || type === 'dapp.enable' || type === 'dapp.signPayload' || type === 'dapp.signRaw' || type === 'dapp.authorizeCommentUpload';
        const timer = window.setTimeout(() => {
          pending.delete(id);
          reject(new Error(comment ? 'Check Wika Wallet Activity for the comment transaction before trying again.' : approval
            ? 'Wallet approval timed out. Reload Discovery if you just updated the extension, then try again.'
            : 'Wika Wallet did not respond. Reload Discovery and try again.'));
        }, comment ? 230_000 : approval ? 125_000 : 20_000);
        pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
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
      bookmarks: (payload: unknown) => send<ResponseMap['dapp.bookmarks']>('dapp.bookmarks',payload),
      openExplore: (payload: unknown) => send<ResponseMap['dapp.openExplore']>('dapp.openExplore',payload),
      startStumble: (payload: unknown) => send<ResponseMap['dapp.startStumble']>('dapp.startStumble',payload),
      discoveryLikes: (genesisHash: string, urls: string[]) =>
        send<ResponseMap['dapp.discoveryLikes']>('dapp.discoveryLikes', { genesisHash, urls }),
      reviewSharedLike: (request: string | { url: string; genesisHash: string; hostReferral?: import("@wika/core").ReferralEnvelope }) =>
        send<{ ok: true; opened: boolean; submitted?: boolean }>('dapp.reviewSharedLike', typeof request === 'string' ? { token: request } : request),
      purchase: (order: unknown) => send<ResponseMap['dapp.purchase']>('dapp.purchase', {order}),
      getAccounts: injected.accounts.get,
      jumpToQuote: (quote: unknown) => send<ResponseMap['dapp.jumpToQuote']>('dapp.jumpToQuote', {quote}),
      authorizeCommentUpload: (payload: unknown) =>
        send<ResponseMap['dapp.authorizeCommentUpload']>('dapp.authorizeCommentUpload', payload),
      submitPageTags: (payload: unknown) => send<ResponseMap['dapp.submitPageTags']>('dapp.submitPageTags', { payload }),
      publishComment: (input: unknown) => send<ResponseMap['dapp.publishComment']>('dapp.publishComment', input),
      submitComment: (payload: unknown, preview?: unknown) => send<ResponseMap['dapp.submitComment']>('dapp.submitComment', { payload, preview }),
      reopenApproval: () => send<ResponseMap['dapp.reopenApproval']>('dapp.reopenApproval'),
      enable: async (appName: string) => {
        await send('dapp.enable', { appName: String(appName ?? '').slice(0, 100) });
        return injected;
      },
    };
  },
});
