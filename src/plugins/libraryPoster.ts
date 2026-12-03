import {useEffect,useState} from "react";
import {pluginCommand,type InstalledPlugin} from "./client";
import {clearMetadataCache,readMetadata} from "./metadataCache";
import type {ImageRef,MediaDetail} from "./protocol";
import {withRequestDeadline} from "./requestDeadline";

const pending = new Map<string,Promise<string|null>>();
const memory=new Map<string,string>();
let memoryBytes=0;
let cacheEpoch=0;
const attempts=new Map<string,number>();
type PosterRow={pluginId:string;mediaId:string;asset?:ImageRef};
const keyOf=(id:string,media:string)=>JSON.stringify([id,media]);
const plans = new Map<string,PosterRow[][]>();
const pause=(ms:number)=>new Promise<void>(done=>setTimeout(done,ms));

export function readTemporaryCacheBytes() {
  return pluginCommand<number>("assets.libraryPoster.size", {}, {notifyAuth:false});
}

export async function clearTemporaryCache() {
  await pluginCommand("assets.libraryPoster.clear",{}, {notifyAuth:false});
  cacheEpoch++;
  memory.clear(); memoryBytes=0;
  pending.clear(); attempts.clear();
  clearMetadataCache();
}

export function readLibraryPoster(pluginId:string,mediaId:string,asset?:ImageRef) {
  const key=keyOf(pluginId,mediaId), cached=memory.get(key);
  if(cached){memory.delete(key);memory.set(key,cached);return Promise.resolve(cached);}
  const requestKey=JSON.stringify([pluginId,mediaId,asset??null]);
  const existing=pending.get(requestKey);
  if(existing)return existing;
  const epoch=cacheEpoch;
  const request=pluginCommand<string|null>("assets.libraryPoster",{id:pluginId,mediaId,asset},{notifyAuth:false})
    .then(url=>{
      if(epoch!==cacheEpoch)return null;
      if(url){memoryBytes-=memory.get(key)?.length??0;memory.delete(key);memory.set(key,url);memoryBytes+=url.length;}
      while(memoryBytes>16_000_000 && memory.size>1){
        const first=memory.keys().next().value!;
        memoryBytes-=memory.get(first)?.length??0;memory.delete(first);
      }
      return url;
    }).catch(()=>null).finally(()=>{if(pending.get(requestKey)===request)pending.delete(requestKey);});
  pending.set(requestKey,request);
  return request;
}

let metadataSlot=Promise.resolve();
export async function resolveLibraryPoster(pluginId:string,mediaId:string,asset?:ImageRef,source?:InstalledPlugin,isVisible=()=>true){
  const epoch=cacheEpoch;
  const original=await readLibraryPoster(pluginId,mediaId,asset);
  if(epoch!==cacheEpoch||!isVisible())return null;
  if(original || !source?.methods.includes("media.getDetail"))return original;
  // Missing artwork must not queue a burst of plugin calls ahead of playback.
  const lookup=metadataSlot.then(async()=>{
    if(epoch!==cacheEpoch||!isVisible())return null;
    try{
      const detail=await withRequestDeadline(readMetadata<MediaDetail>(source,"media.getDetail",{id:mediaId},true,false),3200);
      if(epoch===cacheEpoch&&isVisible()&&detail.cover&&JSON.stringify(detail.cover)!==JSON.stringify(asset))return await readLibraryPoster(pluginId,mediaId,detail.cover);
    }catch{/* An unavailable source may still have a playable frame. */}
    return null;
  });
  metadataSlot=lookup.then(()=>{},()=>{});
  return lookup;

}

// Rank by position in each unfiltered list. The same title keeps its best
// (highest) position across history, likes, following and downloaded videos.
export function orderedLibraryPosters(groups:PosterRow[][]){
  const unique=new Map<string,PosterRow & {rank:number}>();
  for(const list of groups)list.forEach((row,rank)=>{
    const key=keyOf(row.pluginId,row.mediaId), old=unique.get(key);
    unique.set(key,{...row,rank:Math.min(old?.rank??rank,rank),asset:row.asset??old?.asset});
  });
  return [...unique.values()].sort((a,b)=>a.rank-b.rank);
}

export function usePosterWarmup(scope:string,groups:PosterRow[][],enabled=true){
  const signature=JSON.stringify(groups);
  useEffect(()=>{
    if(!enabled)return;
    plans.set(scope,groups);
    const rows=orderedLibraryPosters([...plans.values()].flat());
    let live=true;
    const run=async()=>{
      const epoch=cacheEpoch;
      await pluginCommand("assets.libraryPoster.order",{rows:rows.slice(0,20000).map(r=>[r.pluginId,r.mediaId,r.rank])},{notifyAuth:false}).catch(()=>{});
      for(const row of rows){
        if(!live || document.hidden || epoch!==cacheEpoch)return;
        if(!row.asset)continue;
        const key=keyOf(row.pluginId,row.mediaId),now=Date.now(),before=attempts.get(key);
        if(before && now-before<180_000)continue;
        attempts.set(key,now);
        await pluginCommand("assets.libraryPoster",{id:row.pluginId,mediaId:row.mediaId,asset:row.asset,warmOnly:true},{notifyAuth:false}).catch(()=>{});
        if(attempts.size>20000)attempts.delete(attempts.keys().next().value!);
        await pause(50);
      }
    };
    const timer=setTimeout(()=>void run(),350);
    const wake=()=>{if(!document.hidden)void run();};
    document.addEventListener("visibilitychange",wake);
    return()=>{live=false;clearTimeout(timer);document.removeEventListener("visibilitychange",wake);};
  },[scope,signature,enabled]);
}

export function useLibraryPoster(pluginId:string,mediaId:string,asset:ImageRef|undefined,view:{current:HTMLElement|null},source?:InstalledPlugin,enabled=true) {
  const key=JSON.stringify([pluginId,mediaId,asset??null,source?.revision??null]);
  const cached=memory.get(keyOf(pluginId,mediaId));
  const [result,setResult]=useState<{key:string;url:string|null}>();
  useEffect(()=>{
    if(!enabled)return;
    let live=true;
    const load=()=>{void resolveLibraryPoster(pluginId,mediaId,asset,source,()=>live).then(url=>{if(live)setResult({key,url});});};
    const anchor=view.current;
    if(!anchor || typeof IntersectionObserver==="undefined"){
      load();return()=>{live=false;};
    }
    const observer=new IntersectionObserver(entries=>{
      if(entries.some(entry=>entry.isIntersecting)){observer.disconnect();load();}
    },{rootMargin:"380px"});
    observer.observe(anchor);
    return()=>{live=false;observer.disconnect();};
  },[key,view,enabled]);
  return cached ?? (result?.key===key ? result.url : undefined);
}
