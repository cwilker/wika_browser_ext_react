import { expect, it } from 'vitest';
import { requireHostContext } from '@/shared/host-context';
it('uses exact browser page identity, rejecting same-origin other paths and frames',()=>{
  const source='https://host.example/give',top={frameId:0,tabId:1};
  expect(()=>requireHostContext(source,top,source+'#target='+encodeURIComponent('https://article.example/'+'a'.repeat(220)))).not.toThrow();
  for(const page of ['https://host.example/','https://host.example/other','https://evil.example/give',source+'?unregistered=1','data:text/plain,host'])
    expect(()=>requireHostContext(source,top,page)).toThrow();
  for(const context of [{frameId:1,tabId:1},{tabId:1},{frameId:0}])expect(()=>requireHostContext(source,context,source)).toThrow();
  expect(()=>requireHostContext(source,top,source)).not.toThrow();
  // Rechecking at approval observes SPA navigation rather than its earlier request URL.
  expect(()=>requireHostContext(source,top,'https://host.example/account')).toThrow();
});
