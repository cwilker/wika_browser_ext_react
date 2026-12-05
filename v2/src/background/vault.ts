import { base64Decode, base64Encode, scryptEncode } from '@polkadot/util-crypto';
import type { KeyringPair$Json } from '@polkadot/keyring/types';
import { WalletError } from '@/shared/errors';
import type { AccountId, VaultState } from '@/shared/types';
import { bus } from './bus';
import { getLocal, getSession, removeSession, setLocal, setSession } from './storage';

/**
 * The vault is the only secret-bearing record. Its plaintext lives only in
 * this module's memory and, as the derived key, in storage.session so an MV3
 * worker restart does not force a re-unlock.
 *
 * Only this module and keyring.ts see secrets.
 */

export type KdfParams = { N: number; r: number; p: number };

export type Vault = {
  version: 1;
  kdf: { name: 'scrypt'; N: number; r: number; p: number; salt: string };
  cipher: { name: 'AES-GCM'; iv: string; data: string };
};

export type VaultSecret = {
  /** Generated or imported recovery phrase. */
  mnemonic?: string;
  /** Unencrypted Polkadot-JS keystore JSON, for accounts imported from a backup file. */
  json?: KeyringPair$Json;
  derivePath: string;
};

export type VaultPlain = { accounts: Record<AccountId, VaultSecret>;
  websitePayloads?: Record<string,import('@wika/shared/website').WebsiteIntent>;
  /** Encrypted alongside keys; never restored as approval or signing consent. */
  selectionDrafts?: import('./selection-comments').SelectionRequest[];
  workspaces?: {version:number;items:Record<string,import('../popup/session').PopupWorkspace>};
};

export const DEFAULT_KDF: KdfParams = { N: 32768, r: 8, p: 1 };

// Tests lower the cost; production always uses DEFAULT_KDF.
let kdfParams: KdfParams = DEFAULT_KDF;
export function setKdfParamsForTesting(params: KdfParams): void {
  kdfParams = params;
}

function deriveKey(password: string, salt: Uint8Array, params: KdfParams): Uint8Array {
  // scrypt yields 64 bytes; the first 32 are the AES-256 key.
  return scryptEncode(password, salt, params).password.slice(0, 32);
}

async function importKey(raw: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', raw as BufferSource, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function encryptVault(plain: VaultPlain, key: Uint8Array, kdf: Vault['kdf']): Promise<Vault> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new TextEncoder().encode(JSON.stringify(plain));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await importKey(key), data));
  return { version: 1, kdf, cipher: { name: 'AES-GCM', iv: base64Encode(iv), data: base64Encode(cipher) } };
}

export async function decryptVault(vault: Vault, key: Uint8Array): Promise<VaultPlain> {
  let plain: ArrayBuffer;
  try {
    plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: base64Decode(vault.cipher.iv) as BufferSource },
      await importKey(key),
      base64Decode(vault.cipher.data) as BufferSource,
    );
  } catch {
    // GCM authentication failure: the key (so the password) is wrong.
    throw new WalletError('WRONG_PASSWORD', 'Incorrect password');
  }
  return JSON.parse(new TextDecoder().decode(plain)) as VaultPlain;
}

export function keyForVault(vault: Vault, password: string): Uint8Array {
  const { N, r, p, salt } = vault.kdf;
  return deriveKey(password, base64Decode(salt), { N, r, p });
}

export async function sealNewVault(password: string, plain: VaultPlain): Promise<{ vault: Vault; key: Uint8Array }> {
  const salt = crypto.getRandomValues(new Uint8Array(32));
  const key = deriveKey(password, salt, kdfParams);
  const vault = await encryptVault(plain, key, { name: 'scrypt', ...kdfParams, salt: base64Encode(salt) });
  return { vault, key };
}

// ---- Session state --------------------------------------------------------

let plain: VaultPlain | null = null;
let key: Uint8Array | null = null;
let sessionRestoreAllowed = true;
let lockRevision = 0;

export function getLockRevision(): number {
  return lockRevision;
}

const BACKOFF_CAP_MS = 60_000;

async function checkRateLimit(): Promise<void> {
  const failures = await getSession('unlockFailures');
  if (failures && failures.until > Date.now()) {
    const retryAfterMs = failures.until - Date.now();
    throw new WalletError('RATE_LIMITED', `Too many attempts. Try again in ${Math.ceil(retryAfterMs / 1000)} s.`, {
      retryAfterMs,
    });
  }
}

async function recordFailure(): Promise<void> {
  const prev = await getSession('unlockFailures');
  const count = (prev?.count ?? 0) + 1;
  // 1 s, 2 s, 4 s … capped at 60 s.
  const delay = Math.min(1000 * 2 ** (count - 1), BACKOFF_CAP_MS);
  await setSession({ unlockFailures: { count, until: Date.now() + delay } });
}

async function tryKey(password: string): Promise<{ vault: Vault; key: Uint8Array; plain: VaultPlain }> {
  const vault = await getLocal('vault');
  if (!vault) throw new WalletError('NO_VAULT', 'No wallet has been created yet');
  await checkRateLimit();
  const candidate = keyForVault(vault, password);
  try {
    const opened = await decryptVault(vault, candidate);
    await removeSession(['unlockFailures']);
    return { vault, key: candidate, plain: opened };
  } catch (err) {
    if (err instanceof WalletError && err.code === 'WRONG_PASSWORD') await recordFailure();
    throw err;
  }
}

function setUnlocked(nextKey: Uint8Array, nextPlain: VaultPlain): void {
  key = nextKey;
  plain = nextPlain;
  sessionRestoreAllowed = true;
}

export async function getVaultState(): Promise<VaultState> {
  if (!(await getLocal('vault'))) return 'none';
  if (plain) return 'unlocked';
  return (await restoreFromSession()) ? 'unlocked' : 'locked';
}

/** After a worker restart, reopen the vault with the key kept in storage.session. */
export async function restoreFromSession(): Promise<boolean> {
  if (plain) return true;
  if (!sessionRestoreAllowed) return false;
  const revision = lockRevision;
  const [vault, sessionKey] = await Promise.all([getLocal('vault'), getSession('vaultKey')]);
  if (!vault || !sessionKey) return false;
  try {
    const raw = base64Decode(sessionKey);
    const restored = await decryptVault(vault, raw);
    if (revision !== lockRevision || !sessionRestoreAllowed) return false;
    setUnlocked(raw, restored);
    return true;
  } catch {
    if (revision === lockRevision) await removeSession(['vaultKey']);
    return false;
  }
}

export async function createVault(password: string): Promise<void> {
  if (await getLocal('vault')) throw new WalletError('VAULT_EXISTS', 'A wallet already exists');
  const sealed = await sealNewVault(password, { accounts: {} });
  await setLocal({ vault: sealed.vault });
  await setSession({ vaultKey: base64Encode(sealed.key) });
  setUnlocked(sealed.key, { accounts: {} });
  bus.emit('status');
}

export async function unlock(password: string): Promise<void> {
  const opened = await tryKey(password);
  await setSession({ vaultKey: base64Encode(opened.key) });
  setUnlocked(opened.key, opened.plain);
  bus.emit('status');
}

/** Re-check the password for sensitive actions (reveal seed, export). */
export async function verifyPassword(password: string): Promise<void> {
  await tryKey(password);
}

export async function lock(): Promise<void> {
  clearMemory();
  await removeSession(['vaultKey']);
  bus.emit('status');
}

export async function requireUnlocked(): Promise<VaultPlain> {
  if (!plain && !(await restoreFromSession())) throw new WalletError('LOCKED', 'Wallet is locked');
  return plain!;
}

/** Apply a change to the plaintext and persist the re-encrypted vault. */
let vaultWrites:Promise<unknown>=Promise.resolve();
export async function flushVaultUpdates():Promise<void>{await vaultWrites;}
export function updateVault(change: (draft: VaultPlain) => VaultPlain): Promise<VaultPlain> {
  const next=vaultWrites.then(()=>applyVaultUpdate(change));
  vaultWrites=next.catch(()=>{});
  return next;
}
async function applyVaultUpdate(change: (draft: VaultPlain) => VaultPlain): Promise<VaultPlain> {
  const current = await requireUnlocked();
  const revision = lockRevision;
  const vault = await getLocal('vault');
  if (!vault || !key) throw new WalletError('LOCKED', 'Wallet is locked');
  const next = change(structuredClone(current));
  const encrypted=await encryptVault(next, key, vault.kdf);
  if(revision!==lockRevision||!key)throw new WalletError('LOCKED','Wallet locked before draft could be saved.');
  await setLocal({ vault: encrypted });
  if (revision === lockRevision) plain = next;
  return next;
}

export function changePassword(oldPassword:string,newPassword:string):Promise<void>{
  const next=vaultWrites.then(()=>applyPasswordChange(oldPassword,newPassword));
  vaultWrites=next.catch(()=>{});return next;
}
async function applyPasswordChange(oldPassword:string,newPassword:string):Promise<void>{
  const opened = await tryKey(oldPassword);
  const sealed = await sealNewVault(newPassword, opened.plain);
  await setLocal({ vault: sealed.vault });
  await setSession({ vaultKey: base64Encode(sealed.key) });
  setUnlocked(sealed.key, opened.plain);
}

/** Drop in-memory state; used when the whole wallet is reset. */
export function clearMemory(): void {
  lockRevision++;
  sessionRestoreAllowed = false;
  plain = null;
  key = null;
}
