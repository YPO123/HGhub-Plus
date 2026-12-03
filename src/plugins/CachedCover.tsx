import {useEffect,useRef,useState} from "react";
import {pluginCommand,type InstalledPlugin} from "./client";
import {readMetadata} from "./metadataCache";
import {withRequestDeadline} from "./requestDeadline";
import type {ImageRef,MediaDetail} from "./protocol";

export function useCachedCover(id:string,kind?:string,enabled=true,asset?:ImageRef,source?:InstalledPlugin,mediaId?:string,retryMissing=true) {
  const [result,setResult]=useState<{id:string;url:string|null}>();
  const cover=result?.id===id?result.url:undefined;
  const assetKey=JSON.stringify(asset??null);
  useEffect(()=>{
    if(!id||!enabled||!retryMissing||cover)return;
    let live=true;
    void (async()=>{
      const read=(artwork?:ImageRef)=>pluginCommand<string|null>("media.offline.cover",{id,asset:artwork},{notifyAuth:false}).catch(()=>null);
      let url=await read(asset);
      if(!url&&live&&mediaId&&source?.methods.includes("media.getDetail")){
        try{
          const detail=await withRequestDeadline(readMetadata<MediaDetail>(source,"media.getDetail",{id:mediaId},true,false),3500);
          if(live&&detail?.cover)url=await read(detail.cover);
        }catch{/* Offline frame below can still be used with no source. */}
      }
      if(live)setResult({id,url});
    })();
    return ()=>{live=false;};
  },[id,kind,enabled,assetKey,source?.revision,source?.endpoint?.url,mediaId,retryMissing]);
  return cover;
}
export default function CachedCover({id,kind,className="hg-cached-cover"}:{id:string;kind?:string;className?:string}) {
  const host=useRef<HTMLSpanElement>(null);
  const [visible,setVisible]=useState(false);
  const cover=useCachedCover(id,kind,visible);
  useEffect(()=>{
    if(visible)return;
    if(!host.current||typeof IntersectionObserver==="undefined"){setVisible(true);return;}
    const watcher=new IntersectionObserver(entries=>{
      if(entries.some(entry=>entry.isIntersecting)){watcher.disconnect();setVisible(true);}
    },{rootMargin:"100px"});
    watcher.observe(host.current);
    return ()=>watcher.disconnect();
  },[kind,visible]);
  return cover?<img className={className} src={cover} alt=""/>:<span ref={host} className={className} aria-hidden="true"/>;
}
