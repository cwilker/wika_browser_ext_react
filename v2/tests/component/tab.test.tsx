// @vitest-environment happy-dom
import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { useActiveTabUrl } from '@/popup/tab';
import { DISCUSSION_PAGE_REQUEST } from '@/shared/bridge';

afterEach(()=>vi.unstubAllEnvs());
it('resolves Discovery article metadata while preserving the document URL',async()=>{
  vi.stubEnv('WXT_DISCOVERY_URL','https://discovery.test');
  const raw='https://discovery.test/discussion/42';
  const page='https://example.org/article?x=1&y=2';
  vi.spyOn(fakeBrowser.tabs,'query').mockResolvedValue([{id:42,url:raw}] as never);
  vi.spyOn(fakeBrowser.tabs,'sendMessage').mockImplementation(async (_id,message)=> (message as {kind?:string}).kind===DISCUSSION_PAGE_REQUEST ? {url:raw,page} : null);
  const {result}=renderHook(useActiveTabUrl);
  await waitFor(()=>expect(result.current.loading).toBe(false));
  expect(result.current).toMatchObject({raw,url:raw,discussionPage:page});
});
it('rejects stale metadata and falls back to the article encoded in the current route',async()=>{
  vi.stubEnv('WXT_DISCOVERY_URL','https://discovery.test');
  const page='https://example.org/correct';
  const raw='https://discovery.test/?'+new URLSearchParams({page});
  vi.spyOn(fakeBrowser.tabs,'query').mockResolvedValue([{id:42,url:raw}] as never);
  vi.spyOn(fakeBrowser.tabs,'sendMessage').mockImplementation(async ()=>({url:'https://discovery.test/old',page:'https://wrong.test/'}));
  const {result}=renderHook(useActiveTabUrl);
  await waitFor(()=>expect(result.current.loading).toBe(false));
  expect(result.current.discussionPage).toBe(page);
});

it('persistent wallet follows navigation in its own window and ignores another window',async()=>{
 vi.spyOn(fakeBrowser.windows,'getCurrent').mockResolvedValue({id:7} as never);
 const query=vi.spyOn(fakeBrowser.tabs,'query').mockResolvedValue([{id:42,url:'https://example.org/first'}] as never);
 vi.spyOn(fakeBrowser.tabs,'sendMessage').mockResolvedValue(undefined);
 const activated=vi.spyOn(fakeBrowser.tabs.onActivated,'addListener'),updated=vi.spyOn(fakeBrowser.tabs.onUpdated,'addListener');
 const {result,unmount}=renderHook(useActiveTabUrl);await waitFor(()=>expect(result.current.url).toBe('https://example.org/first'));
 expect(query).toHaveBeenLastCalledWith({active:true,windowId:7});
 const calls=query.mock.calls.length;activated.mock.calls[0]![0]!({windowId:8,tabId:99});expect(query.mock.calls.length).toBe(calls);
 query.mockResolvedValue([{id:43,url:'https://example.org/second'}] as never);activated.mock.calls[0]![0]!({windowId:7,tabId:43});await waitFor(()=>expect(result.current.url).toBe('https://example.org/second'));
 query.mockResolvedValue([{id:43,url:'https://example.org/third'}] as never);updated.mock.calls[0]![0]!(43,{url:'https://example.org/third'},{id:43,active:true,windowId:7} as never);await waitFor(()=>expect(result.current.url).toBe('https://example.org/third'));
 unmount();expect(fakeBrowser.tabs.onActivated.hasListener(activated.mock.calls[0]![0]!)).toBe(false);
});
