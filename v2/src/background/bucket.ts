import { compactAddLength, hexToU8a, stringToU8a, u8aToHex } from '@polkadot/util';

/**
 * Private lookups of storage keyed by URL.
 *
 * Asking a node for `likes.urls(url)` puts the URL in the request, so whoever
 * runs the node learns every page the user looks at. Instead we ask for every
 * key in the URL's bucket: the keys whose URL hash starts with the same
 * BUCKET_BYTES bytes. The node learns the bucket (one of 65,536), never the URL,
 * and we pick our own entry out of the answer.
 *
 * This relies on the URL being the last part of the key and hashed with
 * Blake2_128Concat (`blake2_128(scale(url)) ++ scale(url)`), which is true of
 * every URL-keyed map in wika_node 2.x and 4.x.
 */

export const BUCKET_BYTES = 2;
const BLAKE2_128_BYTES = 16;
const PAGE_SIZE = 1000;

export type Rpc = (method: string, params: unknown[]) => Promise<unknown>;

/** The storage key cut off two bytes into the URL's hash. */
export function bucketPrefix(key: string, url: string): string {
  const bytes = hexToU8a(key);
  const urlPart = BLAKE2_128_BYTES + compactAddLength(stringToU8a(url)).length;
  if (bytes.length < urlPart) throw new Error('Storage key is shorter than its URL part');
  return u8aToHex(bytes.subarray(0, bytes.length - urlPart + BUCKET_BYTES));
}

/** Every key and raw value under `prefix` at block `at`. */
export async function readBucket(rpc: Rpc, prefix: string, at: string): Promise<Map<string, string | null>> {
  const keys: string[] = [];
  let startKey: string | null = null;
  for (;;) {
    const page = (await rpc('state_getKeysPaged', [prefix, PAGE_SIZE, startKey, at])) as string[];
    keys.push(...page);
    if (page.length < PAGE_SIZE) break;
    startKey = page[page.length - 1]!;
  }
  const values = new Map<string, string | null>();
  if (keys.length === 0) return values;
  const sets = (await rpc('state_queryStorageAt', [keys, at])) as { changes: [string, string | null][] }[];
  for (const [key, value] of sets[0]?.changes ?? []) values.set(key, value);
  return values;
}

/** Look up one key through its bucket; resolves to the raw value or null. */
export async function readPrivately(rpc: Rpc, key: string, url: string, at: string): Promise<string | null> {
  const values = await readBucket(rpc, bucketPrefix(key, url), at);
  return values.get(key.toLowerCase()) ?? null;
}
