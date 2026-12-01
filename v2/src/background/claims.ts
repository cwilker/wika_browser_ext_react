import type { Vec } from '@polkadot/types-codec';
import type { EventRecord } from '@polkadot/types/interfaces';
import { canonicalPageUrl,WikaClaimsClient, signingExpiry, type Signer } from '@wika/core';
import { hexToU8a, stringToHex, u8aToHex } from '@polkadot/util';
import { WalletError } from '@/shared/errors';
import { encodeClaims, ownershipActionSchema } from '@/shared/claims';
import { recordClaimOperation,claimActivity } from './claim-activity';
import type { ClaimVerificationStatus, NativeClaimOperation } from '@/shared/claims';
import { chain } from './chain';
import { getAccount } from './accounts';
import { getPrefs } from './storage';
import { getPair } from './keyring';

/** Native-only requests: router disallows every claims.* operation from websites. */
async function runNativeClaims(
  kind: 'recover' | 'network' | 'page' | 'period' | 'proof' | 'quote' | 'submit',
  input: {
    accountId?: string;
    url?: string;
    period?: string;
    action?: string;
    genesisHash?: string;
    maxTotal?: string;
  },
): Promise<string> {
  const networkId = (await getPrefs()).networkId;
  await chain.use(networkId);
  const api = await chain.ready(12000);
  const claims = new WikaClaimsClient(api as unknown as ConstructorParameters<typeof WikaClaimsClient>[0]);
  const checkContext = async () => {
    if (
      (await getPrefs()).networkId !== networkId ||
      api.genesisHash.toHex() !== input.genesisHash ||
      chain.info.networkId !== networkId
    )
      throw new WalletError('INVALID', 'Network changed. Review the page and fees again.');
  };
  if (kind === 'network') return encodeClaims(await claims.getNetwork());
  if (kind === 'page') return encodeClaims(await claims.getPage(input.url!));
  if (kind === 'period') return encodeClaims(await claims.getPeriod(input.url!, BigInt(input.period!)));
  await checkContext();
  const account = await getAccount(input.accountId!);
  const walletAccount = {
    address: account.address,
    name: account.name,
    source: 'wika-native',
    genesisHash: input.genesisHash,
  };
  if(kind==='recover') {
    const op=(await claimActivity()).find(o=>o.accountId===account.id && o.genesisHash===input.genesisHash && o.url===input.url);
    if(!op)return encodeClaims({state:activeNativeOperations.has(operationKey(input.accountId!,input.genesisHash!,input.url!))?'pending':'expired',nextBlock:'0'});
    if(op.status==='finalized')return encodeClaims({state:'finalized',nextBlock:op.recovery?.nextBlock??'0',receipt:{txHash:op.txHash,blockHash:op.blockHash}});
    if(!op.recovery?.method)return encodeClaims({state:op.status==='pending'?'pending':'expired',nextBlock:op.recovery?.nextBlock??'0'});
    const result=await claims.recover(op.recovery);
    await recordClaimOperation({...op,status:result.state==='pending'?'unknown':result.state==='finalized'?'finalized':'unknown',recovery:{...op.recovery,nextBlock:result.nextBlock},...(result.receipt??{}),error:result.state==='failed'||result.state==='expired'?`Transaction ${result.state}`:op.error});
    return encodeClaims(result);
  }
  if (kind === 'proof') {
    const signer: Signer = {
      signRaw: async ({ address, data }) => {
        await checkContext();
        if (!claims.isSameAccount(address, account.address)) throw new Error('Signing account changed');
        const pair = await getPair(account.id);
        await checkContext();
        return { id: 1, signature: u8aToHex(pair.sign(hexToU8a(data))) };
      },
    };
    return encodeClaims(await claims.createProof(walletAccount, signer, input.url!));
  }
  const action = ownershipActionSchema.parse(JSON.parse(input.action!));
  if (kind === 'quote') return encodeClaims(await claims.quote(account.address, action));
  const actionUrl=canonicalPageUrl(action.kind==='claim'?action.proof.page:action.url);
  const previous=(await claimActivity()).find(o=>o.accountId===account.id&&o.genesisHash===claims.genesisHash&&o.url===actionUrl&&(o.status==='pending'||o.status==='unknown'));
  if(previous?.recovery?.method){
    const recovered=await claims.recover(previous.recovery);
    if(recovered.state==='pending')throw new WalletError('INVALID','A previous transaction is still unresolved. Reconcile it before submitting again.');
    await recordClaimOperation({...previous,status:recovered.state==='finalized'?'finalized':'unknown',...(recovered.receipt??{}),error:recovered.state==='finalized'?undefined:`Transaction ${recovered.state}`});
  }
  const operation: NativeClaimOperation = {
    id: crypto.randomUUID(),
    accountId: account.id,
    address: account.address,
    genesisHash: claims.genesisHash,
    url: actionUrl,
    action: action.kind,
    status: 'pending',
    createdAt: Date.now(),
  };
  operation.recovery={genesisHash:claims.genesisHash,payer:account.address,target:operation.url,nextBlock:String(await claims.getFinalizedHeight())};
  const signer: Signer = {
    signPayload: async (payload) => {
      await checkContext();
      if (!claims.isSameAccount(payload.address, account.address) || payload.genesisHash !== input.genesisHash)
        throw new Error('Signing context changed');
      if (operation.recovery) {
        operation.recovery = {
          ...operation.recovery,
          nonce: BigInt(payload.nonce).toString(),
          method: payload.method,
          deathBlock: signingExpiry(payload.blockNumber, payload.era),
        };
        await recordClaimOperation(operation);
      }
      const pair = await getPair(account.id);
      await checkContext();
      const { signature } = api.registry
        .createType('ExtrinsicPayload', payload, { version: payload.version })
        .sign(pair);
      return { id: 1, signature };
    },
  };
  await recordClaimOperation(operation);
  let failedReceipt: { txHash: string; blockHash: string } | undefined;
  try {
    const receipt = await claims.submit(walletAccount, signer, action, {
      maxTotal: BigInt(input.maxTotal!),
      timeoutMs: 90000,
      onStatus: status => {
        if (status !== 'inBlock' && status !== 'retracted') return;
        operation.inBlock = status === 'inBlock';
        void recordClaimOperation(operation).catch(() => {});
      },
      onFinalizedFailure: receipt => { failedReceipt = receipt; },
      onBroadcast:async hash=>{operation.txHash=hash;if(operation.recovery)operation.recovery.txHash=hash;await recordClaimOperation(operation);},
    });
    await recordClaimOperation({ ...operation, ...receipt, status: 'finalized' });
    return encodeClaims(receipt);
  } catch (error) {
    await recordClaimOperation({
      ...operation,
      ...failedReceipt,
      status: failedReceipt ? 'failed' : 'unknown',
      error: failedReceipt ? (error as Error).message : `${(error as Error).message}. Check on-chain state before retrying.`,
    });
    throw error;
  }
}

const activeNativeOperations=new Set<string>();
const operationKey=(account:string,genesis:string,url:string)=>JSON.stringify([account,genesis,canonicalPageUrl(url)]);
/** One native operation per account/page/chain, including waits before signing begins. */
export async function nativeClaims(...args:Parameters<typeof runNativeClaims>):Promise<string>{
 const [kind,input]=args;
 if(kind!=='submit')return runNativeClaims(...args);
 const action=ownershipActionSchema.parse(JSON.parse(input.action!));
 const key=operationKey(input.accountId!,input.genesisHash!,action.kind==='claim'?action.proof.page:action.url);
 if(activeNativeOperations.has(key))throw new WalletError('INVALID','A transaction is already being prepared for this page.');
 activeNativeOperations.add(key);
 try{return await runNativeClaims(...args);}finally{activeNativeOperations.delete(key);}
}


/** Read the outcome from the finalized tally block belonging to this exact claim. */
export async function claimVerification(id: string): Promise<ClaimVerificationStatus> {
  const operation = (await claimActivity()).find(entry => entry.id === id);
  if (operation?.action !== 'claim' || operation.status !== 'finalized' || !operation.blockHash) return 'unavailable';
  if (operation.verification) return operation.verification;
  await chain.use((await getPrefs()).networkId);
  const api = await chain.ready(12000);
  if (api.genesisHash.toHex() !== operation.genesisHash) return 'unavailable';

  const [atSubmission, finalizedHash] = await Promise.all([
    api.at(operation.blockHash),
    api.rpc.chain.getFinalizedHead(),
  ]);
  const round = await atSubmission.query.owners?.rounds?.(operation.url);
  const revealEnd = (round?.toJSON() as { revealEnd?: number } | null)?.revealEnd;
  if (typeof revealEnd !== 'number' || !Number.isSafeInteger(revealEnd)) return 'unavailable';

  const tally = revealEnd + 1;
  const finalized = await api.rpc.chain.getHeader(finalizedHash);
  if (finalized.number.toNumber() < tally) return 'pending';

  const atTally = await api.at(await api.rpc.chain.getBlockHash(tally));
  const events = await atTally.query.system?.events?.() as Vec<EventRecord> | undefined;
  const url = stringToHex(operation.url);
  const finished = events?.find(({ event }) => event.section === 'owners'
    && event.method === 'ClaimVerificationFinished' && event.data[0]?.toHex() === url);
  const outcome = finished?.event.data[2]?.toString();
  if (outcome === 'Approved' || outcome === 'InvalidProof' || outcome === 'Inconclusive' || outcome === 'Expired') {
    await recordClaimOperation({ ...operation, verification: outcome });
    return outcome;
  }
  return 'unavailable';
}
