import { CONTENT_SOURCE, PAGE_SOURCE, REFERRER_REQUEST, type ContentResponse, type PageRequest } from '@/shared/bridge';
import type { ServerMessage } from '@/shared/messages';

/** Relays dapp.* requests from the injected provider to the background. */
export default defineContentScript({
  matches: ['http://*/*', 'https://*/*'],
  runAt: 'document_start',
  main() {
    // The popup asks which page led here, to credit its owner as referrer. Only the extension can ask.
    browser.runtime.onMessage.addListener((message: unknown, sender, sendResponse: (value: string | null) => void) => {
      if (sender.id !== browser.runtime.id || (message as { kind?: string } | null)?.kind !== REFERRER_REQUEST) return;
      sendResponse(document.referrer || null);
    });

    window.addEventListener('message', (event: MessageEvent<PageRequest>) => {
      if (event.source !== window || event.data?.source !== PAGE_SOURCE) return;
      const { id, type, payload } = event.data;
      if (typeof id !== 'string' || typeof type !== 'string' || !type.startsWith('dapp.')) return;

      const reply = (response: Omit<ContentResponse, 'source' | 'id'>) =>
        window.postMessage({ source: CONTENT_SOURCE, id, ...response } satisfies ContentResponse, window.location.origin);

      browser.runtime
        .sendMessage({ kind: 'req', id, type, payload })
        .then((res: ServerMessage | undefined) => {
          if (!res || res.kind !== 'res') reply({ ok: false, error: { code: 'INTERNAL', message: 'No response' } });
          else if (res.ok) reply({ ok: true, data: res.data });
          else reply({ ok: false, error: { code: res.error.code, message: res.error.message } });
        })
        .catch((err: unknown) =>
          reply({ ok: false, error: { code: 'INTERNAL', message: err instanceof Error ? err.message : String(err) } }),
        );
    });
  },
});
