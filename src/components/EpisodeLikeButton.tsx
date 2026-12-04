import { useEffect, useRef, useState } from "react";
import ActionBurst,{useActionBurst} from "./ActionBurst";
import { playerHaptic } from "../haptics";
import { IHeartF } from "../icons";

export default function EpisodeLikeButton({liked,labels,onLike,onCache,onCacheScrub,onCacheRelease}:{liked:boolean;labels:boolean;onLike?:()=>void;onCache?:()=>void;onCacheScrub?:(y:number,originY:number)=>void;onCacheRelease?:(y:number|null,originY:number)=>void}) {
  const press=useRef<{x:number;y:number;timer:number;haptic:number;opened:boolean}|null>(null);
  const animation=useActionBurst();
  const heldAt=useRef(-10000);
  const [charging,setCharging]=useState(false);
  const stopHold=()=>{if(press.current){window.clearTimeout(press.current.timer);window.clearTimeout(press.current.haptic);press.current=null;playerHaptic("stop");}};
  const clear=()=>{const from=press.current;stopHold();setCharging(false);if(from?.opened)onCacheRelease?.(null,from.y);};
  useEffect(()=>stopHold,[]);
  return <button type="button" data-feed-action="like" disabled={!onLike && !onCache}
    title={onCache?"点按点赞；长按缓存":undefined}
    aria-label={liked?"取消本集点赞":"点赞并保存本集"} aria-pressed={liked} style={onCacheScrub?{touchAction:"none"}:undefined}
    onPointerDown={e=>{
      if(!onCache || e.button!==0 || !e.isPrimary)return;
      clear();setCharging(true);heldAt.current=-10000;
      const haptic=window.setTimeout(()=>playerHaptic("hold"),120);
      if(onCacheScrub)e.currentTarget.setPointerCapture(e.pointerId);
      const timer=window.setTimeout(()=>{
        if(!press.current)return;
        press.current.opened=true;setCharging(false);heldAt.current=performance.now();playerHaptic("stop");playerHaptic("sharp");onCache();
      },520);
      press.current={x:e.clientX,y:e.clientY,timer,haptic,opened:false};
    }}
    onPointerMove={e=>{
      const from=press.current;if(!from)return;
      if(from.opened){onCacheScrub?.(e.clientY,from.y);return;}
      if(Math.hypot(e.clientX-from.x,e.clientY-from.y)>12)clear();
    }}
    onPointerUp={e=>{
      const from=press.current;
      if(heldAt.current>=0)heldAt.current=performance.now();
      stopHold();setCharging(false);
      if(from?.opened)onCacheRelease?.(e.clientY,from.y);
    }}
    onPointerCancel={clear} onPointerLeave={()=>{if(!press.current?.opened)clear();}} onLostPointerCapture={clear}
    onContextMenu={e=>{if(onCache)e.preventDefault();}}
    onKeyDown={e=>{if(e.shiftKey && e.key==="Enter" && onCache){e.preventDefault();onCache();}}}
    onClick={()=>{clear();if(performance.now()-heldAt.current<750){heldAt.current=-10000;return;}if(onLike){playerHaptic("sharp");if(!liked)animation.pop();onLike();}}}>
    <span className="hg-cache-hold-icon hg-action-glyph"><span className={animation.burst?"hg-action-kick":undefined} key={animation.burst}><IHeartF size={28}/></span><ActionBurst pulse={animation.burst}/>{charging&&<span className="hg-cache-hold-ring" aria-hidden="true">{[0,1,2].map(i=><i key={i}/>)}</span>}</span>
    {labels&&<small>{liked?"已点赞":"点赞"}</small>}
  </button>;
}
