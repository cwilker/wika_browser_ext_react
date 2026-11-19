import { claimActivity } from './claim-activity';
import { nativeClaims } from './claims';
import { mnemonicGenerate } from '@polkadot/util-crypto';
import { browser, type Browser } from 'wxt/browser';
import { serializeError, WalletError } from '@/shared/errors';
import {
  clientMessageSchema,
  DAPP_REQUESTS,
  isRequestType,
  isTopic,
  requestSchemas,
  SECRET_REQUESTS,
  subscriptionSchemas,
  type DebugSnapshot,
  type ParsedPayload,
  type RequestType,
  type ResponseMap,
  type ServerMessage,
  type Topic,
} from '@/shared/messages';
import {
  addAccount,
  getAccount,
  getStatus,
  forgetAccount,
  previewAccount,
  renameAccount,
  resetWallet,
  selectAccount,
  updatePrefs,
} from './accounts';
import { cancelAutoLock, touch } from './autolock';
import { bus } from './bus';
import { chain } from './chain';
import { ensureCrypto, exportJson, getMnemonic } from './keyring';
import { dismissLegacy, listLegacy, migrateLegacy } from './migration';
import {
  dappAccounts,
  dappEnable,
  dappSignPayload,
  dappSignRaw,
  listApprovals,
  resolveApproval,
  revokeSite,
} from './sites';
import { getActivity, getPrefs, getRawLocal, getSites } from './storage';
import { estimate, getEntry, submit } from './tx';
import { changePassword, createVault, lock, unlock, verifyPassword } from './vault';

type Context = { origin?: string; tabId?: number; frameId?: number };
type Handler<T extends RequestType> = (payload: ParsedPayload<T>, ctx: Context) => Promise<ResponseMap[T]>;

function requireOrigin(ctx: Context): string {
  if (!ctx.origin) throw new WalletError('FORBIDDEN', 'Missing origin');
  return ctx.origin;
}

/** Connect lazily: the worker wakes for many reasons that do not need the chain. */
export async function ensureChain(): Promise<void> {
  await chain.use((await getPrefs()).networkId);
}

const handlers: { [T in RequestType]: Handler<T> } = {
  'vault.status': () => getStatus(),
  'vault.create': async ({ password }) => {
    await createVault(password);
    await touch(true);
    return getStatus();
  },
  'vault.unlock': async ({ password }) => {
    await unlock(password);
    await touch(true);
    return getStatus();
  },
  'vault.lock': async () => {
    await lock();
    await cancelAutoLock();
    return getStatus();
  },
  'vault.changePassword': async ({ oldPassword, newPassword }) => {
    await changePassword(oldPassword, newPassword);
    return null;
  },
  'vault.reset': async () => {
    await resetWallet();
    await cancelAutoLock();
    return getStatus();
  },

  'account.generateMnemonic': async () => {
    await ensureCrypto();
    return { mnemonic: mnemonicGenerate(12) };
  },
  'account.preview': (payload) => previewAccount(payload),
  'account.add': (payload) => addAccount(payload),
  'account.rename': ({ id, name }) => renameAccount(id, name),
  'account.forget': async ({ id }) => {
    await forgetAccount(id);
    return null;
  },
  'account.select': async ({ id }) => {
    await selectAccount(id);
    return null;
  },
  'account.exportJson': async ({ id, password }) => {
    await verifyPassword(password);
    const account = await getAccount(id);
    return { json: await exportJson(id, password, account.name) };
  },
  'account.revealSeed': async ({ id, password }) => {
    await verifyPassword(password);
    return { mnemonic: await getMnemonic(id) };
  },

  'prefs.update': async (patch) => {
    const prefs = await updatePrefs(patch);
    if (patch.networkId) await chain.use(prefs.networkId);
    if (patch.autoLockMinutes) await touch(true);
    return prefs;
  },
  'chain.retry': async () => {
    await ensureChain();
    chain.retry();
    return null;
  },

  'tx.estimate': async ({ accountId, params }) => {
    await ensureChain();
    return estimate(accountId, params);
  },
  'tx.submit': async ({ accountId, params }) => {
    await ensureChain();
    return submit(accountId, params);
  },
  'tx.status': ({ id }) => getEntry(id),
  'claims.activity': () => claimActivity(),
  'claims.network': () => nativeClaims('network', {}),
  'claims.recover':payload=>nativeClaims('recover',payload),
  'claims.page': (payload) => nativeClaims('page', payload),
  'claims.period': (payload) => nativeClaims('period', payload),
  'claims.proof': (payload) => nativeClaims('proof', payload),
  'claims.quote': (payload) => nativeClaims('quote', payload),
  'claims.submit': (payload) => nativeClaims('submit', payload),

  'site.list': () => getSites(),
  'site.revoke': async ({ origin }) => {
    await revokeSite(origin);
    return null;
  },

  'legacy.list': () => listLegacy(),
  'legacy.migrate': ({ oldPassword, newPassword }) => migrateLegacy(oldPassword, newPassword),
  'legacy.dismiss': async ({ key }) => {
    await dismissLegacy(key);
    return null;
  },

  'approval.resolve': async ({ id, approved, accounts }) => {
    resolveApproval(id, approved, accounts);
    return null;
  },

  'dapp.enable': ({ appName }, ctx) => dappEnable(requireOrigin(ctx), appName),
  'dapp.accounts': (_, ctx) => dappAccounts(requireOrigin(ctx)),
  'dapp.signPayload': ({ payload }, ctx) => dappSignPayload(requireOrigin(ctx), payload as never, ctx),
  'dapp.signRaw': ({ payload }, ctx) => dappSignRaw(requireOrigin(ctx), payload),

  'debug.snapshot': async () => {
    if (!import.meta.env.DEV) throw new WalletError('FORBIDDEN', 'Debug is only available in development builds');
    const storage = await getRawLocal(null);
    if (storage.vault) storage.vault = '[redacted]';
    return { connection: chain.info, messages: [...debugLog], storage } satisfies DebugSnapshot;
  },
};

// ---- Debug log (dev builds only) -------------------------------------------

const debugLog: DebugSnapshot['messages'] = [];

function record(source: string, type: string, payload: unknown, ok?: boolean): void {
  if (!import.meta.env.DEV) return;
  // Never log payloads that may carry passwords or seeds.
  const safe = isRequestType(type) && SECRET_REQUESTS.has(type) ? '[redacted]' : payload;
  debugLog.push({ at: Date.now(), source, type, payload: safe, ok });
  if (debugLog.length > 50) debugLog.shift();
}

// ---- Dispatch --------------------------------------------------------------

let startup: Promise<unknown> = Promise.resolve();

export function gateOnStartup(promise: Promise<unknown>): void {
  startup = promise.catch((err: unknown) => console.error('[startup]', err));
}

export async function dispatch(type: string, rawPayload: unknown, ctx: Context & { trusted: boolean }): Promise<unknown> {
  if (!isRequestType(type)) throw new WalletError('BAD_REQUEST', `Unknown request ${type}`);
  await startup;
  const isDapp = DAPP_REQUESTS.has(type);
  // Pages may only use dapp.*; extension pages may use everything else.
  if (ctx.trusted === isDapp) throw new WalletError('FORBIDDEN', `${type} is not allowed from this context`);
  const parsed = requestSchemas[type].safeParse(rawPayload ?? {});
  if (!parsed.success) {
    throw new WalletError('BAD_REQUEST', parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
  }
  if (ctx.trusted && type !== 'vault.status') void touch();
  const handler = handlers[type] as Handler<RequestType>;
  return handler(parsed.data as never, ctx);
}

type Unsub = () => void;

async function startTopic(topic: Topic, params: unknown, emit: (data: unknown) => void): Promise<Unsub> {
  await startup;
  switch (topic) {
    case 'status': {
      const push = () => void getStatus().then(emit);
      push();
      return bus.on('status', push);
    }
    case 'activity': {
      const push = () => void getActivity().then(emit);
      push();
      return bus.on('activity', push);
    }
    case 'approvals': {
      const push = () => emit(listApprovals());
      push();
      return bus.on('approvals', push);
    }
    case 'connection':
      await ensureChain();
      return chain.onConnection(emit);
    case 'balance': {
      const { address } = subscriptionSchemas.balance.parse(params);
      await ensureChain();
      return chain.subscribeBalance(address, emit);
    }
    case 'likePrice':
      await ensureChain();
      return chain.subscribeLikePrice(emit);
    case 'likeTerms':
      await ensureChain();
      return chain.subscribeLikeTerms(emit);
    case 'requestPrice':
      await ensureChain();
      return chain.subscribeRequestPrice(emit);
    case 'urlInfo': {
      const { url, address } = subscriptionSchemas.urlInfo.parse(params);
      await ensureChain();
      return chain.subscribeUrlInfo(url, address, emit);
    }
  }
}

function isTrustedSender(sender: Browser.runtime.MessageSender | undefined): boolean {
  if (!sender || sender.id !== browser.runtime.id) return false;
  return !!sender.url?.startsWith(browser.runtime.getURL('/'));
}

/** The page origin of a content-script sender, taken from the browser, never from the payload. */
export function senderOrigin(sender: Browser.runtime.MessageSender): string | undefined {
  const raw = (sender as { origin?: string }).origin ?? sender.tab?.url ?? sender.url;
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.origin : undefined;
  } catch {
    return undefined;
  }
}

function handlePort(port: Browser.runtime.Port): void {
  const subs = new Map<string, Unsub>();
  let closed = false;
  const post = (message: ServerMessage) => {
    if (!closed) port.postMessage(message);
  };

  port.onMessage.addListener((raw: unknown) => {
    const parsed = clientMessageSchema.safeParse(raw);
    if (!parsed.success) return;
    const msg = parsed.data;
    if (msg.kind === 'req') {
      record('port', msg.type, msg.payload);
      dispatch(msg.type, msg.payload, { trusted: true })
        .then((data) => {
          record('port', msg.type, undefined, true);
          post({ kind: 'res', id: msg.id, ok: true, data: data ?? null });
        })
        .catch((err: unknown) => {
          record('port', msg.type, undefined, false);
          post({ kind: 'res', id: msg.id, ok: false, error: serializeError(err) });
        });
    } else if (msg.kind === 'sub') {
      if (!isTopic(msg.topic)) {
        post({ kind: 'eventError', id: msg.id, error: { code: 'BAD_REQUEST', message: `Unknown topic ${msg.topic}` } });
        return;
      }
      // Placeholder so an unsub that arrives before the topic starts is honored.
      subs.set(msg.id, () => {});
      startTopic(msg.topic, msg.params ?? {}, (data) => post({ kind: 'event', id: msg.id, data }))
        .then((unsub) => {
          if (closed || !subs.has(msg.id)) unsub();
          else subs.set(msg.id, unsub);
        })
        .catch((err: unknown) => post({ kind: 'eventError', id: msg.id, error: serializeError(err) }));
    } else {
      subs.get(msg.id)?.();
      subs.delete(msg.id);
    }
  });

  port.onDisconnect.addListener(() => {
    closed = true;
    subs.forEach((unsub) => unsub());
    subs.clear();
  });
}

export function registerRouter(): void {
  browser.runtime.onConnect.addListener((port) => {
    if (!isTrustedSender(port.sender)) {
      port.disconnect();
      return;
    }
    handlePort(port);
  });

  // Content scripts relay dapp.* requests with one-shot messages.
  browser.runtime.onMessage.addListener((raw: unknown, sender, sendResponse: (r: unknown) => void) => {
    const parsed = clientMessageSchema.safeParse(raw);
    if (!parsed.success || parsed.data.kind !== 'req') return undefined;
    const msg = parsed.data;
    const trusted = isTrustedSender(sender);
    const origin = trusted ? undefined : senderOrigin(sender);
    record(origin ?? 'extension', msg.type, msg.payload);
    dispatch(msg.type, msg.payload, { trusted, origin, tabId: sender.tab?.id, frameId: sender.frameId })
      .then((data) => sendResponse({ kind: 'res', id: msg.id, ok: true, data: data ?? null } satisfies ServerMessage))
      .catch((err: unknown) => sendResponse({ kind: 'res', id: msg.id, ok: false, error: serializeError(err) } satisfies ServerMessage));
    return true;
  });
}
