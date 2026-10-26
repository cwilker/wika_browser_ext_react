export type ErrorCode =
  | 'BAD_REQUEST'
  | 'FORBIDDEN'
  | 'LOCKED'
  | 'NO_VAULT'
  | 'VAULT_EXISTS'
  | 'WRONG_PASSWORD'
  | 'RATE_LIMITED'
  | 'NOT_FOUND'
  | 'DUPLICATE'
  | 'INVALID'
  | 'REJECTED'
  | 'CHAIN_UNAVAILABLE'
  | 'INSUFFICIENT_BALANCE'
  | 'TX_FAILED'
  | 'INTERNAL';

export class WalletError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly data?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'WalletError';
  }
}

export type SerializedError = { code: ErrorCode; message: string; data?: Record<string, unknown> };

export function serializeError(err: unknown): SerializedError {
  if (err instanceof WalletError) return { code: err.code, message: err.message, data: err.data };
  return { code: 'INTERNAL', message: err instanceof Error ? err.message : String(err) };
}

/** Minimal structural view of a DispatchError, so this stays testable without an api. */
export type DispatchErrorLike = {
  isModule: boolean;
  asModule: unknown;
  toString(): string;
};

export type RegistryLike = {
  findMetaError(mod: unknown): { section: string; name: string; docs: string[] };
};

/** Decode a dispatch error into "section.Name: docs", falling back to its string form. */
export function decodeDispatchError(err: DispatchErrorLike, registry: RegistryLike): string {
  if (err.isModule) {
    try {
      const { section, name, docs } = registry.findMetaError(err.asModule);
      const doc = docs.join(' ').trim();
      return `${section}.${name}${doc ? `: ${doc}` : ''}`;
    } catch {
      // fall through to the generic form
    }
  }
  return err.toString();
}
