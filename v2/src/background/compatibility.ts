import {browser} from 'wxt/browser';
import {BRIDGE_PROTOCOL,BRIDGE_BUILD,WALLET_CAPABILITIES,type CompatibilityResponse} from '@wika/shared/compatibility';
import {WalletError} from '@/shared/errors';
const instanceId=crypto.randomUUID();
// Per-document fixed window, bounded even when untrusted pages flood the worker.
const requests=new Map<string,{at:number;count:number}>();
export function getCompatibility(input:{protocolMajor:number;bridgeBuild:string},document:string):CompatibilityResponse {
  const now=Date.now(),old=requests.get(document);
  const bucket=old&&now-old.at<10000?old:{at:now,count:0};
  if(++bucket.count>12)throw new WalletError('RATE_LIMITED','Wait a moment before reconnecting Wika Wallet.');
  if(!requests.has(document)&&requests.size>=256)requests.delete(requests.keys().next().value!);
  requests.set(document,bucket);
  return {extensionVersion:browser.runtime.getManifest().version,protocolMajor:BRIDGE_PROTOCOL,bridgeBuild:BRIDGE_BUILD,instanceId,
    bridgeStatus:input.protocolMajor===BRIDGE_PROTOCOL&&input.bridgeBuild===BRIDGE_BUILD?'compatible':'obsolete',
    capabilities:structuredClone(WALLET_CAPABILITIES) as unknown as CompatibilityResponse['capabilities']};
}
