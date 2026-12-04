import CollectionPoster from "./CollectionPoster";
import { playerHaptic } from "../haptics";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { IBack, IChevronDown, IDownload, IPlayF, IStar, IStarF, IThumbDown } from "../icons";
import { detailDismissGesture } from "../components/detailDismissGesture";
import { registerBackHandler } from "../back";
import { homeTagLabel, homeWorkFeedback, setHomeFeedback } from "./homeFeedback";
import type { MediaDetail, MediaItem } from "./protocol";
import type { CachedMedia } from "./mediaCache";

/** The same decision surface is used by discovery, search and the library. */
export default function MediaDetailSheet({ item, poster, download, heroNote, source, pluginId, feedbackTags, favorite, onFavorite, cachePanel, onClose, onPlay, playLabel, busy, error, onRetry, children, modal, swipeMotion, dismissByRightSwipe = false, dismissByDownSwipe = false }: {
  item: MediaDetail | MediaItem | null; poster?: string; download?:CachedMedia; heroNote?:string; source: string; pluginId:string; feedbackTags:readonly string[]; favorite: boolean;
  onFavorite: () => void; cachePanel?:ReactNode; onClose: () => void; onPlay: () => void; playLabel: string;
  busy: boolean; error: string; onRetry: () => void; children: ReactNode;
  modal: boolean; dismissByRightSwipe?: boolean; dismissByDownSwipe?: boolean; swipeMotion: "drag" | "settle" | "open" | null;
}) {
  const ref = useRef<HTMLDialogElement>(null), close = useRef(onClose);
  close.current = onClose;
  const [cacheOpen,setCacheOpen]=useState(false);
  const [expanded, setExpanded] = useState(false);
  const [feedbackOpen,setFeedbackOpen]=useState(false), [feedbackNotice,setFeedbackNotice]=useState("");
  const feedbackAnchor=useRef<HTMLDivElement>(null),feedbackButton=useRef<HTMLButtonElement>(null);
  const panelId=useId();
  const feedback=item ? homeWorkFeedback(pluginId,item.id) : {source:false,type:false};
  const hideFeedback=(focus=false)=>{setFeedbackOpen(false);if(focus)feedbackButton.current?.focus();};
  useEffect(()=>{
    if(!feedbackOpen) return;
    const outside=(e:PointerEvent)=>{if(e.target instanceof Node && !feedbackAnchor.current?.contains(e.target))hideFeedback();};
    document.addEventListener("pointerdown",outside);
    return ()=>document.removeEventListener("pointerdown",outside);
  },[feedbackOpen]);
  useEffect(()=>{setFeedbackOpen(false);setFeedbackNotice("");setCacheOpen(false);},[modal,pluginId,item?.id]);
  useEffect(()=>{
    if(!feedbackNotice) return;
    const timer=window.setTimeout(()=>setFeedbackNotice(""),2700);
    return ()=>clearTimeout(timer);
  },[feedbackNotice]);
  const giveFeedback=(scope:"source"|"type")=>{
    if(!item) return;
    const add=!feedback[scope];
    const ok=setHomeFeedback(pluginId,item.id,scope,feedbackTags,add);
    setFeedbackNotice(ok ? add ? scope==="source" ? "会少推荐这个来源" : "会少推荐这个类型" : "已撤销" : "暂时无法保存反馈");
    hideFeedback(true);
  };
  const scrollRef = useRef<HTMLDivElement>(null);
  const closeSwipe = useRef<{ x:number;y:number;at:number;id:number;fromTop:boolean } | null>(null);
  const pull=useRef<"right"|"down"|null>(null);
  const [closing,setClosing]=useState<"right"|"down"|null>(null);
  const closeTimer=useRef<number | undefined>(undefined);
  const closingNow=useRef(false);
  const finishClosing=()=>{
    if(!closingNow.current) return;
    closingNow.current=false;
    window.clearTimeout(closeTimer.current);
    setClosing(null);
    pull.current=null;
    ref.current?.style.removeProperty("--hg-pull-y");ref.current?.style.removeProperty("--hg-pull-x");
    close.current();
  };
  const requestClose = (direction: "right"|"down" = swipeMotion==="open"?"right":"down") => {
    if(!modal || closingNow.current) return;
    if(matchMedia("(prefers-reduced-motion: reduce)").matches){close.current();return;}
    closingNow.current=true;
    if(ref.current) delete ref.current.dataset.pull;
    setClosing(direction);
    closeTimer.current=window.setTimeout(finishClosing,230);
  };
  const requestCloseRef=useRef(requestClose); requestCloseRef.current=requestClose;
  useEffect(() => {
    if (!modal) return;
    const dialog = ref.current!;
    // Focus the heading when the dialog opens, not a button that draws a focus ring.
    dialog.querySelector("h2")!.setAttribute("autofocus", "");
    dialog.showModal();
    const unregister = registerBackHandler(() => { if(feedbackAnchor.current?.querySelector(".hg-feedback-popover"))hideFeedback(true);else requestCloseRef.current(); return true; },11);
    return () => {
      unregister(); dialog.close();
      window.clearTimeout(closeTimer.current);
      closeSwipe.current=null; closingNow.current=false;
    };
  }, [modal]);
  const startSwipe=(x:number,y:number,id:number,target:EventTarget|null)=>{
    if(!modal || closingNow.current || !(dismissByRightSwipe || dismissByDownSwipe) ||
       (target instanceof Element && target.closest("button,a,input,select,textarea,summary,.hg-related-rail"))) return;
    closeSwipe.current={x,y,id,at:performance.now(),fromTop:(scrollRef.current?.scrollTop ?? 0)<=1};
  };
  const moveSwipe=(x:number,y:number,id:number,event?:TouchEvent)=>{
    const from=closeSwipe.current, dialog=ref.current;
    if(!from||from.id!==id||!dialog)return;
    const dy=y-from.y,dx=x-from.x;
    if(!pull.current){
      if(dismissByRightSwipe&&dx>=8&&dx>Math.abs(dy)*1.3)pull.current="right";
      else if(dismissByDownSwipe&&from.fromTop&&(scrollRef.current?.scrollTop??0)<=1&&dy>=8&&dy>Math.abs(dx)*1.3)pull.current="down";
      else return;
    }
    if(event?.cancelable)event.preventDefault();
    dialog.dataset.pull="true";
    if(pull.current==="right")dialog.style.setProperty("--hg-pull-x",`${Math.max(0,dx)}px`);
    else dialog.style.setProperty("--hg-pull-y",`${Math.max(0,dy)}px`);
  };
  const resetPull=()=>{
    pull.current=null;
    if(ref.current){delete ref.current.dataset.pull;ref.current.style.setProperty("--hg-pull-x","0px");ref.current.style.setProperty("--hg-pull-y","0px");}
  };
  useEffect(()=>{
    const dialog=ref.current;
    if(!modal||!dialog||!(dismissByDownSwipe||dismissByRightSwipe))return;
    const move=(event:TouchEvent)=>{
      if(event.touches.length!==1)return;
      const t=event.touches[0];moveSwipe(t.clientX,t.clientY,t.identifier,event);
    };
    dialog.addEventListener("touchmove",move,{passive:false});
    return ()=>{dialog.removeEventListener("touchmove",move);resetPull();};
  },[modal,dismissByDownSwipe,dismissByRightSwipe]);
  const endSwipe=(x:number,y:number,id:number)=>{
    const from=closeSwipe.current; closeSwipe.current=null;
    if(!from || from.id!==id) return;
    const direction=detailDismissGesture(x-from.x,y-from.y,performance.now()-from.at,
      from.fromTop && (scrollRef.current?.scrollTop ?? 0)<=1,dismissByRightSwipe,dismissByDownSwipe);
    if(direction&&(!pull.current||direction===pull.current))requestClose(direction);else resetPull();
  };
  return <dialog ref={ref} className="hg-detail-sheet" data-swipe={swipeMotion || undefined} inert={!modal} aria-hidden={modal ? undefined : true} aria-labelledby={`${panelId}-detail-title`}
    data-dismiss-swipe={(dismissByRightSwipe || dismissByDownSwipe) || undefined} data-exit={closing||undefined}
    onAnimationEnd={e=>{if(e.target===e.currentTarget && e.animationName.startsWith("hg-detail-exit-"))finishClosing();}}
    onPointerDown={e=>{if(e.pointerType!=="touch" && e.button===0 && e.isPrimary)startSwipe(e.clientX,e.clientY,e.pointerId,e.target);}}
    onPointerMove={e=>{if(e.pointerType!=="touch")moveSwipe(e.clientX,e.clientY,e.pointerId);}}
    onPointerCancel={e=>{if(e.pointerType!=="touch"){closeSwipe.current=null;resetPull();}}}
    onPointerUp={e=>{if(e.pointerType!=="touch")endSwipe(e.clientX,e.clientY,e.pointerId);}}
    onTouchStart={e=>{
      if(e.touches.length!==1){closeSwipe.current=null;return;}
      const t=e.touches[0];startSwipe(t.clientX,t.clientY,t.identifier,e.target);
    }}
    onTouchEnd={e=>{
      const t=Array.from(e.changedTouches).find(t=>t.identifier===closeSwipe.current?.id);
      if(t)endSwipe(t.clientX,t.clientY,t.identifier);
    }}
    onTouchCancel={()=>{closeSwipe.current=null;resetPull();}}
    onCancel={e => { e.preventDefault();if(feedbackOpen)hideFeedback(true);else requestClose(); }}
    onClick={e => { if (e.target === e.currentTarget) requestClose(); }}>
    <div className="hg-detail-frame">
      <div className="hg-sheet-handle"/>
      <header className="hg-detail-heading"><div className="hg-detail-leading"><button type="button" className="hg-detail-back" aria-label="返回" onClick={()=>requestClose()}>{swipeMotion==="open"?<IBack size={23}/>:<IChevronDown size={23}/>}</button><h2 id={`${panelId}-detail-title`} tabIndex={-1}>作品详情</h2></div><div className="hg-detail-actions">
        {cachePanel&&<button type="button" data-detail-action="cache" aria-label="缓存选集" aria-expanded={cacheOpen} onClick={()=>{setFeedbackOpen(false);setCacheOpen(v=>!v);}}><IDownload size={22}/></button>}
        <button data-detail-action="favorite" aria-label={favorite ? "取消本地收藏" : "本地收藏"} aria-pressed={favorite} onClick={()=>{playerHaptic("sharp");onFavorite();}} disabled={!item}>{favorite ? <IStarF size={23}/> : <IStar size={23}/>}</button>
        <div className="hg-feedback-anchor" ref={feedbackAnchor}>
          <button type="button" ref={feedbackButton} aria-label="不喜欢" aria-expanded={feedbackOpen} aria-controls={feedbackOpen?panelId:undefined}
            data-marked={feedback.source||feedback.type||undefined} disabled={!item} onClick={()=>{setFeedbackNotice("");setFeedbackOpen(v=>!v);}}><IThumbDown size={22}/></button>
          {feedbackOpen && <div className="hg-feedback-popover" id={panelId} role="group" aria-label="少推荐的原因">
            <button type="button" onClick={()=>giveFeedback("source")}><strong>{feedback.source?"撤销来源反馈":"少推荐这个来源"}</strong><small>{source}</small></button>
            <button type="button" disabled={!feedbackTags.length&&!feedback.type} onClick={()=>giveFeedback("type")}><strong>{feedback.type?"撤销类型反馈":"少推荐这个类型"}</strong><small>{feedbackTags.length ? feedbackTags.slice(0,3).map(homeTagLabel).join(" · ") : "此作品没有类型标签"}</small></button>
          </div>}
          {feedbackNotice && <div className="hg-feedback-notice" role="status">{feedbackNotice}</div>}
        </div>
      </div></header>
      <div ref={scrollRef} className="hg-detail-scroll">
        {cacheOpen&&cachePanel&&<section className="hg-detail-cache-panel" aria-label="缓存选集"><h3>缓存选集</h3>{cachePanel}</section>}
        <div className="hg-detail-hero"><div className="hg-detail-cover">{item&&<CollectionPoster pluginId={pluginId} mediaId={item.id} title={item.title} asset={item.cover} episodeId={item.entryEpisodeId} mediaType={item.type} originalUrl={poster} download={download}/>}</div>
          <div><h1>{item?.title || "正在读取作品…"}</h1><p>{[item?.year, item?.episodeCount ? `共 ${item.episodeCount} 集` : item?.badge, source, heroNote].filter(Boolean).join(" · ")}</p>
            {item?.score !== undefined && <strong className="hg-detail-score">★ {item.score.toFixed(1)} <small>分</small></strong>}
            <div className="hg-detail-tags">{item?.tags?.map(tag => <span key={tag}>{tag}</span>)}</div>
          </div>
        </div>
        <div className="hg-synopsis"><p className={expanded ? "" : "is-clamped"}>{item?.description || "暂无简介"}</p>{!!item?.description && item.description.length > 80 && <button aria-expanded={expanded} onClick={() => setExpanded(v => !v)}>{expanded ? "收起" : "展开简介"}</button>}</div>
        {error && <div role="alert" className="hg-detail-error"><p>{error}</p><button onClick={onRetry}>重新加载</button></div>}
        {children}
      </div>
      <footer><button className="hg-watch-action" onClick={onPlay} disabled={busy}><IPlayF size={19}/><span>{playLabel}</span></button></footer>
    </div>
  </dialog>;
}
