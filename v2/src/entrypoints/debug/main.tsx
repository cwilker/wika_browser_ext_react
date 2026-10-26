import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { DebugSnapshot } from '@/shared/messages';
import { client } from '@/ui/client';
import '@/ui/styles.css';

/** Dev builds only (removed from production by wxt.config.ts). Secrets are redacted by the background. */
function Debug() {
  const [snapshot, setSnapshot] = useState<DebugSnapshot | null>(null);
  const [error, setError] = useState<string>();
  useEffect(() => {
    const load = () =>
      client
        .request('debug.snapshot', {})
        .then(setSnapshot)
        .catch((e: Error) => setError(e.message));
    void load();
    const t = setInterval(load, 2000);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4 p-6 font-sans">
      <h1 className="text-xl font-bold">Wika Wallet debug</h1>
      {error && <p className="text-danger">{error}</p>}
      {snapshot && (
        <>
          <section>
            <h2 className="font-semibold">Connection</h2>
            <pre className="overflow-auto rounded-lg bg-surface p-3 text-xs">{JSON.stringify(snapshot.connection, null, 2)}</pre>
          </section>
          <section>
            <h2 className="font-semibold">Last {snapshot.messages.length} messages</h2>
            <pre className="max-h-96 overflow-auto rounded-lg bg-surface p-3 text-xs">
              {snapshot.messages
                .map((m) => `${new Date(m.at).toISOString()} ${m.source} ${m.type} ${m.ok === undefined ? '→' : m.ok ? 'ok' : 'error'} ${m.payload === undefined ? '' : JSON.stringify(m.payload)}`)
                .join('\n')}
            </pre>
          </section>
          <section>
            <h2 className="font-semibold">Storage</h2>
            <pre className="max-h-96 overflow-auto rounded-lg bg-surface p-3 text-xs">{JSON.stringify(snapshot.storage, null, 2)}</pre>
          </section>
        </>
      )}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Debug />
  </StrictMode>,
);
