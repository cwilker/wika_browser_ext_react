import { browser, type Browser } from 'wxt/browser';
import type { SerializedError } from '@/shared/errors';
import type {
  RequestPayload,
  RequestType,
  ResponseMap,
  ServerMessage,
  Topic,
  TopicDataMap,
  TopicParams,
} from '@/shared/messages';

export class ClientError extends Error {
  readonly code: SerializedError['code'];
  readonly data?: Record<string, unknown>;
  constructor(error: SerializedError) {
    super(error.message);
    this.code = error.code;
    this.data = error.data;
  }
}

type Sub = { topic: Topic; params: unknown; onData: (d: unknown) => void; onError?: (e: ClientError) => void };

/**
 * Typed RPC over one long-lived Port to the background. If the service worker
 * restarts, the port is reopened and every subscription is re-sent.
 */
export class BackgroundClient {
  private port: Browser.runtime.Port | null = null;
  private counter = 0;
  private readonly pending = new Map<string, { resolve: (v: unknown) => void; reject: (e: unknown) => void;timer?:ReturnType<typeof setTimeout> }>();
  private readonly subs = new Map<string, Sub>();

  private ensurePort(): Browser.runtime.Port {
    if (this.port) return this.port;
    const port = browser.runtime.connect({ name: 'ui' });
    port.onMessage.addListener((msg: ServerMessage) => this.onMessage(msg));
    port.onDisconnect.addListener(() => {
      this.port = null;
      for (const [, p] of this.pending) {clearTimeout(p.timer);p.reject(new ClientError({ code: 'INTERNAL', message: 'Wika Wallet disconnected. Check Activity before retrying a payment or comment.' }));}
      this.pending.clear();
      if (this.subs.size) setTimeout(() => this.resubscribe(), 100);
    });
    this.port = port;
    return port;
  }

  private resubscribe(): void {
    const port = this.ensurePort();
    for (const [id, sub] of this.subs) port.postMessage({ kind: 'sub', id, topic: sub.topic, params: sub.params });
  }

  private onMessage(msg: ServerMessage): void {
    if (msg.kind === 'res') {
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);clearTimeout(p.timer);
      if (msg.ok) p.resolve(msg.data);
      else p.reject(new ClientError(msg.error));
    } else if (msg.kind === 'event') {
      this.subs.get(msg.id)?.onData(msg.data);
    } else {
      this.subs.get(msg.id)?.onError?.(new ClientError(msg.error));
    }
  }

  request<T extends RequestType>(type: T, payload: RequestPayload<T>): Promise<ResponseMap[T]> {
    const id = `r${++this.counter}`;
    return new Promise((resolve, reject) => {
      const timer=type==='workspace.read'||type==='workspace.save'?setTimeout(()=>{this.pending.delete(id);reject(new ClientError({code:'INTERNAL',message:'Draft storage did not respond. Keep Wika open or copy your text.'}));},5000):undefined;
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject,timer });
      try{this.ensurePort().postMessage({ kind: 'req', id, type, payload });}
      catch(error){clearTimeout(timer);this.pending.delete(id);reject(error);}
    });
  }

  subscribe<T extends Topic>(
    topic: T,
    params: TopicParams<T>,
    onData: (data: TopicDataMap[T]) => void,
    onError?: (e: ClientError) => void,
  ): () => void {
    const id = `s${++this.counter}`;
    this.subs.set(id, { topic, params, onData: onData as (d: unknown) => void, onError });
    this.ensurePort().postMessage({ kind: 'sub', id, topic, params });
    return () => {
      this.subs.delete(id);
      this.port?.postMessage({ kind: 'unsub', id });
    };
  }
}

export const client = new BackgroundClient();
