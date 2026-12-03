import {useEffect,useRef,useState} from "react";
import CachedVideoStill from "./CachedVideoStill";
import VideoPosterStill,{readVideoPosterStill,videoPosterKey} from "./VideoPosterStill";
import {useCachedCover} from "./CachedCover";
import {useHost} from "./HostContext";
import {useLibraryPoster} from "./libraryPoster";
import {useAssetUrls} from "./useAssetUrls";
import type {ImageRef,MediaType} from "./protocol";
import type {CachedMedia} from "./mediaCache";

export default function CollectionPoster({pluginId,mediaId,title,download,asset,preferredAsset,episodeId,mediaType,retryMissing=true,originalUrl,knownStill}:{
  pluginId:string;mediaId:string;title:string;download?:CachedMedia;asset?:ImageRef;preferredAsset?:ImageRef;episodeId?:string;mediaType?:MediaType;retryMissing?:boolean;
  originalUrl?:string;knownStill?:string;
}) {
  const host=useHost(),anchor=useRef<HTMLSpanElement>(null);
  const source=host.sources.find(p=>p.meta.id===pluginId);
  const saved=asset ?? host.library.find(e=>e.pluginId===pluginId&&e.mediaId===mediaId)?.item.cover;
  const [visible,setVisible]=useState(false),[bad,setBad]=useState<string[]>([]);
  const [still,setStill]=useState<{key:string;url:string}>();
  useEffect(()=>{
    const node=anchor.current!;
    const show=()=>{setBad([]);setVisible(true);};
    if(typeof IntersectionObserver==="undefined"){show();return;}
    let wasVisible=false;
    const observer=new IntersectionObserver(entries=>{
      const next=entries.some(e=>e.isIntersecting&&e.intersectionRatio>0)&&!document.hidden;
      if(next&&!wasVisible)show();
      if(!next&&wasVisible)setVisible(false);
      wasVisible=next;
    },{threshold:0.01});
    const visibility=()=>{
      if(document.hidden){wasVisible=false;setVisible(false);}
      else{observer.unobserve(node);observer.observe(node);}
    };
    observer.observe(node);
    document.addEventListener("visibilitychange",visibility);
    return()=>{observer.disconnect();document.removeEventListener("visibilitychange",visibility);};
  },[pluginId,mediaId,download?.id]);
  const pinned=download?.posterUrl;
  const pinnedReady=!!pinned&&!bad.includes(pinned);
  const local=useLibraryPoster(pluginId,mediaId,source?saved:undefined,anchor,source,visible&&!pinnedReady);
  const downloaded=useCachedCover(download?.id??"",download?.coverType,visible&&!pinnedReady,source?saved:undefined,source,mediaId,retryMissing);
  const direct=useAssetUrls(pluginId,visible&&source&&saved&&local!==undefined&&(!local||bad.includes(local))?[saved]:[]);
  const preferred=useAssetUrls(pluginId,visible&&source&&preferredAsset?[preferredAsset]:[])[0];
  const original=[pinned,downloaded,originalUrl,preferred,local,direct[0]].find(value=>value&&!bad.includes(value));
  const frameKey=download?.id??(source?videoPosterKey(source,mediaId):"");
  const preview=knownStill??(still?.key===frameKey?still?.url:undefined)??readVideoPosterStill(frameKey);
  const frame=preview&&!bad.includes(preview)?preview:undefined;
  const cover=original??frame;
  const localMissing=downloaded===null||!!downloaded&&bad.includes(downloaded);
  const originalChecked=local===null||!!local&&bad.includes(local);
  return <span ref={anchor} className="hpp-cached-placeholder hpp-video-poster-art" aria-hidden="true">
    {cover?<img className="hpp-cached-photo" alt="" src={cover} decoding="async" draggable={false}
      onError={()=>setBad(values=>values.includes(cover)?values:[...values,cover])}/>:<b title={title}>{title}</b>}
    {visible&&!original&&!frame&&(download?localMissing&&<CachedVideoStill id={download.id} ready={url=>setStill({key:frameKey,url})}/>:
      originalChecked&&source&&mediaType!=="live"&&source.methods.includes("media.resolvePlayback")&&<VideoPosterStill source={source} mediaId={mediaId} episodeId={episodeId} ready={url=>setStill({key:frameKey,url})}/>)}
  </span>;
}
