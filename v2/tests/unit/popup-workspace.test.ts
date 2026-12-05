vi.mock('@/ui/client',()=>({client:{request:vi.fn(async()=>null)}}));
import { beforeEach, expect, it, vi } from 'vitest';
import { getSession, setSessionValue } from '@/background/storage';
import { useUi } from '@/popup/store';
import { readWorkspace } from '@/popup/session';

beforeEach(() => useUi.getState().hydrateWorkspace(null));
it('retains independent drafts per page and restores the selected account/network workspace', async () => {
  const scope = JSON.stringify(['writer', 'testnet']);
  useUi.getState().hydrateWorkspace({ scope });
  useUi.getState().updateWorkspace({ commentDraft: { page: 'https://example.com/a', text: 'First source', type: 'critique' } });
  useUi.getState().updateWorkspace({ commentDraft: { page: 'https://example.com/b', text: 'Another source', type: 'extension' } });
  await vi.waitFor(async () => expect((await getSession(`popupWorkspace:${scope}`))?.commentDrafts?.['https://example.com/a']?.text).toBe('First source'));
  useUi.getState().hydrateWorkspace({ scope: 'another-account' });
  useUi.getState().updateWorkspace({ screen: '/wallet' });
  await vi.waitFor(async () => expect((await getSession('popupWorkspace'))?.scope).toBe('another-account'));
  const restored = await readWorkspace(scope);
  expect(restored.commentDrafts?.['https://example.com/b']?.type).toBe('extension');
  expect(restored.commentDrafts?.['https://example.com/a']?.text).toBe('First source');
});
it('resets navigation after five seconds while retaining the draft', async () => {
  await setSessionValue('popupWorkspace', { scope: 'writer', screen: '/comments', commentDraft: { page: 'https://example.com/', text: 'Keep me', type: null } });
  await setSessionValue('popupClosedAt', Date.now() - 6000);
  expect(await readWorkspace('writer')).toMatchObject({ screen: undefined, commentDraft: { text: 'Keep me' } });
});
