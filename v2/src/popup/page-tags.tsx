import { useEffect, useState } from 'react';
import { decodeAddress } from '@polkadot/util-crypto';
import { u8aEq } from '@polkadot/util';
import { client } from '@/ui/client';
import { Button, Card, Notice } from '@/ui/components';
import { PAGE_TOPICS, CONTENT_LABELS, type PageTagState } from '@/shared/page-tags';
import type { AccountMeta } from '@/shared/types';
import { useFormat } from './format';

export function NativePageTags({ url, account }: { url: string; account: AccountMeta }) {
  const fmt = useFormat();
  const [state, setState] = useState<PageTagState | null>(null);
  const [topics, setTopics] = useState<number[]>([]);
  const [label, setLabel] = useState(0);
  const [fee, setFee] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let active = true;
    client.request('tags.get', { url }).then(value => {
      if (!active) return;
      setState(value); setTopics(value.topics); setLabel(value.contentLabel); setFee(null);
    }, problem => { if (active) setError(problem.message); });
    return () => { active = false; };
  }, [url, account.id, reload]);
  useEffect(() => {
    if (state?.period) return;
    const timer = setInterval(() => setReload(value => value + 1), 10000);
    return () => clearInterval(timer);
  }, [state?.period]);
  const owner = state?.owner && u8aEq(decodeAddress(state.owner), decodeAddress(account.address));
  if (!state?.supported || !state.period) return error ? <Notice tone="danger">{error}<Button onClick={() => setReload(value => value + 1)}>Retry page tags</Button></Notice> : null;
  const unknown = topics.some(id => !PAGE_TOPICS[id]) || !CONTENT_LABELS[label];
  const changed = JSON.stringify(topics) !== JSON.stringify(state.topics) || label !== state.contentLabel;
  async function act(submit: boolean) {
    if (!state?.period) return;
    setBusy(true); setError(''); setMessage('');
    const input = { accountId: account.id, url, genesisHash: state.genesisHash, period: state.period, revision: state.revision, topics, contentLabel: label };
    try {
      if (submit && fee) {
        await client.request('tags.submit', { ...input, maxFee: fee });
        setFee(null); setMessage('Page tags finalized.'); setReload(value => value + 1);
      } else {
        const result = await client.request('tags.quote', input); setFee(result.fee);
      }
    } catch (problem) { setFee(null); setError((problem as Error).message); }
    finally { setBusy(false); }
  }
  return <Card className="mt-4 flex flex-col gap-3">
    <h2 className="font-semibold">Page tags</h2>
    <p className="text-xs text-muted">Declared by the page owner. Labels are not independently verified.</p>
    {owner ? <>
      <fieldset disabled={busy || unknown} className="flex flex-col gap-2"><legend className="text-sm">Topics (up to three)</legend>
        {Object.entries(PAGE_TOPICS).map(([key, title]) => {
          const id = Number(key); const checked = topics.includes(id);
          return <label key={id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={checked} disabled={!checked && topics.length >= 3}
            onChange={() => { setTopics(values => (checked ? values.filter(value => value !== id) : [...values, id]).sort((a,b) => a-b)); setFee(null); }} />{title}</label>;
        })}
        <label className="text-sm">Content label<select aria-label="Content label" className="mt-1 w-full rounded border p-2" value={label} onChange={event => { setLabel(Number(event.target.value)); setFee(null); }}>
          {Object.entries(CONTENT_LABELS).map(([id,title]) => <option key={id} value={id}>{title}</option>)}
        </select></label>
      </fieldset>
      {unknown && <Notice tone="warn">Update the wallet before editing these newer tags.</Notice>}
      {fee && <p className="text-sm">Network fee at most {fmt.amount(fee)}. Save replaces the current tags.</p>}
      <Button disabled={busy || unknown || !changed} onClick={() => void act(Boolean(fee))}>{busy ? 'Working…' : fee ? 'Approve and save tags' : 'Review tag update'}</Button>
    </> : <p>{topics.map(id => PAGE_TOPICS[id] ?? `Topic ${id}`).join(', ') || 'No topics'} · {CONTENT_LABELS[label] ?? `Content label ${label}`}</p>}
    {message && <p role="status">{message}</p>}{error && <Notice tone="danger">{error}</Notice>}
    <Button variant="secondary" disabled={busy} onClick={() => { setError(''); setFee(null); setReload(value => value + 1); }}>Refresh page tags</Button>
  </Card>;
}
