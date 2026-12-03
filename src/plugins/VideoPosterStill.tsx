import {useEffect,useRef,useState} from "react";
import {createPortal} from "react-dom";
import VideoSurface from "../components/VideoSurface";
import {pluginCommand,releaseMedia,type InstalledPlugin,type PreparedMedia} from "./client";
import {readMetadata} from "./metadataCache";
import {withRequestDeadline} from "./requestDeadline";
import type {MediaDetail} from "./protocol";

const noop=()=>{};
const frames=new Map<string,string>();
let queue=Promise.resolve();
export const videoPosterKey=(source:InstalledPlugin,mediaId:string)=>JSON.stringify([source.meta.id,source.revision,source.endpoint?.url,mediaId]);
export const readVideoPosterStill=(key:string)=>frames.get(key);
export function captureVideoPosterStill(video:HTMLVideoElement){
  if (!video.videoWidth || !video.videoHeight || video.readyState < 2) return;
  try {
    const canvas=document.createElement("canvas");
    const scale=Math.min(1,240/Math.max(video.videoWidth,video.videoHeight));
    canvas.width=Math.max(1,Math.round(video.videoWidth*scale));
    canvas.height=Math.max(1,Math.round(video.videoHeight*scale));
    const ctx=canvas.getContext("2d");if(!ctx)return;
    ctx.drawImage(video,0,0,canvas.width,canvas.height);
    const image=canvas.toDataURL("image/jpeg",.78);
    if(image.startsWith("data:image/jpeg;base64,"))return image;
  }catch{/* The normal player determines which frames may be read. */}
}
export function rememberVideoPosterStill(key:string,frame:string){
  frames.delete(key);
  frames.set(key,frame);
  if(frames.size>64)frames.delete(frames.keys().next().value!);
}

// One ordinary, muted playback session at a time, only while a missing card
// is visible. Never launches external apps or tries another path around a lock.
export default function VideoPosterStill({source,mediaId,episodeId,ready}:{source:InstalledPlugin;mediaId:string;episodeId?:string;ready:(frame:string)=>void}){
  const key=videoPosterKey(source,mediaId);
  const sink=useRef(ready);sink.current=ready;
  const [media,setMedia]=useState<PreparedMedia|null>(null);
  const finish=useRef<(image?:string)=>void>(noop);
  useEffect(()=>{
    let live=true,requestId:string|undefined;
    let stopDetails=()=>{};
    const run=async()=>{
      if(!live||document.hidden)return;
      const stored=frames.get(key);
      if(stored){sink.current(stored);return;}
      let prepared:PreparedMedia|undefined;
      try{
        let chosen=episodeId, playlistId:string|undefined;
        if(source.methods.includes("media.getDetail")){
          // An in-use metadata query is shared. Abandon only this consumer on exit.
          const detail=await new Promise<MediaDetail|undefined>(resolve=>{
            stopDetails=()=>resolve(undefined);
            void withRequestDeadline(readMetadata<MediaDetail>(source,"media.getDetail",{id:mediaId},false,false),3200).then(resolve,()=>resolve(undefined));
          });
          if(!live)return;
          if(detail?.type==="live")return;
          if(detail?.playlists.length){
            const first=detail.playlists.flatMap(list=>list.episodes.map(ep=>({ep,list})));
            const candidate=chosen?first.find(x=>x.ep.id===chosen):first.find(x=>!x.ep.locked);
            if(candidate?.ep.locked)return;
            chosen=candidate?.ep.id??chosen;
            playlistId=candidate?.list.id;
          }
        }
        if(!chosen)return;
        requestId=crypto.randomUUID();
        const preparing=pluginCommand<PreparedMedia>("media.prepare",{id:source.meta.id,requestId,args:{
          mediaId,episodeId:chosen,playlistId,reason:"preload",maxHeight:360,
        }},{notifyAuth:false});
        let abandoned=false;
        void preparing.then(value=>{if(abandoned&&value.sessionId)releaseMedia(value.sessionId);},noop);
        prepared=await withRequestDeadline(preparing,3500,()=>{
          abandoned=true;
          void pluginCommand("cancel",{requestId},{notifyAuth:false}).catch(noop);
        });
        requestId=undefined;
        if(!live||!prepared.url||!prepared.sessionId||prepared.format!=="progressive"||prepared.choices?.external)return;
        const opened=prepared;
        const image=await new Promise<string|undefined>(resolve=>{
          const timer=window.setTimeout(()=>finish.current(),4200);
          finish.current=value=>{window.clearTimeout(timer);finish.current=noop;resolve(value);};
          setMedia(opened);
        });
        if(image&&live){rememberVideoPosterStill(key,image);sink.current(image);}
      }catch{/* Missing or blocked footage falls back to the title. */}
      finally{if(prepared?.sessionId)releaseMedia(prepared.sessionId);if(live)setMedia(null);}
    };
    queue=queue.then(run,run);
    return()=>{live=false;stopDetails();finish.current();if(requestId)void pluginCommand("cancel",{requestId},{notifyAuth:false}).catch(noop);};
  },[key,episodeId]);
  return media?createPortal(<div aria-hidden="true" style={{position:"fixed",width:2,height:2,top:0,left:0,opacity:.001,pointerEvents:"none"}}>
    <VideoSurface media={media} position={0} active autoPlay muted volume={0} rate={1} checkOnly
      onDecoded={v=>{const image=captureVideoPosterStill(v);if(image)finish.current(image);}}
      fit="contain" scale={1} panX={0} panY={0} isGesturing={false} showAmbientBackdrop={false}
      onClick={noop} onTime={noop} onDuration={noop} onSize={noop} onBuffered={noop} onPlaying={noop} onPause={noop} onWaiting={noop}
      onError={()=>finish.current()}/>
  </div>,document.body):null;
}
