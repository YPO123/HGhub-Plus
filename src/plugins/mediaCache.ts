import type {MediaDetail} from "./protocol";

export const MEDIA_CACHE_CHANGED = "hpp.media-cache.changed";
export interface CachedMedia {
  id:string; pluginId:string; mediaId:string; episodeId:string; playlistId?:string;
  title:string; episodeLabel:string; format:"hls"|"progressive"; bytes:number; at:number; mature?:boolean; description?:string; episodeNumber?:number; year?:number; durationSec?:number; coverType?:string; posterUrl?:string; detail?:MediaDetail;
}
export interface CacheProgress {phase:"queued"|"poster"|"preparing"|"saving"|"retrying"|"finishing";bytes:number;totalBytes?:number;parts:number;totalParts?:number}
export function cacheFraction(p?:CacheProgress|null) {
  if(!p)return undefined;
  if(p.phase==="finishing")return 1;
  if(p.totalBytes)return Math.min(1,p.bytes/p.totalBytes);
  if(p.totalParts)return Math.min(1,p.parts/p.totalParts);
}

export type CachedSeries={key:string;artwork:CachedMedia;episodes:CachedMedia[]};
export function cachedSeriesDetail(episodes:readonly CachedMedia[]) {
  return episodes.find(item=>item.detail)?.detail;
}

export function cachedSeries(items:readonly CachedMedia[]):CachedSeries[]{
  const groups=new Map<string,CachedSeries>();
  const artRank=(e:CachedMedia)=>e.posterUrl?2:e.coverType?1:0;
  for(const item of items){
    const key=JSON.stringify([item.pluginId,item.mediaId]);
    const group=groups.get(key);
    if(group){
      group.episodes.push(item);
      if(artRank(item)>artRank(group.artwork))group.artwork=item;
    }else groups.set(key,{key,artwork:item,episodes:[item]});
  }
  for(const group of groups.values()){
    const episode=(item:CachedMedia)=>item.episodeNumber??Number(item.episodeLabel.match(/\d+/)?.[0]??Number.MAX_SAFE_INTEGER);
    group.episodes.sort((a,b)=>episode(a)-episode(b)||a.episodeLabel.localeCompare(b.episodeLabel,undefined,{numeric:true})||a.at-b.at);
  }
  return [...groups.values()];
}
