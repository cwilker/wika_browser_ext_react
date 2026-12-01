import { expect,it } from 'vitest';
import { commentDepths, discussionPageForTab, nativeCommentSchema, type DiscussionComment } from '@/shared/discussion';
import { resumableScreen } from '@/popup/session';
it('caps indentation at two steps without dropping descendants or requiring loaded ancestors',()=>{
  const comments=Array.from({length:6},(_,i)=>({id:String(i+1),parentId:i?String(i):null})) as DiscussionComment[];
  expect([...commentDepths(comments).values()]).toEqual([0,1,2,2,2,2]);
  expect(commentDepths([{id:'100',parentId:'99'} as DiscussionComment]).get('100')).toBe(1);
});
it('uses the current article when the active tab is its Discovery discussion',()=>{
  const origin='https://discovery.test';const page='https://example.com/a?x=1&y=2';
  expect(discussionPageForTab(origin+'/?'+new URLSearchParams({page})+'#discussion',origin)).toBe(page);
  expect(discussionPageForTab(page+'#section',origin)).toBe(page);
  expect(discussionPageForTab('chrome://extensions',origin)).toBeNull();
  expect(resumableScreen('/comments')).toBe('/comments');
});
it('rejects unsafe IDs, unknown types, and malformed native actions',()=>{
  const base={action:'publish',page:'https://example.com/',accountId:'a',parent:null,text:'hello',type:null};
  expect(nativeCommentSchema.safeParse(base).success).toBe(true);
  expect(nativeCommentSchema.safeParse({...base,parent:'18446744073709551616'}).success).toBe(false);
  expect(nativeCommentSchema.safeParse({...base,type:'verified'}).success).toBe(false);
});
it('accepts an explicit discussion subject only from configured Discovery and keeps route identity authoritative',()=>{
  const origin='https://discovery.test';
  const page='https://example.com/article?view=full&sort=new';
  expect(discussionPageForTab(origin+'/discussion/42',origin,page)).toBe(page);
  expect(discussionPageForTab('https://other.test/',origin,page)).toBe('https://other.test/');
  expect(discussionPageForTab(origin+'/discussion/42',origin,'javascript:alert(1)')).toBeNull();
  expect(discussionPageForTab(origin+'/?'+new URLSearchParams({page}),origin,'https://wrong.test/')).toBe(page);
});
