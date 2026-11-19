import { TypeRegistry } from '@polkadot/types';
import { hexToU8a, u8aEq, u8aToString } from '@polkadot/util';
import { claimProofMessage } from '@wika/core';
import { WalletError } from '@/shared/errors';
const DOMAIN = new TextEncoder().encode('wika/page-claim/v1\0');
export interface ClaimPrompt {
  page: string;
  genesisHash: string;
  expiresAt: string;
  nonce: string;
}
/** Decode and reconstruct the exact signed bytes; never trust a website-supplied summary. */
export function claimPrompt(data: string, address: string): ClaimPrompt | null {
  const bytes = hexToU8a(data);
  if (!u8aEq(bytes.slice(0, DOMAIN.length), DOMAIN)) return null;
  try {
    if (bytes.length > 2048) throw new Error();
    const body = bytes.slice(DOMAIN.length);
    const value = new TypeRegistry().createType('(u8,u8,H256,Bytes,AccountId,H256,u64)', body);
    if (!u8aEq(value.toU8a(), body)) throw new Error();
    const [version, method, genesis, pageBytes, , nonce, expiry] = Array.from(value);
    if (version!.toString() !== '1' || method!.toString() !== '1') throw new Error();
    const page = u8aToString(pageBytes!.toU8a(true));
    const input = {
      genesisHash: genesis!.toString(),
      nonce: nonce!.toString(),
      expiresAt: BigInt(expiry!.toString()),
      page,
    };
    if (!u8aEq(claimProofMessage(address, input).message, bytes)) throw new Error();
    return { page, genesisHash: input.genesisHash, expiresAt: String(input.expiresAt), nonce: input.nonce };
  } catch {
    throw new WalletError('INVALID', 'Malformed publishing proof or a proof for a different wallet.');
  }
}
