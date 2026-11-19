import { describe, expect, it } from 'vitest';
import { displayUrl, maxRepayment, potPercent, shareOf, stakeOf } from '@/shared/likes';
import type { LikeTerms } from '@/shared/types';

const UNIT = 10n ** 12n;
const TERMS: LikeTerms = { price: UNIT.toString(), shareAuthor: 33, shareReferrer: 33, sharePreviousLikers: 33, rounds: 4 };

describe('like payouts', () => {
  it('pays each share as a whole percentage of the likes, rounded down like the pallet', () => {
    expect(shareOf(TERMS, 3, 33)).toBe((3n * UNIT * 33n) / 100n);
    expect(shareOf({ price: '7' }, 1, 33)).toBe(2n);
  });

  it('sends what the three shares leave to the likes pot', () => {
    expect(potPercent(TERMS)).toBe(1);
    expect(potPercent({ ...TERMS, shareAuthor: 50, shareReferrer: 50 })).toBe(0);
  });

  it('repays at most rounds × likes of the earlier-likers share, not rounds × the price', () => {
    // 1 like at 1 WIKA can come back as 4 × 0.33 = 1.32 WIKA.
    expect(maxRepayment(TERMS, 1)).toBe((132n * UNIT) / 100n);
  });

  it('measures a stake from what is still owed', () => {
    const stake = stakeOf(TERMS, { likesBefore: '10', count: '2', rounds: '5' });
    expect(stake.repaidLikes).toBe(3n);
    expect(stake.owedLikes).toBe(5n);
    expect(stake.repaid).toBe(shareOf(TERMS, 3, 33));
    expect(stake.max).toBe(maxRepayment(TERMS, 2));
  });

  it('treats an owed count above the maximum (terms changed since) as nothing repaid', () => {
    expect(stakeOf(TERMS, { likesBefore: '0', count: '1', rounds: '9' }).repaidLikes).toBe(0n);
  });

  it('shows URLs without the scheme or a trailing slash', () => {
    expect(displayUrl('https://example.com/')).toBe('example.com');
    expect(displayUrl('http://example.com/a/b')).toBe('example.com/a/b');
  });
});
