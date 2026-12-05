import { it, expect } from 'vitest';
import { loadBackground, createWalletWithAccount } from './helpers';
import { DAPP_REQUESTS, SECRET_REQUESTS } from '@/shared/messages';
it('follow management is native only and locked-wallet access is rejected', async () => {
  const bg = await loadBackground();
  await createWalletWithAccount(bg);
  for (const type of [
    'follows.get',
    'follows.list',
    'follows.feed',
    'follows.quote',
    'follows.send',
  ]) {
    expect(SECRET_REQUESTS.has(type as never)).toBe(true);
    expect(DAPP_REQUESTS.has(type as never)).toBe(false);
    await expect(bg.page('https://evil.test', type, {})).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  }
  await bg.call('vault.lock');
  await expect(bg.call('follows.get', {})).rejects.toMatchObject({
    code: 'LOCKED',
  });
});

it('persistent panel refreshes do not extend auto-lock; signing and preference changes remain interactive',async()=>{
 const {router}=await loadBackground();
 for(const type of ['vault.status','follows.get','follows.feed','profiles.get','bookmarks.get','activity.history','claims.activity','autoLike.status','tx.status'])expect(router.passiveWalletRequest(type,{})).toBe(true);
 expect(router.passiveWalletRequest('notifications.request',{action:'get',sync:true})).toBe(true);
 for(const [type,payload] of [['prefs.update',{}],['follows.send',{}],['notifications.request',{action:'enable'}],['notifications.request',{action:'mutate'}]])expect(router.passiveWalletRequest(type as string,payload)).toBe(false);
});
