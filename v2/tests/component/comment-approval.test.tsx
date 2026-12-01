// @vitest-environment happy-dom
import {screen} from '@testing-library/react';
import {expect,it,vi} from 'vitest';
import {client} from '@/ui/client';
import {ApprovalApp} from '@/approval/Approval';
import {baseStatus,createFakeClient} from './fake-client';
import {renderScreen} from './render';
vi.mock('@/ui/client',async()=>{const {createFakeClient}=await import('./fake-client');return {client:createFakeClient(),ClientError:Error};});
it('shows exact comment and all costs together with one approval button',async()=>{
 const fake=client as unknown as ReturnType<typeof createFakeClient>;
 fake.reset();window.matchMedia??=(()=>({matches:false,addEventListener(){},removeEventListener(){}})) as never;
 fake.push('status',baseStatus());
 fake.push('connection',{state:'connected',networkId:'local',networkName:'Local',decimals:12,symbol:'WIKA',ss58Prefix:42});
 const address=baseStatus().accounts[0]!.address;
 fake.push('approvals',[{id:'comment-one-review',kind:'signPayload',origin:'https://discovery.test',address,accountName:'Main',networkId:'local',networkName:'Local',fee:'100000000000',genesisMatches:true,
  raw:{method:'0x00',genesisHash:'0x'+'ab'.repeat(32),specVersion:'410',nonce:'0',tip:'0'},call:{section:'comments',method:'publish',args:{}},
  comment:{action:'publish',page:'https://example.org/article',parent:'1',bodyHash:'0x'+'cd'.repeat(32),charge:'1000000000000',recipient:address},
  nativeComment:{action:'publish',accountId:'acc-1',page:'https://example.org/article',parent:'1',text:'Exactly the words I approved',type:'critique'},createdAt:Date.now()}]);
 renderScreen(<ApprovalApp toolbarId="comment-one-review"/>);
 await screen.findByRole('heading',{name:'Publish reply'});
 expect(screen.getByText('Exactly the words I approved')).toBeInTheDocument();
 expect(screen.getByText('Type: Critique')).toBeInTheDocument();
 expect(screen.getByText('Estimated total')).toBeInTheDocument();expect(screen.getByText('1.1 WIKA')).toBeInTheDocument();
 expect(screen.getByRole('button',{name:'Approve and publish'})).toBeInTheDocument();
 expect(screen.queryByRole('button',{name:'Authorize upload'})).not.toBeInTheDocument();
});
