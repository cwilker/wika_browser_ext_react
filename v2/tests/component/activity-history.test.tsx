// @vitest-environment happy-dom
import {render,screen} from '@testing-library/react';
import {it,expect,vi} from 'vitest';
import {History} from '@/popup/screens/activity-history';
vi.mock('@/ui/client',()=>({client:{request:async()=>({cached:[],page:{version:1,genesis:'network',account:'wallet',snapshot:{block:10,hash:'hash'},coverage:{from:10,through:10,complete:false},nextCursor:null,groups:[{id:'hook',version:1,genesis:'network',account:'wallet',block:10,blockHash:'hash',extrinsicIndex:null,timestamp:1796400000000,decimals:12,symbol:'WIKA',status:'finalized',result:'success',effects:[{id:'event',eventIndex:0,section:'balances',method:'BalanceSet',label:'Balance adjustment',category:'other',balance:'informational',direction:'none',details:{}}]}]}})}}));
it('a recovered unsigned hook must never hide an unresolved local intent without a signed hash',async()=>{
 render(<History scope="wallet:network" local={[{id:'intent',time:1796400001000,category:'permissions',pending:true,node:<p>Signing page claim</p>}]}/>);
 await screen.findByText('Balance adjustment');expect(screen.getByText('Signing page claim')).toBeVisible();expect(screen.getByText('Unresolved transactions')).toBeVisible();
});
