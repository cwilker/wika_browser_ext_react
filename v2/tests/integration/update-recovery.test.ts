import {it,expect} from 'vitest';
import {fakeBrowser} from 'wxt/testing/fake-browser';
import {loadBackground,createWalletWithAccount,PASSWORD} from './helpers';
import {BRIDGE_BUILD} from '@wika/shared/compatibility';
it('handshake needs no vault or account, reports manifest/capabilities and rate limits without permissions',async()=>{
 const bg=await loadBackground();const payload={protocolMajor:1,bridgeBuild:BRIDGE_BUILD};
 const response=await bg.page('https://example.org','dapp.getCompatibility',payload);
 expect(response).toMatchObject({extensionVersion:'2.0.0',protocolMajor:1,bridgeStatus:'compatible',capabilities:{exploreSorts:['hot','top','new']}});
 expect(await bg.storage.getSites()).toEqual({});expect(await bg.storage.getActivity()).toEqual([]);
 expect(await bg.page('https://other.org','dapp.getCompatibility',{...payload,bridgeBuild:'old'})).toMatchObject({bridgeStatus:'obsolete'});
 for(let i=0;i<11;i++)await bg.page('https://example.org','dapp.getCompatibility',payload);
 await expect(bg.page('https://example.org','dapp.getCompatibility',payload)).rejects.toMatchObject({code:'RATE_LIMITED'});
});
it('encrypted drafts survive loss of all session storage, require unlock and preserve account and network scopes',async()=>{
 let bg=await loadBackground();const {account}=await createWalletWithAccount(bg);const prefs=await bg.storage.getPrefs();
 const scope=JSON.stringify([account.id,prefs.networkId]);const workspace={scope,screen:'/comments',commentPage:'https://example.org/',commentDraft:{page:'https://example.org/',text:'Private draft 🌎',type:'correction',edit:{id:'12',revision:'2'}}};
 await bg.call('workspace.save',workspace);
 expect(JSON.stringify(await bg.storage.getRawLocal())).not.toContain('Private draft');
 expect(await bg.call('workspace.read',{scope})).toMatchObject(workspace);
 await expect(bg.page('https://example.org','workspace.read',{scope})).rejects.toMatchObject({code:'FORBIDDEN'});
 await fakeBrowser.storage.session.clear();bg=await loadBackground();
 await expect(bg.call('workspace.read',{scope})).rejects.toMatchObject({code:'LOCKED'});
 await bg.call('vault.unlock',{password:PASSWORD});expect(await bg.call('workspace.read',{scope})).toMatchObject(workspace);
 const second=await bg.call<{id:string}>('account.add',{source:'generated',name:'Other',mnemonic:(await bg.call<{mnemonic:string}>('account.generateMnemonic')).mnemonic});
 await expect(bg.call('workspace.read',{scope})).rejects.toMatchObject({code:'FORBIDDEN'});
 expect(await bg.call('workspace.read',{scope:JSON.stringify([second.id,prefs.networkId])})).toBeNull();
 await bg.call('prefs.update',{selectedAccount:account.id});expect(await bg.call('workspace.read',{scope})).toMatchObject(workspace);
 await bg.call('vault.changePassword',{oldPassword:PASSWORD,newPassword:PASSWORD+' new'});await bg.call('vault.lock');await bg.call('vault.unlock',{password:PASSWORD+' new'});expect(await bg.call('workspace.read',{scope})).toMatchObject(workspace);
 expect(await bg.storage.getActivity()).toEqual([]);
});
it('unknown newer draft schema is retained and rejected, concurrent vault updates preserve all edits',async()=>{
 const bg=await loadBackground();const {account}=await createWalletWithAccount(bg),prefs=await bg.storage.getPrefs();const scope=JSON.stringify([account.id,prefs.networkId]);
 await Promise.all([bg.call('workspace.save',{scope,likeUrl:'https://example.org/'}),bg.vault.updateVault(vault=>({...vault,accounts:{...vault.accounts,test:{derivePath:''}}}))]);
 expect((await bg.vault.requireUnlocked()).accounts.test).toBeDefined();expect(await bg.call('workspace.read',{scope})).toMatchObject({likeUrl:'https://example.org/'});
 await bg.vault.updateVault(vault=>({...vault,workspaces:{version:9,items:{}}}));
 await expect(bg.call('workspace.read',{scope})).rejects.toMatchObject({code:'INVALID'});await expect(bg.call('workspace.save',{scope})).rejects.toMatchObject({code:'INVALID'});expect((await bg.vault.requireUnlocked()).workspaces?.version).toBe(9);
});
it('interrupted approvals stay non-sendable until Activity is reconciled and finalized drafts do not return',async()=>{
 const bg=await loadBackground(),{account}=await createWalletWithAccount(bg),prefs=await bg.storage.getPrefs();const scope=JSON.stringify([account.id,prefs.networkId]),page='https://example.org/';
 const workspace={scope,commentDraft:{page,text:'One post',type:null},commentDrafts:{[page]:{page,text:'One post',type:null}}};
 await bg.call('workspace.save',workspace);
 const {bindWorkspaceSubmission}=await import('@/background/workspaces');const id=crypto.randomUUID();
 await bindWorkspaceSubmission(scope,{id,page,author:account.address,network:'0x'+'ab'.repeat(32),kind:'publish',parentId:null,text:'One post',type:null,status:'pending',createdAt:Date.now()});
 await bg.call('workspace.save',{...workspace,screen:'/home'}); // A stale UI navigation must not erase the marker.
 expect(await bg.call('workspace.read',{scope})).toMatchObject({commentDraft:{submissionId:id}});
 await bg.storage.setLocal({activity:[{id,accountId:account.id,address:account.address,networkId:prefs.networkId,endpoint:'wss://example.org',params:{kind:'comment',action:'publish',page},status:'finalized',createdAt:Date.now(),updatedAt:Date.now()}]});
 const restored=await bg.call<{commentDraft?:unknown;commentDrafts?:Record<string,unknown>}>('workspace.read',{scope});expect(restored.commentDraft).toBeUndefined();expect(restored.commentDrafts?.[page]).toBeUndefined();
});
it('unopened selected quotes are encrypted and recover after a browser restart',async()=>{
 let bg=await loadBackground();const {account}=await createWalletWithAccount(bg),prefs=await bg.storage.getPrefs(),scope=JSON.stringify([account.id,prefs.networkId]);
 const {captureSelection}=await import('@/background/selection-comments');
 await captureSelection({pageUrl:'https://example.org/',selectionText:'Exact source quote',frameId:0},{id:4,url:'https://example.org/',windowId:1});
 expect(JSON.stringify(await bg.storage.getRawLocal())).not.toContain('Exact source quote');
 await bg.call('vault.lock');await fakeBrowser.storage.session.clear();bg=await loadBackground();await bg.call('vault.unlock',{password:PASSWORD});await bg.call('workspace.read',{scope});
 expect((await bg.storage.getSession('selectionComments'))?.[0]).toMatchObject({scope,page:'https://example.org/',quote:{prefix:'Exact source quote'}});
});
