import {useLayoutEffect,useRef,type RefObject} from "react";
import type {HomeResume} from "./plugins/homeWatchState";
import type {SourceStart} from "./plugins/sourceMatching";

export type PrivacyVisit =
 | {kind:"home";resume:HomeResume;detailsOpen?:boolean;orientationLocked?:boolean}
 | {kind:"media";pluginId:string;mediaId:string;start:SourceStart}
 | {kind:"cached";pluginId:string;mediaId:string;episodeId:string;playlistId?:string;positionSec:number};
type Probe=()=>PrivacyVisit|undefined;
const key="hpp.private.last-visit.v1";

export function usePrivacyPlaybackProbe(ref:RefObject<Probe|null>,enabled:boolean,read:Probe) {
  const latest=useRef(read);latest.current=read;
  useLayoutEffect(()=>{
    if(!enabled)return;
    const probe=()=>latest.current();
    ref.current=probe;
    return()=>{if(ref.current===probe)ref.current=null;};
  },[enabled,ref]);
}
export function recordPrivacyVisit(visit:PrivacyVisit|undefined) {
  try{
    if(!visit)return;
    // Persist only a work ID and viewing position, never stream URLs, cookies, or plugin data.
    const value=visit.kind==="home" ? {...visit,resume:{pluginId:visit.resume.pluginId,
      episodeId:visit.resume.episodeId,playlistId:visit.resume.playlistId,positionSec:visit.resume.positionSec,
      item:{id:visit.resume.item.id,title:visit.resume.item.title,type:visit.resume.item.type},openFull:visit.resume.openFull,openDetails:visit.resume.openDetails}}
      :visit.kind==="media"?{...visit,start:{playlistId:visit.start.playlistId,episodeId:visit.start.episodeId,positionSec:visit.start.positionSec}}
      :visit;
    localStorage.setItem(key,JSON.stringify(value));
  }catch{/* Best effort when storage is unavailable. */}
}
export function readPrivacyVisit():PrivacyVisit|undefined {
  try{
    const v=JSON.parse(localStorage.getItem(key)||"null");
    if(v?.kind==="home"&&typeof v.resume?.item?.id==="string"&&typeof v.resume?.item?.title==="string"
      &&typeof v.resume?.pluginId==="string"&&typeof v.resume?.episodeId==="string"&&Number.isFinite(v.resume?.positionSec))return v;
    if(v?.kind==="media"&&typeof v.pluginId==="string"&&typeof v.mediaId==="string"
      &&typeof v.start?.episodeId==="string"&&Number.isFinite(v.start?.positionSec))return v;
    if(v?.kind==="cached"&&typeof v.pluginId==="string"&&typeof v.mediaId==="string"
      &&typeof v.episodeId==="string"&&Number.isFinite(v.positionSec))return v;
  }catch{/* Old or malformed state shouldn't prevent a normal launch. */}
}
