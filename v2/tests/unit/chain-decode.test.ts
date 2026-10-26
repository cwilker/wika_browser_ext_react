import { describe, expect, it } from 'vitest';
import { decodeBalance, decodeUrlInfo } from '@/background/chain';

// Shapes follow wika_node's storage. 2.x used ValueQuery (unset = zeros); 4.x uses OptionQuery (unset = None).
const n = (v: number | string) => ({ toString: () => String(v) });
const bytes = (s: string) => ({ toUtf8: () => s, toString: () => s });
const flag = (b: boolean) => ({ isTrue: b, toString: () => String(b) });
const ALICE = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const ZERO = '5C4hrfjw9DjXZTzV3MwzrrAr9P1MJhSrvWGWqi1eSuyUpnhM';

describe('decodeBalance', () => {
  it('reads free, reserved and frozen', () => {
    expect(decodeBalance({ data: { free: n(5), reserved: n(1), frozen: n(2) } })).toEqual({ free: '5', reserved: '1', frozen: '2' });
  });
  it('supports runtimes with miscFrozen', () => {
    expect(decodeBalance({ data: { free: n(5), reserved: n(0), miscFrozen: n(3) } }).frozen).toBe('3');
  });
});

describe('decodeUrlInfo', () => {
  it('decodes a liked, owned URL with a finished check', () => {
    const info = decodeUrlInfo('https://a.com/', [
      [n(42), n(ALICE), n(ALICE)], // urls: likes, current liker, last liker
      n(ALICE), // owners
      [n(0), n(ZERO)], // requests: none pending
      [n(120), n(3), n(3), n(2), bytes('<html>'), bytes(`wika.network/author/abc`), flag(true)], // results
      [n(10), n(3), n(12), n(ZERO)], // likes: likesBefore, count, rounds, next
    ]);
    expect(info).toEqual({
      url: 'https://a.com/',
      likes: '42',
      owner: ALICE,
      request: null,
      result: { block: '120', votes: 3, votesYes: 3, approved: true, mark: 'wika.network/author/abc' },
      mine: { likesBefore: '10', count: '3', rounds: '12' },
    });
  });

  it('treats the zero account and zero tuples as unset', () => {
    const info = decodeUrlInfo('u', [
      [n(0), n(ZERO), n(ZERO)],
      n(ZERO),
      [n(0), n(ZERO)],
      [n(0), n(0), n(0), n(0), bytes(''), bytes(''), flag(false)],
      [n(0), n(0), n(0), n(ZERO)],
    ]);
    expect(info).toMatchObject({ likes: '0', owner: null, request: null, result: null, mine: null });
  });

  it('decodes a pending request as (block, account)', () => {
    const info = decodeUrlInfo('u', [[n(1)], n(ZERO), [n(99), n(ALICE)], [n(0)], undefined]);
    expect(info.request).toEqual({ block: '99', requester: ALICE });
    expect(info.mine).toBeNull();
  });

  it('unwraps Option-wrapped values', () => {
    const some = (v: unknown) => ({ isSome: true, isNone: false, unwrap: () => v, toString: () => '' });
    const none = { isSome: false, isNone: true, toString: () => '' };
    const info = decodeUrlInfo('u', [some([n(7)]), none, none, some([n(5), n(1), n(0), n(1), bytes(''), bytes(''), flag(false)]), none]);
    expect(info).toMatchObject({ likes: '7', owner: null, request: null, result: { block: '5', approved: false } });
  });

  it('reads an untouched URL on wika_node 4.x, where every entry is None', () => {
    const none = { isSome: false, isNone: true, toString: () => '' };
    expect(decodeUrlInfo('u', [none, none, none, none, none])).toEqual({
      url: 'u',
      likes: '0',
      owner: null,
      request: null,
      result: null,
      mine: null,
    });
  });
});
