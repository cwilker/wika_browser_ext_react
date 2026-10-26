import { describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import type { ServerMessage } from '@/shared/messages';
import { loadBackground, PASSWORD } from './helpers';

type Listener = (msg: unknown) => void;

function fakePort(url: string) {
  const onMessage: Listener[] = [];
  const onDisconnect: (() => void)[] = [];
  const sent: ServerMessage[] = [];
  const port = {
    name: 'ui',
    sender: { id: fakeBrowser.runtime.id, url },
    postMessage: vi.fn((m: ServerMessage) => sent.push(m)),
    disconnect: vi.fn(),
    onMessage: { addListener: (l: Listener) => onMessage.push(l) },
    onDisconnect: { addListener: (l: () => void) => onDisconnect.push(l) },
  };
  return {
    port,
    sent,
    send: (m: unknown) => onMessage.forEach((l) => l(m)),
    close: () => onDisconnect.forEach((l) => l()),
  };
}

/** runtime.onConnect is not implemented by the fake browser, so capture the listener. */
async function registerWithConnect() {
  let onConnect: ((port: unknown) => void) | undefined;
  fakeBrowser.runtime.onConnect.addListener = vi.fn((l) => {
    onConnect = l as never;
  }) as never;
  const bg = await loadBackground();
  bg.router.registerRouter();
  return { bg, onConnect: (port: unknown) => onConnect!(port) };
}

async function connect(url = fakeBrowser.runtime.getURL('/popup.html')) {
  const { bg, onConnect } = await registerWithConnect();
  const p = fakePort(url);
  onConnect(p.port);
  return { bg, ...p };
}

const settle = () => new Promise((r) => setTimeout(r, 50));

describe('router over a port', () => {
  it('drops ports from web pages', async () => {
    const { port } = await connect('https://evil.test/');
    expect(port.disconnect).toHaveBeenCalled();
  });

  it('answers requests with ok and error envelopes', async () => {
    const { send, sent } = await connect();
    send({ kind: 'req', id: '1', type: 'vault.status', payload: {} });
    send({ kind: 'req', id: '2', type: 'vault.create', payload: { password: 'x' } });
    send({ kind: 'req', id: '3', type: 'nope', payload: {} });
    send({ garbage: true });
    await vi.waitFor(() => expect(sent).toHaveLength(3));
    expect(sent.find((m) => m.id === '1')).toMatchObject({ kind: 'res', ok: true, data: { state: 'none' } });
    expect(sent.find((m) => m.id === '2')).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(sent.find((m) => m.id === '3')).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
  });

  it('pushes status updates until unsubscribed', async () => {
    const { send, sent } = await connect();
    send({ kind: 'sub', id: 's1', topic: 'status', params: {} });
    await vi.waitFor(() => expect(sent.filter((m) => m.id === 's1')).toHaveLength(1));
    expect(sent[0]).toMatchObject({ kind: 'event', data: { state: 'none' } });

    send({ kind: 'req', id: 'c', type: 'vault.create', payload: { password: PASSWORD } });
    await vi.waitFor(() =>
      expect(sent.some((m) => m.id === 's1' && m.kind === 'event' && (m.data as { state: string }).state === 'unlocked')).toBe(true),
    );

    send({ kind: 'unsub', id: 's1' });
    const count = sent.filter((m) => m.id === 's1').length;
    send({ kind: 'req', id: 'l', type: 'vault.lock', payload: {} });
    await settle();
    expect(sent.filter((m) => m.id === 's1')).toHaveLength(count);
  });

  it('streams activity and approvals', async () => {
    const { send, sent } = await connect();
    send({ kind: 'sub', id: 'a', topic: 'activity', params: {} });
    send({ kind: 'sub', id: 'b', topic: 'approvals', params: {} });
    await vi.waitFor(() => expect(sent.filter((m) => m.kind === 'event')).toHaveLength(2));
    expect(sent.map((m) => (m as { data: unknown }).data)).toEqual([[], []]);
  });

  it('rejects unknown topics and bad params', async () => {
    const { send, sent } = await connect();
    send({ kind: 'sub', id: 'x', topic: 'secrets', params: {} });
    send({ kind: 'sub', id: 'y', topic: 'balance', params: {} });
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    expect(sent.every((m) => m.kind === 'eventError')).toBe(true);
  });

  it('stops pushing after the port closes', async () => {
    const { send, sent, close } = await connect();
    send({ kind: 'sub', id: 's', topic: 'status', params: {} });
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    close();
    send({ kind: 'req', id: 'c', type: 'vault.create', payload: { password: PASSWORD } });
    await settle();
    expect(sent).toHaveLength(1);
  });
});

describe('router over runtime messages (content scripts)', () => {
  async function sendFromPage(message: unknown, sender: object) {
    await registerWithConnect();
    return new Promise<ServerMessage>((resolve) => {
      void fakeBrowser.runtime.onMessage.trigger(message, sender as never, resolve as never);
    });
  }

  it('tags requests with the sender origin and enforces grants', async () => {
    const res = await sendFromPage(
      { kind: 'req', id: '1', type: 'dapp.accounts', payload: {} },
      { id: fakeBrowser.runtime.id, url: 'https://dapp.test/page', tab: { id: 1, url: 'https://dapp.test/page' } },
    );
    expect(res).toMatchObject({ ok: false, error: { code: 'FORBIDDEN', message: expect.stringContaining('https://dapp.test') } });
  });

  it('refuses wallet requests from pages', async () => {
    const res = await sendFromPage(
      { kind: 'req', id: '1', type: 'account.generateMnemonic', payload: {} },
      { id: fakeBrowser.runtime.id, url: 'https://dapp.test/', tab: { id: 1 } },
    );
    expect(res).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
  });
});

describe('debug snapshot', () => {
  it('redacts the vault and secret-bearing messages', async () => {
    const { send, sent } = await connect();
    send({ kind: 'req', id: '1', type: 'vault.create', payload: { password: PASSWORD } });
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    send({ kind: 'req', id: '2', type: 'debug.snapshot', payload: {} });
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    const snapshot = JSON.stringify(sent[1]);
    expect(snapshot).not.toContain(PASSWORD);
    expect(snapshot).toContain('"vault":"[redacted]"');
    expect(snapshot).toContain('"payload":"[redacted]"');
  });
});
