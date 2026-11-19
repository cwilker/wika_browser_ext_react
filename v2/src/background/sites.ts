import {economicApproval,paymentApproval} from "./economics";
import {getPageEconomics} from "@wika/core";
import { requireHostContext } from '@/shared/host-context';
import { decodeReferralPayload, validateReferral, type ReferralEnvelope, type ReferralQuote } from '@wika/core';
import { claimPrompt } from './claim-prompt';
import type { ApiPromise } from '@polkadot/api';
import { TypeRegistry } from '@polkadot/types';
import type { SignerPayloadJSON, SignerPayloadRaw } from '@polkadot/types/types';
import { hexToU8a, isUtf8, u8aToHex, u8aToString, u8aWrapBytes, u8aEq } from '@polkadot/util';
import { decodeAddress } from '@polkadot/util-crypto';
import { browser } from 'wxt/browser';
import { WalletError } from '@/shared/errors';
import { formatAmount } from '@/shared/units';
import type { AccountMeta, DecodedCall, InjectedAccountJson, PendingApproval } from '@/shared/types';
import { bus } from './bus';
import { chain } from './chain';
import { getPair } from './keyring';
import { getAccounts, getPrefs, getSites, setLocal } from './storage';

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
      const value = call.args[i];
      // Balances in WIKA, not planck, so the amount reads the way the user typed it on the site.
      if (/Balance/.test(arg.typeName.toString() || arg.type.toString()) && value) {
        args[arg.name.toString()] = formatAmount(BigInt(value.toString()), chain.info.decimals, chain.info.symbol, 6);
        return;
      }
      const human = value?.toHuman();
      // MultiAddress::Id is just an account; show the address itself.
      const id = human && typeof human === 'object' && 'Id' in human ? (human as { Id: unknown }).Id : human;
      args[arg.name.toString()] = typeof id === 'string' ? id : JSON.stringify(id);
    });
    return { call: { section: call.section, method: call.method, args }, genesisMatches };
  } catch {
    return { call: null, genesisMatches };
  }
}

/** Best effort: a slow or failing estimate must not hold up the approval window. */
async function estimateFee(api: ApiPromise, payload: SignerPayloadJSON): Promise<string | null> {
  try {
    const info = await Promise.race([
      api.tx(api.registry.createType('Call', payload.method)).paymentInfo(payload.address),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 3000)),
    ]);
    return info.partialFee.toString();
  } catch {
    return null;
  }
}

/** The live api if connected; signing must not wait on a dead endpoint. */
async function currentApi(): Promise<ApiPromise | null> {
  if (chain.info.state !== 'connected') return null;
  return chain.ready(3000).catch(() => null);
}

async function referralApproval(api: ApiPromise | null, payload: SignerPayloadJSON, context: { tabId?: number; frameId?: number }): Promise<{ envelope: ReferralEnvelope; quote: ReferralQuote } | undefined> {
  if (!api) throw new WalletError('INVALID', 'Connect the wallet to decode and verify the payment before signing.');
  if (api.genesisHash.toHex() !== payload.genesisHash) throw new WalletError('INVALID', 'Connect the wallet to the requested chain before signing.');
  if (api.runtimeVersion && BigInt(payload.specVersion) !== BigInt(api.runtimeVersion.specVersion.toString())) throw new WalletError('INVALID', 'Runtime version changed. Refresh the payment before approval.');
  const decoded = api.registry.createType('Call', payload.method);
  if (decoded.toHex() !== payload.method.toLowerCase()) throw new WalletError('INVALID', 'Malformed call encoding or trailing bytes.');
  if (decoded.section !== 'likes' || decoded.method !== 'likeWithReferral') return;
  if (context.frameId !== 0 || context.tabId === undefined) throw new WalletError('FORBIDDEN', 'Signed referrals require a top-level host page.');
  if (payload.genesisHash !== api.genesisHash.toHex()) throw new WalletError('INVALID', 'Referral payment belongs to another chain.');
  const p = decodeReferralPayload(decoded.args[0]!);
  const tab = await browser.tabs.get(context.tabId);
  requireHostContext(p.sourcePage,context,tab.url);
  const envelope = { payload: p, publicKey: decoded.args[1]!.toHex(), signature: decoded.args[2]!.toHex() };
  const quote = await validateReferral(api as unknown as Parameters<typeof validateReferral>[0],envelope,payload.address,undefined,(await api.rpc.chain.getHeader()).hash.toHex());
  return { envelope, quote };
}

export async function dappSignPayload(origin: string, payload: SignerPayloadJSON, context: { tabId?: number; frameId?: number } = {}): Promise<{ id: number; signature: string }> {
  const account = await grantedAccountFor(origin, payload.address);
  const api = await currentApi();
  const { call, genesisMatches } = decodeCall(api, payload);
  const referral = await referralApproval(api, payload, context);
  let economics=api?await economicApproval(api,payload):undefined;
  if(referral?.quote.economics) economics=paymentApproval(referral.envelope.payload.targetPage,await getPageEconomics(api! as unknown as Parameters<typeof getPageEconomics>[0],referral.envelope.payload.targetPage),referral.quote.economics);
  if (!call) throw new WalletError('INVALID', 'Unable to decode this transaction on the connected chain.');
  const decision = await requestApproval({
    id: crypto.randomUUID(),
    kind: 'signPayload',
    origin,
    address: account.address,
    accountName: account.name,
    call,
    networkName: chain.info.networkName,
    networkId: chain.info.networkId,
    fee: call && api ? await estimateFee(api, payload) : null,
    raw: {
      method: payload.method,
      genesisHash: payload.genesisHash,
      specVersion: String(payload.specVersion),
      nonce: String(payload.nonce),
      tip: String(payload.tip),
    },
    genesisMatches,
    economics,
    referral: referral ? { target: referral.envelope.payload.targetPage, source: referral.envelope.payload.sourcePage,
      owner: String((await api!.query.owners!.owners!(referral.envelope.payload.sourcePage)).toJSON()), recipient: referral.quote.terms.recipient, amount: referral.quote.terms.referralAmount,
      cost: referral.quote.terms.cost, count: referral.quote.terms.count } : undefined,
    createdAt: Date.now(),
  });
  if (!decision.approved) throw new WalletError('REJECTED', 'Signing rejected');
  if (referral) {
    const freshApi = await currentApi();
    await referralApproval(freshApi, payload, context);
  }

  const pair = await getPair(account.id);
  if(economics) {
    const current=await currentApi();
    if(!current || current.genesisHash.toHex()!==payload.genesisHash || BigInt(current.runtimeVersion.specVersion.toString())!==BigInt(payload.specVersion))throw new WalletError('INVALID','Network or runtime changed before signing.');
    await economicApproval(current,payload);
    if(referral)await referralApproval(current,payload,context);
  }
  // Use the live registry for this chain; otherwise a bare registry with the payload's extensions.
  let registry = api?.registry;
  if (!registry || !genesisMatches) {
    const bare = new TypeRegistry();
    bare.setSignedExtensions(payload.signedExtensions);
    registry = bare;
  }
  if (referral) {
    const tab = await browser.tabs.get(context.tabId!);
    requireHostContext(referral.envelope.payload.sourcePage,context,tab.url);
    if (api?.genesisHash.toHex() !== payload.genesisHash) throw new WalletError('FORBIDDEN', 'Chain changed before signing.');
  }
  const { signature } = registry.createType('ExtrinsicPayload', payload, { version: payload.version }).sign(pair);
  return { id: ++signId, signature };
}

export async function dappSignRaw(origin: string, payload: SignerPayloadRaw): Promise<{ id: number; signature: string }> {
  const account = await grantedAccountFor(origin, payload.address);
  const bytes = hexToU8a(payload.data);
  const publishingProof = claimPrompt(payload.data, account.address);
  const proofNetworkId = publishingProof ? (await getPrefs()).networkId : null;
  if (publishingProof) {
    await chain.use(proofNetworkId!);
    const api = await chain.ready(10000);
    if (api.genesisHash.toHex() !== publishingProof.genesisHash) throw new WalletError('INVALID', 'Publishing proof belongs to a different network.');
  }
  const decision = await requestApproval({
    id: crypto.randomUUID(),
    kind: 'signRaw',
    origin,
    address: account.address,
    accountName: account.name,
    data: payload.data,
    text: isUtf8(bytes) ? u8aToString(bytes) : null,
    publishingProof: publishingProof ?? undefined,
    createdAt: Date.now(),
  });
  if (!decision.approved) throw new WalletError('REJECTED', 'Signing rejected');
  const pair = await getPair(account.id);
  if (publishingProof && ((await getPrefs()).networkId !== proofNetworkId || (await chain.ready(10000)).genesisHash.toHex() !== publishingProof.genesisHash)) throw new WalletError('INVALID', 'Network changed before proof signing.');
  // <Bytes>…</Bytes> wrapping, so a signed message can never be a valid extrinsic.
  return { id: ++signId, signature: u8aToHex(pair.sign(u8aWrapBytes(bytes))) };
}
