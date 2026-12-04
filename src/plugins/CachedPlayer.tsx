import {useQueuedSwipes} from "./useQueuedSwipes";
import {findHomeContinuation,finishHomeEpisode,finishHomeTitle,homeVisitPosition,appendPlaybackVisit,movePlaybackTrail,type HomeResume} from "./homeWatchState";
import { uniqueEpisodeLists, usePlayedEpisodes, notifyEpisodePlayed } from "./playedEpisodes";
import {recordPrivacyVisit,usePrivacyPlaybackProbe,type PrivacyVisit} from "../privacyPlayback";
import {createPortal} from "react-dom";
import {useCachedCover} from "./CachedCover";
import {useEffect,useMemo,useRef,useState} from "react";
import {pluginCommand,pluginError,releaseMedia,type InstalledPlugin,type PreparedMedia} from "./client";
import {likedEpisodeKey,useHost,type LocalProgress} from "./HostContext";
import {episodeNeighbor,sameSeriesEpisode,seriesEpisodeRows,type CachedSeriesPlayback,type SeriesEpisode} from "./cachedEpisodeRows";
import type {Episode,MediaDetail,MediaItem,Page,Playlist} from "./protocol";
import {initialPlaybackSelection,rememberPlaybackSelection} from "./playbackSelection";
import {cachedSeriesDetail,type CachedMedia} from "./mediaCache";
import CachedSeriesSheet from "./CachedSeriesSheet";
import {readMetadata,storeMetadata} from "./metadataCache";
import {usePluginRequests} from "./usePluginRequests";
import {useHomeRecommendationLookahead,useSeasonLookahead} from "./useSeasonLookahead";
import {crossWorkSeasonOf,crossesExplicitSeasons,findNextSeasonWork,nextVerifiedSeason,sameSeasonNeighbor} from "./seasonContinuation";
import {playbackVisitEpisode,prepareVisitedPlayback,type ExactPlayback} from "./visitedPlayback";
import {useAssetUrls} from "./MediaCards";
import {checkHomeMediaUrl} from "./homeMediaCheck";
import {useStore,type HomeWarmPreview} from "../store";
import Feed from "../components/Feed";
import ExternalPlayback from "./ExternalPlayback";
import OfflineEpisodePanel from "./OfflineEpisodePanel";
import {enqueueOfflineEpisodes,readOfflineEpisodes,rememberCacheCurrent,offlineDetailSnapshot,type OfflineWork} from "./offlineQueue";
import {captureVideoPosterStill,readVideoPosterStill,rememberVideoPosterStill,videoPosterKey} from "./VideoPosterStill";
import {IDownload} from "../icons";

type Progress={position:number;duration?:number;completed:boolean;started:boolean;dirty:boolean;at:number};
const makeProgress=(episode:SeriesEpisode):Progress=>({position:0,duration:episode.durationSec,completed:false,started:false,dirty:false,at:0});

export default function CachedPlayer({entry,active,onBack}:{entry:CachedSeriesPlayback;active:boolean;onBack:()=>void}) {
  const app=useStore(), host=useHost(), request=usePluginRequests(), seasonRequest=usePluginRequests();
  const library=useRef(host);library.current=host;
  const {show:original,start}=entry;
  const [work,setWork]=useState<{pluginId:string;mediaId:string;detail:MediaDetail}>();
  const {pluginId,mediaId}=work??original.artwork;
  const originalWork=pluginId===original.artwork.pluginId&&mediaId===original.artwork.mediaId;
  const artwork=original.artwork, episodes=originalWork?original.episodes:[];
  const preparedForTarget=useRef<{row:SeriesEpisode;media:PreparedMedia} | undefined>(undefined);
  const [restoringEnd,setRestoringEnd]=useState(false),[restorePaused,setRestorePaused]=useState(false);
  const playedEpisode=usePlayedEpisodes(pluginId,mediaId,active);
  const source=host.sources.find(item=>item.meta.id===pluginId&&item.methods.includes("media.resolvePlayback")&&["ready","unloaded"].includes(item.status));
  const [detailOpen,setDetailOpen]=useState(false);
  const restoredPosition=useRef(entry.resumeAt), zeroOnOpen=useRef<SeriesEpisode | undefined>(undefined);
  const [detail,setDetail]=useState(()=>entry.detail??cachedSeriesDetail(episodes)),[target,setTarget]=useState(start),[round,setRound]=useState(0);
  const [loaded,setLoaded]=useState<{target:SeriesEpisode;media?:PreparedMedia;error?:string}>();
  const [notice,setNotice]=useState(""),[auto,setAuto]=useState<{serial:number;go?:()=>void;fromRoute:boolean;title?:string;manual?:boolean}>({serial:0,fromRoute:false});
  const resolvingEnd=useRef(false), queuedEnd=useRef(false), manualEnd=useRef(false);
  const seasonNavigation=useRef(0), checkedSeason=useRef<PreparedMedia | undefined>(undefined), seasonProbe=useRef<AbortController | undefined>(undefined);
  const discardSeason=()=>{
    seasonNavigation.current++;queuedEnd.current=false;manualEnd.current=false;seasonRequest.cancelAll();seasonProbe.current?.abort();seasonProbe.current=undefined;
    const checked=checkedSeason.current;checkedSeason.current=undefined;
    if(checked)releaseMedia(checked.sessionId);
  };
  useEffect(()=>{if(!active||detailOpen)discardSeason();},[active,detailOpen]);
  useEffect(()=>()=>discardSeason(),[]);
  const present=useRef(true), switchPending=useRef(false), refreshAttempted=useRef(false);
  const current=useRef({episode:start,state:makeProgress(start)});
  const write=useRef(Promise.resolve()),selection=useRef(initialPlaybackSelection(pluginId));
  const details=useRef(detail);details.current=detail;
  const playing=loaded?.target===target?loaded.media:undefined, failure=loaded?.target===target?loaded.error:undefined;
  const fallbackPoster=useCachedCover(artwork.id,artwork.coverType,active&&originalWork&&!artwork.posterUrl,undefined,source,mediaId);
  const posterKey=source?videoPosterKey(source,mediaId):JSON.stringify([pluginId,mediaId]);
  const [videoStill,setVideoStill]=useState<string>();
  const workPoster=useAssetUrls(pluginId,detail?.cover?[detail.cover]:[])[0];
  const originalPoster=originalWork?(artwork.posterUrl??fallbackPoster??undefined):workPoster;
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
    const item=details.current;
    const snapshot={...progressKey(episode),episodeNumber:episode.number,positionSec:state.completed?0:state.position,durationSec:state.duration,completed:state.completed,played:true};
    const store=async()=>{
      if(!library.current.library.some(item=>item.pluginId===pluginId&&item.mediaId===mediaId)){
        await pluginCommand("library.put",{pluginId,item:item??{id:mediaId,title:artwork.title,description:artwork.description,year:artwork.year}});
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
  const seasonHint=useSeasonLookahead(source,detail,rowList,target.episodeId,active&&!detailOpen);
  const seasonHintPoster=useAssetUrls(pluginId,seasonHint.target?.detail.cover?[seasonHint.target.detail.cover]:[])[0];
  const warmEpisode=rowList?.episodes.find(ep=>ep.id===target.episodeId);
  const warmRecommendation=useHomeRecommendationLookahead(source,detail,warmEpisode,active&&!detailOpen&&
    rowList?.episodes.at(-1)?.id===target.episodeId&&!rowList.next&&!seasonHint.target);
  const recommendedPreview=!seasonHint.pending&&!seasonHint.target?warmRecommendation:undefined;
  const pinnedRecommendation=useRef<HomeWarmPreview|undefined>(undefined);
  const queuedSwipes=useQueuedSwipes();
  const [neutralAdvance,setNeutralUi]=useState(false);
  const neutralActive=useRef(false);
  const setNeutralAdvance=(next:boolean)=>{neutralActive.current=next;setNeutralUi(next);};
  const [neutralRetry,setNeutralRetry]=useState(false);
  const neutralResolved=useRef(false),neutralStartedHandoff=useRef(false),neutralDeparture=useRef<HomeResume|undefined>(undefined);
  const beginNeutral=()=>{pinnedRecommendation.current=recommendedPreview;neutralDeparture.current=terminalVisit.current??navigationVisit(current.current.state,false);neutralResolved.current=false;neutralStartedHandoff.current=false;setNeutralRetry(false);setNeutralAdvance(true);};
  const reverseNeutral=()=>{pinnedRecommendation.current=undefined;neutralDeparture.current=undefined;discardSeason();if(app.homePreparing)app.cancelHomePreparation();setNeutralAdvance(false);};
  useEffect(()=>{
    if(!neutralAdvance){neutralDeparture.current=undefined;pinnedRecommendation.current=undefined;return;}
    if(app.homePreparing)neutralStartedHandoff.current=true;
    if(!active||detailOpen)setNeutralAdvance(false);
    else if(neutralStartedHandoff.current&&!app.homePreparing)setNeutralRetry(true);
  },[active,detailOpen,neutralAdvance,app.homePreparing]);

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
      if(live&&originalWork&&!cachedSeriesDetail(episodes)){
        void pluginCommand("media.offline.detail",{id:artwork.id,detail:offlineDetailSnapshot(d)},{notifyAuth:false}).catch(()=>{});
      }}).catch(()=>{});
    return()=>{live=false;};
  },[active,source?.revision,source?.endpoint?.url,mediaId]);
  const onlineRevision=target.archive?undefined:source?.revision;
  const onlineEndpoint=target.archive?undefined:source?.endpoint?.url;
  useEffect(()=>{
    if(!active)return;
    let live=true,opened:string|undefined;
    const staged=preparedForTarget.current;
    if(staged?.row===target){
      preparedForTarget.current=undefined;
      return()=>releaseMedia(staged.media.sessionId);
    }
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
        if(zeroOnOpen.current===target){capture.state.position=0;zeroOnOpen.current=undefined;}
        else if(restored!==undefined){capture.state.position=restored;restoredPosition.current=undefined;}
        else if(saved.status==="fulfilled")capture.state.position=saved.value?.completed?0:saved.value?.positionSec??0;
        if(saved.status==="fulfilled")capture.state.duration=saved.value?.durationSec??target.durationSec;
      }
      if(!offline)selection.current=rememberPlaybackSelection(result.value,selection.current);
      opened=result.value.sessionId;setLoaded({target,media:result.value});
    });
    return()=>{live=false;if(opened)releaseMedia(opened);if(!offline)request.cancelAll();};
  },[active,target,round,onlineRevision,onlineEndpoint]);

  function markManualCompletion(){
    const {episode,state}=current.current;
    if(!state.started||state.completed)return;
    state.completed=true;state.dirty=true;finishHomeEpisode(pluginId,mediaId,episode.episodeId);save();
  }
  const choose=(row:SeriesEpisode,fromStart=false,branch=true,manual=false)=>{
    if(!present.current||sameSeriesEpisode(current.current.episode,row))return;
    setNeutralAdvance(false);
    if(branch&&current.current.state.started)playbackTrail.current=extendTrail(terminalVisit.current??navigationVisit(current.current.state,false));
    if(branch)forwardTrail.current=[];
    if(manual)markManualCompletion();
    setRestoringEnd(false);setRestorePaused(false);terminalVisit.current=undefined;
    discardSeason();save();refreshAttempted.current=false;setNotice("");
    zeroOnOpen.current=fromStart?row:undefined;
    current.current={episode:row,state:makeProgress(row)};
    setRound(0);setTarget(row);
  };
  const step=async (direction:-1|1)=>{
    if(switchPending.current)return;
    const currentEpisode=rowList?.episodes.find(ep=>ep.id===target.episodeId);
    const priorEpisode=before&&rowList?.episodes.find(ep=>ep.id===before.episodeId);
    const canonical=before&&currentEpisode&&priorEpisode&&!crossesExplicitSeasons(priorEpisode,currentEpisode)?before:undefined;
    if(direction===-1&&(!canonical||corresponds(previousVisit,canonical.episodeId,canonical.playlistId))&&await navigateVisit(-1,true))return;
    discardSeason();switchPending.current=true;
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
      if(neighbor&&current.current.episode===target){
        const departed=terminalVisit.current??navigationVisit(current.current.state,false);
        if(direction===-1)forwardTrail.current=[departed,...forwardTrail.current].slice(0,80);
        choose(neighbor,false,direction!==-1);
      }
      else if(current.current.episode===target)setNotice(direction>0?"没有可播放的下一集":"没有可播放的上一集");
    }catch(error){
      const local=episodeNeighbor(rowsFor(details.current).filter(row=>row.archive||sameSeriesEpisode(row,target)),target,direction);
      if(local?.archive&&current.current.episode===target)choose(local);
      else if(present.current&&current.current.episode===target)setNotice(pluginError(error));
    }finally{switchPending.current=false;}
  };
  const navigationVisit=(state:Progress,ended:boolean):HomeResume=>({pluginId,
    item:details.current??{id:mediaId,title:artwork.title,description:artwork.description,year:artwork.year},
    episodeId:target.episodeId,playlistId:progressKey(target).playlistId,cachedId:target.archive?.id,
    positionSec:homeVisitPosition(state.position,state.duration,ended),ended:ended||undefined,
    playback:source?{episode:playbackVisitEpisode(details.current?.playlists.find(p=>p.id===currentPlaylist(details.current))?.episodes.find(ep=>ep.id===target.episodeId)
      ?? {id:target.episodeId,index:target.number??1,label:target.label,durationSec:target.durationSec}),selection:{...selection.current},
      paused:state.started&&pausedByViewer.current,revision:source.revision}:undefined});
  const terminalVisit=useRef<HomeResume | undefined>(undefined);
  const playbackTrail=useRef<readonly HomeResume[]>([]),forwardTrail=useRef<readonly HomeResume[]>([]);
  const pausedByViewer=useRef(false), trailBusy=useRef(false);
  const eligibleSource=(id:string,revision?:string)=>library.current.sources.find(p=>p.meta.id===id&&(!revision||p.revision===revision)&&
    (!library.current.privacyGreen||!p.meta.mature));
  const previousVisit=[...playbackTrail.current].reverse().find(v=>eligibleSource(v.pluginId,v.playback?.revision));
  const followingVisit=forwardTrail.current.find(v=>eligibleSource(v.pluginId,v.playback?.revision));
  const corresponds=(visit:HomeResume|undefined,episodeId:string,listId?:string)=>!!visit&&visit.pluginId===pluginId&&
    visit.item.id===mediaId&&visit.episodeId===episodeId&&(visit.playlistId??"")===(listId??"");
  const commitVisit=(provider:InstalledPlugin,prepared:Omit<ExactPlayback,"media">&{media?:PreparedMedia},visit?:HomeResume)=>{
    save();discardSeason();refreshAttempted.current=false;pausedByViewer.current=!!visit?.playback?.paused;
    const exactArchive=prepared.cachedId&&original.episodes.find(row=>row.id===prepared.cachedId);
    const row:SeriesEpisode={episodeId:prepared.episode.id,playlistId:prepared.listId,label:prepared.episode.label??`第 ${prepared.episode.episodeNumber??prepared.episode.index} 集`,
      number:prepared.episode.episodeNumber??prepared.episode.index,durationSec:prepared.episode.durationSec,
      archive:exactArchive||undefined,canStream:!prepared.episode.locked};
    const state=makeProgress(row);state.position=visit?.positionSec??0;
    details.current=prepared.detail;current.current={episode:row,state};selection.current=prepared.selection;
    terminalVisit.current=visit?.ended?visit:undefined;setRestoringEnd(!!visit?.ended);setRestorePaused(!!visit?.playback?.paused&&!visit.ended);
    preparedForTarget.current=prepared.media?{row,media:prepared.media}:undefined;
    if(!prepared.media)zeroOnOpen.current=row;
    setWork({pluginId:provider.meta.id,mediaId:prepared.detail.id,detail:prepared.detail});setRound(0);setDetail(prepared.detail);setTarget(row);
    setLoaded(prepared.media?{target:row,media:prepared.media}:undefined);setNeutralAdvance(false);setNotice("");setDetailOpen(false);setVideoStill(undefined);
  };
  const navigateVisit=async(direction:-1|1,manual:boolean)=>{
    const departed=terminalVisit.current??navigationVisit(current.current.state,false);
    const move=movePlaybackTrail(playbackTrail.current,forwardTrail.current,departed,direction,v=>!!eligibleSource(v.pluginId,v.playback?.revision));
    if(!move)return false;
    if(trailBusy.current||queuedEnd.current)return true;
    const provider=eligibleSource(move.visit.pluginId,move.visit.playback?.revision);if(!provider)return false;
    trailBusy.current=true;
    const generation=seasonNavigation.current, identity=current.current.episode;
    const live=()=>present.current&&seasonNavigation.current===generation&&current.current.episode===identity&&
      !!eligibleSource(provider.meta.id,provider.revision)&&(manual||library.current.prefs.autoNext);
    try{
      const prepared=await prepareVisitedPlayback(provider,move.visit,seasonRequest,live);
      if(!live()){if(prepared)releaseMedia(prepared.media.sessionId);return true;}
      if(!prepared){setNotice("暂时无法恢复这一集，滑动可重试");return true;}
      const apply=()=>{
        if(checkedSeason.current===prepared.media)checkedSeason.current=undefined;
        if(!live()){releaseMedia(prepared.media.sessionId);return;}
        playbackTrail.current=move.back;forwardTrail.current=move.forward;
        if(manual&&direction===1)markManualCompletion();commitVisit(provider,prepared,move.visit);
      };
      if(manual){apply();return true;}
      checkedSeason.current=prepared.media;queuedEnd.current=true;
      setAuto(old=>({serial:old.serial+1,fromRoute:false,title:move.visit.item.title,go:()=>{queuedEnd.current=false;apply();}}));
    }catch{if(live())setNotice("暂时无法恢复这一集，滑动可重试");}
    finally{trailBusy.current=false;}
    return true;
  };
  const extendTrail=(visit?:HomeResume)=>appendPlaybackVisit(playbackTrail.current,visit);
  const advanceAfterEnd=async(manual=false,previous?:HomeResume)=>{
    if(queuedEnd.current)return;
    if(resolvingEnd.current){if(manual)manualEnd.current=true;return;}
    resolvingEnd.current=true;manualEnd.current=manual;
    const token=seasonNavigation.current;
    const live=()=>present.current&&current.current.episode===target&&(manualEnd.current||current.current.state.completed)&&seasonNavigation.current===token;
    const enabled=()=>live()&&(manualEnd.current||library.current.prefs.autoNext);
    const allowed=()=>enabled()&&!!source&&library.current.sources.some(p=>p.meta.id===pluginId&&p.revision===source.revision)&&
      (!source.meta.mature||library.current.prefs.mature);
    const queue=(go:()=>void,fromRoute:boolean,title?:string)=>{
      if(!enabled())return;
      queuedEnd.current=true;
      setAuto(old=>({serial:old.serial+1,fromRoute,title,manual:manualEnd.current,go:()=>{
        queuedEnd.current=false;
        if(enabled()){go();return;}
        if(fromRoute)app.homeHandoff.current=null;
        discardSeason();
      }}));
    };
    const recommend=()=>queue(()=>app.returnToHomeRecommendations(pluginId,mediaId,extendTrail(previous),pinnedRecommendation.current,manualEnd.current?markManualCompletion:undefined,manualEnd.current?queuedSwipes.handoff:undefined),true);
    try{
      const loaded=details.current;
      if(!loaded||loaded.id!==mediaId){
        if(after)queue(()=>choose(after,false,true,manualEnd.current),false,after.label);else recommend();
        return;
      }
      const found=await findHomeContinuation(loaded,target.episodeId,currentPlaylist(loaded),(playlistId,cursor)=>
        source?.methods.includes("media.listEpisodes") ? seasonRequest<Page<Episode>>("call",
          {id:pluginId,method:"media.listEpisodes",args:{mediaId,playlistId,cursor,limit:100}},3500,{notifyAuth:false})
          :Promise.resolve({items:[],next:cursor}),live);
      if(!live())return;
      if(!found){
        if(after)queue(()=>choose(after,false,true,manualEnd.current),false,after.label);else recommend();
        return;
      }
      const merged={...loaded,playlists:loaded.playlists.map(p=>p.id===found.list.id?found.list:p)};
      const actual=found.list.episodes.find(ep=>ep.id===target.episodeId);
      const boundary=!!actual&&!!found.next&&crossesExplicitSeasons(actual,found.next);
      const adjacent=sameSeasonNeighbor(found.list,target.episodeId,1)??(boundary?undefined:found.next);
      if(enabled()&&(!adjacent||adjacent.locked||corresponds(followingVisit,adjacent.id,found.list.id))&&
          await navigateVisit(1,manualEnd.current))return;
      if(!live())return;
      if(adjacent){
        const next=seriesEpisodeRows(episodes,merged.playlists,found.list.id,!!source).find(r=>
          r.playlistId===found.list.id&&r.episodeId===adjacent.id&&(r.canStream||r.archive));
        if(next){details.current=merged;setDetail(merged);queue(()=>choose(next,false,true,manualEnd.current),false,next.label);return;}
        if(after){queue(()=>choose(after,false,true,manualEnd.current),false,after.label);return;}
        recommend();return;
      }
      const sameWork=nextVerifiedSeason(merged,found.list,target.episodeId,found.next);
      if(sameWork){
        const next=seriesEpisodeRows(episodes,merged.playlists,sameWork.list.id,!!source).find(r=>
          r.playlistId===sameWork.list.id&&r.episodeId===sameWork.episode.id);
        if(next?.archive){details.current=merged;setDetail(merged);queue(()=>choose(next,true,true,manualEnd.current),false,next.label);return;}
      }
      if(current.current.state.completed&&!found.next&&!sameWork&&merged.status!=="ongoing"&&merged.status!=="upcoming"&&
        (!found.list.kind||found.list.kind==="main"||found.list.kind==="dub")&&
        found.list.episodes.length>=Math.max(merged.episodeCount??0,merged.totalEpisodes??0)){
        finishHomeTitle(pluginId,merged,found.list.episodes.length);
      }
      if(!enabled())return;
      if(pinnedRecommendation.current&&!found.next&&!sameWork){recommend();return;}
      if(!source||!allowed()){recommend();return;}
      const expected=!found.next&&!sameWork?crossWorkSeasonOf(merged,found.list,target.episodeId):undefined;
      const season=sameWork?{...sameWork,detail:merged}:expected?
        await findNextSeasonWork(merged,expected,source.methods.includes("search.search")?(query,cursor)=>
          seasonRequest<Page<MediaItem>>("call",{id:pluginId,method:"search.search",args:{query,cursor,limit:40}},3500,{notifyAuth:false}):undefined,
          id=>seasonRequest<MediaDetail>("call",{id:pluginId,method:"media.getDetail",args:{id}},3500,{notifyAuth:false}),allowed):undefined;
      if(!season||!allowed()){recommend();return;}
      const {serverId,...options}=initialPlaybackSelection(pluginId);
      const nextMediaId=season.detail.id,playlistId=season.list.id,episodeId=season.episode.id;
      const prepared=await seasonRequest<PreparedMedia>("media.prepare",{id:pluginId,...options,
        args:{mediaId:nextMediaId,playlistId,episodeId,serverId,reason:"preload"}},8000,{notifyAuth:false});
      if(!allowed()||!prepared.url||prepared.choices.external||
        (prepared.choices.resolverRoute&&!prepared.choices.resolverRoute.selectedId)){releaseMedia(prepared.sessionId);recommend();return;}
      checkedSeason.current=prepared;
      const controller=new AbortController();seasonProbe.current=controller;
      const timeout=setTimeout(()=>controller.abort(),4000);
      let available=false;
      try{available=await checkHomeMediaUrl(prepared,controller.signal);}finally{
        clearTimeout(timeout);if(seasonProbe.current===controller)seasonProbe.current=undefined;
        if((!available||!allowed())&&checkedSeason.current===prepared){checkedSeason.current=undefined;releaseMedia(prepared.sessionId);}
      }
      if(!available||!allowed()){recommend();return;}
      storeMetadata(source,"media.getDetail",{id:nextMediaId},season.detail);
      queue(()=>{
        const checked=checkedSeason.current;checkedSeason.current=undefined;
        if(!allowed()||!checked){if(checked)releaseMedia(checked.sessionId);app.homeHandoff.current=null;
          if(enabled())app.returnToHomeRecommendations(pluginId,mediaId,extendTrail(previous),pinnedRecommendation.current,manualEnd.current?markManualCompletion:undefined,manualEnd.current?queuedSwipes.handoff:undefined);
          return;
        }
        playbackTrail.current=extendTrail(previous);forwardTrail.current=[];
        if(manualEnd.current)markManualCompletion();
        commitVisit(source,{detail:season.detail,episode:season.episode,listId:playlistId,media:checked,selection:{...options,serverId}});
      },false,season.detail.title);
    }catch{if(enabled())setNotice("没能确认下一集，上滑可重试");}finally{resolvingEnd.current=false;}
  };
  const enterHint=(departed=terminalVisit.current??neutralDeparture.current??navigationVisit(current.current.state,false))=>{
    const hint=seasonHint.target;
    if(!hint||!source||followingVisit||!eligibleSource(source.meta.id,source.revision))return false;
    const cached=hint.detail.id===mediaId&&episodes.find(row=>row.episodeId===hint.episode.id&&(!row.playlistId||row.playlistId===hint.list.id));
    if(cached){
      const row=seriesEpisodeRows(episodes,hint.detail.playlists,hint.list.id,!!source).find(row=>row.archive?.id===cached.id);
      if(row){setNeutralAdvance(false);choose(row,true,true,true);return true;}
    }
    playbackTrail.current=extendTrail(departed);forwardTrail.current=[];
    markManualCompletion();
    commitVisit(source,{detail:hint.detail,listId:hint.list.id,episode:hint.episode,selection:initialPlaybackSelection(pluginId)});
    return true;
  };
  const resolveNeutral=()=>{
    if(!neutralAdvance||seasonHint.pending||neutralResolved.current||!present.current)return;
    neutralResolved.current=true;
    const ticket=seasonNavigation.current;
    if(!enterHint())void advanceAfterEnd(true,terminalVisit.current??neutralDeparture.current??navigationVisit(current.current.state,false))
      .finally(()=>{if(ticket===seasonNavigation.current&&!queuedEnd.current&&!resolvingEnd.current)setNeutralRetry(true);});
  };
  useEffect(resolveNeutral,[neutralAdvance,seasonHint.pending]);
  const retryNeutral=()=>{neutralResolved.current=false;neutralStartedHandoff.current=false;pinnedRecommendation.current=undefined;setNeutralRetry(false);resolveNeutral();};
  const manualForward=()=>{
    if(neutralActive.current){queuedSwipes.add();return;}
    const cursor=current.current.episode, catalog=details.current;
    if(sameSeriesEpisode(cursor,target)&&enterHint())return;
    const list=catalog?.playlists.find(p=>p.id===(cursor.playlistId??rowList?.id));
    const neighbor=episodeNeighbor(seriesEpisodeRows(episodes,catalog?.playlists??[],list?.id,!!source),cursor,1);
    const here=list?.episodes.find(ep=>ep.id===cursor.episodeId);
    const next=list?.episodes.find(ep=>ep.id===neighbor?.episodeId);
    const following=forwardTrail.current.find(v=>eligibleSource(v.pluginId,v.playback?.revision));
    if(neighbor&&(!here||!next||!crossesExplicitSeasons(here,next))&&!corresponds(following,neighbor.episodeId,neighbor.playlistId)){
      choose(neighbor,false,true,true);return;
    }
    beginNeutral();
  };
  useEffect(()=>{
    if(!active||detailOpen){if(queuedSwipes.count.current)queuedSwipes.reset();return;}
    if(!neutralAdvance&&queuedSwipes.take())manualForward();
  },[active,detailOpen,neutralAdvance,target]);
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
    {active&&detailOpen&&createPortal(<CachedSeriesSheet show={originalWork?entry.show:{key:mediaId,artwork:{...artwork,id:mediaId,pluginId,mediaId,title:detail?.title??""},episodes}} initialDetail={detail} initialPlaylistId={target.playlistId}
      refresh={false} cachePanel={cachePanel} close={()=>setDetailOpen(false)}
      onPlay={({start})=>{setDetailOpen(false);choose(start);}}/>,document.querySelector(".win-root")??document.body)}
    {playing?.choices.external&&<div className="absolute inset-x-4 top-4 z-50"><ExternalPlayback target={playing.choices.external}/></div>}
    <Feed stageSilently={app.homePreparing} restartAtEnd={restoringEnd} restorePaused={restorePaused} media={ready?playing:null} preparing={!loaded||loaded.target!==target} active={active&&!detailOpen} viewActive={active} onBack={()=>{discardSeason();onBack();}}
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
      previousPreview={neutralAdvance?{title:detail?.title??artwork.title,poster}:previousVisit?{title:previousVisit.item.title}:preview(before)} nextPreview={followingVisit?{title:followingVisit.item.title}:seasonHint.target?{title:seasonHint.target.detail.title,poster:seasonHintPoster}:auto.title?{title:auto.title,poster}:preview(after)??recommendedPreview}
      onPreviousEpisode={neutralAdvance||previousVisit||before||canPage?()=>{if(neutralAdvance){if(!queuedSwipes.take())reverseNeutral();return;}if(app.homePreparing)app.cancelHomePreparation();void step(-1);}:undefined}
      neutralAdvance={neutralAdvance} neutralRetry={neutralAdvance&&neutralRetry&&!app.homePreparing?retryNeutral:undefined} neutralPreview={pinnedRecommendation.current}
      allowUnknownAdvance
      onNextEpisode={manualForward}
      autoReturn={auto}
      panels={{cache:cachePanel,
      episodes:<div className="hg-episode-picker hpp-cached-detail-episodes"><div className="hg-section-title"><h3>选集</h3><span>{rows.length} 集</span></div><div className="hpp-episodes">{rows.map(row=><button type="button" key={JSON.stringify([row.playlistId,row.episodeId,row.archive?.id])} className={sameSeriesEpisode(row,target)?"selected":undefined}
        data-played={hasPlayedEpisode(row)||undefined} aria-label={row.label+(hasPlayedEpisode(row)?"，已播放过":"")} data-unavailable={!row.archive&&!row.canStream||undefined} disabled={!row.archive&&!row.canStream} aria-pressed={sameSeriesEpisode(row,target)} onClick={()=>choose(row)}>
        <span>{row.number??row.label}</span>{row.archive&&<span className="hpp-offline-download-badge" aria-label="已下载"><IDownload size={13}/></span>}</button>)}</div></div>}}
      onPlaying={()=>{const c=capture();if(!c)return;terminalVisit.current=undefined;pausedByViewer.current=false;setRestoringEnd(false);setRestorePaused(false);if(!c.started)notifyEpisodePlayed(pluginId,mediaId,progressKey(target).playlistId,target.episodeId);c.started=true;c.completed=false;c.dirty=true;save();}}
      onPosition={(value,duration)=>{const c=capture();if(!c?.started||c.completed||!Number.isFinite(value))return;
        c.position=Math.max(0,value);if(duration&&Number.isFinite(duration))c.duration=duration;c.dirty=true;
        if(Date.now()-c.at>=10000)save();}}
      onStopped={()=>{if(!neutralAdvance){pausedByViewer.current=true;save();}}}
      onEnded={()=>{const c=capture();if(!c?.started||c.completed)return;terminalVisit.current=navigationVisit(c,true);c.position=0;c.completed=true;c.dirty=true;save();
        if(active){finishHomeEpisode(pluginId,mediaId,target.episodeId);if(!neutralAdvance)void advanceAfterEnd(false,terminalVisit.current);}}}
      onRetry={()=>{discardSeason();setNotice("");save();setRound(n=>n+1);}}
      onFailure={reason=>{
        if(!capture())return;
        save();
        if(!target.archive&&!refreshAttempted.current){refreshAttempted.current=true;setRound(n=>n+1);return;}
        setLoaded({target,error:reason||(target.archive?"本地视频无法播放，文件可能已不完整。":"在线片源暂时无法播放。")});
      }}/>
  </>;
}
