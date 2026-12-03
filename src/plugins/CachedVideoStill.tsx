import {useEffect,useRef,useState} from "react";
import {createPortal} from "react-dom";
import VideoSurface from "../components/VideoSurface";
import {pluginCommand,releaseMedia,type PreparedMedia} from "./client";
import {cachedStillFromNative} from "./cachedStillBridge";

const noop=()=>{};
const completed=new Map<string,string>();
let queue=Promise.resolve();
export default function CachedVideoStill({id,ready}:{id:string;ready:(poster:string)=>void}){
  const [media,setMedia]=useState<PreparedMedia|null>(null);
  const sink=useRef(ready);sink.current=ready;
  const done=useRef<(jpeg:string|null)=>void>(noop);
  useEffect(()=>{
    let live=true;
    const run=async()=>{
      if(!live)return;
      const previous=completed.get(id);
      if(previous){sink.current(previous);return;}
      let opened:PreparedMedia|undefined;
      try{
        const saved=await pluginCommand<string|null>("media.offline.still.get",{id},{notifyAuth:false});
        if(!live)return;
        if(saved){sink.current(saved);return;}
        opened=await pluginCommand<PreparedMedia>("media.offline.open",{id},{notifyAuth:false});
        if(!live)return;
        let jpeg=await cachedStillFromNative(opened,id);
        if(!jpeg&&live){
          jpeg=await new Promise<string|null>(resolve=>{
            const timer=window.setTimeout(()=>done.current(null),9000);
            done.current=value=>{clearTimeout(timer);done.current=noop;resolve(value);};
            setMedia(opened!);
          });
        }
        if(!live||!jpeg)return;
        const local=`data:image/jpeg;base64,${jpeg}`;
        // Paint immediately, then persist without delaying the card.
        completed.set(id,local);
        if(completed.size>48)completed.delete(completed.keys().next().value!);
        sink.current(local);
        void pluginCommand("media.offline.still",{id,jpeg},{notifyAuth:false}).catch(noop);
      }catch{/* Broken archives keep their placeholders. Scroll/tab re-entry permits a retry. */}
      finally{if(opened)releaseMedia(opened.sessionId);if(live)setMedia(null);}
    };
    queue=queue.then(run,run);
    return()=>{live=false;done.current(null);};
  },[id]);
  const capture=(v:HTMLVideoElement)=>{
    if(!v.videoWidth||!v.videoHeight||v.readyState<2)return;
    try{
      const canvas=document.createElement("canvas");
      const scale=Math.min(1,240/Math.max(v.videoWidth,v.videoHeight));
      canvas.width=Math.max(1,Math.round(v.videoWidth*scale));canvas.height=Math.max(1,Math.round(v.videoHeight*scale));
      const ctx=canvas.getContext("2d");if(!ctx)return;
      ctx.drawImage(v,0,0,canvas.width,canvas.height);
      const value=canvas.toDataURL("image/jpeg",.78);
      if(value.startsWith("data:image/jpeg;base64,"))done.current(value.split(",",2)[1]);
    }catch{/* Keep waiting for the native frame callback until timeout. */}
  };
  return media?createPortal(<div aria-hidden="true" style={{position:"fixed",width:2,height:2,top:0,left:0,opacity:.001,pointerEvents:"none"}}>
    <VideoSurface media={media} position={0} active autoPlay muted volume={0} rate={1} checkOnly onDecoded={capture}
      fit="contain" scale={1} panX={0} panY={0} isGesturing={false} showAmbientBackdrop={false}
      onClick={noop} onTime={noop} onDuration={noop} onSize={noop} onBuffered={noop} onPlaying={noop} onPause={noop} onWaiting={noop}
      onError={()=>done.current(null)}/>
  </div>,document.body):null;
}
