import {EXPLORE_CHANGED,EXPLORE_SYNC,exploreSelectionSchema,saveExploreSelection} from '@wika/shared/explore';
import {PREFERENCE_SYNC,PREFERENCE_CHANGED,PREFERENCES_KEY,validatePreferences,readPreferences} from '@/shared/feed-preferences';
import { jumpInDocument } from '@/shared/quote-document';
import { QUOTE_JUMP, validPassageQuote } from '@/shared/comment-quote';
import { normalizeUrl } from '@/shared/url';
import { DISCOVERY_FETCH_REQUEST, discoveryFetchSchema, discoveryRequest } from '@/shared/discovery-transport';
import { COMMENT_HISTORY_REQUEST, CONTENT_SOURCE, DISCUSSION_PAGE_REQUEST, PAGE_SOURCE, REFERRER_REQUEST, type ContentResponse, type PageRequest } from '@/shared/bridge';
import type { ServerMessage } from '@/shared/messages';

/** Relays dapp.* requests from the injected provider to the background. */
export default defineContentScript({
  matches: ['http://*/*', 'https://*/*'],
  runAt: 'document_start',
  main() {
    const discovery=import.meta.env.WXT_DISCOVERY_URL;
    if(window.top===window&&discovery&&location.origin===new URL(discovery).origin) {
      browser.runtime.onMessage.addListener((message:unknown,sender,respond:(value:unknown)=>void)=>{
        if(sender.id!==browser.runtime.id||!message||typeof message!=='object'||!('kind' in message)||message.kind!==EXPLORE_SYNC||!('selection' in message))return;
        const parsed=exploreSelectionSchema.safeParse(message.selection);
        if(!parsed.success){respond({ok:false});return;}
        try {
          saveExploreSelection(parsed.data,sessionStorage);
          window.dispatchEvent(new Event(EXPLORE_CHANGED));
          respond({ok:true});
        }catch{respond({ok:false});}
      });
      const apply=(raw:unknown,userInitiated:boolean)=>{
        const value=validatePreferences(raw);if(!value)return false;
        try {
          const previous=localStorage.getItem(PREFERENCES_KEY);
          const next=JSON.stringify(value);
          if(previous!==next) {
            localStorage.setItem(PREFERENCES_KEY,next);
            window.dispatchEvent(new CustomEvent(PREFERENCE_CHANGED,{detail:{apply:userInitiated}}));
          }
          return true;
        }catch{return false;}
      };
      const sync=()=>{
        void browser.runtime.sendMessage({kind:PREFERENCE_SYNC,value:readPreferences()}).then((response:unknown)=>{
          if(response&&typeof response==='object'&&'ok' in response&&response.ok&&'value' in response)apply(response.value,false);
        }).catch(()=>{});
      };
      sync();window.addEventListener(PREFERENCE_CHANGED,sync);
      browser.runtime.onMessage.addListener((message:unknown,sender,respond:(value:unknown)=>void)=>{
        if(sender.id!==browser.runtime.id||!message||typeof message!=='object'||!('kind' in message)||message.kind!==PREFERENCE_SYNC||!('action' in message)||message.action!=='apply'||!('value' in message))return;
        respond({ok:apply(message.value,true)});
      });
    }
    browser.runtime.onMessage.addListener((message:unknown,sender,sendResponse:(value:unknown)=>void)=>{
      if(sender.id!==browser.runtime.id || window.top!==window || !message || typeof message!=='object' || !('kind' in message) || message.kind!==QUOTE_JUMP || !('quote' in message) || !validPassageQuote(message.quote) || normalizeUrl(location.href)!==message.quote.source) return;
      jumpInDocument(document,message.quote).then(sendResponse,()=>sendResponse({status:'missing',message:'Could not inspect this passage.'}));
      return true;
    });
    browser.runtime.onMessage.addListener((message: unknown, sender, sendResponse: (value: unknown) => void) => {
      if (sender.id !== browser.runtime.id || window.top !== window ||
          (message as { kind?: string } | null)?.kind !== DISCUSSION_PAGE_REQUEST) return;
      const configured = import.meta.env.WXT_DISCOVERY_URL;
      if (!configured || location.origin !== new URL(configured).origin) return;
      sendResponse({ url: location.href, page: document.querySelector<HTMLLinkElement>('link[rel="wika-discussion"]')?.getAttribute('href') ?? null });
    });
    // The popup asks which page led here, to credit its owner as referrer. Only the extension can ask.
    browser.runtime.onMessage.addListener((message: unknown, sender, sendResponse: (value: string | null) => void) => {
      if (sender.id !== browser.runtime.id || (message as { kind?: string } | null)?.kind !== REFERRER_REQUEST) return;
      sendResponse(document.referrer || null);
    });

    browser.runtime.onMessage.addListener((message: unknown, sender, sendResponse: (value: unknown) => void) => {
      if (sender.id !== browser.runtime.id || window.top !== window || !message || typeof message !== 'object') return;
      const { kind, genesis, address } = message as { kind?: string; genesis?: string; address?: string };
      const discovery = import.meta.env.WXT_DISCOVERY_URL;
      if (kind !== COMMENT_HISTORY_REQUEST || !discovery || new URL(discovery).origin !== location.origin ||
          typeof genesis !== 'string' || !/^0x[0-9a-f]{64}$/.test(genesis) ||
          typeof address !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]{46,48}$/.test(address)) return;
      const query = new URLSearchParams({ genesis, address });
      fetch('/api/comment-history?' + query, { signal: AbortSignal.timeout(8000), credentials: 'omit', redirect: 'error' })
        .then(response => response.ok ? response.json() : response.status === 404 ? [] : null)
        .then(sendResponse, () => sendResponse(null));
      return true;
    });

    browser.runtime.onMessage.addListener((message: unknown, sender, sendResponse: (value: unknown) => void) => {
      const configured = import.meta.env.WXT_DISCOVERY_URL;
      if (sender.id !== browser.runtime.id || window.top !== window || !configured || location.origin !== new URL(configured).origin ||
          !message || typeof message !== 'object' || !('kind' in message) || message.kind !== DISCOVERY_FETCH_REQUEST || !('input' in message)) return;
      const parsed = discoveryFetchSchema.safeParse(message.input);
      if (!parsed.success) return;
      const { path, init } = discoveryRequest(parsed.data);
      fetch(path, { ...init, signal: AbortSignal.timeout(10000) }).then(async response => {
        const text = await response.text();
        if (text.length > 600000) throw new Error('Response too large');
        return { status: response.status, body: JSON.parse(text) as unknown };
      }).then(sendResponse, () => sendResponse(null));
      return true;
    });

    let likeClick: { url: string; at: number } | undefined;
    let stumbleClick = -Infinity;
    window.addEventListener('click', event => {
      if (!event.isTrusted) return;
      if(event.composedPath().some(node=>node instanceof HTMLButtonElement&&node.hasAttribute('data-wika-stumble')))stumbleClick=performance.now();
      const button = event.composedPath().find(node =>
        node instanceof HTMLButtonElement && node.hasAttribute('data-wika-like'));
      likeClick = button instanceof HTMLButtonElement
        ? { url: button.getAttribute('data-wika-like')!, at: performance.now() }
        : undefined;
    }, { capture: true });

    window.addEventListener('message', (event: MessageEvent<PageRequest>) => {
      if (event.source !== window || event.data?.source !== PAGE_SOURCE) return;
      const { id, type, payload } = event.data;
      if (typeof id !== 'string' || typeof type !== 'string' || !type.startsWith('dapp.')) return;

      const reply = (response: Omit<ContentResponse, 'source' | 'id'>) =>
        window.postMessage({ source: CONTENT_SOURCE, id, ...response } satisfies ContentResponse, window.location.origin);

      if(type==='dapp.startStumble'&&(!navigator.userActivation.isActive||window.top!==window||performance.now()-stumbleClick>1000)) {
        reply({ok:false,error:{code:'FORBIDDEN',message:'Click Explore on Wika Discovery to begin.'}});return;
      }

      if (type === 'dapp.jumpToQuote' && (!navigator.userActivation.isActive || window.top!==window)) {
        reply({ok:false,error:{code:'FORBIDDEN',message:'Click Jump to quote to navigate.'}});return;
      }

      if (type === 'dapp.reviewSharedLike' && !navigator.userActivation.isActive) {
        reply({ ok: false, error: { code: 'FORBIDDEN', message: 'Click Like to open Wika Wallet.' } });
        return;
      }

      if (type === 'dapp.reopenApproval' && !navigator.userActivation.isActive) {
        reply({ ok: false, error: { code: 'FORBIDDEN', message: 'Click Open Wika Wallet to review the request.' } });
        return;
      }

      let request = payload;
      if(type==='dapp.startStumble'&&payload&&typeof payload==='object') {request={...payload,gesture:true};stumbleClick=-Infinity;}
      if (type === 'dapp.reviewSharedLike' && payload && typeof payload === 'object') {
        const url = (payload as { url?: unknown }).url;
        const eligible = window.top === window && likeClick && likeClick.url === url
          && performance.now() - likeClick.at < 1000;
        likeClick = undefined;
        request = { ...payload, likeClick: Boolean(eligible) };
      }

      browser.runtime
        .sendMessage({ kind: 'req', id, type, payload: request })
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
