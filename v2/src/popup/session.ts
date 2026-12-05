import {client} from '@/ui/client';
import { getSession, setSession, setSessionValue, type SessionSchema } from '@/background/storage';
import type { CommentDraft } from '@/shared/discussion';

const KEY = 'popupWorkspace';
const CLOSED_AT = 'popupClosedAt';
const RESUME_MS = 5_000;
const openedAt = Date.now();
const screens = ['/home', '/wallet', '/like', '/send', '/claim', '/activity', '/earnings', '/settings', '/settings/network', '/comments','/saved','/subscriptions','/notifications'] as const;
export type ResumeScreen = (typeof screens)[number];
export type PopupWorkspace = {
  scope: string;
  screen?: ResumeScreen;
  send?: { to: string; amount: string };
  likeUrl?: string;
  likeCount?: number;
  claimUrl?: string;
  commentPage?: string;
  notificationComment?:string;
  incomingSelection?: CommentDraft;
  commentDraft?: CommentDraft;
  commentDrafts?: Record<string, CommentDraft>;
};

export function resumableScreen(pathname: string): ResumeScreen | undefined {
  return screens.find(screen => screen === pathname);
}

export async function readWorkspace(scope: string): Promise<PopupWorkspace> {
  const [current, scoped, closedAt] = await Promise.all([getSession(KEY), getSession(`popupWorkspace:${scope}`), getSession(CLOSED_AT)]).catch(() => [undefined, undefined, undefined] as const);
  const durable = await client.request('workspace.read',{scope});
  const saved = durable ?? (current?.scope === scope ? current : scoped);
  const resume = typeof closedAt === 'number' && openedAt - closedAt < RESUME_MS;
  const workspace: PopupWorkspace = saved?.scope === scope ? { ...saved, screen: resume ? resumableScreen(saved.screen ?? '') : undefined } : { scope };
  const requests = (await getSession('selectionComments') ?? []).filter(request=>request.expiresAt > Date.now());
  let network: string | undefined;
  try { network = (JSON.parse(scope) as [string,string])[1]; } catch { /* Older UI-only scopes have no selection requests. */ }
  const next = requests.find(request=>request.scope === scope || request.scope === JSON.stringify([null,network]));
  if (next && !workspace.incomingSelection) {
    const draft: CommentDraft = {page:next.page,text:'',type:null,quote:next.quote};
    const prior = workspace.commentDraft?.page === next.page ? workspace.commentDraft : workspace.commentDrafts?.[next.page];
    if (prior && (prior.text.trim() || prior.quote || prior.edit || prior.reply)) workspace.incomingSelection=draft;
    else {
      workspace.commentDrafts = {...workspace.commentDrafts,...(workspace.commentDraft ? {[workspace.commentDraft.page]:workspace.commentDraft} : {}),[next.page]:draft};
      workspace.commentDraft=draft;
    }
    workspace.commentPage=next.page; workspace.screen='/comments';
    const remaining=requests.filter(request=>request.id!==next.id);
    const values:Partial<SessionSchema>={selectionComments:remaining,popupWorkspace:workspace};
    values[`popupWorkspace:${scope}`]=workspace;
    await setSession(values);
    await client.request('workspace.save',workspace);
    // The worker recomputes badge priority after selectionComments changes.
  }
  if(!durable&&saved)await client.request('workspace.save',workspace);
  // Scope is deliberately bound even when the source tab navigates.
  return workspace;
}

export function writeWorkspace(workspace: PopupWorkspace): void {
  void Promise.all([setSessionValue(KEY, workspace), setSessionValue(`popupWorkspace:${workspace.scope}`, workspace),client.request('workspace.save',workspace)])
    .then(()=>typeof window!=='undefined'&&window.dispatchEvent(new CustomEvent('wika-draft-storage',{detail:''})))
    .catch((error:unknown)=>typeof window!=='undefined'&&window.dispatchEvent(new CustomEvent('wika-draft-storage',{detail:(error instanceof Error?error.message+' ':'')+'Draft could not be saved for a browser restart. Keep Wika open or copy your text.'})));
}
