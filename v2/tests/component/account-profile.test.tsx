// @vitest-environment happy-dom
import type {AccountMeta} from '@/shared/types';
import {screen,waitFor,within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {beforeEach,expect,it,vi} from 'vitest';
import {client} from '@/ui/client';
import {baseStatus,createFakeClient} from './fake-client';
import {renderPopup} from './render';
import {useUi} from '@/popup/store';
vi.mock('@/ui/client',async()=>{const {createFakeClient}=await import('./fake-client');return {client:createFakeClient(),ClientError:Error};});
const fake=client as unknown as ReturnType<typeof createFakeClient>;
const first:AccountMeta={...baseStatus().accounts[0]!,name:'Savings'},second:AccountMeta={...first,id:'acc-2',name:'Work',publicKey:('0x'+'22'.repeat(32)) as `0x${string}`,address:'0x'+'22'.repeat(32)};
const picture='data:image/png;base64,iVBORw0KGgo=';
const view=(account:string,name:string|null)=>({supported:true,account,genesisHash:'0x'+'11'.repeat(32),revision:name?1:0,hash:name?'0x'+'33'.repeat(32):null,location:name?'https://example.org/profile.json':null,status:name?'active':'none',profile:name?{name,bio:'Public profile bio',picture}:null});
beforeEach(()=>{fake.reset();useUi.getState().hydrateWorkspace(null);window.matchMedia??=(()=>({matches:false,addEventListener(){},removeEventListener(){}})) as never;fake.push('status',baseStatus({accounts:[first,second]}));fake.push('connection',{state:'connected',networkId:'wika-testnet',networkName:'Testnet',decimals:12,symbol:'WIKA',ss58Prefix:42});fake.push('balance',{free:'1000000000000',reserved:'0',frozen:'0'});fake.on('profiles.get',payload=>{const account=(payload as {account:string}).account;return view(account,account===first.publicKey?'Public explorer':'Public writer');});fake.on('follows.get',()=>({summary:{supported:false},operation:null}));});
it('shows public identities with separate wallet labels and opens an inactive profile without switching',async()=>{
 renderPopup('/accounts');await screen.findByRole('link',{name:'View profile for Public writer'});expect(screen.getByText('Wallet label: Savings')).toBeInTheDocument();expect(screen.getByText('Wallet label: Work')).toBeInTheDocument();expect(screen.getByRole('link',{name:'View profile for Public writer'}).querySelector('img')).toHaveAttribute('src',picture);
 await userEvent.click(screen.getByRole('link',{name:'View profile for Public writer'}));await screen.findByRole('heading',{name:'Public writer'});expect(screen.queryByRole('button',{name:'Edit public profile'})).not.toBeInTheDocument();expect(screen.getByRole('button',{name:'Use this wallet'})).toBeInTheDocument();expect(fake.request.mock.calls.some(([type])=>type==='account.select')).toBe(false);expect(first.name).toBe('Savings');
});
it('keeps switching an explicit menu action and leaves wallet management in the menu',async()=>{
 fake.on('account.select',()=>null);renderPopup('/accounts');await screen.findByRole('link',{name:'View profile for Public writer'});await userEvent.click(screen.getByRole('button',{name:'Options for Work'}));const menu=await screen.findByRole('menu');expect(within(menu).getByRole('menuitem',{name:'Rename wallet label'})).toBeInTheDocument();expect(within(menu).getByRole('menuitem',{name:'Export JSON backup'})).toBeInTheDocument();await userEvent.click(within(menu).getByRole('menuitem',{name:'Use this wallet'}));await waitFor(()=>expect(fake.request).toHaveBeenCalledWith('account.select',{id:'acc-2'}));
});
it('falls back to private labels and identicons when a public profile is missing or unavailable',async()=>{
 fake.on('profiles.get',payload=>view((payload as {account:string}).account,null));renderPopup('/accounts');const row=await screen.findByRole('link',{name:'View profile for Savings'});expect(row.querySelector('img')).toBeNull();expect(screen.getByRole('link',{name:'View profile for Work'})).toBeInTheDocument();expect(screen.queryByText('Wallet label: Savings')).not.toBeInTheDocument();
});
it('active wallet opens its editable profile without selecting the account again',async()=>{
 renderPopup('/accounts');await userEvent.click(await screen.findByRole('link',{name:'View profile for Public explorer'}));await screen.findByRole('heading',{name:'Public explorer'});expect(screen.getByRole('button',{name:'Edit public profile'})).toBeInTheDocument();expect(fake.request.mock.calls.some(([type])=>type==='account.select')).toBe(false);
});

it('loads activity for the viewed inactive profile rather than the active wallet',async()=>{
 fake.on('activity.history',()=>({cached:[],page:null}));renderPopup('/accounts');await userEvent.click(await screen.findByRole('link',{name:'View profile for Public writer'}));await screen.findByRole('heading',{name:'Public writer'});await userEvent.click(screen.getByRole('button',{name:'View wallet activity'}));await waitFor(()=>expect(fake.request).toHaveBeenCalledWith('activity.history',{address:second.publicKey,filter:'all'}));expect(fake.request.mock.calls.some(([type])=>type==='account.select')).toBe(false);
});

it('opens the active profile from the header and provides wallet and settings navigation',async()=>{
 renderPopup('/home');expect(await screen.findByRole('link',{name:'Settings'})).toHaveAttribute('href','/settings');await userEvent.click(await screen.findByRole('link',{name:'Your profile'}));await screen.findByRole('heading',{name:'Public explorer'});expect(screen.queryByRole('link',{name:'Settings'})).not.toBeInTheDocument();await userEvent.click(screen.getByRole('button',{name:'Edit public profile'}));expect(screen.getByRole('textbox',{name:'Display name'})).toHaveValue('Public explorer');await userEvent.click(screen.getByRole('link',{name:'Switch wallets'}));await screen.findByRole('link',{name:'View profile for Public writer'});expect(fake.request.mock.calls.some(([type])=>type==='account.select')).toBe(false);
});

it('keeps content search off Page and offers profile lookup from profiles and accounts',async()=>{
 renderPopup('/home');await screen.findByRole('link',{name:'Your profile'});
 expect(screen.queryByRole('button',{name:'Search Discovery →'})).not.toBeInTheDocument();
 await userEvent.click(screen.getByRole('link',{name:'Your profile'}));
 await userEvent.click(await screen.findByRole('link',{name:'Find a profile →'}));
 await screen.findByRole('heading',{name:'Find a profile'});
 expect(fake.request.mock.calls.some(([type])=>type==='profiles.search')).toBe(false);
 expect(screen.getByRole('searchbox',{name:'Name or wallet address'})).toBeInTheDocument();
});
it('finds public names, distinguishes shared names and opens a profile without selecting its wallet',async()=>{
 fake.on('profiles.search',()=>({people:[{account:first.publicKey,name:'River'},{account:second.publicKey,name:'River'}],hasMore:false}));
 renderPopup('/accounts');await userEvent.click(await screen.findByRole('link',{name:'Find a profile →'}));
 await userEvent.type(await screen.findByRole('searchbox',{name:'Name or wallet address'}),'River');
 await userEvent.click(screen.getByRole('button',{name:'Search profiles'}));
 const links=await screen.findAllByRole('link',{name:/River 0x/});expect(links).toHaveLength(2);
 expect(fake.request).toHaveBeenCalledWith('profiles.search',{q:'River'});
 await userEvent.click(links[1]!);await screen.findByRole('heading',{name:'Public writer'});
 expect(fake.request.mock.calls.some(([type])=>type==='account.select')).toBe(false);
});
it('shows lookup errors and supports a fresh empty-result search',async()=>{
 fake.on('profiles.search',()=>{throw Error('Discovery serves another network. Check Settings.');});
 renderPopup('/find-profile');const input=await screen.findByRole('searchbox',{name:'Name or wallet address'});
 await userEvent.type(input,'River');await userEvent.click(screen.getByRole('button',{name:'Search profiles'}));
 await screen.findByText('Discovery serves another network. Check Settings.');
 fake.on('profiles.search',()=>({people:[],hasMore:false}));
 await userEvent.clear(input);await userEvent.type(input,'Nobody');await userEvent.click(screen.getByRole('button',{name:'Search profiles'}));
 await screen.findByText('No profiles found. Try an exact wallet address.');
 expect(screen.queryByText('Discovery serves another network. Check Settings.')).not.toBeInTheDocument();
});
