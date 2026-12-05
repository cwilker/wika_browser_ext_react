import { afterEach, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { discoveryFetch } from '@/background/discovery';
import { discoveryRequest, discoveryFetchSchema, DISCOVERY_FETCH_REQUEST } from '@/shared/discovery-transport';

afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
it('uses the existing Discovery tab when direct HTTPS is rejected, without opening a window or tab',async()=>{
  vi.stubEnv('WXT_DISCOVERY_URL','https://192.168.1.132:8444');
  vi.stubGlobal('fetch',vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
  vi.spyOn(fakeBrowser.tabs,'query').mockResolvedValue([{id:4,url:'https://192.168.1.132:8444/'}] as never);
  const send=vi.spyOn(fakeBrowser.tabs,'sendMessage').mockImplementation(async()=>({status:200,body:{enabled:true,comments:[]}}));
  const createTab=vi.spyOn(fakeBrowser.tabs,'create');
  const createWindow=vi.spyOn(fakeBrowser.windows,'create');
  const input={route:'discussion',page:'https://epoch.ai/eci?view=graph&tab=release-date'} as const;
  expect(await discoveryFetch(input)).toEqual({enabled:true,comments:[]});
  expect(send).toHaveBeenCalledWith(4,{kind:DISCOVERY_FETCH_REQUEST,input},{frameId:0});
  expect(createTab).not.toHaveBeenCalled();expect(createWindow).not.toHaveBeenCalled();
});
it('reports an actionable reconnection failure when no relay tab is available',async()=>{
  vi.stubEnv('WXT_DISCOVERY_URL','https://192.168.1.132:8444');
  vi.stubGlobal('fetch',vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
  vi.spyOn(fakeBrowser.tabs,'query').mockImplementation(async()=>[]);
  await expect(discoveryFetch({route:'config'})).rejects.toMatchObject({data:{reason:'discovery-unreachable'},message:expect.stringContaining('certificate is trusted')});
});

it('reads and stages signed comment bodies directly with no Discovery tabs or UI relay', async () => {
  vi.stubEnv('WXT_DISCOVERY_URL', 'https://192.168.1.132:8444');
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({enabled:true,comments:[]}))
    .mockResolvedValueOnce(Response.json({hash:'0xbody'},{status:201}));
  vi.stubGlobal('fetch', fetch);
  const tabs = vi.spyOn(fakeBrowser.tabs,'query');
  const relay = vi.spyOn(fakeBrowser.tabs,'sendMessage');
  expect(await discoveryFetch({route:'discussion',page:'https://example.com/article'})).toEqual({enabled:true,comments:[]});
  expect(await discoveryFetch({route:'upload',body:'A comment',address:'wallet',expiresAt:123,signature:'0x12'})).toEqual({hash:'0xbody'});
  expect(fetch.mock.calls[1]![1]).toMatchObject({method:'POST',body:'A comment',credentials:'omit',redirect:'error',headers:{'X-Wika-Native-Upload':'1','X-Wika-Signature':'0x12'}});
  expect(tabs).not.toHaveBeenCalled(); expect(relay).not.toHaveBeenCalled();
});

it('preserves Hot and Top periods through Explore continuation and ranked discussion cursors through relay', () => {
  const feed=discoveryFetchSchema.parse({route:'feed',sort:'hot',period:'month',topic:null,content:'all',cursor:'abc'});
  expect(discoveryRequest(feed).path).toContain('sort=hot&period=month');
  const discussion=discoveryFetchSchema.parse({route:'discussion',page:'https://example.org/',sort:'discussed',period:'week',after:'eyJzY29yZSI6IjEifQ'});
  const params=new URL('https://discovery.test'+discoveryRequest(discussion).path).searchParams;
  expect(Object.fromEntries(params)).toEqual({url:'https://example.org/',sort:'discussed',period:'week',after:'eyJzY29yZSI6IjEifQ'});
  expect(discoveryFetchSchema.safeParse({...feed,period:'century'}).success).toBe(false);
});

it('limits profile search relay to the public people endpoint with literal bounded input',()=>{
 const input=discoveryFetchSchema.parse({route:'people',q:'A & B'});
 const {path,init}=discoveryRequest(input),url=new URL(path,'https://discover.test');
 expect(url.pathname).toBe('/api/search');expect(url.searchParams.get('kind')).toBe('people');expect(url.searchParams.get('q')).toBe('A & B');expect(init.credentials).toBe('omit');
 expect(discoveryFetchSchema.safeParse({route:'people',q:'x'.repeat(121)}).success).toBe(false);
 expect(discoveryFetchSchema.safeParse({route:'people',q:''}).success).toBe(false);
});
