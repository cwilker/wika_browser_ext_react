import {browser,type Browser} from 'wxt/browser';
import {getLocal,setLocal} from './storage';
import {discoveryOrigin} from './discovery';
import {PREFERENCE_SYNC,validatePreferences,type FeedPreferences} from '@/shared/feed-preferences';
import {WalletError} from '@/shared/errors';

let writes:Promise<unknown>=Promise.resolve();
export async function mergeDiscoveryPreferences(raw:unknown,sender:Browser.runtime.MessageSender) {
  if(sender.id!==browser.runtime.id||sender.frameId!==0||!sender.tab?.url||!sender.url||
      new URL(sender.url).origin!==discoveryOrigin()||new URL(sender.tab.url).origin!==discoveryOrigin())
    throw new WalletError('FORBIDDEN','Preferences belong to Discovery.');
  const incoming=validatePreferences(raw);
  const run=writes.catch(()=>{}).then(async()=>{
    const origin=discoveryOrigin(),records=await getLocal('discoveryContentPreferences')??{};
    const saved=validatePreferences(records[origin]);
    const winner=incoming&&(!saved||(incoming.updatedAt??0)>(saved.updatedAt??0))?incoming:saved;
    if(winner&&winner!==saved)await setLocal({discoveryContentPreferences:{...records,[origin]:winner}});
    return winner;
  });
  writes=run;return run;
}

export async function persistDiscoveryPreferences(value:FeedPreferences) {
  const origin=discoveryOrigin();
  const run=writes.catch(()=>{}).then(async()=>{
    const records=await getLocal('discoveryContentPreferences')??{};
    await setLocal({discoveryContentPreferences:{...records,[origin]:value}});
  });
  writes=run;await run;
  const url=new URL(origin);
  const tabs=await browser.tabs.query({url:url.protocol+'//'+url.hostname+'/*'});
  const results=await Promise.all(tabs.filter(tab=>tab.id!==undefined&&tab.url&&new URL(tab.url).origin===origin).map(async tab=>{
    const reply:unknown=await browser.tabs.sendMessage(tab.id!,{kind:PREFERENCE_SYNC,action:'apply',value},{frameId:0}).catch(()=>null);
    return reply&&typeof reply==='object'&&'ok' in reply&&reply.ok===true;
  }));
  return {synced:results.some(Boolean),open:results.length>0};
}
