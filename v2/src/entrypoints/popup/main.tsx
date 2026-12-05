import { RouterProvider } from '@tanstack/react-router';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { browser } from 'wxt/browser';
import { getPrefs, getSession, removeSession } from '@/background/storage';
import { sharedLikeReviewKey } from '@/shared/share-link';
import { commentPopupKey } from '@/shared/stumble';
import { ApprovalApp } from '@/approval/Approval';
import { toolbarApprovalKey } from '@/shared/toolbar-approval';
import { createPopupRouter } from '@/popup/router';
import { Providers } from '@/ui/Providers';
import '@/ui/styles.css';

const sidePanel=location.pathname==='/sidepanel.html';
document.documentElement.classList.toggle('side-panel',sidePanel);

// Toolbar viewports are sized from content, so viewport-relative limits cannot
// establish their initial dimensions. Ordinary extension tabs remain responsive.
document.documentElement.classList.toggle(
  'toolbar-popup',
  browser.extension.getViews({ type: 'popup' }).includes(window),
);

async function initialRoute(): Promise<{ path: string; approval?: string }> {
  if(sidePanel){const path=new URLSearchParams(location.search).get('path');return {path:path?.startsWith('/')&&!path.startsWith('//')?path:'/'};}
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (tab?.id === undefined) return { path: '/' };
  const approval = await getSession(toolbarApprovalKey(tab.id));
  if (approval && approval.tabUrl === tab.url && approval.expiresAt > Date.now()) {
    return { path: '/', approval: approval.id };
  }

  const websiteIntent=await getSession(`websitePopup:${tab.id}`);
  if(websiteIntent?.tabUrl===tab.url)return {path:'/website-request'};
  const bookmarkIntent=await getSession(`bookmarkPopup:${tab.id}`);
  if(bookmarkIntent){await removeSession([`bookmarkPopup:${tab.id}`]);if(bookmarkIntent.tabUrl===tab.url&&bookmarkIntent.expiresAt>Date.now())return {path:'/browse-saved'};}
  const selections = await getSession('selectionComments');
  if (selections?.some(request=>request.expiresAt>Date.now())) return {path:'/browse-comments'};
  const key = sharedLikeReviewKey(tab.id);
  const comments=await getSession(commentPopupKey(tab.id));
  if(comments) {
    await removeSession([commentPopupKey(tab.id)]);
    if(comments.tabUrl===tab.url&&comments.expiresAt>Date.now())return {path:'/browse-comments'};
  }
  const saved = await getSession(key);
  if (!saved) return { path: '/' };

  const prefs = await getPrefs();
  if (saved.tabUrl === tab.url && saved.expiresAt > Date.now() && (!saved.scope || saved.scope === JSON.stringify([prefs.selectedAccount, prefs.networkId]))) {
    return { path: '/shared-like?' + saved.search };
  }
  await removeSession([key]);
  return { path: '/' };
}

function trackPopupLifetime(): void {
  const port = browser.runtime.connect({ name: 'popup-lifetime' });
  // Keep the MV3 worker available to observe the close event for long-lived popups.
  const keepAlive = window.setInterval(() => port.postMessage('open'), 20_000);
  port.onDisconnect.addListener(() => {
    window.clearInterval(keepAlive);
    window.setTimeout(trackPopupLifetime, 250);
  });
}

if(!sidePanel&&browser.extension.getViews({type:'popup'}).includes(window))trackPopupLifetime();

void initialRoute().catch(() => ({ path: '/', approval: undefined })).then(({ path, approval }) => {
  const router = createPopupRouter(path);
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <Providers>
        {approval ? <ApprovalApp toolbarId={approval} /> : <RouterProvider router={router} />}
      </Providers>
    </StrictMode>,
  );
});
