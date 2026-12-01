import { z } from 'zod';
import type { OwnershipAction } from '@wika/core';
const uint = z
  .string()
  .regex(/^\d{1,39}$/)
  .transform(BigInt);
const url = z.string().min(1).max(254);
const id = z.string().regex(/^0x[0-9a-f]{64}$/);
const policy=z.object({ownerBps:z.number().int().min(0).max(10000),supporterBps:z.number().int().min(0).max(10000),referralBps:z.number().int().min(1).max(10000),ruleset:z.number().int().positive(),expectedRevision:z.string().regex(/^\d{1,20}$/),expectedHash:id,inheritIfChanged:z.boolean()});
const proof = z.object({ page: url, content: z.string().min(1).max(12000), proofDigest: id });
export const ownershipActionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('claim'), proof, policy:policy.optional() }),
  z.object({kind:z.literal('configure'),url,period:uint,policy}),
  z.object({ kind: z.literal('verify'), url, period: uint }),
  z.object({ kind: z.literal('withdraw'), url, period: uint, amount: uint }),
  ...(['finalize', 'approve', 'object', 'cancel'] as const).map((kind) => z.object({ kind: z.literal(kind), url, id })),
  ...(['expire', 'retry'] as const).map((kind) => z.object({ kind: z.literal(kind), url })),
]);
export function encodeClaims(value: unknown): string {
  return JSON.stringify(value, (_key, v) => (typeof v === 'bigint' ? { $wikaBigInt: String(v) } : v));
}
export function decodeClaims<T>(value: string): T {
  return JSON.parse(value, (_key, v) =>
    v && typeof v === 'object' && Object.keys(v).length === 1 && /^\d+$/.test(v.$wikaBigInt)
      ? BigInt(v.$wikaBigInt)
      : v,
  ) as T;
}
export function encodeAction(action: OwnershipAction): string {
  return JSON.stringify(action, (_key, value) => (typeof value === 'bigint' ? String(value) : value));
}

export interface NativeClaimOperation {
  recovery?: import("@wika/core").ClaimRecovery;
  id: string;
  accountId: string;
  address: string;
  genesisHash: string;
  url: string;
  action: OwnershipAction['kind'];
  status: 'pending' | 'finalized' | 'failed' | 'unknown';
  inBlock?: boolean;
  verification?: Exclude<ClaimVerificationStatus, 'pending' | 'unavailable'>;
  createdAt: number;
  txHash?: string;
  blockHash?: string;
  error?: string;
}

export type ClaimVerificationStatus = 'pending' | 'Approved' | 'InvalidProof' | 'Inconclusive' | 'Expired' | 'unavailable';
