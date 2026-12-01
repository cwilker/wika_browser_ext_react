import { useLayoutEffect, useRef, type PointerEvent, type KeyboardEvent } from 'react';
import type { StumbleOffset } from '@/shared/stumble';

/** Fractions of available space keep the bar visible across pages and screen sizes. */
export function useExploreDrag(host:HTMLElement,initial:StumbleOffset|undefined,save:(offset:StumbleOffset)=>void) {
  const offset=useRef(initial);
  const gesture=useRef<{id:number;x:number;y:number;left:number;top:number}|null>(null);
  function bounds(){const box=host.getBoundingClientRect();return {x:Math.max(0,innerWidth-box.width-16),y:Math.max(0,innerHeight-box.height-16)};}
  function place(next:StumbleOffset) {
    offset.current=next;
    const available=bounds();
    host.style.setProperty('--wika-explore-left',`${8+next.x*available.x}px`,'important');
    host.style.setProperty('--wika-explore-top',`${8+next.y*available.y}px`,'important');
    host.style.setProperty('--wika-explore-bottom','auto','important');
    host.style.setProperty('--wika-explore-transform','none','important');
  }
  function move(left:number,top:number) {
    const available=bounds();
    place({x:available.x?Math.max(0,Math.min(1,(left-8)/available.x)):0,y:available.y?Math.max(0,Math.min(1,(top-8)/available.y)):0});
  }
  useLayoutEffect(()=>{
    const fit=()=>{if(offset.current)place(offset.current);};
    fit();
    const observer=new ResizeObserver(fit);observer.observe(host);
    window.addEventListener('resize',fit);
    return()=>{observer.disconnect();window.removeEventListener('resize',fit);};
    // The host and session's initial position are fixed for this document.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[]);
  function finish(event:PointerEvent<HTMLButtonElement>) {
    if(gesture.current?.id!==event.pointerId)return;
    gesture.current=null;
    if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);
    if(offset.current)save(offset.current);
  }
  return {
    onPointerDown(event:PointerEvent<HTMLButtonElement>) {
      if(!event.nativeEvent.isTrusted||event.button!==0)return;
      event.preventDefault();event.currentTarget.focus();
      const box=host.getBoundingClientRect();
      gesture.current={id:event.pointerId,x:event.clientX,y:event.clientY,left:box.left,top:box.top};
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    onPointerMove(event:PointerEvent<HTMLButtonElement>) {
      const start=gesture.current;
      if(!event.nativeEvent.isTrusted||!start||start.id!==event.pointerId)return;
      move(start.left+event.clientX-start.x,start.top+event.clientY-start.y);
    },
    onPointerUp:finish,onPointerCancel:finish,onLostPointerCapture:finish,
    onKeyDown(event:KeyboardEvent<HTMLButtonElement>) {
      if(!event.nativeEvent.isTrusted)return;
      const directions:Record<string,[number,number]>={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
      if(event.key==='Home'){event.preventDefault();place({x:.5,y:1});}
      else {
        const direction=directions[event.key];if(!direction)return;
        event.preventDefault();const box=host.getBoundingClientRect(),step=event.shiftKey?40:10;
        move(box.left+direction[0]*step,box.top+direction[1]*step);
      }
      if(offset.current)save(offset.current);
    },
  };
}
