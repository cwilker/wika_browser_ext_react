import type { ApiPromise } from '@polkadot/api';
import type { SignerPayloadJSON } from '@polkadot/types/types';
import {
  getPageEconomics,
  quoteEconomics,
  WikaClaimsClient,
  type PolicySelection,
  type PageEconomics,
  type EconomicTerms,
} from '@wika/core';
import { blake2AsHex } from '@polkadot/util-crypto';
import { hexToU8a, u8aToString } from '@polkadot/util';
import { WalletError } from '@/shared/errors';
export interface EconomicApproval {
  kind: 'payment' | 'claim' | 'configure';
  target: string;
  ownerBps: number;
  supporterBps: number;
  referralBps: number;
  protocolBps: number;
  treasury: string;
  locked: boolean;
  legacy: boolean;
  inheritIfChanged?: boolean;
  cost?: string;
  retained?: string;
  ownerAmount?: string;
  supporterBudget?: string;
  referralAmount?: string;
  protocolAmount?: string;
  referralRecipient?: string;
  referralToTarget?: boolean;
}
const fail = (s: string) => {
  throw new WalletError('INVALID', s);
};
function summary(
  target: string,
  state: PageEconomics,
  selection?: PolicySelection,
): EconomicApproval {
  const p = state.policy;
  return {
    kind: 'configure',
    target,
    ownerBps: selection?.ownerBps ?? p.ownerBps,
    supporterBps: selection?.supporterBps ?? p.supporterBps,
    referralBps: selection?.referralBps ?? p.referralBps,
    protocolBps: p.protocolBps,
    treasury: p.treasury,
    locked: state.lockedAt !== null,
    legacy: state.legacy,
    inheritIfChanged: selection?.inheritIfChanged,
  };
}
export function paymentApproval(
  target: string,
  state: PageEconomics,
  t: EconomicTerms,
): EconomicApproval {
  return {
    ...summary(target, state),
    kind: 'payment',
    cost: t.cost,
    retained: t.retainedOwner,
    ownerAmount: t.ownerAmount,
    supporterBudget: t.supporterBudget,
    referralAmount: t.referralAmount,
    protocolAmount: t.protocolAmount,
    referralRecipient: t.recipient,
    referralToTarget: t.referralToTarget,
  };
}
/** Decode actual call bytes and independently query authoritative terms, before and after approval. */
export async function economicApproval(
  api: ApiPromise,
  payload: SignerPayloadJSON,
): Promise<EconomicApproval | undefined> {
  const sdkApi = api as unknown as ConstructorParameters<
    typeof WikaClaimsClient
  >[0];
  const call = api.registry.createType('Call', payload.method),
    a = call.args;
  if (
    call.section === 'likes' &&
    call.method === 'like' &&
    api.query.likes?.economicsActive &&
    (await api.query.likes.economicsActive()).toString() === 'true'
  )
    fail(
      'Upgrade this application: payment terms must be committed before approval.',
    );
  if (call.section === 'likes' && call.method === 'likeWithTerms') {
    const target = u8aToString(a[0]!.toU8a(true)),
      count = Number(a[1]!.toString()),
      version = Number(a[2]!.toString()),
      hash = a[3]!.toHex();
    const at = (await api.rpc.chain.getHeader()).hash.toHex(),
      quote = await quoteEconomics(
        sdkApi,
        payload.address,
        target,
        '',
        count,
        '0',
        at,
      );
    if (version !== 2 || hash !== quote.termsHash)
      fail('TermsChanged: refresh the payment and approve again.');
    return paymentApproval(
      target,
      await getPageEconomics(sdkApi, target, at),
      quote.economics!,
    );
  }
  if (call.section === 'likes' && call.method === 'configurePagePolicy') {
    const target = u8aToString(a[0]!.toU8a(true)),
      selection = a[2]!.toJSON() as unknown as PolicySelection;
    const action = {
      kind: 'configure' as const,
      url: target,
      period: BigInt(a[1]!.toString()),
      policy: selection,
    };
    const client = new WikaClaimsClient(sdkApi);
    await client.quote(payload.address, action);
    return summary(target, await getPageEconomics(sdkApi, target), selection);
  }
  if (call.section === 'owners' && call.method === 'claimPageWithPolicy') {
    const content = u8aToString(a[0]!.toU8a(true)),
      match = /^wika-claim-v1:([0-9a-f]+)\.([0-9a-f]+)$/.exec(content);
    if (!match) fail('Invalid signed publishing proof.');
    const proof = api.registry.createType(
      '(u8,u8,H256,Bytes,AccountId,H256,u64)',
      hexToU8a('0x' + match![1]),
    ) as unknown as Iterable<{ toU8a(isBare?: boolean): Uint8Array }>;
    const page = u8aToString([...proof][3]!.toU8a(true));
    const selection = a[1]!.toJSON() as unknown as PolicySelection;
    selection.expectedRevision = BigInt(selection.expectedRevision).toString();
    const client = new WikaClaimsClient(sdkApi);
    await client.quote(payload.address, {
      kind: 'claim',
      proof: { page, content, proofDigest: blake2AsHex(content, 256) },
      policy: selection,
    });
    return {
      ...summary(page, await getPageEconomics(sdkApi, page), selection),
      kind: 'claim',
    };
  }
}
