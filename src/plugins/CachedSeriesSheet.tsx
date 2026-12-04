import { uniqueEpisodeLists, usePlayedEpisodes } from "./playedEpisodes";
import {useEffect,useMemo,useRef,useState} from "react";
import {IDownload} from "../icons";
import {fmtTime} from "../format";
import MediaDetailSheet from "./MediaDetailSheet";
import {isMobile} from "../environment";
import {pluginError} from "./client";
import {homeTypeTags} from "./homeFeedback";
import {useHost} from "./HostContext";
import {continueSeriesEpisode,isLastWatched,seriesEpisodeRows,type CachedSeriesPlayback,type SeriesEpisode} from "./cachedEpisodeRows";
import {peekMetadata,readMetadata} from "./metadataCache";
import {cachedSeriesDetail,type CachedSeries} from "./mediaCache";
import type {Episode,MediaDetail,MediaItem,Page,Playlist} from "./protocol";

export default function CachedSeriesSheet({show,close,onPlay,initialDetail,initialPlaylistId,refresh=true,cachePanel}:{
  show:CachedSeries;close:()=>void;onPlay:(entry:CachedSeriesPlayback)=>void;
  initialDetail?:MediaDetail;initialPlaylistId?:string;refresh?:boolean;cachePanel?:React.ReactNode;
}){
  const {artwork,episodes}=show,{pluginId,mediaId}=artwork;
  const host=useHost(), source=host.sources.find(item=>item.meta.id===pluginId&&item.methods.includes("media.getDetail"));
  const playedEpisode=usePlayedEpisodes(pluginId,mediaId);
  const history=host.library.find(item=>item.pluginId===pluginId&&item.mediaId===mediaId);
  const args={id:mediaId};
  const [detail,setDetail]=useState(()=>initialDetail??(source?peekMetadata<MediaDetail>(source,"media.getDetail",args):undefined)??cachedSeriesDetail(episodes));
  const [listId,setListId]=useState(initialPlaylistId??history?.lastProgress?.playlistId??episodes[0]?.playlistId??"");
  const [loading,setLoading]=useState(refresh&&!!source&&!detail),[failed,setFailed]=useState(false),[moreBusy,setMoreBusy]=useState(false);
  const [attempt,setAttempt]=useState(0),[episodePage,setEpisodePage]=useState(0),[actionError,setActionError]=useState("");
  const valid=useRef(false), seen=useRef(new Set<string>());
  useEffect(()=>{valid.current=true;return()=>{valid.current=false;};},[]);
  useEffect(()=>{
    if(!source||!refresh)return;
    let live=true;
    void readMetadata<MediaDetail>(source,"media.getDetail",args,attempt>0,false)
      .then(d=>{if(live){setDetail(d);setFailed(false);}})
      .catch(()=>{if(live)setFailed(true);}).finally(()=>{if(live)setLoading(false);});
    return()=>{live=false;};
  },[source?.meta.id,source?.revision,source?.endpoint?.url,mediaId,attempt,refresh]);
  useEffect(()=>{if(initialDetail){setDetail(initialDetail);setLoading(false);setFailed(false);}},[initialDetail]);
  const lists=detail?.playlists??[];
  const list=lists.find(item=>item.id===listId)??lists[0];
  const online=!!source&&source.methods.includes("media.resolvePlayback");
  const rows=seriesEpisodeRows(episodes,lists,list?.id||listId||undefined,online);
  const progress=history?.lastProgress;
  const historyRows=progress?.playlistId&&progress.playlistId!==(list?.id||listId)
    ?seriesEpisodeRows(episodes,lists,progress.playlistId,online):rows;
  const resume=continueSeriesEpisode(historyRows,progress,online);
  const play=(start:SeriesEpisode)=>onPlay({show,detail,start});
  const more=async (current:Playlist)=>{
    const cursor=current.next;
    if(!source||!cursor||moreBusy)return;
    const key=JSON.stringify([current.id,cursor]);
    if(seen.current.has(key))return;
    setMoreBusy(true);setFailed(false);
    try{
      const page=await readMetadata<Page<Episode>>(source,"media.listEpisodes",{mediaId,playlistId:current.id,cursor,limit:100},false,false);
      if(!valid.current)return;
      seen.current.add(key);
      setDetail(old=>old&&({...old,playlists:old.playlists.map(p=>{
        if(p.id!==current.id||p.next!==cursor)return p;
        const ids=new Set(p.episodes.map(ep=>ep.id));
        return {...p,episodes:[...p.episodes,...page.items.filter(ep=>{if(ids.has(ep.id))return false;ids.add(ep.id);return true;})],
          next:page.next&&!seen.current.has(JSON.stringify([p.id,page.next]))?page.next:null};
      })}));
    }catch{if(valid.current)setFailed(true);}
    finally{if(valid.current)setMoreBusy(false);}
  };
  const item:MediaItem={
    ...history?.item,...detail,id:mediaId,title:detail?.title??artwork.title,
    year:detail?.year??artwork.year??history?.item.year,
    description:detail?.description||artwork.description||history?.item.description,
  };
  const retry=()=>{setLoading(true);setFailed(false);setAttempt(n=>n+1);};
  const chooseList=(id:string)=>{setListId(id);setEpisodePage(0);};
  const toggleFavorite=()=>{setActionError("");void host.put(pluginId,item,{tracking:!history?.tracking}).catch(error=>{if(valid.current)setActionError(pluginError(error));});};
  const canonicalEpisodeLists=useMemo(()=>uniqueEpisodeLists(detail?.playlists),[detail?.playlists]);
  const render=(row:SeriesEpisode)=>{
    const {label,playlistId,episodeId,archive,canStream}=row;
    const last=isLastWatched(progress,playlistId,episodeId);
    const played=playedEpisode(archive?.playlistId??playlistId,episodeId,canonicalEpisodeLists.get(episodeId));
    return <button type="button" key={JSON.stringify([playlistId,episodeId,archive?.id])} className={last?"selected":undefined}
      data-played={played||undefined} aria-label={label+(played?"，已播放过":"")+(archive?"，已下载":canStream?"，在线播放":"，不可用")} aria-pressed={last}
      title={label} data-unavailable={!archive&&!canStream||undefined} disabled={!archive&&!canStream} onClick={()=>play(row)}>
      <span className="hpp-cached-episode-label">{row.number??label}</span>
      {last&&<small>{progress?.completed?"已看完":progress?.positionSec?fmtTime(progress.positionSec):"上次观看"}</small>}
      {archive&&<span className="hpp-offline-download-badge" aria-hidden="true"><IDownload size={13}/></span>}
    </button>;
  };
  const paged=rows.slice(episodePage*50,(episodePage+1)*50);
  const seasons=new Map(list?.episodes.map(ep=>[ep.id,ep.season]));
  const rowSeason=(row:SeriesEpisode)=>row.playlistId===list?.id?seasons.get(row.episodeId):undefined;
  const savedPosition=resume&&isLastWatched(progress,resume.playlistId,resume.episodeId)&&!progress?.completed?progress?.positionSec:undefined;
  const playLabel=resume?`${progress?"继续观看":"开始播放"} · ${resume.label}${savedPosition?` · ${fmtTime(savedPosition)}`:""}`:"暂无可播放分集";
  return <MediaDetailSheet modal swipeMotion={null} dismissByRightSwipe={isMobile} dismissByDownSwipe={isMobile}
    item={item} download={artwork} source={source?.meta.name??""} heroNote={`已下载 ${episodes.length} 集`}
    pluginId={pluginId} feedbackTags={homeTypeTags(detail,item)} favorite={!!history?.tracking} onFavorite={toggleFavorite}
    cachePanel={cachePanel} onClose={close} onPlay={()=>{if(resume)play(resume);}} playLabel={playLabel} busy={!resume}
    error={actionError} onRetry={toggleFavorite}>
    <div className="hg-episode-picker hpp-cached-detail-episodes">
      <div className="hg-section-title"><h3>选集</h3><span>{detail?.episodeCount?`共 ${detail.episodeCount} 集`:`${rows.length} 集`}</span></div>
      {lists.length>1&&<div className="hpp-playlists" aria-label="播放列表">{lists.map((p,i)=><button type="button" key={p.id}
        aria-pressed={list?.id===p.id} className={list?.id===p.id?"selected":undefined} onClick={()=>chooseList(p.id)}>{p.label||`播放列表 ${i+1}`}</button>)}</div>}
      {rows.length>50&&<div className="hg-episode-ranges" aria-label="分集范围">{Array.from({length:Math.ceil(rows.length/50)},(_,i)=>
        <button type="button" key={i} aria-pressed={episodePage===i} onClick={()=>setEpisodePage(i)}>{i*50+1}–{Math.min((i+1)*50,rows.length)}</button>)}</div>}
      {[...new Set(paged.map(rowSeason))].map(season=><section key={season??"none"}>
        {season!==undefined&&<h4>{detail?.seasons?.find(s=>s.number===season)?.label||`第 ${season} 季`}</h4>}
        <div className="hpp-episodes">{paged.filter(row=>rowSeason(row)===season).map(render)}</div>
      </section>)}
      {loading&&<p className="hg-episode-empty" role="status">正在加载在线分集…</p>}
      {(!online||failed)&&!loading&&<p className="hg-episode-empty" role="status">在线分集暂不可用，已下载的仍可播放。{source&&!detail&&<button className="hpp-cached-episode-retry" type="button" onClick={retry}>重试</button>}</p>}
      {list?.next&&source?.methods.includes("media.listEpisodes")&&<button className="hg-load-episodes" type="button" disabled={moreBusy} onClick={()=>void more(list)}>{moreBusy?"正在加载…":"加载更多分集"}</button>}
    </div>
  </MediaDetailSheet>;
}
