import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from '@tanstack/react-router';
import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { createPopupRouter } from '@/popup/router';

function withQuery(children: ReactNode) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

/** Render a single screen inside a throwaway router (screens use router hooks). */
export function renderScreen(ui: ReactNode) {
  const rootRoute = createRootRoute({ component: () => <>{ui}</> });
  const router = createRouter({ routeTree: rootRoute, history: createMemoryHistory({ initialEntries: ['/'] }) });
  return render(withQuery(<RouterProvider router={router as never} />));
}

/** Render the whole popup at a path. */
export function renderPopup(path = '/') {
  const router = createPopupRouter(path);
  const result = render(withQuery(<RouterProvider router={router} />));
  return { ...result, router };
}
