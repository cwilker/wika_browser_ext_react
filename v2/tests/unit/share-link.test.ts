import { beforeAll, describe, expect, it } from 'vitest';
import { Keyring } from '@polkadot/keyring';
import { cryptoWaitReady } from '@polkadot/util-crypto';
import { u8aToHex, u8aWrapBytes } from '@polkadot/util';
import { encodePersonalShare, encodeCompactPersonalShare, personalShareMessage, decodePersonalShare, verifyPersonalShareSignature } from '@wika/core';
import { directShareUrl, shareTokenFromUrl, hasReferralTag } from '@/shared/share-link';
import { normalizeUrl } from '@/shared/url';

beforeAll(()=>cryptoWaitReady());
function signed(page: string) {
  const pair = new Keyring({type:'sr25519'}).addFromUri('//Bob');
  const share={genesisHash:'0x'+'11'.repeat(32),target:page,sharer:pair.address,issuedAt:'1796000000000',expiresAt:'1796000100000'};
  return encodePersonalShare({share,signature:u8aToHex(pair.sign(u8aWrapBytes(personalShareMessage(share))))});
}
describe('direct Wika links', () => {
  it('makes compact links while restoring the exact original authorization internally', async () => {
    const page = 'https://example.org/story?source=a%2Bb&sort=new',token = signed(page);
    const link = directShareUrl(page, token)!;
    expect(link).toMatch(/#wika-ref=c1\.[A-Za-z0-9_-]{184}$/);
    expect(link.split('#')[0]).toBe(page);
    expect(shareTokenFromUrl(link)).toBe(token);
    expect(normalizeUrl(link)).toBe(page);
    expect(await verifyPersonalShareSignature(decodePersonalShare(shareTokenFromUrl(link)!))).toBe(true);
    expect(shareTokenFromUrl(page+'#wika-ref='+token)).toBe(token);
  });
  it('falls back for site fragments and replaces existing legacy or compact Wika tags', () => {
    const page = 'https://example.org/story', token = signed(page);
    expect(directShareUrl(page + '#chapter-2', token)).toBeUndefined();
    expect(directShareUrl(page + '#', token)).toBeUndefined();
    const link = directShareUrl(page + '#wika-ref=0x1234', token)!;
    expect(shareTokenFromUrl(link)).toBe(token);
    expect(directShareUrl(link, token)).toBe(link);
    expect(shareTokenFromUrl(page + '#wika-ref=0x1234&other=1')).toBeUndefined();
  });
  it('never authorizes another destination and rejects malformed compact tags without enabling auto-likes', async () => {
    const page='https://example.org/story',token=signed(page),link=directShareUrl(page,token)!;
    expect(()=>directShareUrl('https://example.org/other',token)).toThrow();
    const moved=shareTokenFromUrl(link.replace('/story#','/other#'))!;
    expect(await verifyPersonalShareSignature(decodePersonalShare(moved))).toBe(false);
    for (const tag of ['c1.bad','c2.'+'A'.repeat(184),'c1.'+'A'.repeat(184),encodeCompactPersonalShare(decodePersonalShare(token))+'=']) {
      expect(hasReferralTag(page+'#wika-ref='+tag)).toBe(true);
      expect(shareTokenFromUrl(page+'#wika-ref='+tag)).toBeUndefined();
    }
    expect(hasReferralTag(page)).toBe(false);
    expect(hasReferralTag(page+'#chapter-2')).toBe(false);
  });
});
