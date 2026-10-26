import { describe, expect, it, vi } from 'vitest';
import { compactAddLength, stringToU8a, u8aConcat, u8aToHex } from '@polkadot/util';
import { blake2AsU8a, xxhashAsU8a } from '@polkadot/util-crypto';
import { BUCKET_BYTES, bucketPrefix, readBucket, readPrivately, type Rpc } from '@/background/bucket';

// Keys built the way the runtime builds them: twox128(pallet) ++ twox128(item) ++ blake2_128concat(...).
const blake2Concat = (data: Uint8Array) => u8aConcat(blake2AsU8a(data, 128), data);
const scaleUrl = (url: string) => compactAddLength(stringToU8a(url));
const mapPrefix = (pallet: string, item: string) => u8aConcat(xxhashAsU8a(pallet, 128), xxhashAsU8a(item, 128));

const URL = 'https://example.com/some/page';
const urlsKey = (url: string) => u8aToHex(u8aConcat(mapPrefix('Likes', 'Urls'), blake2Concat(scaleUrl(url))));

describe('bucketPrefix', () => {
  it('keeps the map prefix and the first bytes of the URL hash, and drops the URL', () => {
    const prefix = bucketPrefix(urlsKey(URL), URL);
    const expected = u8aConcat(mapPrefix('Likes', 'Urls'), blake2AsU8a(scaleUrl(URL), 128).subarray(0, BUCKET_BYTES));
    expect(prefix).toBe(u8aToHex(expected));
    expect(prefix).not.toContain(u8aToHex(stringToU8a('example.com')).slice(2));
  });

  it('cuts double-map keys after the URL hash too', () => {
    const account = new Uint8Array(32).fill(7);
    const key = u8aToHex(u8aConcat(mapPrefix('Likes', 'Likes'), blake2Concat(account), blake2Concat(scaleUrl(URL))));
    expect(bucketPrefix(key, URL)).toBe(key.slice(0, 2 + 2 * (32 + 48 + BUCKET_BYTES)));
  });

  it('handles URLs long enough to need a two-byte length prefix', () => {
    const long = `https://example.com/${'a'.repeat(200)}`;
    expect(bucketPrefix(urlsKey(long), long)).toBe(urlsKey(long).slice(0, 2 + 2 * (32 + BUCKET_BYTES)));
  });

  it('rejects a key that cannot contain the URL', () => {
    expect(() => bucketPrefix('0x1234', URL)).toThrow();
  });
});

describe('readBucket', () => {
  it('pages through keys, then reads all their values at the same block', async () => {
    const keys = Array.from({ length: 1500 }, (_, i) => `0xab${i.toString(16).padStart(4, '0')}`);
    const rpc = vi.fn<Rpc>(async (method, params) => {
      if (method === 'state_getKeysPaged') {
        const start = params[2] as string | null;
        const from = start ? keys.indexOf(start) + 1 : 0;
        return keys.slice(from, from + (params[1] as number));
      }
      return [{ block: params[1], changes: (params[0] as string[]).map((k) => [k, `0x${k.slice(-2)}`]) }];
    });
    const values = await readBucket(rpc, '0xab', '0xblock');
    expect(values.size).toBe(1500);
    expect(values.get('0xab05db')).toBe('0xdb');
    expect(rpc.mock.calls.map(([m]) => m)).toEqual(['state_getKeysPaged', 'state_getKeysPaged', 'state_queryStorageAt']);
    expect(rpc.mock.calls.every(([, params]) => params.at(-1) === '0xblock')).toBe(true);
  });

  it('skips the value read for an empty bucket', async () => {
    const rpc = vi.fn<Rpc>(async () => []);
    expect((await readBucket(rpc, '0xab', '0xblock')).size).toBe(0);
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});

describe('readPrivately', () => {
  it('finds its own value without sending the URL or its full key', async () => {
    const key = urlsKey(URL);
    const neighbour = urlsKey('https://other.example/');
    const sent: unknown[] = [];
    const rpc: Rpc = async (method, params) => {
      sent.push(method === 'state_getKeysPaged' ? params : []);
      if (method === 'state_getKeysPaged') return [neighbour, key];
      return [{ changes: [[neighbour, '0x01'], [key, '0x02']] }];
    };
    expect(await readPrivately(rpc, key, URL, '0xblock')).toBe('0x02');
    expect(JSON.stringify(sent[0])).not.toContain(key);
  });

  it('returns null when nothing in the bucket matches', async () => {
    const rpc: Rpc = async () => [];
    expect(await readPrivately(rpc, urlsKey(URL), URL, '0xblock')).toBeNull();
  });
});
