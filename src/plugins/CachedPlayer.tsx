import {finishHomeTitle} from "./homeWatchState";
import { uniqueEpisodeLists, usePlayedEpisodes, notifyEpisodePlayed } from "./playedEpisodes";
import {recordPrivacyVisit,usePrivacyPlaybackProbe,type PrivacyVisit} from "../privacyPlayback";
import {createPortal} from "react-dom";
import {useCachedCover} from "./CachedCover";
import {useEffect,useMemo,useRef,useState} from "react";
import {pluginCommand,pluginError,releaseMedia,type PreparedMedia} from "./client";
import {likedEpisodeKey,useHost,type LocalProgress} from "./HostContext";
import {episodeNeighbor,sameSeriesEpisode,seriesEpisodeRows,type CachedSeriesPlayback,type SeriesEpisode} from "./cachedEpisodeRows";
import type {Episode,MediaDetail,Page,Playlist} from "./protocol";
import {initialPlaybackSelection,rememberPlaybackSelection} from "./playbackSelection";
import {cachedSeriesDetail} from "./mediaCache";
import CachedSeriesSheet from "./CachedSeriesSheet";
import {readMetadata} from "./metadataCache";
import {usePluginRequests} from "./usePluginRequests";
import {useStore} from "../store";
import Feed from "../components/Feed";
import ExternalPlayback from "./ExternalPlayback";
import OfflineEpisodePanel from "./OfflineEpisodePanel";
import {enqueueOfflineEpisodes,readOfflineEpisodes,rememberCacheCurrent,offlineDetailSnapshot,type OfflineWork} from "./offlineQueue";
import {captureVideoPosterStill,readVideoPosterStill,rememberVideoPosterStill,videoPosterKey} from "./VideoPosterStill";
import {IDownload} from "../icons";

type Progress={position:number;duration?:number;completed:boolean;started:boolean;dirty:boolean;at:number};
const makeProgress=(episode:SeriesEpisode):Progress=>({position:0,duration:episode.durationSec,completed:false,started:false,dirty:false,at:0});

export default function CachedPlayer({entry,active,onBack}:{entry:CachedSeriesPlayback;active:boolean;onBack:()=>void}) {
  const app=useStore(), host=useHost(), request=usePluginRequests();
  const library=useRef(host);library.current=host;
  const {show:{artwork,episodes},start}=entry,{pluginId,mediaId}=artwork;
  const playedEpisode=usePlayedEpisodes(pluginId,mediaId,active);
  const source=host.sources.find(item=>item.meta.id===pluginId&&item.methods.includes("media.resolvePlayback")&&["ready","unloaded"].includes(item.status));
  const [detailOpen,setDetailOpen]=useState(false);
  const restoredPosition=useRef(entry.resumeAt);
  const [detail,setDetail]=useState(()=>entry.detail??cachedSeriesDetail(episodes)),[target,setTarget]=useState(start),[round,setRound]=useState(0);
  const [loaded,setLoaded]=useState<{target:SeriesEpisode;media?:PreparedMedia;error?:string}>();
  const [notice,setNotice]=useState(""),[auto,setAuto]=useState(0);
  const present=useRef(true), switchPending=useRef(false), refreshAttempted=useRef(false);
  const current=useRef({episode:start,state:makeProgress(start)});
  const write=useRef(Promise.resolve()),selection=useRef(initialPlaybackSelection(pluginId));
  const details=useRef(detail);details.current=detail;
  const playing=loaded?.target===target?loaded.media:undefined, failure=loaded?.target===target?loaded.error:undefined;
  const fallbackPoster=useCachedCover(artwork.id,artwork.coverType,active&&!artwork.posterUrl,undefined,source,mediaId);
  const posterKey=source?videoPosterKey(source,mediaId):JSON.stringify([pluginId,mediaId]);
  const [videoStill,setVideoStill]=useState<string>();
  const originalPoster=artwork.posterUrl??fallbackPoster??undefined;
  const poster=originalPoster??videoStill??readVideoPosterStill(posterKey);
  const progressKey=(row:SeriesEpisode)=>({pluginId,mediaId,playlistId:row.archive?.playlistId??row.playlistId,episodeId:row.episodeId});

  const privateVisit=():PrivacyVisit|undefined=>{
    const {episode,state}=current.current;
    if(!state.started||state.completed)return;
    return {kind:"cached",...progressKey(episode),positionSec:Math.max(0,state.position)};
  };
  usePrivacyPlaybackProbe(app.privacyPlayback,active&&host.privacyGuard&&!host.privacyGreen,privateVisit);

  const save=()=>{
    const {episode,state}=current.current;
    if(!state.started||!state.dirty)return;
    state.dirty=false;state.at=Date.now();
    if(host.privacyGuard&&!host.privacyGreen)recordPrivacyVisit(privateVisit());
    const snapshot={...progressKey(episode),episodeNumber:episode.number,positionSec:state.completed?0:state.position,durationSec:state.duration,completed:state.completed,played:true};
    const store=async()=>{
      if(!library.current.library.some(item=>item.pluginId===pluginId&&item.mediaId===mediaId)){
        const d=details.current;
        await pluginCommand("library.put",{pluginId,item:d??{id:mediaId,title:artwork.title,description:artwork.description,year:artwork.year}});
      }
      await pluginCommand("library.progress.set",snapshot);
      notifyEpisodePlayed(pluginId,mediaId,snapshot.playlistId,snapshot.episodeId);
      await library.current.refreshLibrary();
    };
    write.current=write.current.then(store).catch(()=>{state.dirty=true;});
  };
  const currentPlaylist=(d?:MediaDetail)=>{
    if(target.playlistId||!d)return target.playlistId;
    const matches=d.playlists.filter(list=>list.episodes.some(ep=>ep.id===target.episodeId));
    return matches.length===1&&!d.playlists.some(list=>list.next)?matches[0].id:undefined;
  };
  const rowsFor=(d?:MediaDetail)=>seriesEpisodeRows(episodes,d?.playlists??[],currentPlaylist(d),!!source);
  const rows=rowsFor(detail);
  const rowList=detail?.playlists.find(candidate=>candidate.id===currentPlaylist(detail));
  const before=episodeNeighbor(rows,target,-1),after=episodeNeighbor(rows,target,1);
  const canPage=!!source?.methods.includes("media.listEpisodes")&&!!rowList?.next;

  useEffect(()=>{
    if(!active)return;
    present.current=true;app.setWatching(true);
    const persist=()=>{if(document.hidden)save();};
    document.addEventListener("visibilitychange",persist);
    return()=>{present.current=false;app.setWatching(false);document.removeEventListener("visibilitychange",persist);save();};
  },[active]);
  useEffect(()=>{
    if(!notice)return;
    const timer=window.setTimeout(()=>setNotice(""),2400);
    return()=>window.clearTimeout(timer);
  },[notice]);
  useEffect(()=>{
    if(!active||!source?.methods.includes("media.getDetail"))return;
    const before=details.current;
    let live=true;
    void readMetadata<MediaDetail>(source,"media.getDetail",{id:mediaId},false,false).then(d=>{if(live&&details.current===before){details.current=d;setDetail(d);}
      if(live&&!cachedSeriesDetail(episodes)){
        void pluginCommand("media.offline.detail",{id:artwork.id,detail:offlineDetailSnapshot(d)},{notifyAuth:false}).catch(()=>{});
      }}).catch(()=>{});
    return()=>{live=false;};
  },[active,source?.revision,source?.endpoint?.url,mediaId]);
  const onlineRevision=target.archive?undefined:source?.revision;
  const onlineEndpoint=target.archive?undefined:source?.endpoint?.url;
  useEffect(()=>{
    if(!active)return;
    let live=true,opened:string|undefined;
    const capture=current.current;
    const wantPosition=!capture.state.started;
    setLoaded(undefined);
    const offline=target.archive;
    const prepare=()=>{
      if(offline)return pluginCommand<PreparedMedia>("media.offline.open",{id:offline.id});
      if(!source||!target.canStream)return Promise.reject({message:"片源不可用，仍可切换到已下载的集。"});
      const {serverId,...options}=selection.current;
      return request<PreparedMedia>("media.prepare",{id:pluginId,...options,args:{mediaId,playlistId:target.playlistId,episodeId:target.episodeId,serverId,reason:round?"refresh":"play"}});
    };
    const readProgress=()=>wantPosition?pluginCommand<LocalProgress|null>("library.progress.get",progressKey(target),{notifyAuth:false}):Promise.resolve(null);
    void Promise.allSettled([prepare(),write.current.then(readProgress)]).then(([result,saved])=>{
      if(result.status==="rejected"){if(live)setLoaded({target,error:pluginError(result.reason)});return;}
      if(!live){releaseMedia(result.value.sessionId);return;}
      if(wantPosition){
        const restored=target===start?restoredPosition.current:undefined;
        if(restored!==undefined){capture.state.position=restored;restoredPosition.current=undefined;}
        else if(saved.status==="fulfilled")capture.state.position=saved.value?.completed?0:saved.value?.positionSec??0;
        if(saved.status==="fulfilled")capture.state.duration=saved.value?.durationSec??target.durationSec;
      }
      if(!offline)selection.current=rememberPlaybackSelection(result.value,selection.current);
      opened=result.value.sessionId;setLoaded({target,media:result.value});
    });
    return()=>{live=false;if(opened)releaseMedia(opened);if(!offline)request.cancelAll();};
  },[active,target,round,onlineRevision,onlineEndpoint]);

  const choose=(row:SeriesEpisode)=>{
    if(!present.current||sameSeriesEpisode(target,row))return;
    save();refreshAttempted.current=false;setNotice("");
    current.current={episode:row,state:makeProgress(row)};
    setRound(0);setTarget(row);
  };
  const step=async (direction:-1|1)=>{
    if(switchPending.current||(!playing&&!failure))return;
    switchPending.current=true;
    try{
      let libraryDetail=details.current;
      let list=libraryDetail?.playlists.find(p=>p.id===currentPlaylist(libraryDetail));
      let neighbor=episodeNeighbor(rowsFor(libraryDetail),target,direction);
      const knownOnline=new Set(list?.episodes.map(ep=>ep.id));
      const needsPage=()=>!knownOnline.has(target.episodeId)||(direction===1&&(!neighbor||!knownOnline.has(neighbor.episodeId)));
      const cursors=new Set<string>();
      // Preserve the online order when the next page hasn't been loaded yet.
      while(source?.methods.includes("media.listEpisodes")&&libraryDetail&&list?.next&&needsPage()&&!cursors.has(list.next)&&cursors.size<12){
        const cursor=list.next;cursors.add(cursor);
        const page:Page<Episode>=await request.read(source,"media.listEpisodes",{mediaId,playlistId:list.id,cursor,limit:100});
        if(!present.current||current.current.episode!==target)return;
        const merged:Playlist={...list,next:page.next&&!cursors.has(page.next)?page.next:null,
          episodes:[...list.episodes,...page.items.filter(ep=>{if(knownOnline.has(ep.id))return false;knownOnline.add(ep.id);return true;})]};
        list=merged;
        libraryDetail={...libraryDetail,playlists:libraryDetail.playlists.map(p=>p.id===merged.id?merged:p)};
        details.current=libraryDetail;setDetail(libraryDetail);
        neighbor=episodeNeighbor(rowsFor(libraryDetail),target,direction);
      }
      if(neighbor&&current.current.episode===target)choose(neighbor);
      else if(current.current.episode===target)setNotice(direction>0?"没有可播放的下一集":"没有可播放的上一集");
    }catch(error){
      const local=episodeNeighbor(rowsFor(details.current).filter(row=>row.archive||sameSeriesEpisode(row,target)),target,direction);
      if(local?.archive&&current.current.episode===target)choose(local);
      else if(present.current&&current.current.episode===target)setNotice(pluginError(error));
    }finally{switchPending.current=false;}
  };
  const preview=(row?:SeriesEpisode)=>row?{title:row.label,poster}:undefined;
  const canonicalEpisodeLists=useMemo(()=>uniqueEpisodeLists(detail?.playlists),[detail?.playlists]);
  const hasPlayedEpisode=(row:SeriesEpisode)=>playedEpisode(progressKey(row).playlistId,row.episodeId,canonicalEpisodeLists.get(row.episodeId));
  const ready=!!playing&&!playing.choices.external;
  const capture=()=>playing&&current.current.episode===target?current.current.state:undefined;
  const asEpisode=(row:SeriesEpisode,index:number):Episode=>({
    id:row.episodeId,index:row.number??index+1,episodeNumber:row.number,label:row.label,durationSec:row.durationSec,locked:!row.archive&&!row.canStream,
  });
  const cacheInitial=rows.filter(row=>!row.playlistId||row.playlistId===rowList?.id||row.playlistId===target.playlistId).map(asEpisode);
  const loadCacheSeries=async()=>{
    const lists=details.current?.playlists??[];
    let list=lists.find(p=>p.id===currentPlaylist(details.current));
    if(!list&&source&&(!details.current||!target.playlistId)){
      const d=await readMetadata<MediaDetail>(source,"media.getDetail",{id:mediaId},false,false);
      list=d.playlists.find(p=>p.id===currentPlaylist(d));
    }
    if(!list||!source)return {id:target.playlistId,episodes:cacheInitial};
    const listId=list.id;
    return {id:listId,episodes:await readOfflineEpisodes(list,source.methods.includes("media.listEpisodes")
      ?cursor=>readMetadata<Page<Episode>>(source,"media.listEpisodes",{mediaId,playlistId:listId,cursor,limit:100},false,false):undefined)};
  };
  const cacheWork=(ep:Episode,playlistId?:string):OfflineWork=>({
    pluginId,mediaId,playlistId,episode:ep,title:detail?.title??artwork.title,
    description:detail?.description??artwork.description,year:detail?.year??artwork.year,cover:detail?.cover,detail,
    selection:{...selection.current},
  });
  const putCache=(works:OfflineWork[])=>{
    if(!source)return;
    const keys=enqueueOfflineEpisodes(works.filter(work=>!work.episode.locked));
    setNotice(keys.length===1?"正在后台缓存本集…":keys.length?`正在后台缓存 ${keys.length} 集…`:"没有新的可缓存分集");
  };
  const likedEpisode={pluginId,mediaId,playlistId:progressKey(target).playlistId??"",episodeId:target.episodeId,
    title:detail?.title??artwork.title,episodeLabel:target.label,tags:detail?.tags};
  const liked=host.likedEpisodes.some(item=>likedEpisodeKey(item)===likedEpisodeKey(likedEpisode));
  const following=host.library.find(item=>item.pluginId===pluginId&&item.mediaId===mediaId)?.tracking??false;
  const cachePanel=<OfflineEpisodePanel pluginId={pluginId} mediaId={mediaId} playlistId={rowList?.id??target.playlistId}
    initial={cacheInitial.length?cacheInitial:[asEpisode(target,0)]} currentId={target.episodeId} load={loadCacheSeries}
    workOf={cacheWork} onQueue={putCache} onRememberCurrent={()=>rememberCacheCurrent(pluginId,mediaId)} canQueue={!!source} initialCached={episodes}/>;
  return <>
    {active&&detailOpen&&createPortal(<CachedSeriesSheet show={entry.show} initialDetail={detail} initialPlaylistId={target.playlistId}
      refresh={false} cachePanel={cachePanel} close={()=>setDetailOpen(false)}
      onPlay={({start})=>{setDetailOpen(false);choose(start);}}/>,document.querySelector(".win-root")??document.body)}
    {playing?.choices.external&&<div className="absolute inset-x-4 top-4 z-50"><ExternalPlayback target={playing.choices.external}/></div>}
    <Feed media={ready?playing:null} preparing={!loaded||loaded.target!==target} active={active&&!detailOpen} viewActive={active} onBack={onBack}
      onOpenDetail={()=>setDetailOpen(true)}
      title={detail?.title??artwork.title} description={detail?.description??artwork.description} episodeLabel={target.label} episodeNumber={target.number}
      episodeCount={detail?.episodeCount??rows.length} poster={poster}
      onVideoDecoded={video=>{
        if(poster||!active||playing?.format!=="progressive"||current.current.state.position>.25||video.currentTime>.25)return;
        const still=captureVideoPosterStill(video);
        if(still){rememberVideoPosterStill(posterKey,still);setVideoStill(still);}
      }} author={target.archive?"已缓存":source?.meta.name??"在线播放"}
      position={current.current.state.position} error={failure} cacheMessage={notice}
      episodeLiked={liked} onEpisodeLike={()=>host.toggleEpisodeLike(likedEpisode,liked?undefined:detail?.cover)}
      favorite={following} onFavorite={()=>void host.put(pluginId,detail??{id:mediaId,title:artwork.title,description:artwork.description},{tracking:!following}).catch(error=>setNotice(pluginError(error)))}
      previousPreview={preview(before)} nextPreview={preview(after)}
      onPreviousEpisode={before||canPage?()=>void step(-1):undefined}
      onNextEpisode={after||canPage?()=>void step(1):undefined}
      autoReturn={{serial:auto,go:()=>void step(1),fromRoute:false}}
      panels={{cache:cachePanel,
      episodes:<div className="hg-episode-picker hpp-cached-detail-episodes"><div className="hg-section-title"><h3>选集</h3><span>{rows.length} 集</span></div><div className="hpp-episodes">{rows.map(row=><button type="button" key={JSON.stringify([row.playlistId,row.episodeId,row.archive?.id])} className={sameSeriesEpisode(row,target)?"selected":undefined}
        data-played={hasPlayedEpisode(row)||undefined} aria-label={row.label+(hasPlayedEpisode(row)?"，已播放过":"")} data-unavailable={!row.archive&&!row.canStream||undefined} disabled={!row.archive&&!row.canStream} aria-pressed={sameSeriesEpisode(row,target)} onClick={()=>choose(row)}>
        <span>{row.number??row.label}</span>{row.archive&&<span className="hpp-offline-download-badge" aria-label="已下载"><IDownload size={13}/></span>}</button>)}</div></div>}}
      onPlaying={()=>{const c=capture();if(!c)return;if(!c.started)notifyEpisodePlayed(pluginId,mediaId,progressKey(target).playlistId,target.episodeId);c.started=true;c.completed=false;c.dirty=true;save();}}
      onPosition={(value,duration)=>{const c=capture();if(!c?.started||c.completed||!Number.isFinite(value))return;
        c.position=Math.max(0,value);if(duration&&Number.isFinite(duration))c.duration=duration;c.dirty=true;
        if(Date.now()-c.at>=10000)save();}}
      onStopped={save}
      onEnded={()=>{const c=capture();if(!c?.started||c.completed)return;c.position=0;c.completed=true;c.dirty=true;save();
        const finale=rowList?.episodes.at(-1);
        const count=Math.max(detail?.episodeCount??0,detail?.totalEpisodes??0);
        if(detail?.id===mediaId && detail.status!=="ongoing" && detail.status!=="upcoming" && rowList && !rowList.next &&
          (!rowList.kind || rowList.kind==="main" || rowList.kind==="dub") && finale?.id===target.episodeId && rowList.episodes.length>=count){
          finishHomeTitle(pluginId,detail,Math.max(count,rowList.episodes.length));
        }
        if(host.prefs.autoNext&&(after||canPage))setAuto(n=>n+1);}}
      onRetry={()=>{setNotice("");save();setRound(n=>n+1);}}
      onFailure={reason=>{
        if(!capture())return;
        save();
        if(!target.archive&&!refreshAttempted.current){refreshAttempted.current=true;setRound(n=>n+1);return;}
        setLoaded({target,error:reason||(target.archive?"本地视频无法播放，文件可能已不完整。":"在线片源暂时无法播放。")});
      }}/>
  </>;
}
