import { describe, expect, it } from 'vitest';
import { encodeClaims, decodeClaims, encodeAction, ownershipActionSchema } from '@/shared/claims';
import { DAPP_REQUESTS, requestSchemas } from '@/shared/messages';

describe('native ownership boundary', () => {
  it('round trips exact planck values over JSON-only browser messages', () => {
    const value = { balance: 900719925474099312345n, nested: [1n, null], address: '5Alice' };
    expect(decodeClaims(encodeClaims(value))).toEqual(value);
    const action = { kind: 'withdraw', url: 'https://example.com/', period: 18446744073709551615n, amount: value.balance } as const;
    expect(ownershipActionSchema.parse(JSON.parse(encodeAction(action)))).toEqual(action);
  });
  it('bounds trusted payloads and never grants native operations to websites', () => {
    for (const name of Object.keys(requestSchemas).filter(key => key.startsWith('claims.'))) expect(DAPP_REQUESTS.has(name as never)).toBe(false);
    expect(requestSchemas['claims.submit'].safeParse({ accountId: 'alice', action: 'x'.repeat(16001), maxTotal: '1', genesisHash: '0x00' }).success).toBe(false);
    expect(ownershipActionSchema.safeParse({ kind: 'withdraw', url: 'https://example.com/', period: '1', amount: '-1' }).success).toBe(false);
    expect(ownershipActionSchema.safeParse({ kind: 'object', url: 'https://example.com/', id: 'other-request' }).success).toBe(false);
  });
});

import fixtures from '../fixtures/claim-proof-v1.json';
import { claimProofMessage } from '@wika/core';
import { u8aToHex } from '@polkadot/util';
it('the shipped core package matches node proof encoding and signed message fixtures', () => {
  for (const fixture of fixtures.cases) {
    const result = claimProofMessage(fixture.account, { ...fixture, expiresAt: BigInt(fixture.expiresAt) });
    expect(u8aToHex(result.body)).toBe(fixture.body);
    expect(u8aToHex(result.message)).toBe(fixture.message);
  }
});

import { claimPrompt } from '@/background/claim-prompt';
it('decodes readable proof prompts from exact bytes and refuses mismatched wallet/trailing data', () => {
  for (const fixture of fixtures.cases) {
    expect(claimPrompt(fixture.message, fixture.account)).toEqual({ page: fixture.page, genesisHash: fixture.genesisHash, expiresAt: fixture.expiresAt, nonce: fixture.nonce });
    expect(() => claimPrompt(fixture.message + '00', fixture.account)).toThrow('Malformed');
    expect(() => claimPrompt(fixture.message, '0x' + 'ff'.repeat(32))).toThrow('different wallet');
  }
  expect(claimPrompt('0x68656c6c6f', fixtures.cases[0]!.account)).toBeNull();
});
