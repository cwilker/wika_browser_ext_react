import { defineConfig } from 'wxt';
import tailwindcss from '@tailwindcss/vite';

// One config produces the Chrome and Firefox MV3 manifests; the version comes
// from package.json.
export default defineConfig({
  srcDir: 'src',
  modules: ['@wxt-dev/module-react'],
  manifestVersion: 3,
  manifest: ({ browser }) => ({
    name: 'Wika Wallet',
    description:
      'Self-custodial wallet for the Wika Network: like the page you are on, send WIKA, and claim your URLs.',
    permissions: ['webNavigation', 'contextMenus', 'storage', 'activeTab', 'tabs', 'notifications', 'alarms', ...(browser==='chrome'?['sidePanel' as const]:[])],
    action: { default_title: 'Wika Wallet' },
    ...(browser==='chrome'?{side_panel:{default_path:'sidepanel.html'}}:{}),
    host_permissions: process.env.WXT_DISCOVERY_URL ? [new URL(process.env.WXT_DISCOVERY_URL).protocol + '//' + new URL(process.env.WXT_DISCOVERY_URL).hostname + '/*'] : [],
    // MV3 default plus wasm-unsafe-eval for the sr25519 WASM. No unsafe-eval.
    content_security_policy: {
      extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'",
    },
    ...(browser === 'firefox'
      ? {
          browser_specific_settings: {
            gecko: { id: 'wallet@wika.network', strict_min_version: '128.0' },
          },
        }
      : {}),
  }),
  hooks: {
    // The debug page ships in dev builds only.
    'entrypoints:resolved': (wxt, entrypoints) => {
      if (wxt.config.mode === 'production') {
        const i = entrypoints.findIndex((e) => e.name === 'debug');
        if (i >= 0) entrypoints.splice(i, 1);
      }
    },
  },
  vite: () => ({
    plugins: [tailwindcss()],
  }),
});
