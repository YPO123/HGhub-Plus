import {useLayoutEffect,useRef,type RefObject} from "react";
import {IClose,IDownload,IGrid} from "../icons";
import type {CacheChoice,CacheHitRow} from "./cacheScrub";

export interface CachePrompt {current:()=>void;all?:()=>void;close:()=>void}

function offsetWithin(row:HTMLElement,menu:HTMLElement){
  let top=0;
  for(let element:HTMLElement|null=row;element&&element!==menu;element=element.offsetParent as HTMLElement|null)top+=element.offsetTop;
  return top;
}

export function cacheMenuRows(menu:HTMLElement|null):CacheHitRow[]{
  if(!menu)return [];
  const y=menu.getBoundingClientRect().top;
  return Array.from(menu.querySelectorAll<HTMLElement>("[data-cache-option]"),row=>{
    const top=y+offsetWithin(row,menu);
    return {choice:row.dataset.cacheOption as CacheChoice,top,bottom:top+row.offsetHeight};
  });
}

export default function CacheQuickMenu({prompt,choice,menuRef,pauseAnchor}:{
  prompt:CachePrompt;choice?:CacheChoice;menuRef:RefObject<HTMLDivElement|null>;pauseAnchor?:RefObject<HTMLButtonElement|null>;
}){
  const motion=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    const menu=menuRef.current,surface=motion.current,rail=menu?.parentElement;
    const heart=rail?.querySelector<HTMLElement>(':scope > [data-feed-action="like"]');
    const first=menu?.querySelector<HTMLElement>('[data-cache-option="current"]');
    if(!menu||!surface||!rail||!heart||!first)return;
    const viewport=window.visualViewport,player=rail.closest(".hg-player-ui");
    const place=()=>{
      const heartBox=heart.getBoundingClientRect(), railBox=rail.getBoundingClientRect();
      const height=viewport?.height??window.innerHeight, offset=viewport?.offsetTop??0;
      const screenTop=Math.max(offset+16,player?.getBoundingClientRect().top??0);
      const pauseBox=pauseAnchor?.current?.getBoundingClientRect();
      const bottom=offset+height-16;
      const available=bottom-screenTop;
      menu.toggleAttribute("data-compact",!!pauseBox && available<(prompt.all?184:137));
      menu.style.setProperty("--cache-row-height",`${Math.max(28,Math.min(47,Math.floor((available-4)/(prompt.all?3:2))))}px`);
      const maxTop=Math.max(screenTop,bottom-menu.offsetHeight);
      const center=heartBox.top+heartBox.height/2;
      // Put the resting thumb on the divider just below “本集”.
      const neutral=offsetWithin(first,menu)+first.offsetHeight+2;
      const pauseCenter=pauseBox ? pauseBox.top+pauseBox.height/2 : undefined;
      const wantedTop=pauseCenter===undefined?center-neutral:pauseCenter-menu.offsetHeight/2;
      const top=Math.min(maxTop,Math.max(screenTop,wantedTop));
      const viewportLeft=(viewport?.offsetLeft??0)+12;
      const viewportRight=viewportLeft+(viewport?.width??window.innerWidth)-24;
      const left=pauseBox?Math.min(viewportRight-menu.offsetWidth,Math.max(viewportLeft,pauseBox.left+pauseBox.width/2-menu.offsetWidth/2)):undefined;
      menu.style.right=left===undefined?"calc(100% + 10px)":`${railBox.right-left-menu.offsetWidth}px`;
      menu.style.top=`${top-railBox.top}px`;
      menu.style.setProperty("--cache-heart-y",`${center-top}px`);
      menu.style.setProperty("--cache-heart-x",`${railBox.left+railBox.width/2-menu.getBoundingClientRect().left}px`);
    };
    place();
    const resize=new ResizeObserver(place);resize.observe(heart);resize.observe(surface);if(player)resize.observe(player);if(pauseAnchor?.current)resize.observe(pauseAnchor.current);
    window.addEventListener("resize",place);viewport?.addEventListener("resize",place);
    return()=>{resize.disconnect();window.removeEventListener("resize",place);viewport?.removeEventListener("resize",place);};
  },[menuRef,pauseAnchor,!!prompt.all]);
  const row=(key:CacheChoice,label:string,Icon:typeof IDownload,action:()=>void)=>(
    <div className="hg-cache-hit-row" data-cache-option={key} data-selected={choice===key||undefined}>
      <button type="button" onClick={action}><span>{label}</span><Icon size={18}/></button>
    </div>
  );
  return <div ref={menuRef} className="hg-cache-scope" style={{position:"absolute",right:"calc(100% + 10px)",top:0,width:"clamp(160px,54vw,220px)"}} role="group" aria-label="缓存视频" onClick={event=>event.stopPropagation()}>
    <div ref={motion} className="hg-cache-card-motion">
      <div className="hg-cache-primary">
        <header>缓存视频</header>
        {row("current","缓存本集",IDownload,prompt.current)}
        {prompt.all&&row("all","缓存全集",IGrid,prompt.all)}
      </div>
      <div className="hg-cache-secondary">{row("close","取消",IClose,prompt.close)}</div>
    </div>
  </div>;
}
