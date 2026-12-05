import {WebsiteRequest} from './screens/website';
import {SavedPages} from './screens/bookmarks';
import { hostReferralSchema } from '@/shared/messages';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Navigate,
  Outlet,
  useMatches,
  useLocation,
  useNavigate,
} from '@tanstack/react-router';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import type { VaultState, WalletStatus } from '@/shared/types';
import { Spinner } from '@/ui/components';
import { useStatus } from '@/ui/hooks';
import { useTheme } from '@/ui/theme';
const Accounts=lazy(()=>import('./screens/accounts').then(m=>({default:m.Accounts})));
import { Activity, Like, Send, TxStatusScreen } from './screens/actions';
import { Earnings } from './screens/earnings';
import { BottomNav } from './navigation';
import { Home, Wallet } from './screens/home';
import { CreateFlow, ImportFlow, SetPassword, Start, Welcome } from './screens/onboarding';
import { ChangePassword, ConnectedSites, NetworkSettings, Settings } from './screens/settings';
import { Unlock, UnlockForm, Upgrade } from './screens/unlock';
import { Screen } from './layout';
import { useUi } from './store';
import { readWorkspace, resumableScreen } from './session';
import { SHARE_TOKEN_PATTERN } from '@/shared/share-link';

const lazyNotifications=lazy(()=>import('./screens/notifications'));

const Subscriptions = lazy(() => import('./screens/subscriptions').then(module => ({default:module.Subscriptions})));
const Comments = lazy(() => import('./screens/comments').then(module => ({ default: module.Comments })));
const NativeClaim = lazy(() => import('./screens/claims').then(module => ({ default: module.NativeClaim })));

/** Which vault states a route may be shown in. Every screen belongs to exactly one top-level state. */
declare module '@tanstack/react-router' {
  interface StaticDataRouteOption {
    gate?: VaultState[];
  }
}

export function homeFor(
  status: WalletStatus,
  upgradeDismissed: boolean,
): '/unlock' | '/upgrade' | '/welcome' | '/home' | '/start' {
  if (status.state === 'locked') return '/unlock';
  if (status.legacyCount > 0 && !upgradeDismissed) return '/upgrade';
  if (status.state === 'none') return '/welcome';
  return status.accounts.length ? '/home' : '/start';
}

function Root() {
  const { data: status } = useStatus();
  const upgradeDismissed = useUi((s) => s.upgradeDismissed);
  const matches = useMatches();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [draftStorageError,setDraftStorageError]=useState('');
  useEffect(()=>{const changed=(event:Event)=>setDraftStorageError((event as CustomEvent<string>).detail);window.addEventListener('wika-draft-storage',changed);return()=>window.removeEventListener('wika-draft-storage',changed);},[]);
  const workspace = useUi((s) => s.workspace);
  const hydrateWorkspace = useUi((s) => s.hydrateWorkspace);
  const updateWorkspace = useUi((s) => s.updateWorkspace);
  const scope = status?.state === 'unlocked' && status.accounts.length
    ? JSON.stringify([status.prefs.selectedAccount ?? status.accounts[0]?.id, status.prefs.networkId])
    : null;
  const workspaceReady = scope === null || workspace?.scope === scope;
  const previousScope = useRef<string | null>(null);
  useEffect(() => {
    const previous = previousScope.current; previousScope.current = scope;
    if (previous && scope && previous !== scope) void navigate({ to: '/home', replace: true });
  }, [scope, navigate]);
  useTheme(status?.prefs.theme);

  useEffect(() => {
    if (scope === null) {
      hydrateWorkspace(null);
      return;
    }
    let current = true;
    void readWorkspace(scope).then((saved) => { if (current) hydrateWorkspace(saved); }).catch((error:unknown)=>{if(current){setDraftStorageError(error instanceof Error?error.message:'Saved drafts are unavailable.');hydrateWorkspace({scope});}});
    return () => { current = false; };
  }, [scope, hydrateWorkspace]);

  useEffect(() => {
    if (!scope || workspace?.scope !== scope) return;
    const screen = pathname.startsWith('/tx/') ? '/activity' : resumableScreen(pathname);
    if (screen && screen !== workspace.screen) updateWorkspace({ screen, ...(screen === '/comments' ? {} : {commentPage:undefined}) });
  }, [scope, workspace?.scope, workspace?.screen, pathname, updateWorkspace]);

  const gate = matches.at(-1)?.staticData.gate;
  const allowed = !status || !gate || gate.includes(status.state);
  // Auto-lock, reset or a vault created elsewhere moves the popup to the right screen.
  useEffect(() => {
    if (status && !allowed) void navigate({ to: homeFor(status, upgradeDismissed), replace: true });
  }, [status, allowed, upgradeDismissed, navigate]);

  return (
    <div className="wallet-shell flex flex-col overflow-hidden bg-bg font-sans text-fg">
      {draftStorageError&&<p role="alert" className="shrink-0 p-3 text-sm text-danger">{draftStorageError}</p>}
      {status && allowed && workspaceReady ? (
        <><div className="min-h-0 flex-1"><Outlet key={scope ?? status.state} /></div>{status.state === 'unlocked' && status.accounts.length > 0 && <BottomNav />}</>
      ) : (
        <div className="flex h-full items-center justify-center text-brand-text">
          <Spinner />
        </div>
      )}
    </div>
  );
}

function Index() {
  const { data: status } = useStatus();
  const upgradeDismissed = useUi((s) => s.upgradeDismissed);
  const workspace = useUi((s) => s.workspace);
  if (!status) return null;
  const home = homeFor(status, upgradeDismissed);
  return <Navigate to={home === '/home' ? workspace?.screen ?? home : home} replace />;
}

const NONE: VaultState[] = ['none'];
const LOCKED: VaultState[] = ['locked'];
const UNLOCKED: VaultState[] = ['unlocked'];

const rootRoute = createRootRoute({ component: Root });

const route = <P extends string>(path: P, component: () => React.ReactNode, gate?: VaultState[]) =>
  createRoute({ getParentRoute: () => rootRoute, path, component, staticData: { gate } });

const passwordRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/password',
  validateSearch: z.object({ next: z.enum(['create', 'import']).catch('create') }),
  // Stays valid for a moment after vault.create flips the state to unlocked.
  staticData: { gate: ['none', 'unlocked'] },
  component: function PasswordRoute() {
    const { next } = passwordRoute.useSearch();
    return <SetPassword next={next} />;
  },
});

const likeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/like',
  validateSearch: z.object({
    url: z.string().optional(),
    count: z.number().int().min(1).optional(),
    ref: z.string().optional(),
    review: z.boolean().optional(),
    genesisHash: z.string().regex(/^0x[0-9a-f]{64}$/).optional(),
    personal: z.string().regex(SHARE_TOKEN_PATTERN).optional(),
    host: hostReferralSchema.optional(),
    reason: z.string().max(160).optional(),
    source: z.string().url().optional(),
    reviewId: z.string().uuid().optional(),
  }),
  staticData: { gate: UNLOCKED },
  component: function LikeRoute() {
    return <Like search={likeRoute.useSearch()} />;
  },
});

const sharedLikeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/shared-like',
  validateSearch: z.object({
    url: z.string().optional(),
    genesisHash: z.string().regex(/^0x[0-9a-f]{64}$/).optional(),
    personal: z.string().regex(SHARE_TOKEN_PATTERN).optional(),
    host: hostReferralSchema.optional(),
    reason: z.string().max(160).optional(),
    source: z.string().url().optional(),
    reviewId: z.string().uuid().optional(),
  }),
  component: function SharedLikeRoute() {
    const { url, personal, genesisHash, host, reason, reviewId, source } = sharedLikeRoute.useSearch();
    const { data: status } = useStatus();
    if (!url || !genesisHash) return <Screen title="Wika share link" back={false}>This share link is invalid.</Screen>;
    if (status?.state === 'locked') {
      return <Screen title="Unlock to review like" back={false}>
        <p className="break-all text-sm text-muted">{url}</p>
        <UnlockForm />
      </Screen>;
    }
    if (status?.state === 'none' || !status?.accounts.length) {
      return <Screen title="Review like" back={false}>
        <p className="text-sm text-muted">Set up a Wika Wallet account, then click Like on the share page again.</p>
      </Screen>;
    }
    return <Navigate to="/like" search={{ url, count: 1, personal, genesisHash, host, reason, reviewId, source, review: true }} replace />;
  },
});

const claimRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/claim',
  validateSearch: z.object({ url: z.string().optional() }),
  staticData: { gate: UNLOCKED },
  component: function ClaimRoute() { const { url } = claimRoute.useSearch(); return <Suspense fallback={<Spinner />}><NativeClaim key={url} initialUrl={url} /></Suspense>; },
});

const txRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/tx/$id',
  staticData: { gate: UNLOCKED },
  component: function TxRoute() {
    const { id } = txRoute.useParams();
    return <TxStatusScreen id={id} />;
  },
});

const LazyFollows=lazy(()=>import('./screens/follows').then(m=>({default:m.Follows})));
const peopleRoute=createRoute({getParentRoute:()=>rootRoute,path:'/people',validateSearch:(search:Record<string,unknown>)=>({address:typeof search.address==='string'?search.address:undefined}),component:()=> <Suspense fallback={<Spinner/>}><LazyFollows/></Suspense>,staticData:{gate:UNLOCKED}});
const FindProfile=lazy(()=>import('./screens/find-profile').then(m=>({default:m.FindProfile})));
const LazyProfile=lazy(()=>import('./screens/profile').then(m=>({default:m.Profile})));
const profileRoute=createRoute({getParentRoute:()=>rootRoute,path:'/profile',validateSearch:z.object({address:z.string().regex(/^0x[0-9a-f]{64}$/).optional()}),component:()=> <Suspense fallback={<Spinner/>}><LazyProfile/></Suspense>,staticData:{gate:UNLOCKED}});
const routeTree = rootRoute.addChildren([
  peopleRoute,
  profileRoute,
  route('/website-request',WebsiteRequest),
  route('/browse-saved', function BrowseSaved() {
    const {data:status}=useStatus();
    if(status?.state==='locked')return <Screen title="Unlock to save pages" back={false}><UnlockForm /></Screen>;
    if(status?.state==='none'||!status?.accounts.length)return <Screen title="Saved pages" back={false}>Set up a wallet to sync saved pages.</Screen>;
    return <SavedPages autoSave />;
  }),
  route('/browse-comments', function BrowseComments() {
    const {data:status}=useStatus();
    if(status?.state==='locked')return <Screen title="Unlock to open comments" back={false}><UnlockForm /></Screen>;
    if(status?.state==='none'||!status?.accounts.length)return <Screen title="Comments" back={false}>Set up an account in Wika Wallet to read and write comments.</Screen>;
    return <Navigate to="/comments" replace />;
  }),
  route('/', Index),
  route('/welcome', Welcome, NONE),
  passwordRoute,
  route('/start', Start, UNLOCKED),
  route('/create', CreateFlow, UNLOCKED),
  route('/import', ImportFlow, UNLOCKED),
  route('/unlock', Unlock, LOCKED),
  route('/upgrade', Upgrade, ['none', 'unlocked']),
  route('/home', Home, UNLOCKED),
  route('/wallet', Wallet, UNLOCKED),
  route('/subscriptions',() => <Suspense fallback={<Spinner />}><Subscriptions /></Suspense>,UNLOCKED),
  route('/notifications',function NotificationRoute(){const C=lazyNotifications;return <Suspense fallback={<p>Loading inbox…</p>}><C/></Suspense>;},UNLOCKED),
  route('/saved',SavedPages,UNLOCKED),
  likeRoute,
  sharedLikeRoute,
  route('/comments', () => <Suspense fallback={<Spinner />}><Comments /></Suspense>, UNLOCKED),
  route('/send', Send, UNLOCKED),
  claimRoute,
  txRoute,
  route('/activity', Activity, UNLOCKED),
  route('/earnings', Earnings, UNLOCKED),
  route('/find-profile',()=> <Suspense fallback={<Spinner/>}><FindProfile/></Suspense>,UNLOCKED),
  route('/accounts',()=> <Suspense fallback={<Spinner/>}><Accounts/></Suspense>,UNLOCKED),
  route('/settings', Settings, UNLOCKED),
  route('/settings/network', NetworkSettings, UNLOCKED),
  route('/settings/sites', ConnectedSites, UNLOCKED),
  route('/settings/password', ChangePassword, UNLOCKED),
]);

export function createPopupRouter(initialPath = '/') {
  return createRouter({ routeTree, history: createMemoryHistory({ initialEntries: [initialPath] }) });
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createPopupRouter>;
  }
}
