import {requireUnlocked,updateVault,flushVaultUpdates} from './vault';
import {getActivity,getAccounts,getPrefs,getSession,setSessionValue} from './storage';
import {WalletError} from '@/shared/errors';
import {workspaceSchema} from '@/shared/workspace';
import type {PopupWorkspace} from '../popup/session';
async function requireScope(scope:string){
  const [accounts,prefs]=await Promise.all([getAccounts(),getPrefs()]);
  const expected=JSON.stringify([prefs.selectedAccount??accounts[0]?.id,prefs.networkId]);
  if(scope!==expected)throw new WalletError('FORBIDDEN','Wallet or network changed. Reopen your draft in that wallet.');
}
export async function readPersistentWorkspace(scope:string):Promise<PopupWorkspace|null>{
  await requireScope(scope);await flushVaultUpdates();const vault=await requireUnlocked();
  if(vault.workspaces&&vault.workspaces.version!==1)throw new WalletError('INVALID','Saved drafts use a newer format. Update Wika Wallet; the saved data has been kept.');
  if(vault.selectionDrafts){
    const session=await getSession('selectionComments')??[];
    const merged=[...new Map([...vault.selectionDrafts,...session].filter(request=>request.expiresAt>Date.now()).map(request=>[request.id,request])).values()];
    await setSessionValue('selectionComments',merged);
  }
  const saved=vault.workspaces?.items[scope];
  if(!saved)return null;
  const parsed=workspaceSchema.parse(saved),activity=await getActivity();
  const reconcile=(draft:NonNullable<PopupWorkspace['commentDraft']>)=>{
    if(!draft.submissionId)return draft;
    const entry=activity.find(item=>item.id===draft.submissionId);
    if(entry?.status==='finalized')return undefined;
    if(entry?.status==='failed'){const {submissionId:_id,...editable}=draft;return editable;}
    return draft;
  };
  parsed.commentDraft=parsed.commentDraft?reconcile(parsed.commentDraft):undefined;
  parsed.commentDrafts=Object.fromEntries(Object.entries(parsed.commentDrafts??{}).flatMap(([page,draft])=>{const next=reconcile(draft);return next?[[page,next]]:[];}));
  return parsed;
}
export async function savePersistentWorkspace(input:PopupWorkspace):Promise<null>{
  const workspace=workspaceSchema.parse(input);await requireScope(workspace.scope);
  const selections=await getSession('selectionComments');
  await updateVault(vault=>{
    if(vault.workspaces&&vault.workspaces.version!==1)throw new WalletError('INVALID','Saved drafts use a newer format. Update Wika Wallet; the saved data has been kept.');
    const prior=vault.workspaces?.items[workspace.scope];
    const keepMarker=(draft:NonNullable<PopupWorkspace['commentDraft']>)=>{
      const old=prior?.commentDraft?.page===draft.page?prior.commentDraft:prior?.commentDrafts?.[draft.page];
      const {submissionId:_id,...previous}=old??{};
      return old?.submissionId&&JSON.stringify(previous)===JSON.stringify(draft)?{...draft,submissionId:old.submissionId}:draft;
    };
    const next={...workspace,commentDraft:workspace.commentDraft?keepMarker(workspace.commentDraft):undefined,commentDrafts:workspace.commentDrafts?Object.fromEntries(Object.entries(workspace.commentDrafts).map(([page,draft])=>[page,keepMarker(draft)])):undefined};
    const items={...vault.workspaces?.items,[workspace.scope]:next};
    if(Object.keys(items).length>50)throw new WalletError('INVALID','Draft storage is full. Copy or discard earlier drafts before refreshing.');
    return {...vault,...(selections?{selectionDrafts:selections}:{}),workspaces:{version:1,items}};
  });return null;
}
/** Finalized transactions clear the matching encrypted copy too; never restore a sendable old draft. */
export async function persistCurrentWorkspace(scope:string):Promise<void>{
  const workspace=await getSession(`popupWorkspace:${scope}`);
  if(workspace)await savePersistentWorkspace(workspace);
}

/** Save a non-sendable recovery marker before a signed transaction is broadcast. */
export async function bindWorkspaceSubmission(scope:string,action:import('@wika/shared/optimistic').OptimisticAction):Promise<void>{
  await updateVault(current=>{
    const workspace=current.workspaces?.version===1?current.workspaces.items[scope]:undefined;
    if(!workspace)return current;
    const matches=(draft:NonNullable<PopupWorkspace['commentDraft']>)=>draft.page===action.page&&draft.text===action.text&&draft.type===(action.type??null)&&
      JSON.stringify(draft.quote??null)===JSON.stringify(action.quote??null)&&(action.kind==='publish'? !draft.edit&&(draft.reply?.id??null)===(action.parentId??null):draft.edit?.id===action.commentId);
    const bind=(draft:NonNullable<PopupWorkspace['commentDraft']>)=>matches(draft)?{...draft,submissionId:action.id}:draft;
    const next={...workspace,commentDraft:workspace.commentDraft?bind(workspace.commentDraft):undefined,commentDrafts:Object.fromEntries(Object.entries(workspace.commentDrafts??{}).map(([page,draft])=>[page,bind(draft)]))};
    return {...current,workspaces:{version:1,items:{...current.workspaces?.items,[scope]:next}}};
  });
}

export async function persistSelectionDrafts():Promise<void>{
 const selections=await getSession('selectionComments');
 await updateVault(vault=>({...vault,selectionDrafts:selections??[]}));
}
