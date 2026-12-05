import { describe, expect, it } from 'vitest';
import referralVector from '../fixtures/host-referral-v1.json';
import { clientMessageSchema, DAPP_REQUESTS, SECRET_REQUESTS, requestSchemas, txParamsSchema } from '@/shared/messages';

describe('message schemas', () => {
  it('keeps native profile signing RPCs inaccessible to websites',()=>{for(const type of ['profiles.search','profiles.get','profiles.quote','profiles.publish'] as const){expect(DAPP_REQUESTS.has(type)).toBe(false);expect(SECRET_REQUESTS.has(type)).toBe(true);}for(const type of DAPP_REQUESTS)expect(type.startsWith('dapp.')).toBe(true);});
  it('requires 8-character passwords when creating a vault', () => {
    expect(requestSchemas['vault.create'].safeParse({ password: 'short' }).success).toBe(false);
    expect(requestSchemas['vault.create'].safeParse({ password: 'long enough' }).success).toBe(true);
  });

  it('validates tx params by kind', () => {
    expect(txParamsSchema.safeParse({ kind: 'like', url: 'https://a.com', count: 1 }).success).toBe(true);
    expect(txParamsSchema.safeParse({ kind: 'like', url: 'https://a.com', count: 0 }).success).toBe(false);
    // likes pallet MaxLikes = 100
    expect(txParamsSchema.safeParse({ kind: 'like', url: 'https://a.com', count: 100 }).success).toBe(true);
    expect(txParamsSchema.safeParse({ kind: 'like', url: 'https://a.com', count: 101 }).success).toBe(false);
    expect(txParamsSchema.safeParse({ kind: 'send', to: 'x', amount: '1.5' }).success).toBe(false);
    expect(txParamsSchema.safeParse({ kind: 'send', to: 'x', amount: '15' }).success).toBe(true);
    expect(txParamsSchema.safeParse({ kind: 'nope' }).success).toBe(false);
  });

  it('accepts a one-like host envelope with a raw AccountId32 payer', () => {
    const { envelope } = referralVector;
    const { targetPage, genesisHash } = envelope.payload;
    const payload = { ...envelope.payload, payer: `0x${'12'.repeat(32)}`, count: 1 };
    const request = { url: targetPage, genesisHash, hostReferral: { ...envelope, payload } };
    const schema = requestSchemas['dapp.reviewSharedLike'];
    expect(schema.safeParse(request).success).toBe(true);
    expect(schema.safeParse({
      ...request, hostReferral: { ...envelope, payload: { ...payload, count: 2 } },
    }).success).toBe(false);
  });

  it('trims and bounds account names', () => {
    const parsed = requestSchemas['account.rename'].parse({ id: 'a', name: '  Main  ' });
    expect(parsed.name).toBe('Main');
    expect(requestSchemas['account.rename'].safeParse({ id: 'a', name: '   ' }).success).toBe(false);
    expect(requestSchemas['account.rename'].safeParse({ id: 'a', name: 'x'.repeat(33) }).success).toBe(false);
  });

  it('rejects malformed signRaw data', () => {
    const base = { address: 'a', type: 'bytes' };
    expect(requestSchemas['dapp.signRaw'].safeParse({ payload: { ...base, data: '0xdeadbeef' } }).success).toBe(true);
    expect(requestSchemas['dapp.signRaw'].safeParse({ payload: { ...base, data: 'hello' } }).success).toBe(false);
  });

  it('bounds what a page can send', () => {
    const huge = '0x' + '00'.repeat(2 * 1024 * 1024);
    expect(requestSchemas['dapp.signRaw'].safeParse({ payload: { address: 'a', data: huge, type: 'bytes' } }).success).toBe(false);
    const payload = {
      address: 'a', blockHash: '0x', blockNumber: '0x', era: '0x', genesisHash: '0x', method: '0x', nonce: '0x',
      specVersion: '0x', tip: '0x', transactionVersion: '0x', version: 4,
    };
    expect(requestSchemas['dapp.signPayload'].safeParse({ payload: { ...payload, signedExtensions: [] } }).success).toBe(true);
    expect(
      requestSchemas['dapp.signPayload'].safeParse({ payload: { ...payload, signedExtensions: Array(33).fill('X') } }).success,
    ).toBe(false);
    expect(requestSchemas['dapp.enable'].safeParse({ appName: 'x'.repeat(101) }).success).toBe(false);
  });

  it('parses client envelopes', () => {
    expect(clientMessageSchema.safeParse({ kind: 'req', id: '1', type: 'vault.status', payload: {} }).success).toBe(true);
    expect(clientMessageSchema.safeParse({ kind: 'sub', id: '1', topic: 'balance', params: {} }).success).toBe(true);
    expect(clientMessageSchema.safeParse({ kind: 'other' }).success).toBe(false);
  });

  it('limits pages to dapp requests', () => {
    expect([...DAPP_REQUESTS].every((t) => t.startsWith('dapp.'))).toBe(true);
    expect(Object.keys(requestSchemas).filter((t) => t.startsWith('dapp.')).sort()).toEqual([...DAPP_REQUESTS].sort());
  });
});
