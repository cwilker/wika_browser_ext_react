import { createRoot } from 'react-dom/client';
import { createShadowRootUi } from 'wxt/utils/content-script-ui/shadow-root';
import { StumbleBar, stumbleRequest } from '@/content/StumbleBar';
import '@/content/stumble.css';
import {browser} from 'wxt/browser';

export default defineContentScript({
  matches:['http://*/*','https://*/*'],runAt:'document_start',cssInjectionMode:'ui',
  async main(ctx) {
    if(window.top!==window)return;
    let mounted: {remove:()=>void}|undefined;
    let mounting=false;
    async function mount(){
      if(mounted||mounting||ctx.isInvalid)return;
      mounting=true;
      try {
        const result=await stumbleRequest('peek').catch(()=>null);
        if(!result?.state||ctx.isInvalid)return;
        const initial=result.state;
        const ui=await createShadowRootUi(ctx,{
          name:'wika-explore',position:'overlay',anchor:'html',mode:'closed',isolateEvents:['keydown','keyup','keypress','click','pointerdown','pointerup'],
          onMount(container,_shadow,host){
            container.style.position='relative';
            host.style.setProperty('position','fixed','important');
            host.style.setProperty('z-index','2147483647','important');
            host.style.setProperty('bottom','12px','important');
            host.style.setProperty('left','50%','important');
            host.style.setProperty('transform','translateX(-50%)','important');
            host.style.setProperty('width','max-content','important');
            host.style.setProperty('max-width','calc(100vw - 16px)','important');
            const root=createRoot(container);root.render(<StumbleBar initial={initial} host={host} onStop={()=>{ui.remove();mounted=undefined;}}/>);return root;
          },
          onRemove(root){root?.unmount();},
        });
        if(ctx.isInvalid)return;
        mounted=ui;
        ui.autoMount();
      }finally{mounting=false;}
    }
    const changed: Parameters<typeof browser.runtime.onMessage.addListener>[0]=(message,sender)=>{
      if(sender.id===browser.runtime.id&&message?.kind==='wika-wallet:toolbar-preferences')void mount().catch(()=>{});
    };
    browser.runtime.onMessage.addListener(changed);
    ctx.onInvalidated(()=>{mounted?.remove();browser.runtime.onMessage.removeListener(changed);});
    await mount();
  },
});
