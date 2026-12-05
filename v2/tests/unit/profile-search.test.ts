import {beforeEach,expect,it,vi} from 'vitest';
const mocks=vi.hoisted(()=>({fetch:vi.fn(),genesis:'0x'+'11'.repeat(32)}));
vi.mock('@/background/discovery',()=>({discoveryOrigin:()=> 'https://discover.test',discoveryFetch:mocks.fetch}));
vi.mock('@/background/storage',()=>({getSession:async()=> 'unlocked',getPrefs:async()=>({selectedAccount:'qa'})}));
vi.mock('@/background/accounts',()=>({getAccount:async()=>({id:'qa'})}));
vi.mock('@/background/chain',()=>({chain:{ready:async()=>({genesisHash:{toHex:()=>mocks.genesis}})}}));
vi.mock('@/background/keyring',()=>({getPair:vi.fn(()=>{throw Error('Search must never sign');})}));
vi.mock('@/background/generic-activity',()=>({genericIntent:vi.fn(),observeGeneric:vi.fn()}));
vi.mock('@/background/tx',()=>({patch:vi.fn()}));
import {profilesSearch} from '@/background/profiles';
beforeEach(()=>mocks.fetch.mockReset());
const config=(genesisHash=mocks.genesis)=>({genesisHash,endpoint:'wss://rpc.test',enabled:true});
it('checks the selected chain before public profile lookup',async()=>{
 mocks.fetch.mockResolvedValueOnce(config('0x'+'22'.repeat(32)));
 await expect(profilesSearch('River')).rejects.toThrow('another network');
 expect(mocks.fetch).toHaveBeenCalledTimes(1);
});
it('validates bounded public search responses and sends no signing request',async()=>{
 const data={people:[{account:mocks.genesis,name:'River'}],hasMore:false};
 mocks.fetch.mockResolvedValueOnce(config()).mockResolvedValueOnce(data);
 await expect(profilesSearch('  River  ')).resolves.toEqual(data);
 expect(mocks.fetch).toHaveBeenLastCalledWith({route:'people',q:'River'});
 mocks.fetch.mockResolvedValueOnce(config()).mockResolvedValueOnce({people:[{account:'invalid',name:'River'}],hasMore:false});
 await expect(profilesSearch('River')).rejects.toThrow();
});
