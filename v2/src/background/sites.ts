import type { ApiPromise } from '@polkadot/api';
import { TypeRegistry } from '@polkadot/types';
import type { SignerPayloadJSON, SignerPayloadRaw } from '@polkadot/types/types';
import { hexToU8a, isUtf8, u8aToHex, u8aToString, u8aWrapBytes, u8aEq } from '@polkadot/util';
import { decodeAddress } from '@polkadot/util-crypto';
import { browser } from 'wxt/browser';
import { WalletError } from '@/shared/errors';
import type { AccountMeta, DecodedCall, InjectedAccountJson, PendingApproval } from '@/shared/types';
import { bus } from './bus';
import { chain } from './chain';
import { getPair } from './keyring';
import { getAccounts, getSites, setLocal } from './storage';

/**
 * Per-origin connection grants and the approval window. Origins always come
 * from the router (the sender tab), never from a request payload.
 */

type Decision = { approved: boolean; accounts?: string[] };
type Pending = { approval: PendingApproval; resolve: (d: Decision) => void };

const pending = new Map<string, Pending>();
let approvalWindowId: number | undefined;
let signId = 0;

export function listApprovals(): PendingApproval[] {
  return [...pending.values()].map((p) => p.approval);
}

async function openApprovalWindow(): Promise<void> {
  if (approvalWindowId !== undefined) {
    const ok = await browser.windows
      .update(approvalWindowId, { focused: true })
      .then(() => true)
      .catch(() => false);
    if (ok) return;
  }
  const win = await browser.windows.create({
    url: browser.runtime.getURL('/approval.html'),
    type: 'popup',
    width: 400,
    height: 640,
    focused: true,
  });
  approvalWindowId = win?.id;
}

export function registerApprovalWindowCleanup(): void {
  browser.windows?.onRemoved.addListener((id) => {
    if (id !== approvalWindowId) return;
    approvalWindowId = undefined;
    // Closing the window rejects everything still waiting.
    for (const id of [...pending.keys()]) resolveApproval(id, false);
  });
}

function requestApproval(approval: PendingApproval): Promise<Decision> {
  return new Promise((resolve) => {
    pending.set(approval.id, { approval, resolve });
    bus.emit('approvals');
    void openApprovalWindow();
  });
}

export function resolveApproval(id: string, approved: boolean, accounts?: string[]): void {
  const entry = pending.get(id);
  if (!entry) throw new WalletError('NOT_FOUND', 'This request is no longer pending');
  pending.delete(id);
  bus.emit('approvals');
  entry.resolve({ approved, accounts });
  if (pending.size === 0 && approvalWindowId !== undefined) {
    void browser.windows.remove(approvalWindowId).catch(() => {});
    approvalWindowId = undefined;
  }
}

// ---- Grants ----------------------------------------------------------------

export async function revokeSite(origin: string): Promise<void> {
  const sites = await getSites();
  delete sites[origin];
  await setLocal({ sites });
}

async function grantedAccounts(origin: string): Promise<AccountMeta[]> {
  const grant = (await getSites())[origin];
  if (!grant) throw new WalletError('FORBIDDEN', `${origin} is not connected to Wika Wallet`);
  const accounts = await getAccounts();
  return accounts.filter((a) => grant.accounts.includes(a.id));
}

async function grantedAccountFor(origin: string, address: string): Promise<AccountMeta> {
  let key: Uint8Array;
  try {
    key = decodeAddress(address);
  } catch {
    throw new WalletError('INVALID', 'Invalid address');
  }
  const account = (await grantedAccounts(origin)).find((a) => u8aEq(hexToU8a(a.publicKey), key));
  if (!account) throw new WalletError('FORBIDDEN', 'That account is not shared with this site');
  return account;
}

export async function dappEnable(origin: string, appName: string): Promise<{ ok: true }> {
  if ((await getSites())[origin]) return { ok: true };
  if ((await getAccounts()).length === 0) throw new WalletError('REJECTED', 'Wika Wallet has no accounts yet');
  const decision = await requestApproval({
    id: crypto.randomUUID(),
    kind: 'enable',
    origin,
    appName,
    createdAt: Date.now(),
  });
  if (!decision.approved || !decision.accounts?.length) throw new WalletError('REJECTED', 'Connection rejected');
  const sites = await getSites();
  await setLocal({ sites: { ...sites, [origin]: { accounts: decision.accounts, grantedAt: Date.now() } } });
  return { ok: true };
}

export async function dappAccounts(origin: string): Promise<InjectedAccountJson[]> {
  return (await grantedAccounts(origin)).map((a) => ({ address: a.address, name: a.name, type: a.type }));
}

function decodeCall(api: ApiPromise | null, payload: SignerPayloadJSON): { call: DecodedCall | null; genesisMatches: boolean } {
  if (!api || chain.info.state !== 'connected') return { call: null, genesisMatches: false };
  const genesisMatches = api.genesisHash.toHex() === payload.genesisHash;
  if (!genesisMatches) return { call: null, genesisMatches };
  try {
    const call = api.registry.createType('Call', payload.method);
    const args: Record<string, string> = {};
    call.meta.args.forEach((arg, i) => {
      const human = call.args[i]?.toHuman();
      args[arg.name.toString()] = typeof human === 'string' ? human : JSON.stringify(human);
    });
    return { call: { section: call.section, method: call.method, args }, genesisMatches };
  } catch {
    return { call: null, genesisMatches };
  }
}

/** The live api if connected; signing must not wait on a dead endpoint. */
async function currentApi(): Promise<ApiPromise | null> {
  if (chain.info.state !== 'connected') return null;
  return chain.ready(3000).catch(() => null);
}

export async function dappSignPayload(origin: string, payload: SignerPayloadJSON): Promise<{ id: number; signature: string }> {
  const account = await grantedAccountFor(origin, payload.address);
  const api = await currentApi();
  const { call, genesisMatches } = decodeCall(api, payload);
  const decision = await requestApproval({
    id: crypto.randomUUID(),
    kind: 'signPayload',
    origin,
    address: account.address,
    accountName: account.name,
    call,
    raw: {
      method: payload.method,
      genesisHash: payload.genesisHash,
      specVersion: String(payload.specVersion),
      nonce: String(payload.nonce),
      tip: String(payload.tip),
    },
    genesisMatches,
    createdAt: Date.now(),
  });
  if (!decision.approved) throw new WalletError('REJECTED', 'Signing rejected');

  const pair = await getPair(account.id);
  // Use the live registry for this chain; otherwise a bare registry with the payload's extensions.
  let registry = api?.registry;
  if (!registry || !genesisMatches) {
    const bare = new TypeRegistry();
    bare.setSignedExtensions(payload.signedExtensions);
    registry = bare;
  }
  const { signature } = registry.createType('ExtrinsicPayload', payload, { version: payload.version }).sign(pair);
  return { id: ++signId, signature };
}

export async function dappSignRaw(origin: string, payload: SignerPayloadRaw): Promise<{ id: number; signature: string }> {
  const account = await grantedAccountFor(origin, payload.address);
  const bytes = hexToU8a(payload.data);
  const decision = await requestApproval({
    id: crypto.randomUUID(),
    kind: 'signRaw',
    origin,
    address: account.address,
    accountName: account.name,
    data: payload.data,
    text: isUtf8(bytes) ? u8aToString(bytes) : null,
    createdAt: Date.now(),
  });
  if (!decision.approved) throw new WalletError('REJECTED', 'Signing rejected');
  const pair = await getPair(account.id);
  // <Bytes>…</Bytes> wrapping, so a signed message can never be a valid extrinsic.
  return { id: ++signId, signature: u8aToHex(pair.sign(u8aWrapBytes(bytes))) };
}
