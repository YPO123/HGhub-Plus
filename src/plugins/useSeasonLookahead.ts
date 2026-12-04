import {useEffect,useId,useState} from "react";
import type {InstalledPlugin} from "./client";
import type {Episode,MediaDetail,MediaItem,Page,Playlist} from "./protocol";
import {crossWorkSeasonOf,findNextSeasonWork,nextVerifiedSeason,sameSeasonNeighbor} from "./seasonContinuation";
import {usePluginRequests} from "./usePluginRequests";
import {useStore} from "../store";

export type SeasonTarget={detail:MediaDetail;episode:Episode;list:Playlist};

/** Resolve identity, not media. Each result belongs to an exact active source/list/finale. */
export function useSeasonLookahead(source:InstalledPlugin|undefined,detail:MediaDetail|null|undefined,list:Playlist|undefined,episodeId:string|undefined,enabled:boolean) {
  const request=usePluginRequests();
  const index=list?.episodes.findIndex(ep=>ep.id===episodeId)??-1;
  const following=index>=0?list?.episodes[index+1]:undefined;
  const original=enabled&&source&&detail&&list&&episodeId&&!sameSeasonNeighbor(list,episodeId,1)?detail:undefined;
  const same=original&&list&&episodeId?nextVerifiedSeason(original,list,episodeId,following):undefined;
  const cross=original&&list&&episodeId&&!same&&!following?crossWorkSeasonOf(original,list,episodeId):undefined;
  const key=cross&&source?JSON.stringify([source.meta.id,source.revision,original?.id,list?.id,episodeId,cross.base,cross.number]):undefined;
  const [state,setState]=useState<{key:string;target?:SeasonTarget;failed?:boolean}>();
  useEffect(()=>{
    if(!key||!cross||!source||!original)return;
    let live=true;
    const finish=(target?:SeasonTarget,failed=false)=>{if(live){setState({key,target,failed});live=false;}};
    const timeout=window.setTimeout(()=>{finish(undefined,true);request.cancelAll();},6500);
    void findNextSeasonWork(original,cross,source.methods.includes("search.search")?(query,cursor)=>
      request<Page<MediaItem>>("call",{id:source.meta.id,method:"search.search",args:{query,cursor,limit:40}},2200,{notifyAuth:false}):undefined,
      id=>request<MediaDetail>("call",{id:source.meta.id,method:"media.getDetail",args:{id}},2200,{notifyAuth:false}),()=>live)
      .then(target=>finish(target)).catch(()=>finish(undefined,true)).finally(()=>window.clearTimeout(timeout));
    return()=>{live=false;window.clearTimeout(timeout);request.cancelAll();};
  },[key]);
  if(same&&original)return {target:{...same,detail:original},pending:false};
  return {target:key&&state?.key===key?state.target:undefined,pending:!!key&&state?.key!==key};
}


// Populate the existing Home queue below the active route, without playing or
// switching to Home. One visible player owns the request via its React ID.
export function useHomeRecommendationLookahead(source:InstalledPlugin|undefined,item:MediaItem|null|undefined,episode:Episode|undefined,enabled:boolean) {
  const app=useStore(),owner=useId();
  const eligible=enabled&&source&&item&&episode;
  useEffect(()=>{
    if(!eligible||!source||!item||!episode)return;
    app.setHomeWarm({owner,pluginId:source.meta.id,item,season:episode.season});
    return()=>app.setHomeWarm(old=>old?.owner===owner?null:old);
  },[!!eligible,owner,source?.meta.id,source?.revision,item?.id,item?.title,episode?.id,episode?.season]);
  return eligible&&app.homeWarmPreview?.owner===owner?app.homeWarmPreview:undefined;
}
