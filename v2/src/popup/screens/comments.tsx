import {PublicAuthor} from './profile';
import {decodeAddress as profileDecode} from '@polkadot/util-crypto';
import {u8aToHex as profileHex} from '@polkadot/util';
import {NotificationControls} from './notification-controls';
import { projectComments, scopedActions, type OptimisticAction } from '@wika/shared/optimistic';
import { ActionStatus } from '@/ui/ActionStatus';
import { PassageQuote } from '@/ui/PassageQuote';
import { quoteBytes, quoteText } from '@/shared/comment-quote';
import { useEffect, useRef, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { browser } from 'wxt/browser';
import { useQuery } from '@tanstack/react-query';
import { decodeAddress } from '@polkadot/util-crypto';
import { u8aEq } from '@polkadot/util';
import { COMMENT_TYPES } from '@/shared/comment-content';
import { discussionPageForTab, commentDepths, type CommentDraft, type DiscussionComment, type NativeCommentAction, type NativeDiscussion } from '@/shared/discussion';
import { shortAddress } from '@/shared/units';
import { client, ClientError } from '@/ui/client';
import { Button, Card, Field, Notice, Textarea } from '@/ui/components';
import { useConnection, useSelectedAccount, useTopic } from '@/ui/hooks';
import { Screen } from '../layout';
import { useActiveTabUrl } from '../tab';
import { useUi } from '../store';
import { useFormat } from '../format';
import {useCommentCost} from '../comment-cost';

const isAuthor = (a: string, b: string) => { try { return u8aEq(decodeAddress(a), decodeAddress(b)); } catch { return false; } };
const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function Text({ text }: { text: string }) {
  return <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{text.split(/(https?:\/\/[^\s<>"']+)/gu).map((part,index) => {
    if (index % 2 === 0) return part;
    try { const url = new URL(part); if (!url.username && !url.password) return <a className="text-brand-text underline" key={index} href={url.href} target="_blank" rel="ugc noreferrer">{part}</a>; } catch { /* plain text */ }
    return part;
  })}</p>;
}

export function Comments() {
  const account = useSelectedAccount();
  const tab = useActiveTabUrl();
  const { data: connection } = useConnection();
  const { workspace, updateWorkspace } = useUi();
  const page = workspace?.commentPage ?? (tab.discussionPage === undefined ? discussionPageForTab(tab.raw, import.meta.env.WXT_DISCOVERY_URL) : tab.discussionPage);
  const draft = workspace?.commentDraft?.page === page ? workspace.commentDraft : page ? workspace?.commentDrafts?.[page] : undefined;
  const [sort, setSort] = useState<'oldest'|'newest'|'active'|'discussed'>('oldest');
  const [period, setPeriod] = useState<'day'|'week'|'month'|'year'|'all'>('all');
  const [composing, setComposing] = useState(Boolean(draft));
  const [replacement, setReplacement] = useState<CommentDraft | null>(null);
  const [deleting, setDeleting] = useState<DiscussionComment | null>(null);
  const [approving, setApproving] = useState<OptimisticAction | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [loaded, setLoaded] = useState<NativeDiscussion | null>(null);
  const [paging, setPaging] = useState(false);
  const [receiptId, setReceiptId] = useState<string | null>(null);
  const [polls, setPolls] = useState(0);
  const composer = useRef<HTMLTextAreaElement>(null);
  const sequence = useRef(0);
  const submissionScope = useRef(0);
  const submitting = useRef(false);
  const fmt = useFormat();
  const query = useQuery({ queryKey: ['discussion', page, account?.id, connection?.networkId, sort, period,workspace?.notificationComment],
    queryFn: () => client.request('discussion.get', { page: page!, sort, period,target:workspace?.notificationComment }), enabled: Boolean(page && account), retry: false });
  const refresh = query.refetch;
  const { data: activity } = useTopic('activity', {});

  useEffect(() => {
    sequence.current++;
    const submissionGeneration = ++submissionScope.current;
    const generation = sequence.current;
    if (draft && workspace?.commentDraft?.page !== page) updateWorkspace({ commentDraft: draft });
    setApproving(null); setComposing(Boolean(draft)); setReplacement(null); setLoaded(null); setBusy(false); setPaging(false); setDeleting(null); setError(''); setMessage(''); setReceiptId(null); setPolls(0);
    return () => { sequence.current = generation + 1; submissionScope.current = submissionGeneration + 1; };
    // Reset only when the discussion scope changes; typing must not reset submission tracking.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, account?.id, connection?.networkId]);
  useEffect(() => {
    sequence.current++; setLoaded(null); setPaging(false); setError(''); setMessage('');
  }, [sort, period]);
  useEffect(() => { if (query.data) setLoaded(query.data); }, [query.data]);
  useEffect(() => {
    if (!receiptId || !polls || loaded?.nextCursor || loaded?.comments.some(comment => comment.id === receiptId)) return;
    const timer = setTimeout(() => { setPolls(value => value - 1); void refresh(); }, 2500);
    return () => clearTimeout(timer);
  }, [receiptId, polls, loaded, refresh]);

  useEffect(() => { if (composing) composer.current?.focus(); }, [composing, draft?.edit?.id, draft?.reply?.id, loaded?.canPublish]);

  const text = draft?.text ?? '';
  const type = draft?.type ?? null;
  const bytes = quoteBytes(text) + (draft?.quote ? quoteBytes(quoteText(draft.quote)) : 0);
  const recordedActions = scopedActions(activity?.flatMap(e => e.optimistic && e.accountId === account?.id && e.networkId === connection?.networkId ? [e.optimistic] : []) ?? [], account?.address, loaded?.genesisHash ?? '', page ?? '');
  const localActions = approving && approving.author === account?.address && approving.network === loaded?.genesisHash && approving.page === page &&
    !recordedActions.some(a => a.createdAt >= approving.createdAt && a.kind === approving.kind && a.text === approving.text && (approving.kind === 'publish' || a.commentId === approving.commentId))
    ? [...recordedActions,approving] : recordedActions;
  const comments = projectComments(loaded?.comments ?? [], localActions);
  let fullUrl = loaded?.fullUrl;
  if (!fullUrl && page && import.meta.env.WXT_DISCOVERY_URL) {
    try {
      const configured = new URL(import.meta.env.WXT_DISCOVERY_URL);
      if (configured.protocol === 'https:') fullUrl = configured.origin + '/?' + new URLSearchParams({ page }) + '#discussion';
    } catch { /* The load error explains a missing or invalid Discovery configuration. */ }
  }
  const depths = commentDepths(comments);
  const original = draft?.edit && comments.find(comment => comment.id === draft.edit!.id);
  const unchangedEdit = Boolean(original && original.text === text && (original.type ?? null) === type);
  const pending = Boolean(draft?.submissionId) || activity?.some(entry => entry.accountId === account?.id && entry.networkId === connection?.networkId && entry.params.kind === 'comment' && ['pending','sending','inBlock','unknown'].includes(entry.status));
  const action: NativeCommentAction | null = !account || !page ? null : deleting
    ? {action:'delete',accountId:account.id,page,id:deleting.id,revision:deleting.revision}
    : composing && text.trim() && bytes <= 4096 && !unchangedEdit
      ? draft?.edit ? {action:'edit',accountId:account.id,page,...draft.edit,text,type,quote:draft.quote}
        : {action:'publish',accountId:account.id,page,parent:draft?.reply?.id ?? null,text,type,quote:draft?.quote}
      : null;
  const cost = useCommentCost(action,JSON.stringify([account?.id,connection?.networkId,connection?.endpoint,loaded?.genesisHash]),
    Boolean(action && !busy && !pending && (deleting ? loaded?.enabled : loaded?.canPublish)));
  const total = cost.quote ? BigInt(cost.quote.fee)+BigInt(cost.quote.charge) : null;
  const signLabel = deleting ? 'Sign & delete' : draft?.edit ? 'Sign & save' : draft?.reply ? 'Sign & reply' : 'Sign & post';
  const canSign = Boolean(action && cost.quote && cost.quote.genesisHash === loaded?.genesisHash && !cost.checking && !cost.error && !busy && !pending);
  const payment = <div className="flex flex-col gap-1 text-xs">
    <p>Account: {account?.name} · {account && shortAddress(account.address)}</p>
    <p>Network: {connection?.networkName}</p>
    {cost.quote && <>
      <p>{deleting ? 'Deletion charge' : draft?.edit ? 'Editing charge' : 'Posting charge'}: {fmt.amount(cost.quote.charge,fmt.decimals)}</p>
      <p>Estimated network fee: {fmt.amount(cost.quote.fee,fmt.decimals)}</p>
      <p className="font-semibold">Estimated total: {fmt.amount(total,fmt.decimals)}</p>
      {BigInt(cost.quote.charge)>0n && <details><summary>Charge recipient</summary><p className="break-all">{cost.quote.recipient}</p></details>}
    </>}
    {cost.checking && action && <p role="status">Checking price…</p>}
    {!action && !deleting && <p className="text-muted">Enter your comment to check its price.</p>}
    {cost.error && <><Notice tone="danger">{cost.error.message}</Notice><Button type="button" variant="ghost" onClick={()=>void cost.refetch()}>Retry price</Button></>}
  </div>;
  function change(patch: Partial<CommentDraft>) {
    if (!page) return;
    updateWorkspace({ commentDraft: { page, text, type, ...draft, ...patch } }); setError('');
  }
  function clearDraft() { updateWorkspace({ commentDraft: undefined }); setComposing(false); }
  function begin(next: CommentDraft) {
    if ((draft?.text.trim() || draft?.quote) && (draft.edit?.id !== next.edit?.id || draft.reply?.id !== next.reply?.id || next.text !== draft.text)) {
      setReplacement(next); return;
    }
    updateWorkspace({ commentDraft: next }); setError(''); setComposing(true); setDeleting(null);
  }

  async function submit() {
    if (!canSign || !cost.action || !cost.quote || submitting.current) return;
    submitting.current = true;
    setMessage(''); setReceiptId(null); setPolls(0);
    const token = submissionScope.current;
    const approved = {action:cost.action,quote:cost.quote};
    const action = approved.action;
    setApproving({id:crypto.randomUUID(),author:account!.address,network:approved.quote.genesisHash,page:action.page,kind:action.action,status:'pending',createdAt:Date.now(),
      ...(action.action === 'delete' ? {} : {text:action.text,type:action.type,quote:action.quote ?? undefined}),
      ...(action.action === 'publish' ? {parentId:action.parent} : {commentId:action.id,revision:(BigInt(action.revision)+(action.action === 'edit'?1n:0n)).toString()})});
    setBusy(true); setError('');
    // This click approves the exact composer and displayed cost. The background
    // revalidates it; it must never replace these terms and sign automatically.
    setComposing(false); setDeleting(null);
    try {
      const receipt = await client.request('discussion.submit', approved);
      if (token !== submissionScope.current) return;
      const action = approved.action;
      const currentDraft = useUi.getState().workspace?.commentDraft;
      const matchesDraft = currentDraft?.page === action.page && (action.action === 'delete'
        ? currentDraft.edit?.id === action.id || currentDraft.reply?.id === action.id
        : currentDraft.text === action.text && currentDraft.type === action.type && JSON.stringify(currentDraft.quote ?? null) === JSON.stringify(action.quote ?? null) &&
          (action.action === 'edit' ? currentDraft.edit?.id === action.id : !currentDraft.edit && (currentDraft.reply?.id ?? null) === action.parent));
      if (matchesDraft) clearDraft();
      setComposing(false); setDeleting(null);
      setMessage(action.action === 'delete' ? 'Comment deleted.' : action.action === 'edit' ? 'Comment updated.' : 'Comment finalized. Waiting for Discovery to index it.');
      if (action.action === 'publish') { setReceiptId(receipt.id); setPolls(18); }
      if (action.action !== 'publish') setLoaded(prior => prior && ({ ...prior, comments: prior.comments.map(comment => comment.id !== receipt.id ? comment :
        action.action === 'delete' ? { ...comment, status: 'deleted', text: undefined, type: null } :
          { ...comment, status: 'active', text: action.text, type: action.type, quote:action.quote ?? undefined, revision: receipt.revision ?? comment.revision }) }));
      else void query.refetch();
    } catch (problem) {
      if (token === submissionScope.current) {
        const uncertain = (problem as ClientError).data?.reason === 'comment-outcome-unknown';
        if (!uncertain) {
          setComposing(action.action !== 'delete');
          if(action.action === 'delete') setDeleting({id:action.id,revision:action.revision} as DiscussionComment);
          void cost.refetch();
        }
        setError((problem as Error).message);
      }
    } finally {
      submitting.current = false;
      if (token === submissionScope.current) {setApproving(null);setBusy(false);}
    }
  }
  async function more() {
    if (!page || !loaded?.nextCursor) return;
    const token = sequence.current; setPaging(true); setError('');
    try {
      const next = await client.request('discussion.get', { page, after: loaded.nextCursor, sort, period });
      if (token === sequence.current) setLoaded(prior => prior && ({ ...next, comments: [...prior.comments, ...next.comments.filter(row => !prior.comments.some(existing => existing.id === row.id))] }));
    } catch (problem) { if (token === sequence.current) setError((problem as Error).message); }
    finally { if (token === sequence.current) setPaging(false); }
  }

  const replyTarget = draft?.reply && comments.find(row => row.id === draft.reply!.id);
  if (workspace?.incomingSelection) return <Screen title="Keep your existing draft?" back={false}>
    <p className="text-sm">You already have an unsent draft for this page. Keep it, or replace it with this new quoted passage.</p>
    {workspace.incomingSelection.quote && <PassageQuote quote={workspace.incomingSelection.quote} />}
    <Button onClick={()=>{updateWorkspace({incomingSelection:undefined});setComposing(true);}}>Keep existing draft</Button>
    <Button variant="secondary" onClick={()=>{updateWorkspace({commentDraft:workspace.incomingSelection, incomingSelection:undefined});setComposing(true);}}>Replace draft with quote</Button>
  </Screen>;

  if (composing && loaded?.canPublish && !deleting) return <Screen title={draft?.edit ? 'Edit comment' : draft?.reply ? 'Write a reply' : 'Write a comment'} back={false}
    footer={<div className="flex flex-col gap-1">
      {payment}
      <Button form="native-comment-form" type="submit" disabled={!canSign} busy={busy}>{signLabel}{total !== null ? ' · '+fmt.amount(total,fmt.decimals) : ''}</Button>
      <Button variant="ghost" disabled={busy} onClick={() => setComposing(false)}>Back to discussion</Button>
    </div>}>
    <p className="break-all text-xs text-muted">{page}</p>
    {draft?.reply && <div className="border-l-2 border-line pl-3 text-xs text-muted">Replying to {shortAddress(draft.reply.author)} · comment #{draft.reply.id}{replyTarget?.text && <Text text={replyTarget.text.slice(0, 180)} />}</div>}
    <form id="native-comment-form" className="flex flex-col gap-3" onSubmit={event => {
      event.preventDefault(); void submit();
    }}>
      {draft?.quote && <PassageQuote quote={draft.quote} onChange={draft.edit ? undefined : quote=>change({quote})} />}
      <Field label={draft?.edit ? 'Edit comment' : draft?.reply ? 'Write a reply' : 'Write a comment'} htmlFor="native-comment-body" hint={`${bytes} / 4096 UTF-8 bytes, including quote`}>
        <Textarea id="native-comment-body" ref={composer} rows={7} value={text} maxLength={4096} disabled={busy} onChange={event => change({ text: event.target.value })} />
      </Field>
      <Field label="Comment type (optional)" htmlFor="native-comment-type" hint="Describes your intent. Corrections are not community verified.">
        <select id="native-comment-type" className="min-h-11 rounded-xl border border-line bg-surface p-2 text-sm" value={type ?? ''} disabled={busy} onChange={event => change({ type: (event.target.value || null) as CommentDraft['type'] })}>
          <option value="">No type</option>{Object.entries(COMMENT_TYPES).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </Field>
      {draft && <Button type="button" variant="ghost" disabled={busy} onClick={clearDraft}>Discard draft</Button>}
    </form>
    {pending && <Notice>A comment transaction is pending. Follow it in Activity before submitting again.</Notice>}
    {error && <Notice tone="danger">{error}</Notice>}
  </Screen>;

  return <Screen title="Comments" header={<header className="flex items-center gap-1 border-b border-line bg-surface px-2 py-1">
    <Link to="/home" onClick={()=>updateWorkspace({commentPage:undefined})} aria-label="Back to Page" className="flex min-h-11 min-w-11 items-center justify-center text-brand-text">←</Link>
    <h1 className="flex-1 text-lg font-semibold">Comments</h1>
    <Button variant="ghost" aria-label="Refresh comments" disabled={query.isFetching || busy || paging} onClick={() => { setError(''); void query.refetch(); }}>↻</Button>
    {fullUrl && <Button variant="ghost" aria-label="Open full discussion" onClick={() => void browser.tabs.create({ url: fullUrl })}>↗</Button>}
  </header>} footer={loaded?.canPublish && !deleting ? <Button block disabled={busy || pending} variant="secondary" onClick={() => draft ? setComposing(true) : page && begin({ page, text: '', type: null })}>{draft?.text.trim() || draft?.quote ? 'Continue your draft…' : 'Write a comment…'}</Button> : undefined}>
    {tab.loading && <p role="status">Reading this tab…</p>}
    {!tab.loading && !page && <Notice>Open a website to read its Wika discussion.</Notice>}
    {page && <>
      <NotificationControls page={page}/><div className="text-xs text-muted"><p>Discussing the linked page</p><p className="break-all">{page}</p></div>
      <label className="flex flex-col gap-1 text-sm">Thread order<select aria-label="Thread order" className="w-full rounded-lg border border-line bg-surface p-2" value={sort} onChange={event => setSort(event.target.value as typeof sort)}><option value="oldest">Oldest</option><option value="newest">Newest</option><option value="active">Active</option><option value="discussed">Most discussed</option></select></label>
      {sort === 'discussed' && <label className="flex flex-col gap-1 text-sm">Discussion period<select aria-label="Discussion period" className="w-full rounded-lg border border-line bg-surface p-2" value={period} onChange={event => setPeriod(event.target.value as typeof period)}><option value="day">Today · 24 hours</option><option value="week">Week · 7 days</option><option value="month">Month · 30 days</option><option value="year">Year · 365 days</option><option value="all">All time</option></select></label>}
      {(sort === 'active' || sort === 'discussed') && <p className="text-xs text-muted">Ranked by replies from other wallets. Activity is not endorsement.</p>}
      {query.isFetching && !loaded && <p role="status">Loading comments…</p>}
      {query.error && <div className="flex flex-col gap-2">
        <Notice tone="danger">{query.error.message}</Notice>
        {fullUrl && query.error instanceof ClientError && query.error.data?.reason === 'discovery-unreachable' &&
          <Button variant="secondary" onClick={() => void browser.tabs.create({ url: fullUrl })}>Open Discovery to reconnect</Button>}
        <Button variant="secondary" disabled={query.isFetching} onClick={() => void query.refetch()}>Retry loading comments</Button>
      </div>}
      {loaded && !loaded.enabled && <Notice>Comments are unavailable on this network.</Notice>}
      {loaded?.enabled && !loaded.canPublish && <Notice>Writing comments is unavailable on this network. You can still read the discussion.</Notice>}
      {loaded?.enabled && !comments.length && <p className="text-sm text-muted">No comments yet. Write the first comment.</p>}
      {replacement && <Card className="flex flex-col gap-2">
        <p className="text-sm">You have an unsent draft. Keep editing it or discard it to start this {replacement.edit ? 'edit' : replacement.reply ? 'reply' : 'comment'}?</p>
        <Button onClick={() => { setReplacement(null); setComposing(true); }}>Keep editing</Button>
        <Button variant="secondary" onClick={() => { updateWorkspace({ commentDraft: replacement }); setReplacement(null); setComposing(true); setDeleting(null); }}>Discard draft</Button>
      </Card>}
      {localActions.filter(a => a.status === 'failed').map(a => <Notice key={a.id} tone="danger"><ActionStatus state="failed"/> {a.error || 'Your change failed and was rolled back. Your draft is saved.'}</Notice>)}
      <ol className="flex flex-col gap-4" aria-label="Page discussion">
        {comments.map(comment => <li key={comment.id} id={`comment-${comment.id}`} tabIndex={-1} style={{ marginLeft: (depths.get(comment.id) ?? 0) * 10 }} className="min-w-0 border-l-2 border-line pl-2">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Link to="/people" search={{address:comment.author}} title={comment.author} className="font-semibold text-brand-text"><PublicAuthor account={profileHex(profileDecode(comment.author))} fallback={account && isAuthor(comment.author, account.address) ? 'You' : shortAddress(comment.author)}/></Link>
            {comment.localAction && <ActionStatus state={comment.localAction.status}/>}
            <time dateTime={comment.publishedAt} className="text-muted">{date.format(new Date(comment.publishedAt))}</time>
            {comment.revision !== '1' && comment.status === 'active' && <span className="text-muted">Edited</span>}
            {comment.type && comment.status === 'active' && <span className="rounded-full border border-line px-2 py-0.5 text-muted" title="Selected by the author">{COMMENT_TYPES[comment.type]}</span>}
          </div>
          {comment.parentId && <p className="mt-1 text-xs text-muted">Reply to <a className="text-brand-text underline" href={comments.some(row => row.id === comment.parentId) ? `#comment-${comment.parentId}` : fullUrl ? fullUrl.split('#')[0] + '&comment=' + comment.parentId + '#discussion' : undefined} target={comments.some(row => row.id === comment.parentId) ? undefined : '_blank'} rel="noreferrer">comment #{comment.parentId}</a></p>}
          {comment.status === 'active' && <>
            {comment.quote && <PassageQuote quote={comment.quote} jump />}
            <Text text={comment.text ?? ''} /><NotificationControls page={page} root={comment.id}/>
            <div className="flex flex-wrap gap-1">
              {(!comment.localAction || comment.localAction.status === 'finalized') && loaded?.canPublish && <Button variant="ghost" disabled={busy || pending} onClick={() => begin({ page, text: '', type: null, reply: { id: comment.id, author: comment.author } })}>Reply</Button>}
              {(!comment.localAction || comment.localAction.status === 'finalized') && account && isAuthor(comment.author, account.address) && <>
                {(!comment.localAction || comment.localAction.status === 'finalized') && loaded?.canPublish && <Button variant="ghost" disabled={busy || pending} onClick={() => begin({ page, text: comment.text ?? '', type: comment.type ?? null, quote:comment.quote, edit: { id: comment.id, revision: comment.revision } })}>Edit</Button>}
                <Button variant="ghost" disabled={busy || pending} onClick={() => { setDeleting(comment); setError(''); }}>Delete</Button>
              </>}
            </div>
          </>}
          {comment.status === 'deleted' && <p className="text-xs text-muted">Comment deleted by author.</p>}
          {comment.status === 'unavailable' && <p className="text-xs text-muted">Comment text unavailable.</p>}
        </li>)}
      </ol>
      {loaded?.nextCursor && <Button variant="secondary" disabled={paging || busy} onClick={() => void more()}>{paging ? 'Loading…' : 'Load more comments'}</Button>}
      {message && <p role="status" className="text-sm">{receiptId && comments.some(comment => comment.id === receiptId) ? 'Comment published.' : message}</p>}
      {pending && <Notice>A comment transaction is pending. <Link to="/activity" className="underline">View in Activity</Link> before submitting again.</Notice>}
      {deleting && <Card>
        <p className="mb-2 text-sm">Delete comment #{deleting.id}? Its replies will stay visible.</p>
        {payment}
        <Button disabled={!canSign} busy={busy} variant="danger" onClick={()=>void submit()}>{signLabel}{total !== null ? ' · '+fmt.amount(total,fmt.decimals) : ''}</Button>
        <Button variant="ghost" disabled={busy} onClick={() => { setDeleting(null); }}>Cancel deletion</Button>
      </Card>}
    </>}
    {error && <Notice tone="danger">{error}</Notice>}
  </Screen>;
}
