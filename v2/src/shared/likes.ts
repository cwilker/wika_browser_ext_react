import type { LikeTerms, UrlInfo } from './types';

/** `pct`% of `count` likes at `price`, rounded down like the pallet's `pay`. */
export function shareOf(terms: Pick<LikeTerms, 'price'>, count: number | bigint, pct: number): bigint {
  return (BigInt(terms.price) * BigInt(count) * BigInt(Math.round(pct*100))) / 10000n;
}

/** What is left after the three shares; the pallet sends it to the likes pot. */
export function potPercent(terms: LikeTerms): number {
  return Math.max(0, 100 - terms.shareAuthor - terms.shareReferrer - terms.sharePreviousLikers);
}

/** The most later likes can repay a like of `count`: `rounds` likes' worth of the earlier-likers share each. */
export function maxRepayment(terms: LikeTerms, count: number | bigint): bigint {
  return shareOf(terms, BigInt(count) * BigInt(terms.rounds), terms.sharePreviousLikers);
}

export type Stake = {
  /** Likes on the page before this one; the queue is paid front first. */
  likesBefore: bigint;
  count: bigint;
  /** Likes' worth repaid so far and still owed, out of count × rounds. */
  repaidLikes: bigint;
  owedLikes: bigint;
  /** The same, in planck at the current price and share (each repayment used the price of its day). */
  repaid: bigint;
  max: bigint;
};

export function stakeOf(terms: LikeTerms, mine: NonNullable<UrlInfo['mine']>): Stake {
  const count = BigInt(mine.count);
  const total = count * BigInt(terms.rounds);
  const owedLikes = BigInt(mine.rounds) > total ? total : BigInt(mine.rounds);
  const repaidLikes = total - owedLikes;
  return {
    likesBefore: BigInt(mine.likesBefore),
    count,
    repaidLikes,
    owedLikes,
    repaid: shareOf(terms, repaidLikes, terms.sharePreviousLikers),
    max: shareOf(terms, total, terms.sharePreviousLikers),
  };
}

/** "example.com/some/page" from a normalized URL, for headings and confirmations. */
export function displayUrl(url: string): string {
  return url.replace(/^https?:\/\//, '').replace(/\/$/, '');
}

/** "1 like", "12 likes". */
export function likesLabel(count: string | number | bigint): string {
  const n = BigInt(count);
  return `${n.toLocaleString()} like${n === 1n ? '' : 's'}`;
}
