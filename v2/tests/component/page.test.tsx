// @vitest-environment happy-dom
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { client } from '@/ui/client';
import { baseStatus, createFakeClient } from './fake-client';
import { renderPopup } from './render';
import { useUi } from '@/popup/store';
const tab = vi.hoisted(() => ({id:undefined as number|undefined,raw:'',url:'',title:'',referrer:null,loading:false}));
vi.mock('@/popup/tab', () => ({useActiveTabUrl:()=>tab}));
vi.mock('@/ui/client', async () => {const {createFakeClient}=await import('./fake-client');return {client:createFakeClient(),ClientError:Error};});
const fake=client as unknown as ReturnType<typeof createFakeClient>;
const target='https://example.org/article';
beforeEach(()=>{
  vi.stubEnv('WXT_DISCOVERY_URL','https://discovery.test');
  fake.reset();useUi.getState().hydrateWorkspace(null);useUi.getState().setLikeDraft({count:9,referrerUrl:''});
  Object.assign(tab,{id:undefined,raw:'https://discovery.test/?'+new URLSearchParams({page:target}),title:'Wika Discovery'});tab.url=tab.raw;
  window.matchMedia??=(()=>({matches:false,addEventListener(){},removeEventListener(){}})) as never;
  fake.push('status',baseStatus());fake.push('connection',{state:'connected',networkId:'wika-testnet',networkName:'Testnet',decimals:12,symbol:'WIKA',ss58Prefix:42});
  fake.push('activity',[]);fake.push('likeTerms',{price:'1000000000000',shareAuthor:90,shareReferrer:9,sharePreviousLikers:0,rounds:0,model:2});
  fake.push('urlInfo',{url:target,likes:'5',owner:null,request:null,result:null,mine:null});
  fake.push('balance',{free:'100000000000000',reserved:'0',frozen:'0'});
  fake.on('tx.estimate',()=>({cost:'1000000000000',fee:'10',total:'1000000000010',freeBalance:'100000000000000'}));
  fake.on('share.create',()=>target+'#wika-ref=signed');
});
afterEach(()=>vi.unstubAllEnvs());
it('reviews one like for the displayed article even when an older quantity draft exists',async()=>{
  renderPopup('/home');
  await userEvent.click(await screen.findByRole('button',{name:'Like · 1 WIKA'}));
  await screen.findByRole('heading',{name:'Review like'});
  await waitFor(()=>expect(fake.request).toHaveBeenCalledWith('tx.estimate',{accountId:'acc-1',params:expect.objectContaining({url:target,count:1})}));
  expect(fake.request.mock.calls.some(([type])=>type==='tx.submit')).toBe(false);
});
it('shares the same article shown by Page when the active tab is its Discovery discussion',async()=>{
  renderPopup('/home');
  await screen.findByRole('heading',{name:'example.org/article'});
  await userEvent.click(screen.getByRole('button',{name:'Share'}));
  await screen.findByRole('button',{name:'Copy link'});
  expect(fake.request).toHaveBeenCalledWith('share.create',{accountId:'acc-1',url:target});
  expect(screen.getByRole('link',{name:'Comments'})).toBeInTheDocument();
  expect(screen.getByRole('link',{name:'Page'})).toHaveAttribute('aria-current','page');
});

it('leaves an outstanding review when the selected network changes',async()=>{
  renderPopup('/like?url=https%3A%2F%2Fexample.org%2Farticle&count=1&review=true');
  await screen.findByRole('heading',{name:'Review like'});
  act(()=>fake.push('status',baseStatus({prefs:{...baseStatus().prefs,networkId:'local'}})));
  await screen.findByRole('link',{name:'Comments'});
  expect(screen.queryByRole('heading',{name:'Review like'})).not.toBeInTheDocument();
  expect(fake.request.mock.calls.some(([type])=>type==='tx.submit')).toBe(false);
});

it('restores a cached referral for a clean article URL and lets the reader forget it without submitting',async()=>{
  const token='0x'+'12'.repeat(320);
  Object.assign(tab,{id:101,raw:target,url:target,title:'Article'});
  fake.on('referral.resolve',()=>({token,source:'saved'}));
  fake.on('referral.forget',()=>undefined);
  renderPopup('/home');
  await userEvent.click(await screen.findByRole('button',{name:'Like · 1 WIKA'}));
  await screen.findByRole('heading',{name:'Review like'});
  await waitFor(()=>expect(fake.request).toHaveBeenCalledWith('tx.estimate',{accountId:'acc-1',params:expect.objectContaining({url:target,personalShareToken:token})}));
  await userEvent.click(screen.getByRole('button',{name:'Forget this page’s saved referral'}));
  await screen.findByRole('button',{name:'Saved referral forgotten'});
  expect(fake.request).toHaveBeenCalledWith('referral.forget',{token});
  await waitFor(()=>expect(fake.request).toHaveBeenCalledWith('tx.estimate',{accountId:'acc-1',params:expect.objectContaining({url:target,personalShareToken:undefined})}));
  expect(fake.request.mock.calls.some(([type])=>type==='tx.submit')).toBe(false);
});

it('shows an approved like before confirmation and restores the like button on failure',async()=>{
 renderPopup('/home');await screen.findByRole('button',{name:'Like · 1 WIKA'});
 const entry={id:'pending-like',accountId:'acc-1',address:baseStatus().accounts[0]!.address,networkId:'wika-testnet',endpoint:'wss://test',params:{kind:'like',url:target,count:1},status:'sending',createdAt:1,updatedAt:1};
 await act(async()=>{fake.push('activity',[entry]);});
 expect(await screen.findByText('✓ Liked')).toBeInTheDocument();expect(screen.getByText('Pending')).toBeInTheDocument();
 await act(async()=>{fake.push('activity',[{...entry,status:'failed',error:'Rejected by chain'}]);});
 expect(await screen.findByRole('button',{name:'Like · 1 WIKA'})).toBeEnabled();expect(screen.getByText('Failed')).toBeInTheDocument();
});
