import { useState } from 'react';
import { captureQuote, quoteText, quoteBytes, type PassageQuote as Quote } from '@/shared/comment-quote';
import { client } from './client';
export function PassageQuote({quote,onChange,jump=false}: {quote:Quote;onChange?:(quote:Quote|null)=>void;jump?:boolean}) {
  const [expanded,setExpanded]=useState(false);
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  const text=quoteText(quote);
  async function clip() {
    const sentence=quote.prefix.match(/^[\s\S]*?[.!?](?=\s|$)/u)?.[0];
    const shortened=sentence && sentence.length < quote.prefix.length ? sentence : Array.from(quote.prefix).slice(0,Math.max(1,Math.floor(Array.from(quote.prefix).length/2))).join('').trimEnd();
    onChange?.(await captureQuote(shortened,quote.source));
  }
  return <aside className="my-2 rounded-xl border border-line bg-bg p-3" aria-label="Quoted passage">
    <div className="mb-1 flex items-center justify-between gap-2 text-xs text-muted"><span>Quoted passage{quote.clipped ? ' · shortened' : ''}</span><span>{quoteBytes(text)} / 1000 bytes</span></div>
    <blockquote dir="auto" className={`whitespace-pre-wrap break-words border-l-2 border-brand pl-2 text-sm ${expanded ? '' : 'line-clamp-3'}`}>{quote.prefix}{quote.clipped && <><span aria-label="Text omitted" className="text-muted"> ... </span>{quote.suffix}</>}</blockquote>
    <div className="mt-2 flex flex-wrap gap-3 text-xs text-brand-text">
      <button type="button" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>{expanded?'Collapse quote':'Expand quote'}</button>
      {onChange && <><button type="button" onClick={()=>void clip()}>Clip to opening passage</button><button type="button" onClick={()=>onChange(null)}>Remove quote</button></>}
      {jump && <button type="button" disabled={busy} onClick={async()=>{setBusy(true);setMessage('');try{const result=await client.request('quote.jump',{quote});setMessage(result.message);}catch(error){setMessage((error as Error).message);}finally{setBusy(false);}}}>Jump to quote</button>}
    </div>
    {quote.clipped && <p className="mt-1 text-xs text-muted">Middle text was omitted. Expand shows the retained quote.</p>}
    {message && <p role="status" className="mt-1 text-xs">{message}</p>}
  </aside>;
}
