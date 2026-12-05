import { vi } from 'vitest';
import type { WalletStatus } from '@/shared/types';

type Listener = (data: unknown) => void;

/** Stands in for the Port client: tests push topic data and stub requests. */
export function createFakeClient() {
  const topics = new Map<string, unknown>();
  const listeners = new Map<string, Set<Listener>>();
  const workspaces=new Map<string,unknown>();
  const handlers = new Map<string, (payload: unknown) => unknown>();
  return {
    request: vi.fn(async (type: string, payload: unknown) => {
      if(type==='workspace.read')return structuredClone(workspaces.get((payload as {scope:string}).scope)??null);
      if(type==='workspace.save'){workspaces.set((payload as {scope:string}).scope,structuredClone(payload));return null;}
      const handler = handlers.get(type);
      if (!handler) throw Object.assign(new Error(`unhandled ${type}`), { code: 'INTERNAL' });
      return handler(payload);
    }),
    subscribe: vi.fn((topic: string, _params: unknown, onData: Listener) => {
      const set = listeners.get(topic) ?? new Set();
      set.add(onData);
      listeners.set(topic, set);
      if (topics.has(topic)) queueMicrotask(() => onData(topics.get(topic)));
      return () => set.delete(onData);
    }),
    push(topic: string, data: unknown) {
      topics.set(topic, data);
      listeners.get(topic)?.forEach((l) => l(data));
    },
    on(type: string, handler: (payload: unknown) => unknown) {
      handlers.set(type, handler);
    },
    reset() {
      topics.clear();
      listeners.clear();
      handlers.clear();workspaces.clear();
    },
  };
}

export const baseStatus = (patch: Partial<WalletStatus> = {}): WalletStatus => ({
  state: 'unlocked',
  accounts: [
    {
      id: 'acc-1',
      name: 'Main',
      address: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
      publicKey: '0xd43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d',
      type: 'sr25519',
      source: 'generated',
      createdAt: 0,
    },
  ],
  prefs: { theme: 'light', browsingToolbar:false,showSidebar:false,autoLockMinutes: 15, networkId: 'wika-testnet', customEndpoints: [], selectedAccount: 'acc-1' },
  legacyCount: 0,
  ...patch,
});
