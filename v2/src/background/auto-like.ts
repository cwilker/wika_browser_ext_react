import type { ApiPromise } from '@polkadot/api';
import type { SubmittableExtrinsic } from '@polkadot/api/types';
import type { EventRecord } from '@polkadot/types/interfaces';
import { blake2AsHex } from '@polkadot/util-crypto';
import { browser } from 'wxt/browser';
import { decodeDispatchError, WalletError, type DispatchErrorLike } from '@/shared/errors';
import type { ActivityEntry, AutoLikePolicy, AutoLikeSettings, Hex, TxParams } from '@/shared/types';
import { getAccount } from './accounts';
import { chain, decodeBalance } from './chain';
import { getPair } from './keyring';
import { getLocal, getPrefs, setLocal } from './storage';
import { buildExtrinsic, nativeEconomicQuote, patch, upsert, validateParams } from './tx';
import { getLockRevision, getVaultState } from './vault';

const DAY = 86_400_000;
const ERA = 16;
const FEE_API = 'AutoLikeApi_fee_bound';
const FEE_API_ID = blake2AsHex('AutoLikeApi', 64);
const MISSING_FEE_BOUND = 'This network could not guarantee a fee limit for this like.';

type Like = Extract<TxParams, { kind: 'like' }>;
export type AutoLikeReservation = {
  id: string;
  scope: string;
  hash?: Hex;
  request?: string;
  bound: string;
  birth: number;
  death: number;
  day?: number;
  tabId: number;
  spent?: string;
};

let policyRevision = 0;
export function invalidateAutoLikeRequests() {
  policyRevision++;
}

let queue: Promise<unknown> = Promise.resolve();
function serialized<T>(work: () => Promise<T>): Promise<T> {
  const result = queue.then(work);
  queue = result.catch(() => {});
  return result;
}

const today = () => Math.floor(Date.now() / DAY);
const ledger = async () => await getLocal('autoLikeLedger') ?? [];
const policies = async () => await getLocal('autoLikePolicies') ?? {};
const scopeFor = (genesis: string, publicKey: string) => `${genesis}:${publicKey}`;

function remaining(policy: AutoLikePolicy, rows: AutoLikeReservation[], scope: string, day: number) {
  const spent = rows.filter(row => row.scope === scope && (row.day === undefined || row.day >= day))
    .reduce((total, row) => total + BigInt(row.spent ?? row.bound), 0n);
  const available = BigInt(policy.daily) - spent;
  return available > 0n ? available : 0n;
}

async function feeBound(api: ApiPromise, tx: SubmittableExtrinsic<'promise'>, at: Hex) {
  const result = await api.rpc.state.call(FEE_API, tx.toHex(), at);
  const bound = api.registry.createType('Option<u128>', result);
  return bound.isSome ? BigInt(bound.unwrap().toString()) : undefined;
}

function supported(api: ApiPromise) {
  // The runtime API is discoverable by its trait name hash and version.
  return api.runtimeVersion.apis.some(([id, version]) => id.toHex() === FEE_API_ID && version.eqn(1));
}


export async function autoLikeStatus(): Promise<AutoLikeSettings> {
  const prefs = await getPrefs();
  if (!prefs.selectedAccount) return null;
  const [api, account] = await Promise.all([chain.ready(4_000), getAccount(prefs.selectedAccount)]);
  const genesisHash = api.genesisHash.toHex();
  const scope = scopeFor(genesisHash, account.publicKey);
  const [saved, rows] = await Promise.all([policies(), ledger()]);
  const policy = saved[scopeFor(genesisHash, account.id)];
  const day = today();
  return {
    accountId: account.id,
    genesisHash,
    supported: supported(api),
    policy,
    remaining: policy ? remaining(policy, rows, scope, day).toString() : undefined,
    resetsAt: (day + 1) * DAY,
  };
}

export function updateAutoLike(accountId: string, genesisHash: string, policy: AutoLikePolicy | null) {
  invalidateAutoLikeRequests();
  return serialized(async () => {
    await chain.use((await getPrefs()).networkId);
    const status = await autoLikeStatus();
    if (await getVaultState() !== 'unlocked' || status?.accountId !== accountId || status.genesisHash !== genesisHash)
      throw new WalletError('INVALID', 'Select the same account and network before changing automatic likes.');
    const scope = scopeFor(genesisHash, accountId);
    const saved = await policies();
    if (policy && (policy.discovery || policy.registered)) {
      if (!status.supported) throw new WalletError('INVALID', 'This network does not guarantee a fee bound.');
      saved[scope] = policy;
    } else {
      delete saved[scope];
    }
    await setLocal({ autoLikePolicies: saved });
    return null;
  });
}

const badgeSequences = new Map<number, number>();
function badge(text: string, color: string, tabId: number, clear = false) {
  const sequence = (badgeSequences.get(tabId) ?? 0) + 1;
  badgeSequences.set(tabId, sequence);
  void browser.action.setBadgeBackgroundColor({ tabId, color }).catch(() => {});
  void browser.action.setBadgeText({ tabId, text }).catch(() => {});
  if (clear) setTimeout(() => {
    if (sequence === badgeSequences.get(tabId)) {
      badgeSequences.delete(tabId);
      void browser.action.setBadgeText({ tabId, text: '' }).catch(() => {});
    }
  }, 3_000);
}

async function settle(api: ApiPromise, row: AutoLikeReservation, blockHash: Hex) {
  const block = await api.rpc.chain.getBlock(blockHash);
  const index = block.block.extrinsics.findIndex(tx => tx.hash.toHex() === row.hash);
  if (index < 0) return false;
  const state = await api.at(blockHash);
  const events = await state.query.system!.events!() as unknown as EventRecord[];
  const mine = events.filter(({ phase }) => phase.isApplyExtrinsic && phase.asApplyExtrinsic.eqn(index));
  const fee = mine.find(({ event }) => event.section === 'transactionPayment' && event.method === 'TransactionFeePaid');
  const failed = mine.find(({ event }) => event.section === 'system' && event.method === 'ExtrinsicFailed');
  const debit = mine.find(({ event }) => event.section === 'likes' && event.method === 'PaymentDistribution');
  const actualFee = fee?.event.data[1]?.toString();
  const timestamp = Number((await state.query.timestamp!.now!()).toString());
  const actualDebit = (debit?.event.data[3] as unknown as { debit?: { toString(): string } } | undefined)?.debit?.toString();
  const spent = actualFee && (failed || actualDebit !== undefined)
    ? (BigInt(actualFee) + (failed ? 0n : BigInt(actualDebit!))).toString() : row.bound;
  const rows = await ledger();
  await setLocal({ autoLikeLedger: rows.map(item => item.id === row.id ? {
    ...item, day: Math.floor(timestamp / DAY), spent,
  } : item) });
  await patch(row.id, {
    status: failed ? 'failed' : 'finalized',
    blockHash,
    ...(actualFee ? { fee: actualFee } : {}),
    error: failed?.event.data[0]
      ? decodeDispatchError(failed.event.data[0] as unknown as DispatchErrorLike, state.registry)
      : failed ? 'The network rejected this like.' : undefined,
  });
  badge(failed ? '!' : '✓', failed ? '#b3261e' : '#267649', row.tabId, true);
  return true;
}

async function reconcile(api: ApiPromise, scope: string) {
  const rows = (await ledger()).filter(row => row.scope === scope && row.day === undefined);
  if (!rows.length) return;
  const height = (await api.rpc.chain.getHeader(await api.rpc.chain.getFinalizedHead())).number.toNumber();
  for (const row of rows) {
    // Never release a reservation on a timeout or on an unfinalized fork.
    let found = false;
    for (let n = row.birth; row.hash && n <= Math.min(height, row.death - 1) && !found; n++) {
      found = await settle(api, row, (await api.rpc.chain.getBlockHash(n)).toHex());
    }
    if (!found && (!row.hash || height >= row.death - 1)) {
      await setLocal({ autoLikeLedger: (await ledger()).map(item => item.id === row.id
        ? { ...item, day: today(), spent: '0' } : item) });
      await patch(row.id, { status: 'failed', error: 'This like expired without being included.' });
      badge('!', '#b3261e', row.tabId, true);
    }
  }
}

type AutoLikeRequest = {
  params: Like;
  tabId: number;
  source: string;
  discovery: boolean;
  displayedPrice?: string;
  operationId?:string;
  stillActive: () => Promise<boolean>;
};

export function tryAutoLike(input: AutoLikeRequest) {
  const revision = policyRevision;
  const lockRevision = getLockRevision();
  const deadline = Date.now() + 15_000;
  return serialized(async () => {
    let committed = false;
    let reservationId: string | undefined;
    try {
      const { expectedGenesisHash, hostReferral, personalShareToken } = input.params;
      if (!expectedGenesisHash || personalShareToken || input.params.count !== 1
        || (hostReferral && hostReferral.payload.sourcePage !== input.source)) return false;
      const prefs = await getPrefs();
      if (!prefs.selectedAccount || await getVaultState() !== 'unlocked') return false;
      const saved = await policies();
      const account = await getAccount(prefs.selectedAccount);
      const scope = scopeFor(expectedGenesisHash, account.publicKey);
      const policy = saved[scopeFor(expectedGenesisHash, account.id)];
      if (!policy || !(input.params.hostReferral ? policy.registered : input.discovery && policy.discovery)) return false;

      await chain.use(prefs.networkId);
      const api = await chain.ready(4_000);
      const params = validateParams(input.params, chain.info.ss58Prefix) as Like;
      if (!supported(api)) return MISSING_FEE_BOUND;
      if (api.genesisHash.toHex() !== params.expectedGenesisHash) return false;
      await reconcile(api, scope);
      const referral = params.hostReferral?.payload;
      const request = referral && `${referral.authorizationId}:${referral.requestId}`;
      const day = today();
      const rows = (await ledger()).filter(row => row.day === undefined || row.day >= day - 1);
      const quote = await nativeEconomicQuote(api, account.address, params, false);
      if (!quote || quote.terms.version !== 2) return false;
      if (input.displayedPrice !== undefined && input.displayedPrice !== quote.terms.price) return 'The like price changed. Review the new cost before approving.';
      const cost = BigInt(quote.terms.cost);
      const tx = buildExtrinsic(api, params);
      const [header, nonce, balance] = await Promise.all([
        api.rpc.chain.getHeader(quote.blockHash),
        api.rpc.system.accountNextIndex(account.address),
        api.query.system!.account!(account.address),
      ]);
      const height = header.number.toNumber();
      const era = api.registry.createType('ExtrinsicEra', { current: height, period: ERA });
      const runtimeVersion = api.runtimeVersion;
      const quotedRuntime = await api.rpc.state.getRuntimeVersion(header.hash);
      if (!runtimeVersion.specVersion.eq(quotedRuntime.specVersion)
        || !runtimeVersion.transactionVersion.eq(quotedRuntime.transactionVersion)) return false;
      const options = {
        blockHash: header.hash, genesisHash: api.genesisHash, era, nonce,
        runtimeVersion, signedExtensions: api.registry.signedExtensions, tip: 0,
      };
      tx.signFake(account.address, options);
      const fee = await feeBound(api, tx, header.hash.toHex() as Hex).catch(() => undefined);
      if (fee === undefined) return MISSING_FEE_BOUND;
      const bound = cost + fee;
      if (bound > BigInt(policy.perLike)) return 'This like exceeds your automatic per-like limit.';
      if (bound > remaining(policy, rows, scope, day)) return 'This like exceeds your remaining automatic daily allowance.';
      if (bound > BigInt(decodeBalance(balance).free)) return false;

      const now = Date.now();
      const row: AutoLikeReservation = {
        id: input.operationId ?? crypto.randomUUID(), scope, request, tabId: input.tabId,
        bound: bound.toString(), birth: height, death: height + ERA,
      };
      await setLocal({ autoLikeLedger: [...rows, row] });
      reservationId = row.id;
      const stillAuthorized = async () => {
        const current = await getPrefs();
        return current.selectedAccount === account.id && current.networkId === prefs.networkId
          && chain.info.networkId === prefs.networkId && today() === day
          && (await input.stillActive()) && await getVaultState() === 'unlocked'
          && revision === policyRevision && lockRevision === getLockRevision() && Date.now() <= deadline;
      };
      const pair = await getPair(account.id);
      if (!await stillAuthorized()) return false;
      const length = tx.encodedLength;
      tx.sign(pair, options);
      if (length !== tx.encodedLength) return false;
      row.hash = tx.hash.toHex();
      const entry: ActivityEntry = {
        id: row.id, accountId: account.id, address: account.address, networkId: prefs.networkId,
        endpoint: chain.info.endpoint, params, status: 'pending', fee: fee.toString(), txHash: row.hash,
        autoLike: {
          source: input.source, cost: cost.toString(),
          ...(referral ? { recipient: quote.terms.recipient, reward: quote.terms.referralAmount } : {}),
        },
        createdAt: now, updatedAt: now,
      };
      await setLocal({ autoLikeLedger: [...rows, row] });
      await upsert(entry);
      await scheduleReconciliation();
      if (!await stillAuthorized()) {
        await patch(row.id, { status: 'failed', error: 'Automatic approval ended before submission.' });
        return false;
      }
      committed = true;
      badge('…', '#25628a', input.tabId);
      const subscription: { stop?: () => void } = {};
      let finished = false;
      subscription.stop = await tx.send(({ status }) => {
        if (status.isFinalized) {
          finished = true;
          subscription.stop?.();
          void serialized(() => settle(api, row, status.asFinalized.toHex())).catch(() => {});
        } else if (status.isInBlock) {
          void serialized(() => patch(row.id, { status: 'inBlock', blockHash: status.asInBlock.toHex() })).catch(() => {});
        } else if (status.isInvalid || status.isDropped || status.isUsurped || status.isFinalityTimeout) {
          finished = true;
          subscription.stop?.();
          void serialized(() => patch(row.id, { status: 'unknown', error: 'Waiting to reconcile this automatic like.' })).catch(() => {});
          badge('!', '#b3261e', input.tabId, true);
        }
      });
      if (finished) subscription.stop();
      return true;
    } catch (error) {
      if (error instanceof WalletError && error.code === 'DUPLICATE') throw error;
      if (committed) {
        badge('!', '#b3261e', input.tabId, true);
        if (reservationId) await patch(reservationId, { status: 'unknown', error: 'Waiting to reconcile this automatic like.' }).catch(() => {});
      }
      return committed;
    } finally {
      if (reservationId && !committed) {
        await setLocal({ autoLikeLedger: (await ledger()).filter(row => row.id !== reservationId) }).catch(() => {});
      }
    }
  });
}


const RECONCILE_ALARM = 'auto-like-reconcile';

export function registerAutoLikeReconciliation() {
  browser.alarms.onAlarm.addListener(alarm => {
    if (alarm.name === RECONCILE_ALARM) void reconcileAutoLikes().catch(() => {});
  });
}

export async function reconcileAutoLikes() {
  return serialized(async () => {
    const pending = (await ledger()).filter(row => row.day === undefined);
    if (!pending.length) {
      await browser.alarms.clear(RECONCILE_ALARM);
      return;
    }
    await scheduleReconciliation();
    await chain.use((await getPrefs()).networkId);
    const api = await chain.ready(4_000);
    const scopes = new Set(pending.map(row => row.scope).filter(scope => scope.startsWith(api.genesisHash.toHex() + ':')));
    for (const scope of scopes) await reconcile(api, scope);
  });
}

async function scheduleReconciliation() {
  if (!await browser.alarms.get(RECONCILE_ALARM)) {
    await browser.alarms.create(RECONCILE_ALARM, { periodInMinutes: 1 });
  }
}
