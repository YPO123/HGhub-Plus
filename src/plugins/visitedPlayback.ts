import {releaseMedia,type InstalledPlugin,type PreparedMedia} from "./client";
import type {HomeResume} from "./homeWatchState";
import type {Episode,MediaDetail,Page} from "./protocol";
import type {CachedMedia} from "./mediaCache";
import {initialPlaybackSelection,type PlaybackSelection} from "./playbackSelection";

type Request=<T>(action:string,params?:Record<string,unknown>,timeout?:number,options?:{notifyAuth?:boolean})=>Promise<T>;
export type ExactPlayback={detail:MediaDetail;episode:Episode;listId?:string;media:PreparedMedia;selection:PlaybackSelection;cachedId?:string};

export function playbackVisitEpisode(episode:Episode):Episode {
  const {id,index,episodeNumber,season,label,durationSec}=episode;
  return {id,index,episodeNumber,season,label,durationSec};
}

export async function prepareVisitedPlayback(source:InstalledPlugin,visit:HomeResume,request:Request,live:()=>boolean):Promise<ExactPlayback|undefined> {
  const id=visit.item.id, selection=visit.playback?.selection??initialPlaybackSelection(source.meta.id);
  const listId=visit.playlistId, fallback=visit.playback?.episode??{id:visit.episodeId,index:1};
  let detail:MediaDetail|undefined, local:PreparedMedia|undefined;
  const localWork=visit.cachedId ? (async()=>{
    const rows=await request<CachedMedia[]>("media.offline.list",{},1500,{notifyAuth:false});
    if(!live())return;
    const archive=rows.find(row=>row.id===visit.cachedId&&row.pluginId===source.meta.id&&row.mediaId===id&&row.episodeId===visit.episodeId&&(!row.playlistId||row.playlistId===listId));
    if(archive)return request<PreparedMedia>("media.offline.open",{id:archive.id},4000,{notifyAuth:false});
  })().catch(()=>undefined) : Promise.resolve(undefined);
  // Actual local playback must not depend on a network request completing.
  if(visit.cachedId)local=await localWork;
  if(!live()){if(local)releaseMedia(local.sessionId);return;}
  if(local) {
    // Best-effort persistent metadata is already in the local read cache. A reinstated
    // local file stays playable even with no provider connectivity.
    const stored=visit.item as MediaDetail;
    detail={...visit.item,playlists:stored.playlists?.length?stored.playlists:[{id:listId??"",episodes:[fallback]}]};
    return {detail,episode:fallback,listId,media:local,selection,cachedId:visit.cachedId};
  }
  detail=await request<MediaDetail>("call",{id:source.meta.id,method:"media.getDetail",args:{id}},3500,{notifyAuth:false}).catch(()=>undefined);
  if(!live()||detail?.id!==id)return;
  let list=listId?detail.playlists.find(p=>p.id===listId):undefined, episode=list?.episodes.find(ep=>ep.id===visit.episodeId);
  const cursors=new Set<string>();
  while(list&&!episode&&list.next&&source.methods.includes("media.listEpisodes")&&cursors.size<5&&!cursors.has(list.next)){
    const cursor=list.next;cursors.add(cursor);
    const page:Page<Episode>=await request<Page<Episode>>("call",{id:source.meta.id,method:"media.listEpisodes",args:{mediaId:id,playlistId:list.id,cursor,limit:100}},3500,{notifyAuth:false});
    if(!live())return;
    const known=new Set(list.episodes.map(ep=>ep.id));
    list={...list,next:page.next,episodes:[...list.episodes,...page.items.filter(ep=>!known.has(ep.id))]};
    episode=list.episodes.find(ep=>ep.id===visit.episodeId);
  }
  if(listId&&(!list||!episode||episode.locked))return;
  if(list){
    const selected=list;
    detail={...detail,playlists:detail.playlists.map(p=>p.id===selected.id?selected:p)};
  }
  const {serverId,...options}=selection;
  const media=await request<PreparedMedia>("media.prepare",{id:source.meta.id,...options,args:{mediaId:id,playlistId:listId,episodeId:visit.episodeId,serverId,reason:"play"}},8000,{notifyAuth:false});
  if(!live()||!media?.url||media.choices.external){if(media)releaseMedia(media.sessionId);return;}
  return {detail,episode:episode??fallback,listId,media,selection};
}
