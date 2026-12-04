import CachedPlayer from "./plugins/CachedPlayer";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useStore, type AppViewSnapshot, type Tab } from "./store";
import { IGrid, IHome, ISearch, IUser } from "./icons";
import { isMobile } from "./environment";
import { DesktopRail, DesktopTitleBar } from "./components/DesktopChrome";
import ResizeHandles from "./components/ResizeHandles";
import Plugins from "./pages/Plugins";
import { HostProvider, useHost } from "./plugins/HostContext";
import { BrowseFrame, CategorySection, PluginRecommendations, PluginCategory, PluginSearch } from "./plugins/BrowsePages";
import PluginMediaDetail from "./plugins/PluginMediaDetail";
import LibraryPage from "./plugins/LibraryPage";
import ApplicationSettings from "./plugins/ApplicationSettings";
import SectionPage from "./plugins/SectionPage";
import LivePage from "./plugins/LivePage";
import ArticlePage, { ArticleList } from "./plugins/ArticlePage";
import FeedPage from "./plugins/FeedPage";
import type { SourceStart } from "./plugins/sourceMatching";
import {hasNativePrivacy,homeTripleTap,pictureInPictureEvents,preservesPrivacyMode,PRIVACY_LOCK,syncNativePictureInPicture,syncNativePrivacy,videoInPictureInPicture,type PrivacyDeparture} from "./privacyMode";
import {readPrivacyVisit,recordPrivacyVisit,type PrivacyVisit} from "./privacyPlayback";
import {pluginCommand} from "./plugins/client";
import {cachedSeries,cachedSeriesDetail,type CachedMedia} from "./plugins/mediaCache";
import {seriesEpisodeRows} from "./plugins/cachedEpisodeRows";
import {setMobileOrientation} from "./orientation";
import { playerHaptic } from "./haptics";
import { pendingUpdates } from "./plugins/updateClient";
import { OFFLINE_CACHE_FAILED } from "./plugins/offlineQueue";
import "./plugins/plugins.css";
import "./plugins/shell.css";
import "./plugins/legacy-adapter.css";
import "./plugins/watch-experience.css";
import "./plugins/refined-pages.css";
import "./plugins/ios-glass.css";
import ImmersiveHome from "./plugins/ImmersiveHome";
import { runBack } from "./back";
import { IOS_BACK_EDGE, isIosBackSwipe } from "./iosBackGesture";
import { addPluginListener, invoke } from "@tauri-apps/api/core";
const categoryRoutes = new Set(["categorySection","section","articles","article","recommendations","live","feed"]);
const settleTime = 170;
export default function App() { return <HostProvider><Application/></HostProvider>; }
function Application() {
  const app=useStore(),host=useHost(),[collapsed,setCollapsed]=useState(false),top=app.stack[app.stack.length-1];
  const privateView=useRef<{view:AppViewSnapshot;visit?:PrivacyVisit}|null>(null);
  const modeEpoch=useRef(0),taps=useRef(homeTripleTap());
  const lockRef=useRef<()=>void>(()=>{});
  const lockGreen=()=>{
    taps.current.reset();modeEpoch.current++;
    if(!host.privacyGuard||host.privacyGreen)return;
    const visit=app.privacyPlayback.current?.();
    privateView.current={view:app.captureView(),visit};
    recordPrivacyVisit(visit);
    host.clearAuth();host.setPrivacyUnlocked(false);
    app.restoreView({tab:"home",stack:[],fs:false,clean:false,locked:false});
    if(app.fs)void setMobileOrientation(false).catch(()=>{});
  };
  lockRef.current=lockGreen;
  useLayoutEffect(()=>{
    let pipOwner:HTMLVideoElement|undefined,nativeEpoch=0;
    const currentPip=()=>{
      if(pipOwner?.isConnected&&videoInPictureInPicture(pipOwner))return pipOwner;
      return Array.from(document.querySelectorAll<HTMLVideoElement>("video[data-hg-main-video]")).find(videoInPictureInPicture);
    };
    const lock=(event?:Event)=>{
      const detail=(event as CustomEvent<PrivacyDeparture>|undefined)?.detail;
      if(detail?.generation!==undefined){
        if(detail.generation<nativeEpoch){event?.preventDefault();return;}
        nativeEpoch=detail.generation;
      }
      const hold=preservesPrivacyMode(detail,()=>!!currentPip());
      if(hold||detail?.phase==="background")taps.current.reset();else flushSync(()=>lockRef.current());
      if(detail)detail.hold=hold;
      // Native keeps its opaque window cover until it receives this acknowledgement.
      if(event?.cancelable)event.preventDefault();
    };
    const pictureChanged=(event:Event)=>{
      const video=event.target;
      if(!(video instanceof HTMLVideoElement)||!video.hasAttribute("data-hg-main-video"))return;
      if(videoInPictureInPicture(video)){
        pipOwner=video;
        syncNativePictureInPicture(true);
      }else if(pipOwner===video){
        pipOwner=undefined;
        const active=currentPip();
        if(active)pipOwner=active;
        syncNativePictureInPicture(!!active);
        if(!active&&document.hidden&&!hasNativePrivacy())lock();
      }
    };
    const hide=()=>{if(document.hidden&&!hasNativePrivacy()&&!currentPip())lock();};
    window.addEventListener(PRIVACY_LOCK,lock);
    window.addEventListener("pagehide",lock);
    document.addEventListener("visibilitychange",hide);
    for(const event of pictureInPictureEvents)document.addEventListener(event,pictureChanged,true);
    return()=>{
      window.removeEventListener(PRIVACY_LOCK,lock);window.removeEventListener("pagehide",lock);
      document.removeEventListener("visibilitychange",hide);
      for(const event of pictureInPictureEvents)document.removeEventListener(event,pictureChanged,true);
    };
  },[]);
  useLayoutEffect(()=>{
    const sync=()=>{
      syncNativePrivacy(host.privacyGuard);
      syncNativePictureInPicture(Array.from(document.querySelectorAll<HTMLVideoElement>("video[data-hg-main-video]")).some(videoInPictureInPicture));
    };
    sync();window.addEventListener("hghub-privacy-ready",sync);
    return()=>window.removeEventListener("hghub-privacy-ready",sync);
  },[host.privacyGuard]);
  const restorePrivate=()=>{
    const epoch=++modeEpoch.current,snapshot=privateView.current,visit=snapshot?snapshot.visit:readPrivacyVisit();
    const view=snapshot?.view??{tab:"home" as Tab,stack:[],fs:false,clean:false,locked:false};
    host.setPrivacyUnlocked(true);
    if(visit?.kind==="home")app.restoreView({...view,home:visit.resume});
    else if(visit?.kind==="media"){
      const last=view.stack.at(-1);
      const restored={kind:"media" as const,key:last?.kind==="media"?last.key:crypto.randomUUID(),pluginId:visit.pluginId,mediaId:visit.mediaId,start:visit.start};
      app.restoreView({...view,stack:[...(last?.kind==="media"?view.stack.slice(0,-1):view.stack),restored]});
    }else if(visit?.kind==="cached"){
      const last=view.stack.at(-1), mount=(entry:import("./plugins/cachedEpisodeRows").CachedSeriesPlayback)=>{
        if(epoch!==modeEpoch.current)return;
        const page={kind:"cached" as const,key:last?.kind==="cached"?last.key:crypto.randomUUID(),entry};
        app.restoreView({...view,tab:"profile",stack:[...(last?.kind==="cached"?view.stack.slice(0,-1):view.stack),page]});
      };
      const restore=(show:import("./plugins/mediaCache").CachedSeries,detail:import("./plugins/protocol").MediaDetail|undefined)=>{
        const rows=seriesEpisodeRows(show.episodes,detail?.playlists??[],visit.playlistId,true);
        const exact=rows.find(row=>row.episodeId===visit.episodeId&&(row.playlistId??"")===(visit.playlistId??""));
        mount({show,detail,start:exact??{episodeId:visit.episodeId,playlistId:visit.playlistId,label:"继续观看",canStream:true},resumeAt:visit.positionSec});
      };
      if(last?.kind==="cached"){restore(last.entry.show,last.entry.detail);return;}
      void pluginCommand<CachedMedia[]>("media.offline.list",{}, {notifyAuth:false}).then(items=>{
        if(epoch!==modeEpoch.current)return;
        const show=cachedSeries(items).find(series=>series.artwork.pluginId===visit.pluginId&&series.artwork.mediaId===visit.mediaId);
        if(show)restore(show,cachedSeriesDetail(show.episodes));
        else app.restoreView({...view,tab:"profile"});
      }).catch(()=>{if(epoch===modeEpoch.current)app.restoreView({...view,tab:"profile"});});
    }else app.restoreView(view);
  };
  const tabClick=(tab:Tab)=>{
    if(!host.privacyGuard||tab!=="home"){taps.current.reset();app.setTab(tab);return;}
    if(app.tab!=="home"){taps.current.reset();app.setTab("home");}
    if(taps.current.tap(performance.now())) {
      if(host.privacyGreen)restorePrivate();else lockGreen();
      playerHaptic("keyTick");
    }
  };
  const routeKey=useRef(top?.key);routeKey.current=top?.key;
  const tabRoot=useRef(app.tab);tabRoot.current=app.tab;
  const backRef=useRef<(allowExit?:boolean)=>boolean>(()=>false);
  backRef.current=(allowExit=true)=>{
    const dialog=document.querySelector<HTMLDialogElement>("dialog[open]");
    if(dialog){
      const event=new Event("cancel",{cancelable:true});
      if(dialog.dispatchEvent(event)&&dialog.open){if(runBack(10))return true;if(runBack(0))return true;return false;}
      return true;
    }
    if(runBack(10))return true;
    if(app.fs){app.setFs(false);return true;}
    if(document.fullscreenElement){void document.exitFullscreen();return true;}
    if(runBack())return true;
    if(top?.kind==="cached"){if(app.tab==="profile")app.pop();else app.setTab("home");return true;}
    if(app.stack.length){app.pop();return true;}
    if(app.tab!=="home"){if(!allowExit)return false;app.setTab("home");return true;}
    if(allowExit){void invoke("plugin:app|exit",{code:0}).catch(()=>{});return true;}
    return false;
  };
  useEffect(()=>{
    if(app.platform!=="ios")return;
    let start:Touch|undefined, moving:HTMLElement|null=null, main:HTMLElement|null=null, timer:number|undefined;
    let horizontal=false, anywhereBack=false;
    const clear=()=>{
      if(timer!==undefined)window.clearTimeout(timer);timer=undefined;
      if(moving){delete moving.dataset.hgBackSlide;delete moving.dataset.hgVideoBack;moving.style.removeProperty("--hg-back-x");}
      if(main)delete main.dataset.hgBackPeek;
      moving=null;main=null;start=undefined;horizontal=false;anywhereBack=false;
    };
    const begin=(event:TouchEvent)=>{
      if(document.querySelector(".hg-detail-sheet[open]")){clear();return;}
      if(!routeKey.current&&tabRoot.current!=="home"&&!document.querySelector("dialog[open]")){clear();return;}
      if(timer!==undefined||event.touches.length!==1){if(timer===undefined)clear();return;}
      const touch=event.touches[0],target=event.target;
      if(target instanceof Element&&target.closest('[data-feed-action="like"],.hg-cache-scope')){clear();return;}
      const onCategoryPage=target instanceof Element && !!target.closest('[data-hg-category-route][data-hg-stack-page="top"]');
      anywhereBack=target instanceof Element && (
        !!target.closest(".hg-player-ui.mode-full:not(.is-locked)")&&!target.closest("button,a,.legacy-panel-body,.hg-fs-side-panel,.hg-player-sheet") ||
        !!target.closest('[data-hg-stack-kind="settings"][data-hg-stack-page="top"]')&&!target.closest('[role="dialog"],dialog,.hpp-library-action-cover') ||
        onCategoryPage&&!target.closest("button,a,.hpp-hot-rail,.hpp-preview-strip,.hpp-provider-tabs,.hpp-category-tree,.hg-player-ui,[role=dialog]")
      );
      if((anywhereBack||touch.clientX<=IOS_BACK_EDGE)&&!(target instanceof Element&&target.closest("input,textarea,select,[contenteditable=true],[role=slider]"))){
        start=touch;
        if(!document.querySelector("dialog[open]")){
          main=document.querySelector<HTMLElement>(".win-main");
          moving=main?.querySelector<HTMLElement>(':scope > [data-hg-stack-page="top"]')
            ?? (target instanceof Element ? target.closest<HTMLElement>('.hg-home-slot:not([hidden]) .legacy-media-page.hg-watching') : null)
            ?? null;
          if(moving?.dataset.hgBackSlide==="settle")clear();
        }
      }
    };
    const move=(event:TouchEvent)=>{
      if(!start||event.touches.length!==1||!moving)return;
      const touch=event.touches[0];
      if(touch.identifier!==start.identifier)return;
      const dx=touch.clientX-start.clientX,dy=Math.abs(touch.clientY-start.clientY);
      if(!horizontal){
        if(dy>12&&dy>Math.abs(dx)){clear();return;}
        if(dx<8||dx<dy*1.5)return;
        horizontal=true; moving.getAnimations().filter(a=>a instanceof CSSAnimation && a.animationName==="hg-category-push-in").forEach(a=>a.cancel()); moving.dataset.hgBackSlide="drag";
        if(moving.matches("[data-hg-return-home-ui]")||moving.querySelector("[data-hg-return-home-ui]"))moving.dataset.hgVideoBack="true";
        else if(main)main.dataset.hgBackPeek="true";
      }
      if(event.cancelable)event.preventDefault();
      moving.style.setProperty("--hg-back-x",`${Math.min(window.innerWidth,Math.max(0,dx))}px`);
    };
    const settle=(commit:boolean)=>{
      start=undefined;
      if(!moving||!horizontal){clear();if(commit)backRef.current(false);return;}
      if(matchMedia("(prefers-reduced-motion: reduce)").matches){clear();if(commit)backRef.current(false);return;}
      moving.dataset.hgBackSlide="settle";
      moving.style.setProperty("--hg-back-x",commit?"100vw":"0px");
      timer=window.setTimeout(()=>{
        if(!commit||!moving?.isConnected||moving.dataset.hgStackPage==="previous"){clear();return;}
        if(moving.hasAttribute("data-hg-category-route")){
          flushSync(()=>backRef.current(false));
          clear();
          return;
        }
        backRef.current(false);requestAnimationFrame(clear);
      },settleTime);
    };
    const cancel=()=>{if(timer===undefined)settle(false);};
    const end=(event:TouchEvent)=>{
      const from=start;if(!from)return;
      const touch=Array.from(event.changedTouches).find(t=>t.identifier===from.identifier);
      const commit=!!touch&&isIosBackSwipe(from.clientX,from.clientY,touch.clientX,touch.clientY,window.innerWidth,!anywhereBack);
      if((commit||horizontal)&&event.cancelable)event.preventDefault();
      settle(commit);
    };
    document.addEventListener("hg:playback-gesture-claimed",clear);
    document.addEventListener("touchstart",begin,{capture:true,passive:true});
    document.addEventListener("touchmove",move,{capture:true,passive:false});
    document.addEventListener("touchcancel",cancel,true);
    document.addEventListener("touchend",end,{capture:true,passive:false});
    return ()=>{clear();document.removeEventListener("hg:playback-gesture-claimed",clear);document.removeEventListener("touchstart",begin,true);document.removeEventListener("touchmove",move,true);document.removeEventListener("touchcancel",cancel,true);document.removeEventListener("touchend",end,true);};
  },[app.platform]);
  useEffect(()=>{if(app.platform!=="android")return;let disposed=false;let listener:{unregister:()=>Promise<void>}|undefined;void addPluginListener("app","back-button",()=>backRef.current()).then(l=>{if(disposed)void l.unregister();else listener=l;}).catch(()=>{});return()=>{disposed=true;void listener?.unregister();};},[app.platform]);
  const categoryBack=()=>{
    const key=top?.key;
    const page=document.querySelector<HTMLElement>('.win-main > [data-hg-category-route][data-hg-stack-page="top"]');
    if(app.platform!=="ios"||!page||matchMedia("(prefers-reduced-motion: reduce)").matches){app.pop();return;}
    if(page.dataset.hgBackSlide)return;
    const parent=page.parentElement!;
    const start=getComputedStyle(page).transform;
    page.getAnimations().filter(a=>a instanceof CSSAnimation && a.animationName==="hg-category-push-in").forEach(a=>a.cancel());
    parent.dataset.hgBackPeek="true";
    page.dataset.hgBackSlide="settle";
    const exit=page.animate([{transform:start},{transform:"translate3d(100%,0,0)"}],{duration:settleTime,easing:"cubic-bezier(.22,.8,.3,1)",fill:"forwards"});
    const finish=()=>{
      if(routeKey.current===key)app.pop();
      requestAnimationFrame(()=>{if(!parent.querySelector('[data-hg-back-slide="drag"]'))delete parent.dataset.hgBackPeek;});
    };
    void exit.finished.then(finish,finish);
  };
  const manage=(focusId?:string)=>{host.clearAuth();app.push({kind:"plugins",focusId});};
  const open=(pluginId:string,mediaId:string)=>app.push({kind:"media",pluginId,mediaId});
  useEffect(()=>{const fn=(e:KeyboardEvent)=>{
    const target=e.target as HTMLElement;
    if(e.defaultPrevented||document.querySelector("dialog[open]")||target.closest("input,textarea,select,[contenteditable=true],[role=dialog]"))return;
    if(e.key==="Escape"){if(runBack(10)){e.preventDefault();return;}if(app.fs){e.preventDefault();app.setFs(false);return;}if(document.fullscreenElement){e.preventDefault();void document.exitFullscreen();return;}if(runBack()){e.preventDefault();return;}if(top?.kind==="cached"&&app.tab!=="profile")app.setTab("home");else app.pop();}
    else if(e.key==="/"){e.preventDefault();app.setTab("search");}
    else if(!e.repeat&&["1","2","3","4"].includes(e.key))app.setTab((["home","search","category","profile"] as Tab[])[Number(e.key)-1]);
  };window.addEventListener("keydown",fn);return()=>window.removeEventListener("keydown",fn);},[app.pop,app.setTab,app.fs,top?.kind]);
  return <div key={host.privacyGreen?"green":"normal"} className={`absolute inset-0 flex flex-col bg-canvas win-root plat-${app.platform}`} data-hg-hide-status={app.platform==="ios" && app.clean && ((!top && app.tab==="home") || ((top?.kind==="media"||top?.kind==="cached") && app.watching)) ? "true" : undefined} data-card-columns={app.cardColumns || undefined} style={{...(isMobile?{"--sat":"max(env(safe-area-inset-top), 12px)","--sab":"max(env(safe-area-inset-bottom), 16px)"}:{}), ...(app.cardColumns?{"--hg-card-cols":app.cardColumns}:{})} as React.CSSProperties}>
    {!isMobile&&!app.watching&&<DesktopTitleBar collapsed={collapsed} onToggle={()=>setCollapsed(v=>!v)}/>}
    <div className="relative flex-1 min-h-0 flex">{!isMobile&&!app.theater&&!app.watching&&<DesktopRail collapsed={collapsed}/>}<main className={`relative flex-1 min-w-0 overflow-hidden win-main ${app.watching?"is-watching-main":app.theater?"is-theater-main":""}`}>
      <div className="hg-home-slot absolute inset-0" data-hg-back-base={app.tab==="home"||undefined} data-tab-visible={isMobile&&!top&&!app.fs&&!app.clean&&!app.watching} inert={app.tab!=="home"||!!top} hidden={!app.homePreparing&&(app.tab!=="home"||!!top)} style={{bottom:isMobile&&app.platform!=="ios"&&!top&&!app.fs&&!app.clean&&!app.watching?"var(--hg-tabbar-space, calc(40px + var(--sab, 0px)))":0}}>
        <ImmersiveHome active={app.homePreparing||app.tab==="home"&&!top} open={open} manage={manage} settings={()=>app.push({kind:"settings"})}/>
      </div>
      <div className="hg-browse-slot absolute inset-0" data-hg-back-base={app.tab!=="home"||undefined} data-tab-visible={isMobile&&app.tab!=="home"} inert={!!top} hidden={app.tab==="home"||app.homePreparing} style={{bottom:isMobile?"var(--hg-tabbar-space, calc(40px + var(--sab, 0px)))":0}}>{app.tab!=="home"&&(app.tab==="category"?<PluginCategory open={open} manage={manage} openCategory={(pluginId,category)=>app.push({kind:"categorySection",pluginId,categoryId:category.id,title:category.label})} openContent={(kind,pluginId)=>app.push({kind,pluginId})}/>:app.tab==="search"?<PluginSearch open={open} manage={manage}/>:<LibraryPage open={open} openEpisode={(pluginId,mediaId,start)=>app.push({kind:"media",pluginId,mediaId,start})} openCached={entry=>app.push({kind:"cached",entry})} manage={manage} settings={()=>app.push({kind:"settings"})}/>)}</div>
      {app.stack.map((page,i)=><div key={page.key} data-hg-stack-kind={page.kind} data-hg-category-route={app.tab==="category"&&categoryRoutes.has(page.kind)||undefined} data-hg-stack-page={i===app.stack.length-1?"top":i===app.stack.length-2?"previous":undefined} className={`absolute inset-0 ${page.kind==="media"?"":"bg-bg"} ${i===app.stack.length-1?"z-30":i===app.stack.length-2&&top?.kind==="media"&&!app.watching?"pointer-events-none":"invisible pointer-events-none"}`}>
        {page.kind==="plugins"?<Plugins onBack={app.pop} focusId={page.focusId}/>:page.kind==="settings"?<ApplicationSettings onBack={app.pop}/>:page.kind==="categorySection"?<CategoryRoute {...page} open={open} onBack={categoryBack}/>:page.kind==="section"?<SectionRoute {...page} open={open} onBack={app.tab==="category"?categoryBack:app.pop}/>:page.kind==="cached"?<CachedPlayer entry={page.entry} active={i===app.stack.length-1} onBack={()=>{app.setFs(false);app.setClean(false);app.setPlayerLocked(false);if(app.tab==="profile")app.pop();else app.setTab("home");}}/>:page.kind==="media"?<MediaPage pluginId={page.pluginId} mediaId={page.mediaId} start={page.start} onBack={app.pop} manage={manage} active={i===app.stack.length-1} onSwitch={(pluginId,mediaId,start)=>app.replace({kind:"media",pluginId,mediaId,start})}/>:<ContentRoute page={page} active={i===app.stack.length-1} onBack={app.tab==="category"?categoryBack:app.pop}/>}
      </div>)}
      {host.authPrompt&&<div className="hpp-global-auth" role="status"><span>{host.authPrompt.message}</span><button onClick={()=>manage(host.authPrompt?.id)}>前往插件登录</button><button onClick={host.clearAuth}>关闭</button></div>}
      {!host.privacyGreen&&pendingUpdates(host.updates).length>0&&!top&&<div className="hpp-global-updates" role="status"><span>{pendingUpdates(host.updates).length} 个插件有更新{host.updates.policy.autoInstall?"，将在播放结束后安装":""}</span><button onClick={()=>manage()}>查看插件更新</button></div>}
    </main></div>
    {isMobile&&!top&&!app.fs&&!app.clean&&!app.watching&&<TabBar onSelect={tabClick}/>}
    {!host.privacyGreen&&<OfflineCacheToast/>}
    {app.platform==="windows"&&<ResizeHandles/>}
  </div>;
}
function OfflineCacheToast(){
  const [notice,setNotice]=useState<{reason:string;count:number}|null>(null);
  useEffect(()=>{
    let timer:number|undefined;
    const fail=(event:Event)=>{
      const {reason}=(event as CustomEvent<{reason:string}>).detail;
      setNotice(old=>({reason,count:(old?.count??0)+1}));
      window.clearTimeout(timer);
      timer=window.setTimeout(()=>setNotice(null),3400);
    };
    window.addEventListener(OFFLINE_CACHE_FAILED,fail);
    return()=>{window.removeEventListener(OFFLINE_CACHE_FAILED,fail);window.clearTimeout(timer);};
  },[]);
  return notice?<div className="hpp-offline-failure-toast" role="status">{notice.count===1?`缓存失败：${notice.reason}`:`${notice.count} 集缓存失败，详情见「已缓存」`}</div>:null;
}
function ContentRoute({ page, active, onBack }: { page: Extract<import("./store").Page, { kind: "live" | "articles" | "article" | "feed" | "recommendations" }>; active: boolean; onBack: () => void }) {
  const host = useHost(), app = useStore(), plugin = host.sources.find(p => p.meta.id === page.pluginId);
  if (!plugin) return <BrowseFrame title="来源不可用" onBack={onBack}><p>请重新启用该来源。</p></BrowseFrame>;
  const key = plugin.meta.id + plugin.revision;
  if (page.kind === "recommendations") return <PluginRecommendations key={key} plugin={plugin} open={(pluginId,mediaId)=>app.push({kind:"media",pluginId,mediaId})} openSection={(pluginId,sectionId,title)=>app.push({kind:"section",pluginId,sectionId,title})} onBack={onBack}/>;
  if (page.kind === "feed") return <FeedPage key={key} plugin={plugin} active={active} onBack={onBack} openMedia={mediaId => app.push({ kind: "media", pluginId: plugin.meta.id, mediaId })}/>;
  if (page.kind === "live") return <LivePage key={key} plugin={plugin} active={active} onBack={onBack}/>;
  if (page.kind === "articles") return <ArticleList key={key} plugin={plugin} onBack={onBack} open={articleId => app.push({ kind: "article", pluginId: plugin.meta.id, articleId })}/>;
  return <ArticlePage key={key + page.articleId} plugin={plugin} articleId={page.articleId} active={active} onBack={onBack} openMedia={mediaId => app.push({ kind: "media", pluginId: plugin.meta.id, mediaId })}/>;
}
function CategoryRoute({pluginId,categoryId,title,open,onBack}:{pluginId:string;categoryId:string;title:string;open:(pluginId:string,mediaId:string)=>void;onBack:()=>void}) {
  const plugin=useHost().sources.find(p=>p.meta.id===pluginId);
  return plugin?<CategorySection key={JSON.stringify([pluginId,categoryId,plugin.revision])} plugin={plugin} categoryId={categoryId} title={title} open={open} onBack={onBack}/>:<BrowseFrame title="来源不可用" onBack={onBack}><p>请启用该分区的数据源。</p></BrowseFrame>;
}
function SectionRoute({pluginId,sectionId,title,open,onBack}:{pluginId:string;sectionId:string;title?:string;open:(pluginId:string,mediaId:string)=>void;onBack:()=>void}) {
  const plugin=useHost().sources.find(p=>p.meta.id===pluginId);
  return plugin?<SectionPage key={pluginId+sectionId+plugin.revision} plugin={plugin} sectionId={sectionId} title={title} open={open} onBack={onBack}/>:<BrowseFrame title="来源不可用" tools={<button onClick={onBack}>返回</button>}><p>请启用该分区的数据源。</p></BrowseFrame>;
}
function MediaPage({pluginId,mediaId,onBack,manage,active,start,onSwitch}: {pluginId:string;mediaId:string;onBack:()=>void;manage:()=>void;active:boolean;start?:SourceStart;onSwitch:(pluginId:string,mediaId:string,start?:SourceStart)=>void}) {
  const host=useHost(),plugin=host.sources.find(p=>p.meta.id===pluginId);
  return plugin?<PluginMediaDetail key={pluginId+mediaId+plugin.revision} plugin={plugin} mediaId={mediaId} onBack={onBack} manage={manage} active={active} start={start} onSwitch={onSwitch}/>:<BrowseFrame title="来源不可用" tools={<button onClick={onBack}>返回</button>}><p>请重新导入或启用该作品的数据源。</p><button onClick={manage}>管理插件</button></BrowseFrame>;
}

function TabBar({onSelect}:{onSelect:(tab:Tab)=>void}) {
  const { tab, theme, platform } = useStore();
  const items = [
    { k: "home", label: "首页", Icon: IHome },
    { k: "search", label: "搜索", Icon: ISearch },
    { k: "category", label: "分类", Icon: IGrid },
    { k: "profile", label: "我的", Icon: IUser },
  ] as const;
  const overVideo = tab === "home";
  const lightBar = !overVideo && theme === "light";
  return (
    <nav className="hg-tabbar absolute bottom-0 inset-x-0 z-30"
      aria-label="主导航" data-tone={lightBar ? "light" : "dark"} data-over-video={overVideo}
      style={platform === "ios" ? undefined : {
        paddingBottom: "var(--sab, 0px)",
        background: lightBar ? "rgba(250, 250, 250, .97)" : overVideo ? "#000000" : "#141414",
        borderTop: lightBar ? "1px solid rgba(0,0,0,.08)" : overVideo ? "none" : "1px solid rgba(255,255,255,.07)",
        boxShadow: lightBar ? "0 -2px 14px rgba(0,0,0,.05)" : "none",
      }}>
      <div className="h-[40px] flex items-center px-1">
        {items.map(({ k, label, Icon }) => {
          const on = tab === k;
          return (
            <button key={k} aria-current={on ? "page" : undefined} onClick={() => onSelect(k)} className="flex-1 h-full flex items-center justify-center pressable">
              {platform==="ios" && <Icon size={29} aria-hidden="true"/>}
              <span className="text-[12.5px] leading-none transition-colors duration-200"
                style={{
                  fontWeight: on ? 700 : 400,
                  color: platform==="ios" ? undefined : lightBar
                    ? (on ? "var(--p-primary)" : "rgba(0,0,0,.45)")
                    : (on ? "#ffffff" : "rgba(255,255,255,.6)"),
                }}>
                {label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
