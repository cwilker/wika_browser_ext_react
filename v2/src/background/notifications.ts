import {
  createNotificationClient,
  trimNotificationCaches,
  type NotificationClient,
} from '@wika/shared/notification-client';
import {
  notificationMutationSchema,
  type NotificationView,
} from '@wika/shared/notifications';
import { u8aToHex, stringToU8a, u8aWrapBytes } from '@polkadot/util';
import { browser } from 'wxt/browser';
import { getPrefs, getLocal, setLocal, getSites, getSession } from './storage';
import { getAccount } from './accounts';
import { getPair } from './keyring';
import { discoveryOrigin, discoveryFetch } from './discovery';
import { chain } from './chain';
import { approveNotificationAccess } from './sites';
import { WalletError } from '@/shared/errors';
export type NotificationInput = {
  action:
    'get' | 'enable' | 'mutate' | 'revoke' | 'deleteData' | 'devices.remove';
  sync?: boolean;
  cursor?: string;
  mutation?: unknown;
  all?: boolean;
  id?: string;
  current?: boolean;
};
export type NotificationResult = NotificationView & {
  scope: string;
  address: string;
  connected: boolean;
};
const clients = new Map<string, NotificationClient>();
let tail: Promise<unknown> = Promise.resolve();
async function context() {
  const prefs = await getPrefs();
  if (!prefs.selectedAccount) throw Error('Select a wallet first.');
  if (!(await getSession('vaultKey')))
    throw new WalletError(
      'LOCKED',
      'Unlock Wika Wallet to view notifications.',
    );
  const account = await getAccount(prefs.selectedAccount),
    origin = discoveryOrigin();
  let genesis = (await getLocal('activityNetworkGenesis'))?.[prefs.networkId];
  if (!genesis) {
    const api = await chain.ready(10000);
    genesis = api.genesisHash.toHex();
    await setLocal({
      activityNetworkGenesis: {
        ...(await getLocal('activityNetworkGenesis')),
        [prefs.networkId]: genesis,
      },
    });
  }
  const config = await getLocal('bookmarkService');
  let serviceGenesis = config?.[origin];
  if (!serviceGenesis) {
    serviceGenesis = (
      (await discoveryFetch({ route: 'config' })) as { genesisHash: string }
    ).genesisHash;
    await setLocal({
      bookmarkService: { ...config, [origin]: serviceGenesis },
    });
  }
  if (serviceGenesis !== genesis)
    throw Error('Notifications are unavailable for the selected network.');
  const scope = JSON.stringify([origin, genesis, account.publicKey]);
  let client = clients.get(scope);
  if (!client) {
    client = createNotificationClient({
      origin,
      genesisHash: genesis,
      address: account.address,
      owner: account.publicKey.slice(2),
      device: 'Wika browser extension',
      randomId: () => crypto.randomUUID(),
      get: async () => (await getLocal('notificationCaches'))?.[scope] ?? null,
      set: (value) => {
        const next = tail
          .catch(() => {})
          .then(async () => {
            const records = { ...(await getLocal('notificationCaches')) };
            delete records[scope];
            records[scope] = value;
            await setLocal({
              notificationCaches: trimNotificationCaches(records),
            });
          });
        tail = next;
        return next;
      },
    });
    clients.set(scope, client);
  }
  return { prefs, account, scope, client };
}
export async function notificationRequest(
  input: NotificationInput,
  site?: { origin: string; tabId?: number; frameId?: number },
): Promise<NotificationResult> {
  if (site) {
    if (
      site.origin !== discoveryOrigin() ||
      site.frameId !== 0 ||
      site.tabId === undefined
    )
      throw new WalletError(
        'FORBIDDEN',
        'Private notifications are only available to Discovery.',
      );
    const tab = await browser.tabs.get(site.tabId);
    if (!tab.url || new URL(tab.url).origin !== site.origin)
      throw new WalletError('FORBIDDEN', 'Return to Discovery first.');
  }
  const ctx = await context();
  if (
    site &&
    !(await getSites())[site.origin]?.accounts.includes(ctx.account.id)
  )
    throw new WalletError(
      'FORBIDDEN',
      'Connect this wallet to Discovery first.',
    );
  const guard = async () => {
    const p = await getPrefs();
    if (
      p.selectedAccount !== ctx.account.id ||
      p.networkId !== ctx.prefs.networkId ||
      !(await getSession('vaultKey'))
    )
      throw Error('Wallet, network, or lock state changed. Review again.');
  };
  let view: NotificationView;
  if (input.action === 'enable')
    view = await ctx.client.connect(async (message) => {
      await guard();
      if (site)
        return approveNotificationAccess(
          site.origin,
          ctx.account.id,
          message,
          site,
        );
      return u8aToHex(
        (await getPair(ctx.account.id)).sign(
          u8aWrapBytes(stringToU8a(message)),
        ),
      );
    });
  else if (input.action === 'mutate')
    view = await ctx.client.mutate(
      notificationMutationSchema.parse(input.mutation),
    );
  else if (
    input.action === 'revoke' ||
    input.action === 'deleteData' ||
    input.action === 'devices.remove'
  )
    view = await ctx.client.access(input.action, {
      all: input.all,
      id: input.id,
      current: input.current,
    });
  else
    view = input.sync
      ? await ctx.client.sync(input.cursor)
      : await ctx.client.view();
  await guard();
  return {
    ...view,
    scope: ctx.scope,
    address: ctx.account.address,
    connected: true,
  };
}
