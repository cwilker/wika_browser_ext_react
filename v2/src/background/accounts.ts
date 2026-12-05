import { WalletError } from '@/shared/errors';
import type { ParsedPayload } from '@/shared/messages';
import type { AccountId, AccountMeta, Prefs, WalletStatus } from '@/shared/types';
import { bus } from './bus';
import { ensureCrypto, publicInfo, secretFromJson, secretFromMnemonic } from './keyring';
import {
  getAccounts,
  getLocal,
  getPrefs,
  getRawLocal,
  getSites,
  removeLocal,
  removeSession,
  SCHEMA_VERSION,
  setLocal,
} from './storage';
import { clearMemory, getVaultState, updateVault, type VaultSecret } from './vault';

export async function getStatus(): Promise<WalletStatus> {
  const [state, accounts, prefs, legacy] = await Promise.all([
    getVaultState(),
    getAccounts(),
    getPrefs(),
    getLocal('legacyAccounts'),
  ]);
  return { state, accounts, prefs, legacyCount: Object.keys(legacy ?? {}).length };
}

export async function previewAccount(payload: ParsedPayload<'account.preview'>) {
  await ensureCrypto();
  const secret = 'mnemonic' in payload ? secretFromMnemonic(payload.mnemonic) : secretFromJson(payload.json, payload.password);
  return publicInfo(secret);
}

export async function nextAccountName(): Promise<string> {
  return `Account ${(await getAccounts()).length + 1}`;
}

export async function storeAccount(
  secret: VaultSecret,
  name: string,
  source: AccountMeta['source'],
): Promise<AccountMeta> {
  await ensureCrypto();
  const { address, publicKey } = publicInfo(secret);
  const accounts = await getAccounts();
  if (accounts.some((a) => a.publicKey === publicKey)) {
    throw new WalletError('DUPLICATE', 'This account is already in your wallet');
  }
  const meta: AccountMeta = {
    id: crypto.randomUUID(),
    name: name.trim(),
    address,
    publicKey,
    type: 'sr25519',
    source,
    createdAt: Date.now(),
  };
  // Secret first: a crash between the two writes leaves an orphan secret, never a key-less account.
  await updateVault((draft) => ({ ...draft,accounts: { ...draft.accounts, [meta.id]: secret } }));
  const prefs = await getPrefs();
  await setLocal({ accounts: [...accounts, meta], prefs: { ...prefs, selectedAccount: meta.id } });
  return meta;
}

export async function addAccount(payload: ParsedPayload<'account.add'>): Promise<AccountMeta> {
  await ensureCrypto();
  const secret =
    payload.source === 'json' ? secretFromJson(payload.json, payload.password) : secretFromMnemonic(payload.mnemonic);
  return storeAccount(secret, payload.name, payload.source);
}

export async function getAccount(id: AccountId): Promise<AccountMeta> {
  const account = (await getAccounts()).find((a) => a.id === id);
  if (!account) throw new WalletError('NOT_FOUND', 'Account not found');
  return account;
}

export async function renameAccount(id: AccountId, name: string): Promise<AccountMeta> {
  const accounts = await getAccounts();
  const account = accounts.find((a) => a.id === id);
  if (!account) throw new WalletError('NOT_FOUND', 'Account not found');
  // Metadata only: the secret is untouched, unlike the old Rename that re-encrypted it.
  const renamed = { ...account, name: name.trim() };
  await setLocal({ accounts: accounts.map((a) => (a.id === id ? renamed : a)) });
  return renamed;
}

export async function forgetAccount(id: AccountId): Promise<void> {
  await getAccount(id);
  await updateVault((draft) => {
    const { [id]: _removed, ...rest } = draft.accounts;
    const items=Object.fromEntries(Object.entries(draft.workspaces?.items??{}).filter(([scope])=>{try{return JSON.parse(scope)[0]!==id;}catch{return false;}}));
    return { ...draft,accounts: rest,selectionDrafts:draft.selectionDrafts?.filter(request=>{try{return JSON.parse(request.scope)[0]!==id;}catch{return false;}}),...(draft.workspaces?.version===1?{workspaces:{...draft.workspaces,items}}:{}) };
  });
  const [accounts, prefs, sites] = await Promise.all([getAccounts(), getPrefs(), getSites()]);
  const remaining = accounts.filter((a) => a.id !== id);
  const nextPrefs: Prefs = {
    ...prefs,
    selectedAccount: prefs.selectedAccount === id ? remaining[0]?.id : prefs.selectedAccount,
  };
  const nextSites = Object.fromEntries(
    Object.entries(sites).map(([origin, grant]) => [origin, { ...grant, accounts: grant.accounts.filter((a) => a !== id) }]),
  );
  // One write so the selection can never dangle.
  await setLocal({ accounts: remaining, prefs: nextPrefs, sites: nextSites });
}

export async function selectAccount(id: AccountId): Promise<void> {
  await getAccount(id);
  await setLocal({ prefs: { ...(await getPrefs()), selectedAccount: id } });
}

export async function updatePrefs(patch: Partial<Prefs>): Promise<Prefs> {
  const next = { ...(await getPrefs()), ...patch };
  await setLocal({ prefs: next });
  return next;
}

/** "Forgot password": wipe every account and setting. Recovery is re-import from seed. */
export async function resetWallet(): Promise<void> {
  const all = await getRawLocal(null);
  await removeLocal(Object.keys(all));
  await setLocal({ schemaVersion: SCHEMA_VERSION });
  await removeSession(['vaultKey', 'unlockFailures']);
  clearMemory();
  bus.emit('status');
}
