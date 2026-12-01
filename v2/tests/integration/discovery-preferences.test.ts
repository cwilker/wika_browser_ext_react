import {beforeEach,afterEach,expect,it,vi} from 'vitest';
import {fakeBrowser} from 'wxt/testing/fake-browser';
import {loadBackground} from './helpers';
import {DEFAULT_PREFERENCES} from '@/shared/feed-preferences';
const origin='https://discovery.test';
beforeEach(()=>{vi.stubEnv('WXT_DISCOVERY_URL',origin);});
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllEnvs();});

it('syncs only top-level configured Discovery and keeps the newest saved choices',async()=>{
 const bg=await loadBackground();
 const {mergeDiscoveryPreferences}=await import('@/background/discovery-preferences');
 const tab=await fakeBrowser.tabs.create({url:origin+'/',active:true});
 const sender={id:fakeBrowser.runtime.id,tab,frameId:0,url:tab.url};
 const old={...DEFAULT_PREFERENCES,topics:[2],updatedAt:10};
 const recent={...DEFAULT_PREFERENCES,topics:[6],updatedAt:20};
 await mergeDiscoveryPreferences(recent,sender);
 expect(await mergeDiscoveryPreferences(old,sender)).toMatchObject(recent);
 expect(await mergeDiscoveryPreferences({...recent,topics:[1],updatedAt:30},sender)).toMatchObject({topics:[1]});
 await expect(mergeDiscoveryPreferences(old,{...sender,frameId:1})).rejects.toMatchObject({code:'FORBIDDEN'});
 await expect(mergeDiscoveryPreferences(old,{...sender,url:'https://evil.test/'})).rejects.toMatchObject({code:'FORBIDDEN'});
 expect((await bg.storage.getLocal('discoveryContentPreferences'))![origin]).toMatchObject({topics:[1],updatedAt:30});
});

it('persists Explore choices when the Discovery tab is closed, for its next visit',async()=>{
 const bg=await loadBackground();
 const {persistDiscoveryPreferences,mergeDiscoveryPreferences}=await import('@/background/discovery-preferences');
 const saved={...DEFAULT_PREFERENCES,topics:[2,6],includeUncategorized:false,updatedAt:Date.now()};
 expect(await persistDiscoveryPreferences(saved)).toEqual({synced:false,open:false});
 expect((await bg.storage.getLocal('discoveryContentPreferences'))![origin]).toMatchObject(saved);
 const tab=await fakeBrowser.tabs.create({url:origin+'/',active:true});
 expect(await mergeDiscoveryPreferences(DEFAULT_PREFERENCES,{id:fakeBrowser.runtime.id,tab,frameId:0,url:tab.url})).toMatchObject(saved);
});
