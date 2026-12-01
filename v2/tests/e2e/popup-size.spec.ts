import { expect, PASSWORD, test } from './fixtures';

declare const chrome: {
  runtime: { sendMessage(message: unknown): Promise<{ ok: boolean; data: { mnemonic: string }; error?: { message: string } }> };
  extension: { getViews(options: { type: 'popup' }): Window[] };
};

test('the actual toolbar popup keeps its width while locked, approving and unlocked', async ({ context, popup }) => {
  const worker = context.serviceWorkers()[0]!;
  const rpc = (type: string, payload: unknown = {}) => popup.evaluate(async ({type,payload}) => {
    const response = await chrome.runtime.sendMessage({kind:'req',id:crypto.randomUUID(),type,payload});
    if (!response.ok) throw Error(response.error?.message);
    return response.data;
  }, {type,payload});
  await rpc('vault.create',{password:PASSWORD});
  const {mnemonic} = await rpc('account.generateMnemonic');
  await rpc('account.add',{source:'generated',name:'Sizing test',mnemonic});
  await rpc('vault.lock');
  await context.route('http://popup-size.test/', route => route.fulfill({contentType:'text/html',body:'<!doctype html><title>Popup sizing test</title>'}));
  const article = await context.newPage(); await article.goto('http://popup-size.test/');
  await article.bringToFront();
  await worker.evaluate(() => (globalThis as unknown as {chrome:{action:{openPopup():Promise<void>}}}).chrome.action.openPopup());
  const dimensions = () => popup.evaluate(() => {
    const view = chrome.extension.getViews({type:'popup'})[0];
    if (!view?.document.querySelector('input[type=password]')) return null;
    return {width:view.innerWidth,height:view.innerHeight,overflow:view.document.documentElement.scrollWidth>view.innerWidth};
  });
  // A preset 360px extension tab does not test Chrome's intrinsic toolbar sizing.
  await expect.poll(dimensions).toEqual({width:360,height:600,overflow:false});
  await popup.evaluate(() => chrome.extension.getViews({type:'popup'})[0]?.close());
  await expect.poll(() => article.evaluate(() => Boolean((window as unknown as {injectedWeb3?:{wika?:unknown}}).injectedWeb3?.wika))).toBe(true);
  await article.evaluate(() => {
    const wallet = (window as unknown as {injectedWeb3:{wika:{enable(name:string):Promise<unknown>}}}).injectedWeb3.wika;
    void wallet.enable('Popup sizing regression').catch(() => {});
  });
  await expect.poll(() => popup.evaluate(() => chrome.extension.getViews({type:'popup'})[0]?.document.body.innerText.includes('Unlock to continue') ?? false)).toBe(true);
  await expect.poll(dimensions).toEqual({width:360,height:600,overflow:false});
  await rpc('vault.unlock',{password:PASSWORD});
  await expect.poll(() => popup.evaluate(() => {
    const view=chrome.extension.getViews({type:'popup'})[0];
    return view?.document.body.innerText.includes('Connection request') ? view.innerWidth : null;
  })).toBe(360);
  // Keep the ordinary extension document usable in a shorter, narrower preview too.
  await popup.evaluate(() => chrome.extension.getViews({type:'popup'})[0]?.close());
  await popup.setViewportSize({width:320,height:480});
  await expect.poll(() => popup.evaluate(() => ({overflow:document.documentElement.scrollWidth>innerWidth,width:document.querySelector('.wallet-shell')?.getBoundingClientRect().width}))).toEqual({overflow:false,width:320});
});
