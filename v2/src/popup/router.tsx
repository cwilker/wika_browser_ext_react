import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Navigate,
  Outlet,
  useMatches,
  useNavigate,
} from '@tanstack/react-router';
import { lazy, Suspense, useEffect } from 'react';
import { z } from 'zod';
import type { VaultState, WalletStatus } from '@/shared/types';
import { Spinner } from '@/ui/components';
import { useStatus } from '@/ui/hooks';
import { useTheme } from '@/ui/theme';
import { Accounts } from './screens/accounts';
import { Activity, Like, Send, TxStatusScreen } from './screens/actions';
import { Earnings } from './screens/earnings';
import { Home } from './screens/home';
import { CreateFlow, ImportFlow, SetPassword, Start, Welcome } from './screens/onboarding';
import { ChangePassword, ConnectedSites, NetworkSettings, Settings } from './screens/settings';
import { Unlock, Upgrade } from './screens/unlock';
import { useUi } from './store';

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
  useTheme(status?.prefs.theme);

  const gate = matches.at(-1)?.staticData.gate;
  const allowed = !status || !gate || gate.includes(status.state);
  // Auto-lock, reset or a vault created elsewhere moves the popup to the right screen.
  useEffect(() => {
    if (status && !allowed) void navigate({ to: homeFor(status, upgradeDismissed), replace: true });
  }, [status, allowed, upgradeDismissed, navigate]);

  return (
    <div className="h-[600px] w-[360px] overflow-hidden bg-bg font-sans text-fg">
      {status && allowed ? (
        <Outlet />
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
  if (!status) return null;
  return <Navigate to={homeFor(status, upgradeDismissed)} replace />;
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
  }),
  staticData: { gate: UNLOCKED },
  component: function LikeRoute() {
    return <Like search={likeRoute.useSearch()} />;
  },
});

const claimRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/claim',
  validateSearch: z.object({ url: z.string().optional() }),
  staticData: { gate: UNLOCKED },
  component: function ClaimRoute() { const { url } = claimRoute.useSearch(); return <Suspense fallback={<Spinner />}><NativeClaim initialUrl={url} /></Suspense>; },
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

const routeTree = rootRoute.addChildren([
  route('/', Index),
  route('/welcome', Welcome, NONE),
  passwordRoute,
  route('/start', Start, UNLOCKED),
  route('/create', CreateFlow, UNLOCKED),
  route('/import', ImportFlow, UNLOCKED),
  route('/unlock', Unlock, LOCKED),
  route('/upgrade', Upgrade, ['none', 'unlocked']),
  route('/home', Home, UNLOCKED),
  likeRoute,
  route('/send', Send, UNLOCKED),
  claimRoute,
  txRoute,
  route('/activity', Activity, UNLOCKED),
  route('/earnings', Earnings, UNLOCKED),
  route('/accounts', Accounts, UNLOCKED),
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
