import {createPortal} from "react-dom";
import { downloadRows, OFFLINE_QUEUE_CHANGED, removeOfflineJob } from "./offlineQueue";
import DownloadPosterWall, {downloadSelectionId} from "./DownloadPosterWall";
import LibraryMenu from "./LibraryMenu";
import CollectionPoster from "./CollectionPoster";
import CachedPosterWall from "./CachedPosterWall";
import CachedSeriesSheet from "./CachedSeriesSheet";
import type {CachedSeriesPlayback} from "./cachedEpisodeRows";
import {saveCachedPhoto, saveCachedPhotos} from "./cachedPhotoExport";
import { MEDIA_CACHE_CHANGED, cachedSeries, type CachedMedia, type CachedSeries } from "./mediaCache";
import { clearHomeDwell } from "./homeDwell";
import { clearHomeHistory } from "./homeWatchState";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Notice, type OpenMedia } from "./BrowsePages";
import { useHost, libraryKey, likedEpisodeKey, type LibraryEntry } from "./HostContext";
import { onPluginAuthFailure, onPluginAuthSuccess, pluginCommand, pluginError, type InstalledPlugin } from "./client";
import {useAssetUrls} from "./useAssetUrls";
import { usePluginRequests } from "./usePluginRequests";
import type { MediaDetail, UserProfile } from "./protocol";
import { fmtTime } from "../format";
import { peekMetadata } from "./metadataCache";
import { episodeInDetail, readEpisodeMetadata } from "./episodeMetadata";
import CloudLibrary from "./CloudLibrary";
import { IOS_BACK_EDGE } from "../iosBackGesture";
import { isMobile } from "../environment";
import { pendingUpdates } from "./updateClient";
import { ICpu, IChevR, ISettings, IStar, IHist, IUser, IHeart, IGrid } from "../icons";

type LibraryTab = "tracking" | "liked" | "cloud" | "history" | "cached" | "legacy";

type LibraryProps = { open: OpenMedia; openEpisode: (pluginId: string, mediaId: string, start: import("./sourceMatching").SourceStart) => void; openCached: (entry:CachedSeriesPlayback)=>void; manage: (id?: string) => void; settings: () => void };
export default function LibraryPage({open,openEpisode,openCached,manage,settings}:LibraryProps) {
  const host=useHost(),[kind,setKind]=useState<LibraryTab>("tracking");
  const tabRows=([["tracking","追更",IStar],["liked","点赞",IHeart],["cloud","来自片源",IUser],["history","历史",IHist],["cached","已缓存",IGrid],["legacy","旧收藏",IStar]] as const)
    .filter(([id])=>id!=="legacy"||host.library.some(e=>e.favorite)||kind==="legacy");
  const activeIndex=tabRows.findIndex(([key])=>key===kind);
  const adjacent=[tabRows[activeIndex-1],tabRows[activeIndex+1]];
  const librarySwipe=useRef<HTMLDivElement>(null);
  const tabViews=useRef({adjacent,setKind});tabViews.current={adjacent,setKind};
  const resetTabMotion=()=>{const node=librarySwipe.current;if(node){delete node.dataset.libraryMoving;node.style.removeProperty("--library-drag-x");}};
  useLayoutEffect(()=>{resetTabMotion();},[kind]);
  useEffect(()=>{
    const node=librarySwipe.current;
    if(!isMobile||!node)return;
    let start:Touch|undefined, drag=false, at=0, timer:number|undefined;
    const settle=(delta:number,next?:LibraryTab)=>{
      start=undefined;drag=false;node.dataset.libraryMoving="settle";node.style.setProperty("--library-drag-x",`${delta}px`);
      timer=window.setTimeout(()=>{timer=undefined;if(next)tabViews.current.setKind(next);else resetTabMotion();},165);
    };
    const begin=(event:TouchEvent)=>{
      if(timer!==undefined)return;
      const t=event.touches[0],target=event.target;
      if(event.touches.length!==1){start=undefined;return;}
      if(t.clientX<IOS_BACK_EDGE||t.clientX>window.innerWidth-IOS_BACK_EDGE||target instanceof Element&&target.closest("input,textarea,select,summary,[role=slider]"))return;
      start=t;drag=false;at=performance.now();
    };
    const move=(event:TouchEvent)=>{
      if(!start||event.touches.length!==1)return;
      const t=event.touches[0],dx=t.clientX-start.clientX,dy=Math.abs(t.clientY-start.clientY);
      if(t.identifier!==start.identifier)return;
      if(!drag){if(dy>12&&dy>Math.abs(dx)){start=undefined;return;}if(Math.abs(dx)<9||Math.abs(dx)<dy*1.4)return;drag=true;node.dataset.libraryMoving="drag";}
      const there=tabViews.current.adjacent[dx>0?0:1];
      if(event.cancelable)event.preventDefault();
      node.style.setProperty("--library-drag-x",`${there?dx:dx*.18}px`);
    };
    const end=(event:TouchEvent)=>{
      const from=start;start=undefined;if(!from||!drag)return;
      const t=Array.from(event.changedTouches).find(t=>t.identifier===from.identifier);
      const dx=t?t.clientX-from.clientX:0,width=node.clientWidth;
      const next=tabViews.current.adjacent[dx>0?0:1]?.[0];
      const pass=next&&(Math.abs(dx)>=Math.min(100,width*.24)||(Math.abs(dx)>=45&&performance.now()-at<220));
      if(event.cancelable)event.preventDefault();
      if(matchMedia("(prefers-reduced-motion: reduce)").matches){resetTabMotion();if(pass&&next)tabViews.current.setKind(next);return;}
      settle(pass?Math.sign(dx)*width:0,pass?next:undefined);
    };
    const cancel=()=>{start=undefined;if(drag)settle(0);};
    node.addEventListener("touchstart",begin,{passive:true});
    node.addEventListener("touchmove",move,{passive:false});
    node.addEventListener("touchend",end,{passive:false});
    node.addEventListener("touchcancel",cancel);
    return()=>{window.clearTimeout(timer);node.removeEventListener("touchstart",begin);node.removeEventListener("touchmove",move);node.removeEventListener("touchend",end);node.removeEventListener("touchcancel",cancel);};
  },[]);
  const tabs = <nav className="hpp-library-tabs" aria-label="片库分栏">{tabRows
    .map(([id,label,Icon])=><button key={id} aria-pressed={kind===id} onClick={()=>setKind(id)}><Icon size={15}/>{label}</button>)}</nav>;
  const pluginEntry = <button className="library-plugin-entry" onClick={()=>manage()}><span className="library-plugin-icon"><ICpu size={20}/></span><span><strong>{isMobile?"插件中心":"管理片源插件"}</strong>{isMobile&&<small>{host.sources.length} 个来源已启用 · 导入、账号与线路</small>}</span>{pendingUpdates(host.updates).length>0&&<span className="library-update-badge">{pendingUpdates(host.updates).length} 个更新</span>}<IChevR size={16}/></button>;
  return <div className={"hpp-page hpp-library-page refined-page"+(isMobile?" refined-mobile":"")}><header className="hpp-header"><div><h1>{isMobile?"我的":"我的片库"}</h1>{!isMobile&&<p className="library-subtitle">本地收藏、跨片源续播进度与追更动态仅保存在本机</p>}</div>{!isMobile&&pluginEntry}<button aria-label="设置" onClick={settings} className="library-settings"><ISettings size={21}/></button></header>{isMobile&&tabs}
    {isMobile ? <div className="hpp-library-swipe" ref={librarySwipe}>
      {tabRows.slice(Math.max(0,activeIndex-1),activeIndex+2).map(([id])=><LibraryPane key={id} kind={id} active={id===kind}
        side={id===kind?"current":id===adjacent[0]?.[0]?"before":"after"} open={open} openEpisode={openEpisode} openCached={openCached} manage={manage} pluginEntry={pluginEntry}/>)}
    </div> : <LibraryPane key={kind} kind={kind} active side="current" open={open} openEpisode={openEpisode} openCached={openCached} manage={manage} pluginEntry={pluginEntry} tabs={tabs}/>}
  </div>;
}

function LibraryPane({kind,active,side,open,openEpisode,openCached,manage,pluginEntry,tabs}:
  Omit<LibraryProps,"settings"> & {kind:LibraryTab;active:boolean;side:"before"|"current"|"after";pluginEntry:React.ReactNode;tabs?:React.ReactNode}) {
  const host=useHost();
  const [cached,setCached]=useState<CachedMedia[]>([]);
  const [pickedSeries,setPickedSeries]=useState<CachedSeries>();
  useEffect(()=>{if(!active)setPickedSeries(undefined);},[active]);
  const [downloads,setDownloads]=useState(downloadRows);
  useEffect(()=>{
    if(kind!=="cached")return;
    const sync=()=>setDownloads(downloadRows());
    window.addEventListener(OFFLINE_QUEUE_CHANGED,sync);sync();
    return()=>window.removeEventListener(OFFLINE_QUEUE_CHANGED,sync);
  },[kind]);
  const cacheActionRef=useRef(false);
  const [cacheBusy,setCacheBusy]=useState(false);
  const [selectingCache,setSelectingCache]=useState(false);
  const [selectedCache,setSelectedCache]=useState<Set<string>>(new Set());
  const toggleCached=(ids:string[])=>setSelectedCache(previous=>{
    const next=new Set(previous), remove=ids.every(id=>next.has(id));
    for(const id of ids){if(remove)next.delete(id);else next.add(id);}
    return next;
  });
  useEffect(()=>{
    if(kind!=="cached"&&kind!=="history") return;
    let live=true;
    const refresh=()=>{void pluginCommand<CachedMedia[]>("media.offline.list").then(items=>{if(live)setCached(items);}).catch(e=>{if(live)setError(pluginError(e));});};
    refresh();window.addEventListener(MEDIA_CACHE_CHANGED,refresh);
    return()=>{live=false;window.removeEventListener(MEDIA_CACHE_CHANGED,refresh);};
  },[kind]);
  const [filter,setFilter]=useState("");
  const [selecting, setSelecting] = useState(false), [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState(""), [busy, setBusy] = useState(false), [notice, setNotice] = useState("");
  const visible = host.library.filter(e => kind === "history" ? !!e.lastProgress : kind === "tracking" ? e.tracking : kind === "legacy" && e.favorite)
    .filter(e => host.prefs.mature || !host.plugins.find(p => p.meta.id === e.pluginId)?.meta.mature)
    .filter(e=>e.item.title.toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase()))
    .sort((a, b) => kind === "history" ? (b.lastProgress?.at || 0) - (a.lastProgress?.at || 0) : b.updatedAt - a.updatedAt);
  const cachedVisible=cached.filter(e=>(host.prefs.mature||!e.mature&&(!host.privacyGreen||host.plugins.some(p=>p.meta.id===e.pluginId))) && (e.title+" "+e.episodeLabel).toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase()));
  const selectedCached=cachedVisible.filter(entry=>selectedCache.has(entry.id));
  const visibleDownloads=downloads.filter(job=>{
    const plugin=host.plugins.find(source=>source.meta.id===job.pluginId);
    return !!plugin&&(host.prefs.mature||!plugin.meta.mature)&&(job.title+" "+job.label).toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase());
  });
  const selectableIds=[...cachedVisible.map(entry=>entry.id),...visibleDownloads.filter(job=>job.phase!=="removing").map(job=>downloadSelectionId(job.key))];
  const selectedDownloads=visibleDownloads.filter(job=>job.phase!=="removing"&&selectedCache.has(downloadSelectionId(job.key)));
  const selectedCount=selectedCached.length+selectedDownloads.length;
  const allCachedSelected=selectableIds.length>0&&selectedCount===selectableIds.length;
  const beginCacheSelection=(ids:string[])=>{setSelectingCache(true);setSelectedCache(new Set(ids));};
  const runCacheAction=async (action:()=>Promise<void>)=>{
    if(cacheActionRef.current)return;
    cacheActionRef.current=true;setCacheBusy(true);setError("");setNotice("");
    try{await action();}
    catch(e){setError(e instanceof Error?e.message:pluginError(e));}
    finally{cacheActionRef.current=false;setCacheBusy(false);}
  };
  const deleteCached=(entries:CachedMedia[])=>void runCacheAction(async ()=>{
    if(!selectedCount||!window.confirm(`删除选中的 ${selectedCount} 项？选中的下载任务会取消；点赞、观看记录和已存入相册的视频不会被删除。`))return;
    const removed=new Set<string>();
    let failure="";
    for(const entry of entries){
      try{await pluginCommand("media.offline.remove",{id:entry.id});removed.add(entry.id);}
      catch(e){if(!failure)failure=pluginError(e);}
    }
    for(const job of selectedDownloads)await removeOfflineJob(job.key);
    const remainingJobs=new Set(downloadRows().map(job=>job.key));
    const removedJobs=selectedDownloads.filter(job=>!remainingJobs.has(job.key));
    setSelectedCache(current=>{
      const next=new Set(current);
      for(const id of removed)next.delete(id);
      for(const job of removedJobs)next.delete(downloadSelectionId(job.key));
      return next;
    });
    if(removed.size){
      setCached(current=>current.filter(entry=>!removed.has(entry.id)));
      window.dispatchEvent(new Event(MEDIA_CACHE_CHANGED));
    }
    const removedCount=removed.size+removedJobs.length;
    setNotice(removedCount?`已删除 ${removedCount} 项。`:"");
    if(removedCount<selectedCount)setError(`${selectedCount-removedCount} 项删除失败${failure?"："+failure:"，可以重新选择再试"}`);
  });
  const exportCached=(entries:CachedMedia[],batch=false)=>void runCacheAction(async ()=>{
    if(!entries.length)return;
    if(!batch){
      setNotice(await saveCachedPhoto(entries[0]));
      return;
    }
    const {saved,skipped,failed,firstError}=await saveCachedPhotos(entries,(_entry,index,total)=>{

      setNotice(`正在存到相册 (${index}/${total})…`);
    });
    setNotice(`已存到相册 ${saved} 个视频。${skipped?` 跳过 ${skipped} 个分段缓存。`:""}`);
    if(failed)setError(`${failed} 个保存失败：${firstError}`);
  });
  const liked = host.likedEpisodes
    .filter(e => host.prefs.mature || !host.plugins.find(p => p.meta.id === e.pluginId)?.meta.mature)
    .filter(e => (e.title + " " + e.episodeLabel).toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase()));
  const selectedEntries = visible.filter(entry => selected.includes(libraryKey(entry.pluginId, entry.mediaId)));
  const removeHistory = async (all: boolean) => {
    if (!window.confirm(all ? "清空本机观看历史？收藏不会被删除。" : `删除选中的 ${selectedEntries.length} 条观看历史？收藏不会被删除。`)) return;
    setBusy(true); setError("");
    try {
      if (all) await pluginCommand("library.history.clear");
      else await pluginCommand("library.history.remove", { items: selectedEntries.map(({pluginId,mediaId}) => ({pluginId,mediaId})) });
      clearHomeHistory(all ? undefined : selectedEntries);
      clearHomeDwell(all ? undefined : selectedEntries);
      await host.refreshLibrary(); setSelected([]); setSelecting(false);
    } catch (e) { setError(pluginError(e)); } finally { setBusy(false); }
  };
  const checkUpdates = async () => {
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await host.checkTracking(true);
      setNotice(result?.checked ? `已检查 ${result.checked} 部，${result.changed} 部有更新` : "暂无可以检查更新的追更作品");
      if (result?.errors.length) setError(result.errors.join("；"));
    } catch (e) { setError(pluginError(e)); } finally { setBusy(false); }
  };
  const accounts = host.sources.filter(p => p.methods.includes("auth.getProfile") || p.methods.includes("library.listMedia"));

  return <div className="hpp-scroll hpp-library-pane" data-side={side} inert={!active} aria-hidden={!active||undefined}>
    <div className="hpp-content">
    {isMobile&&pluginEntry}<div className="library-control-bar">{!isMobile&&tabs}
<input className="library-filter" aria-label="筛选片库作品" placeholder="筛选片库作品…" value={filter} onChange={e=>{setFilter(e.target.value);if(kind==="cached")setSelectedCache(new Set());}} disabled={kind==="cached"&&cacheBusy} hidden={kind==="cloud"}/><span className="library-count" hidden={kind==="cloud"}>{kind==="liked"?liked.length:kind==="cached"?cachedVisible.length:visible.length} {kind==="history"?"条记录":kind==="liked"||kind==="cached"?"集":"部作品"}{isMobile?" · 仅保存在本机":""}</span>      <div className="hpp-library-toolbar" hidden={kind==="cloud"}>{kind==="tracking"?<button disabled={busy||!visible.length} onClick={()=>void checkUpdates()}>{busy?"检查中…":"检查更新"}</button>:kind==="history"?<>{selecting?<><button disabled={busy} onClick={()=>setSelected(visible.slice(0,500).map(e=>libraryKey(e.pluginId,e.mediaId)))}>{visible.length>500?"选择前 500 条":"全选当前列表"}</button><button disabled={busy||!selectedEntries.length} onClick={()=>void removeHistory(false)}>删除所选 ({selectedEntries.length})</button><button disabled={busy} onClick={()=>{setSelecting(false);setSelected([]);}}>取消选择</button></>:<><button disabled={busy||!visible.length} onClick={()=>setSelecting(true)}>选择历史</button><button disabled={busy||!visible.length} onClick={()=>void removeHistory(true)}>清空观看历史</button></>}</>:null}</div></div>
    {active&&pickedSeries&&createPortal(
      <CachedSeriesSheet show={pickedSeries} close={()=>setPickedSeries(undefined)} onPlay={entry=>{setPickedSeries(undefined);openCached(entry);}}/>,
      document.querySelector(".win-root")??document.body,
    )}
    <Notice error={error || host.error}/>{notice && <p role="status">{notice}</p>}
    {kind === "cloud" ? <><p className="hpp-library-caption">登录各片源，查看它们的收藏与观看记录。</p>{accounts.map(p=><Account active={active} key={p.meta.id+p.revision} plugin={p} open={open} manage={()=>manage(p.meta.id)}/>)}{!accounts.length&&<div className="hpp-empty"><IUser size={36}/><h2>还没有可用的片源账号</h2><p>添加支持账号或云端片库的数据源后，即可在这里查看。</p><button onClick={()=>manage()}>前往插件中心</button></div>}</> : kind==="cached" ? <>
      {selectingCache&&<div className="hpp-cached-selection-tools" role="group" aria-label="所选缓存的批量操作">
        <span>已选 {selectedCount} 个</span>
        <button type="button" disabled={cacheBusy||!selectableIds.length} onClick={()=>setSelectedCache(allCachedSelected?new Set():new Set(selectableIds))}>{allCachedSelected?"取消全选":"全选"}</button>
        <button type="button" disabled={cacheBusy||!selectedCached.length} onClick={()=>exportCached(selectedCached,true)}>存到相册</button>
        <button type="button" className="hpp-cached-delete" disabled={cacheBusy||!selectedCount} onClick={()=>deleteCached(selectedCached)}>删除所选</button>
        <button className="hpp-cached-done" type="button" disabled={cacheBusy} onClick={()=>{setSelectingCache(false);setSelectedCache(new Set());}}>完成</button>
      </div>}
      <h2 className="library-grid-title">已缓存视频</h2>
      {cachedVisible.length ? <CachedPosterWall active={active} items={cachedVisible} open={show=>setPickedSeries(cachedSeries(cached.filter(entry=>entry.pluginId===show.artwork.pluginId&&entry.mediaId===show.artwork.mediaId))[0]??show)} beginSelection={beginCacheSelection} busy={cacheBusy} selection={selectingCache?selectedCache:undefined} toggle={toggleCached}/> :
        <div className="hpp-empty"><IGrid size={38}/><h2>{filter.trim()?"没有符合筛选的缓存":"暂无已缓存视频"}</h2>{!filter.trim()&&!visibleDownloads.length&&<p>长按播放器里的爱心，可缓存当前集。</p>}</div>}
      <DownloadPosterWall active={active} jobs={visibleDownloads} busy={cacheBusy} selection={selectingCache?selectedCache:undefined} toggle={toggleCached} beginSelection={beginCacheSelection}/>
    </> : kind==="liked" ? <>
      <h2 className="library-grid-title">点赞的单集</h2>
      {liked.length ? <ul className="hpp-local-library hpp-liked-wall">{liked.map(entry=><li className="hpp-local-entry" key={likedEpisodeKey(entry)}>
        <button className="hpp-library-cover" disabled={!host.sources.some(p=>p.meta.id===entry.pluginId)} onClick={()=>openEpisode(entry.pluginId,entry.mediaId,{playlistId:entry.playlistId,episodeId:entry.episodeId})}>
          <div className="hpp-poster"><CollectionPoster pluginId={entry.pluginId} mediaId={entry.mediaId} title={entry.title} episodeId={entry.episodeId}/>{entry.episodeLabel&&<small>{entry.episodeLabel}</small>}</div>
          <h3 title={entry.title}>{entry.title}</h3>
        </button>
        <LibraryMenu title="点赞操作" label={`管理点赞 · ${entry.title} ${entry.episodeLabel}`}>
          {close=><button aria-label={`取消点赞 · ${entry.title} ${entry.episodeLabel}`} onClick={()=>{close();host.toggleEpisodeLike(entry);}}>取消点赞</button>}
        </LibraryMenu>
      </li>)}</ul> : <div className="hpp-empty"><IHeart size={38}/><h2>还没有点赞的单集</h2><p>在播放器点赞，只会保存当前这集。</p></div>}
    </> : <>
      {kind==="tracking"&&<p className="hpp-library-caption">每天在 App 打开时自动检查已追更的作品。</p>}
      <h2 className="library-grid-title">{kind==="history"?"观看历史":kind==="tracking"?"追更中的作品":"旧版收藏"}</h2><section className={"hpp-local-library"+(kind==="history"?" library-history":"")}>{visible.map(entry=><LibraryCard key={libraryKey(entry.pluginId,entry.mediaId)} entry={entry} open={(pid,mid)=>{const show=kind==="history"?cachedSeries(cached.filter(entry=>entry.pluginId===pid&&entry.mediaId===mid&&(host.prefs.mature||!entry.mature)))[0]:undefined;if(show)setPickedSeries(show);else open(pid,mid);}} hasOffline={kind==="history"&&cached.some(item=>item.pluginId===entry.pluginId&&item.mediaId===entry.mediaId&&(host.prefs.mature||!item.mature))} history={kind==="history"} fail={setError} selection={kind==="history"&&selecting?{checked:selected.includes(libraryKey(entry.pluginId,entry.mediaId)),disabled:busy||selected.length>=500&&!selected.includes(libraryKey(entry.pluginId,entry.mediaId)),change:checked=>setSelected(old=>checked?[...old,libraryKey(entry.pluginId,entry.mediaId)]:old.filter(key=>key!==libraryKey(entry.pluginId,entry.mediaId)))}:undefined}/>)}</section>
      {!visible.length&&<div className="hpp-empty">{kind==="history"?<IHist size={38}/>:<IStar size={38}/>}<h2>{kind==="history"?"你的下一段故事，从这里继续":kind==="tracking"?"还没有追更作品":"没有旧收藏"}</h2><p>{kind==="history"?"播放过的作品与观看进度会自动保存。":"在播放器点收藏，就会追更整部作品。"}</p></div>}
    </>}
  </div></div>;
}
function LibraryCard({entry,open,history,fail,compact=false,selection,hasOffline=false}:{compact?:boolean;hasOffline?:boolean;entry:LibraryEntry;open:OpenMedia;history:boolean;fail:(error:string)=>void;selection?:{checked:boolean;disabled:boolean;change:(checked:boolean)=>void}}) {
  const host=useHost(),plugin=host.sources.find(p=>p.meta.id===entry.pluginId),installed=host.plugins.find(p=>p.meta.id===entry.pluginId);
  const entryView=useRef<HTMLElement>(null);
  const progress=entry.lastProgress;
  const [historyInfo,setHistoryInfo]=useState<Awaited<ReturnType<typeof readEpisodeMetadata>>>();
  const details = (history || entry.tracking) && installed ? peekMetadata<MediaDetail>(installed, "media.getDetail", { id: entry.mediaId }) : undefined;
  useEffect(()=>{
    setHistoryInfo(undefined);
    if (!(history || entry.tracking) || !plugin || !progress || (progress.episodeNumber!==undefined && (progress.durationSec ?? 0)>0 && entry.item.episodeCount!==undefined)) return;
    let live=true;
    const fetch=()=>{void readEpisodeMetadata(plugin,entry.mediaId,progress.episodeId,progress.playlistId,()=>live).then(info=>{if(live)setHistoryInfo(info);}).catch(()=>{});};
    if (!entryView.current || typeof IntersectionObserver==="undefined") { fetch(); return ()=>{live=false;}; }
    const observer=new IntersectionObserver(entries=>{
      if(entries.some(e=>e.isIntersecting)){observer.disconnect();fetch();}
    },{rootMargin:"120px"});
    observer.observe(entryView.current);
    return ()=>{live=false;observer.disconnect();};
  },[history,entry.tracking,plugin?.meta.id,plugin?.revision,entry.mediaId,entry.item.episodeCount,progress?.episodeId,progress?.playlistId,progress?.episodeNumber,progress?.durationSec]);
  const knownEpisode = progress && (historyInfo?.match || episodeInDetail(details,progress.episodeId,progress.playlistId));
  const episodeNumber = progress?.episodeNumber ?? knownEpisode?.episodeNumber ?? knownEpisode?.index;
  const episodeCount = details?.episodeCount ?? entry.item.episodeCount ?? historyInfo?.count;
  const totalSeconds = progress?.durationSec || knownEpisode?.durationSec || historyInfo?.singleDuration || (episodeCount===1 ? entry.item.durationSec : undefined);
  const fraction = progress?.completed ? 1 : progress && totalSeconds ? Math.min(1,progress.positionSec/totalSeconds) : undefined;
  const historyBadge = progress ? [
    episodeCount !== 1 && episodeNumber !== undefined ? `第 ${episodeNumber} 集` : "",
    progress.completed ? "已看完" : progress.positionSec > 0 ? fmtTime(progress.positionSec) : "从头播放",
  ].filter(Boolean).join(" · ") : "";
  const latestCount=episodeCount ?? (entry.item.status==="finished"?details?.totalEpisodes ?? entry.item.totalEpisodes:undefined);
  const latestTracking=entry.latestLabel || (latestCount ? (entry.item.status==="finished" ? `全 ${latestCount} 集` : `更新至第 ${latestCount} 集`) : "追更中");
  const trackingBadge=progress ? [episodeNumber!==undefined&&episodeCount!==1?`已看至第 ${episodeNumber} 集`:"已观看",progress.completed?"已看完":progress.positionSec>0?fmtTime(progress.positionSec):""].filter(Boolean).join(" · ") : "未观看";
  const disabled = !hasOffline&&!plugin?.methods.includes("media.getDetail");
  return <article ref={entryView} className={"hpp-local-entry"+(compact?" library-tracking-card":"")}>
    {selection&&<label className="history-selection"><input type="checkbox" aria-label={"选择历史 · "+entry.item.title} checked={selection.checked} disabled={selection.disabled} onChange={e=>selection.change(e.target.checked)}/><span className="sr-only">选择</span></label>}
    <button className="hpp-library-cover" aria-label={history ? "继续观看" : "查看作品"} title={history ? `${entry.item.title} · ${historyBadge}` : undefined} disabled={disabled} onClick={()=>open(entry.pluginId,entry.mediaId)}>
      <div className="hpp-poster">
        <CollectionPoster pluginId={entry.pluginId} mediaId={entry.mediaId} title={entry.item.title} asset={entry.item.cover} episodeId={entry.item.entryEpisodeId} mediaType={entry.item.type}/>
        {entry.tracking && !history && <small className="library-tracking-update">{latestTracking}</small>}
        {history || entry.tracking ? <div className="library-history-badge">{!plugin&&!hasOffline ? "来源不可用" : history ? historyBadge : trackingBadge}</div>
          : !compact && <small>{!plugin?"来源不可用":"已收藏"}</small>}
        {(history || entry.tracking) && <div className="library-cover-progress" role={fraction!==undefined?"progressbar":undefined} aria-hidden={fraction===undefined || undefined} aria-label={fraction!==undefined?"观看进度":undefined} aria-valuenow={fraction!==undefined?Math.round(fraction*100):undefined}><i style={{width:`${(fraction ?? 0)*100}%`}}/></div>}
      </div>
      <h3 title={entry.item.title}>{entry.item.title}</h3>
    </button>
    {!history&&<p className="hpp-muted">{installed?.meta.name||"来源已移除"}</p>}
    {compact&&<button className="primary library-continue" disabled={disabled} onClick={()=>open(entry.pluginId,entry.mediaId)}>{progress?"继续观看":"查看作品"}</button>}
    {!selection&&<LibraryMenu label={"管理作品 · "+entry.item.title}>{close=><>
      {entry.tracking&&<button onClick={()=>{close();void host.put(entry.pluginId,entry.item,{tracking:false,latestLabel:""}).catch(e=>fail(pluginError(e)));}}>取消追更</button>}
      {entry.favorite&&<button onClick={()=>{close();void host.put(entry.pluginId,entry.item,{favorite:false}).catch(e=>fail(pluginError(e)));}}>取消本地收藏</button>}
      <AssociatedSources entry={entry} open={(...args)=>{close();open(...args);}}/>
    </>}</LibraryMenu>}
  </article>;
}
function AssociatedSources({ entry, open }: { entry: LibraryEntry; open: OpenMedia }) {
  const host = useHost(), request = usePluginRequests(), [expanded, setExpanded] = useState(false);
  const [sources, setSources] = useState<LibraryEntry[]>([]), [error, setError] = useState("");
  useEffect(() => {
    if (!expanded) return;
    let live = true;
    void request<LibraryEntry[]>("library.sources.get", { pluginId: entry.pluginId, mediaId: entry.mediaId }).then(result => { if (live) setSources(result); }).catch(e => { if (live) setError(pluginError(e)); });
    return () => { live = false; request.cancelAll(); };
  }, [expanded, entry.pluginId, entry.mediaId, request]);
  return <div><button aria-expanded={expanded} onClick={() => setExpanded(v => !v)}>关联来源</button>{expanded && <><Notice error={error}/>{sources.filter(e => host.prefs.mature || !host.plugins.find(p => p.meta.id === e.pluginId)?.meta.mature).map(source => {
    const plugin = host.sources.find(p => p.meta.id === source.pluginId);
    return <p key={libraryKey(source.pluginId, source.mediaId)}><button disabled={!plugin?.methods.includes("media.getDetail")} onClick={() => open(source.pluginId, source.mediaId)}>{source.item.title} · {plugin?.meta.name || source.pluginId}{plugin ? "" : " · 来源不可用"}</button></p>;
  })}{!sources.length && !error && <p className="hpp-muted">尚未关联其他来源</p>}</>}</div>;
}
function Account({ plugin: p, open, manage, active }: { active:boolean; plugin: InstalledPlugin; open: OpenMedia; manage: () => void }) {
  const request = usePluginRequests(), epoch = useRef(0);
  const [profile, setProfile] = useState<UserProfile | null>(null), [error, setError] = useState("");
  const avatar = useAssetUrls(p.meta.id, profile?.avatar ? [profile.avatar] : []);
  const getProfile = () => {
    const n = ++epoch.current;
    if (p.methods.includes("auth.getProfile")) void request<UserProfile | null>("call", { id: p.meta.id, method: "auth.getProfile", args: {} }).then(r => { if (n === epoch.current) setProfile(r); }).catch(e => { if (n === epoch.current) setError(pluginError(e)); });
  };
  useEffect(() => { if(!active)return;getProfile(); return () => { epoch.current++; }; }, [p.meta.id,active]);
  useEffect(() => onPluginAuthFailure(f => { if (f.id === p.meta.id) { epoch.current++; setProfile(null); if (!f.silent) setError(f.message); } }), [p.meta.id]);
  useEffect(() => onPluginAuthSuccess(id => { if (id === p.meta.id) { setError(""); getProfile(); } }), [p.meta.id]);
  return <section className="hpp-account"><div className="hpp-section-title"><h3>{p.meta.name}</h3><button onClick={manage}>账号与操作</button></div><Notice error={error}/>{profile ? <div className="hpp-profile">{avatar[0] && <img src={avatar[0]} alt=""/>}<strong>{profile.name}</strong><p>{profile.description}</p></div> : p.methods.includes("auth.getProfile") && <p className="hpp-muted">未登录此插件</p>}
    {p.methods.includes("library.listMedia") && (!p.methods.includes("auth.getProfile") || profile) && <CloudLibrary plugin={p} open={open}/>}
  </section>;
}
