import type {LocalProgress} from "./HostContext";
import type {CachedMedia} from "./mediaCache";
import type {Playlist} from "./protocol";

export function matchCachedEpisode(items:readonly CachedMedia[],playlistId:string,episodeId:string,lists:readonly Playlist[]){
  const exact=items.find(item=>item.playlistId===playlistId&&item.episodeId===episodeId);
  if(exact)return exact;
  if(lists.filter(list=>list.episodes.some(ep=>ep.id===episodeId)).length!==1 || lists.some(list=>list.next))return;
  const legacy=items.filter(item=>!item.playlistId&&item.episodeId===episodeId);
  if(legacy.length===1)return {...legacy[0],playlistId};
}

export function isLastWatched(progress:LocalProgress|undefined,playlistId:string|undefined,episodeId:string){
  return !!progress&&progress.episodeId===episodeId&&(progress.playlistId??"")===(playlistId??"");
}

export type SeriesEpisode={episodeId:string;playlistId?:string;label:string;number?:number;durationSec?:number;archive?:CachedMedia;canStream:boolean};
export type CachedSeriesPlayback={show:import("./mediaCache").CachedSeries;detail?:import("./protocol").MediaDetail;start:SeriesEpisode;resumeAt?:number};

export function seriesEpisodeRows(archives:readonly CachedMedia[],lists:readonly Playlist[],playlistId:string|undefined,online:boolean):SeriesEpisode[]{
  const list=lists.find(row=>row.id===playlistId);
  const rows:SeriesEpisode[]=(list?.episodes??[]).map(ep=>({
    episodeId:ep.id,playlistId:list!.id,label:ep.label||ep.title||`第 ${ep.episodeNumber??ep.index} 集`,number:ep.episodeNumber??ep.index,
    durationSec:ep.durationSec,archive:matchCachedEpisode(archives,list!.id,ep.id,lists),canStream:online&&!ep.locked,
  }));
  const matched=new Set(rows.flatMap(r=>r.archive?[r.archive.id]:[]));
  for(const item of archives){
    if(matched.has(item.id)||item.playlistId&&playlistId&&item.playlistId!==playlistId&&lists.some(other=>other.id===item.playlistId))continue;
    rows.push({episodeId:item.episodeId,playlistId:item.playlistId,label:item.episodeLabel||`第 ${item.episodeNumber??archives.indexOf(item)+1} 集`,
      number:item.episodeNumber,durationSec:item.durationSec,archive:item,canStream:false});
  }
  // Keep the provider's order for loaded pages. Archive-only rows are fallback, not a new online order.
  return rows;
}

export function sameSeriesEpisode(a:SeriesEpisode,b:SeriesEpisode){
  if(a.archive&&b.archive&&a.archive.id===b.archive.id)return true;
  return a.episodeId===b.episodeId&&(a.playlistId??"")===(b.playlistId??"");
}

export function episodeNeighbor(rows:readonly SeriesEpisode[],current:SeriesEpisode,direction:-1|1){
  const index=rows.findIndex(row=>sameSeriesEpisode(row,current));
  if(index===-1)return;
  for(let i=index+direction;i>=0&&i<rows.length;i+=direction)if(rows[i].archive||rows[i].canStream)return rows[i];
}

export function continueSeriesEpisode(rows:readonly SeriesEpisode[],progress:LocalProgress|undefined,canStream:boolean){
  if(progress){
    const exact=rows.find(r=>isLastWatched(progress,r.playlistId,r.episodeId));
    if(exact?.archive||exact?.canStream)return exact;
    if(!exact&&canStream)return {episodeId:progress.episodeId,playlistId:progress.playlistId,label:progress.episodeNumber?`第 ${progress.episodeNumber} 集`:"继续观看",number:progress.episodeNumber,durationSec:progress.durationSec,canStream:true};
  }
  return rows.find(row=>row.archive||row.canStream);
}
