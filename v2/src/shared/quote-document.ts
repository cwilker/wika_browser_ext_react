import { locateQuote, validPassageQuote, type PassageQuote } from './comment-quote';
/** Visible top-level text only. Never search Wika's own UI or private inputs. */
export async function jumpInDocument(document:Document, quote:PassageQuote) {
  if (!validPassageQuote(quote)) return {status:'missing',message:'Invalid quoted passage.'};
  const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
  const points:({node:Text;offset:number}|null)[]=[];
  let text='', count=0, block:Element|null=null;
  for(let node=walker.nextNode();node;node=walker.nextNode()) {
    if(++count>10000 || text.length>500000) return {status:'ambiguous',message:'This page is too large to check for a unique match safely.'};
    const parent=node.parentElement;
    if(!parent || parent.closest('script,style,noscript,textarea,input,select,[contenteditable],wika-explore,[data-wika-ui]'))continue;
    const style=getComputedStyle(parent);
    if(style.display==='none'||style.visibility==='hidden'||!parent.getClientRects().length)continue;
    const nextBlock=parent.closest('p,div,li,h1,h2,h3,h4,h5,h6,blockquote,section,article,td,pre');
    if(block!==nextBlock && text && !text.endsWith(' ')){text+=' ';points.push(null);}
    block=nextBlock;
    const value=node.textContent ?? '';
    for(let i=0;i<value.length;i++) {
      const char=value[i]!;
      if(/\s/u.test(char)) {if(text && !text.endsWith(' ')){text+=' ';points.push({node:node as Text,offset:i});}}
      else {text+=char;points.push({node:node as Text,offset:i});}
    }
  }
  const match=await locateQuote(text.trimEnd(),quote);
  if(match.status!=='unique')return {status:match.status,message:match.status==='ambiguous'?'More than one matching passage. No jump was made.':'Passage not found. The page may have changed.'};
  const start=points[match.start!],end=points[match.end!-1];
  if(!start||!end)return {status:'missing',message:'Could not locate the passage boundaries.'};
  const range=document.createRange();range.setStart(start.node,start.offset);range.setEnd(end.node,end.offset+1);
  const selection=document.getSelection();selection?.removeAllRanges();selection?.addRange(range);
  start.node.parentElement?.scrollIntoView({block:'center',behavior:'instant'});
  return {status:'unique',message:'Found one matching passage.'};
}
