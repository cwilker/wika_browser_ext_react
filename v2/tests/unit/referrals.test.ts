import { expect, it } from 'vitest';
import { encodeReferralPayload, hashReferralTerms, verifyReferralSignature } from '@wika/core';
import { u8aToHex } from '@polkadot/util';
import vector from '../fixtures/host-referral-v1.json';
it('shipped wallet codec verifies the runtime and server golden vector', async()=>{
  expect(u8aToHex(encodeReferralPayload(vector.envelope.payload))).toBe(vector.encoded);
  expect(hashReferralTerms(vector.terms)).toBe(vector.envelope.payload.termsHash);
  await verifyReferralSignature(vector.envelope);
  await expect(verifyReferralSignature({...vector.envelope,payload:{...vector.envelope.payload,count:2}})).rejects.toThrow();
});
import {hashEconomicTerms,hashPagePolicy} from '@wika/core';
import {TypeRegistry} from '@polkadot/types/create';
import economics from '../fixtures/economic-terms-v2.json';
it('shipped economic terms v2 codec matches Rust policy and payment commitments',()=>{
 const api={registry:new TypeRegistry()} as unknown as Parameters<typeof hashEconomicTerms>[0];
 expect(hashEconomicTerms(api,economics.terms)).toBe(economics.termsHash);
 expect(hashPagePolicy(api,economics.terms.target,economics.terms.policy)).toBe(economics.terms.policyHash);
 expect(hashEconomicTerms(api,{...economics.terms,referralToTarget:true})).not.toBe(economics.termsHash);
});
