import { useEffect, useRef, useState } from 'react';
import {shouldCommitVerticalSwipe,verticalSwipeOffset,waitingSwipeNotice} from './verticalSwipePolicy';

type Preview = {title:string;poster?:string};
/** One pointer gesture settles the same card it previewed, even if the queue is reranked. */
export function useVerticalSwipe(enabled: boolean, previous?: () => void, next?: () => void, waitingNext = false, notifyWaiting?:()=>void, previousPreview?:Preview,nextPreview?:Preview, holdUnresolvedNext=false,holdUnresolvedPrevious=false) {
  const [motion, setMotion] = useState({ offset: 0, height: 1, settling: false, staged:false });
  const timer = useRef<number | undefined>(undefined), locked = useRef(false);
  const animationFrame=useRef<number|undefined>(undefined);
  const announced=useRef(false);
  const finishSettle=useRef<(()=>void)|undefined>(undefined);
  const refreshManualAction=useRef(false);
  const latest = useRef({ enabled,previous,next,waitingNext,notifyWaiting,previousPreview,nextPreview,holdUnresolvedNext,holdUnresolvedPrevious });
  latest.current={enabled,previous,next,waitingNext,notifyWaiting,previousPreview,nextPreview,holdUnresolvedNext,holdUnresolvedPrevious};
  const snapshot=useRef<typeof latest.current|null>(null);
  const cancel = () => { refreshManualAction.current=false;finishSettle.current=undefined; snapshot.current=null; announced.current=false; clearTimeout(timer.current);if(animationFrame.current!==undefined)cancelAnimationFrame(animationFrame.current);animationFrame.current=undefined; locked.current = false; setMotion(m => ({ ...m, offset: 0, settling: false, staged:false })); };
  useEffect(() => { if (!enabled) cancel(); }, [enabled]);
  useEffect(() => () => {clearTimeout(timer.current);if(animationFrame.current!==undefined)cancelAnimationFrame(animationFrame.current);}, []);
  const move = (distance: number, height: number) => {
    if (!latest.current.enabled || locked.current) return;
    const {next,previous,waitingNext,notifyWaiting,holdUnresolvedNext,holdUnresolvedPrevious}=snapshot.current??(snapshot.current=latest.current);
    const waiting=distance<0&&waitingNext;
    if(waiting&&waitingSwipeNotice(distance)&&!announced.current){announced.current=true;notifyWaiting?.();}
    const available=distance<0 ? next : previous;
    setMotion({offset:verticalSwipeOffset(distance,height,!!available,waiting||(distance<0?holdUnresolvedNext:holdUnresolvedPrevious)),height,settling:false,staged:false});
  };
  const finish = (distance: number, elapsed: number, height: number) => {
    if (!latest.current.enabled || locked.current) { cancel(); return; }
    const {next,previous,waitingNext,notifyWaiting,holdUnresolvedNext,holdUnresolvedPrevious}=snapshot.current??(snapshot.current=latest.current);
    const waiting=distance<0&&waitingNext;
    if(waiting&&waitingSwipeNotice(distance)&&!announced.current)notifyWaiting?.();
    announced.current=false;
    const action=distance<0 ? next : previous;
    const commit=shouldCommitVerticalSwipe(distance,elapsed,height,!!action,waiting);
    const refresh=refreshManualAction.current;refreshManualAction.current=false;
    const commitAction=refresh?()=>{(distance<0?latest.current.next:latest.current.previous)?.();}:action;
    settle(distance<0?-1:1,height,commit?commitAction:undefined,distance<0?holdUnresolvedNext:holdUnresolvedPrevious);
  };
  const settle = (direction: -1 | 1, height:number, action?:()=>void,stay=false) => {
    locked.current = true;
    setMotion({ offset:action && !stay ? direction*height : 0, height, settling: true, staged:false });
    const done=()=>{
      clearTimeout(timer.current);finishSettle.current=undefined;
      snapshot.current=null;locked.current=false;setMotion({offset:0,height,settling:false,staged:false});
      if(latest.current.enabled)action?.();
    };
    finishSettle.current=done;
    timer.current=window.setTimeout(done,220);
  };
  const advance = (action:()=>void,height:number) => {
    if (locked.current || matchMedia("(prefers-reduced-motion: reduce)").matches) return false;
    locked.current=true;snapshot.current=latest.current;
    finishSettle.current=()=>{cancel();if(latest.current.enabled)action();};
    setMotion({offset:0,height,settling:false,staged:true});
    animationFrame.current=requestAnimationFrame(()=>{
      animationFrame.current=requestAnimationFrame(()=>{
        animationFrame.current=undefined;
        if(latest.current.enabled)settle(-1,height,action);
        else cancel();
      });
    });
    return true;
  };

  const interruptSettle=()=>{if(finishSettle.current){finishSettle.current();refreshManualAction.current=true;}};
  const preview=snapshot.current??latest.current;
  return { ...motion, previews:[preview.previousPreview,preview.nextPreview], waitingNext:preview.waitingNext, move, finish, advance, cancel, locked, interruptSettle };
}
