import { browser } from 'wxt/browser';
import { normalizeUrl } from '@/shared/url';
import type { PassageQuote } from '@/shared/comment-quote';
import { QUOTE_JUMP } from '@/shared/comment-quote';
export async function jumpToQuote(quote:PassageQuote):Promise<{message:string}> {
  const source=normalizeUrl(quote.source);
  if (!source || source !== quote.source) throw Error('Invalid quote source.');
  const tabs=await browser.tabs.query({});
  let tab=tabs.find(t=>normalizeUrl(t.url ?? '') === source);
  if (!tab) tab=await browser.tabs.create({url:source});
  if (tab.id === undefined) throw Error('Could not open the source article.');
  const id=tab.id;
  if (tab.status !== 'complete') await new Promise<void>((resolve,reject)=>{
    const timer=setTimeout(()=>{browser.tabs.onUpdated.removeListener(listener);reject(Error('The source page is still loading. Try Jump to quote again.'));},20000);
    const listener=(tabId:number,change:{status?:string})=>{if(tabId===id&&change.status==='complete'){clearTimeout(timer);browser.tabs.onUpdated.removeListener(listener);resolve();}};
    browser.tabs.onUpdated.addListener(listener);
    void browser.tabs.get(id).then(current=>{if(current.status==='complete'){clearTimeout(timer);browser.tabs.onUpdated.removeListener(listener);resolve();}});
  });
  const result:unknown=await browser.tabs.sendMessage(id,{kind:QUOTE_JUMP,quote},{frameId:0}).catch(()=>null);
  if (!result || typeof result !== 'object' || !('message' in result) || typeof result.message !== 'string') return {message:'Cannot access this article. Refresh the source page after reloading Wika, then retry.'};
  // A missing or ambiguous match must not move focus to an unrelated passage.
  if ('status' in result && result.status === 'unique') {
    await browser.tabs.update(id,{active:true});
    const current=await browser.tabs.get(id); await browser.windows.update(current.windowId,{focused:true});
  }
  return {message:result.message};
}
