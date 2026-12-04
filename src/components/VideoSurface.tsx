import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import Hls from "hls.js";
import workerPath from 'hls.js/dist/hls.worker.js?url';
import { pictureInPictureEvents, videoInPictureInPicture } from "../privacyMode";
import { containedVideoRect } from "./videoEdgeFill";
import { hlsPlaybackPath } from '../plugins/mediaCapabilities';
import { playbackTiming } from '../plugins/playbackTiming';
import { pluginCommand, type PreparedMedia } from "../plugins/client";

export interface VideoHandle {
  el: () => HTMLVideoElement | null;
  play: () => void; pause: () => void; toggle: () => void;
  seek: (time: number, source?: string) => void;
  rate: (rate: number) => void; mute: (muted: boolean) => void; volume: (volume: number) => void;
}
interface Props {
  media: PreparedMedia; position: number; active: boolean; autoPlay?: boolean;
  onPresentedFrame?: ()=>void;
  checkOnly?: boolean; onDecoded?: (video: HTMLVideoElement) => void;
  poster?: string; muted: boolean; volume: number; rate: number; fit: "contain" | "cover";
  splitWidth?: number;
  centerZoom?: boolean;
  bleedToBottom?: boolean;
  showAmbientBackdrop: boolean;
  scale: number; panX: number; panY: number; isGesturing: boolean;
  onClick: () => void; onTime: (t: number) => void; onDuration: (d: number) => void;
  onSize: (w: number,h: number) => void; onBuffered: (fraction: number) => void;
  onBuffer?: (seconds: number) => void;
  onPlaying: () => void; onPause: () => void; onWaiting: () => void;
  onSustainedStall?: () => void;
  onEnded?: () => void; onError: (reason?: string) => void;
}

/** Same surface/handle as the original player, loading only host-prepared media URLs. */
export default forwardRef<VideoHandle, Props>(function VideoSurface(props, forwarded) {
  const ref=useRef<HTMLVideoElement>(null), latest=useRef(props), hls=useRef<Hls|null>(null);
  const playAttempt=useRef(0), wantsPlay=useRef(props.autoPlay!==false);
  const ambience = useRef<HTMLCanvasElement>(null);
  const split = props.splitWidth !== undefined;
  const drawBackdrop=props.showAmbientBackdrop;
  useEffect(() => {
    const video = ref.current, canvas = ambience.current;
    if (!drawBackdrop || !video || !canvas) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    let frame = 0, lastVideoTime = -1;
    const paint = () => {
      if (video.readyState < 2 || !video.videoWidth) return;
      const w = canvas.clientWidth, h = canvas.clientHeight;
      if (!w || !h) return;
      const ratio = Math.min(1, 256 / Math.max(w, h));
      const width = Math.max(1, Math.round(w * ratio)), height = Math.max(1, Math.round(h * ratio));
      if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
      const settings=latest.current;
      context.clearRect(0,0,width,height);
      if(settings.fit==="cover" || settings.scale>1.05) return;
      const ratioX=width/w,ratioY=height/h;
      const sourceW=video.videoWidth, sourceH=video.videoHeight;
      const r=containedVideoRect(w,h,sourceW,sourceH,settings.splitWidth);
      const left=r.x*ratioX, right=(r.x+r.w)*ratioX;
      const top=r.y*ratioY, bottom=(r.y+r.h)*ratioY;
      const edgeW=Math.max(1,Math.round(sourceW*.035)),edgeH=Math.max(1,Math.round(sourceH*.035));
      context.imageSmoothingEnabled=true;
      context.imageSmoothingQuality="medium";
      // Extend only the colors nearest each edge. The actual frame stays untouched.
      const xs=[[0,edgeW,0,left],[0,sourceW,left,right-left],[sourceW-edgeW,edgeW,right,width-right]];
      const ys=[[0,edgeH,0,top],[0,sourceH,top,bottom-top],[sourceH-edgeH,edgeH,bottom,height-bottom]];
      xs.forEach(([sx,sw,dx,dw],i)=>ys.forEach(([sy,sh,dy,dh],j)=>{
        if(dw<=.1||dh<=.1)return;
        // Reverse the edge strip so the first pixel outside is the last pixel inside.
        // Paint underneath the real video too, so the soft filter cannot reveal a seam.
        const flipX=i!==1,flipY=j!==1;
        context.save();
        context.translate(dx+(flipX?dw:0),dy+(flipY?dh:0));
        context.scale(flipX?-1:1,flipY?-1:1);
        context.drawImage(video,sx,sy,sw,sh,0,0,dw,dh);
        context.restore();
      }));
      // Let the extension fall gently into the UI at the outer edges.
      const shade=(x:number,y:number,ex:number,ey:number,dx:number,dy:number,dw:number,dh:number)=>{
        if(dw<=.1||dh<=.1)return;
        const g=context.createLinearGradient(x,y,ex,ey);
        g.addColorStop(0,"#0000");g.addColorStop(.35,"#0002");g.addColorStop(1,"#0009");
        context.fillStyle=g;context.fillRect(dx,dy,dw,dh);
      };
      shade(left,0,0,0,0,0,left,height);
      shade(right,0,width,0,right,0,width-right,height);
      shade(0,top,0,0,0,0,width,top);
      shade(0,bottom,0,height,0,bottom,width,height-bottom);

    };
    const hasVideoFrames = typeof video.requestVideoFrameCallback === "function";
    const schedule = () => {
      frame = hasVideoFrames ? video.requestVideoFrameCallback(tick) : requestAnimationFrame(tick);
    };
    const tick = () => {
      if(!document.hidden && !video.paused && (hasVideoFrames || video.currentTime!==lastVideoTime)) {
        lastVideoTime=video.currentTime;
        paint();
      }
      schedule();
    };
    const observer = new ResizeObserver(paint);
    observer.observe(canvas);
    for (const event of ["loadeddata", "seeked", "pause"]) video.addEventListener(event, paint);
    paint();
    schedule();
    return () => {
      observer.disconnect();
      if (hasVideoFrames) video.cancelVideoFrameCallback(frame); else cancelAnimationFrame(frame);
      for (const event of ["loadeddata", "seeked", "pause"]) video.removeEventListener(event, paint);
    };
  }, [drawBackdrop]);
  latest.current=props;
  const play=()=>{
    const v=ref.current;
    if(!v || !latest.current.active || (document.hidden&&!videoInPictureInPicture(v)))return;
    wantsPlay.current=true;
    const attempt=++playAttempt.current, sessionId=latest.current.media.sessionId;
    if(v.paused || v.readyState<3)latest.current.onWaiting();
    void v.play().catch((error:unknown)=>{
      if(attempt!==playAttempt.current || sessionId!==latest.current.media.sessionId || !latest.current.active || (document.hidden&&!videoInPictureInPicture(v)))return;
      const name=(error as {name?:string})?.name;
      if(name==='AbortError')return; // Source changes and pause interrupt pending play promises.
      if(name==='NotAllowedError'){wantsPlay.current=false;latest.current.onPause();}
      else if(!hls.current) latest.current.onError(name==="NotSupportedError"?"设备不支持此播放格式":"播放器无法启动");
    });
  };
  const pause=()=>{wantsPlay.current=false;playAttempt.current++;const v=ref.current;if(!v)return;const alreadyPaused=v.paused;v.pause();if(alreadyPaused)latest.current.onPause();};
  useImperativeHandle(forwarded,()=>({
    el:()=>ref.current, play, pause,
    toggle:()=>{const v=ref.current;if(v?.paused)play();else pause();},
    seek:(t)=>{const v=ref.current;if(!v || !Number.isFinite(t) || !Number.isFinite(v.duration))return;const target=Math.max(0,Math.min(v.duration-.15,t));hls.current?.startLoad(target);v.currentTime=target;latest.current.onTime(target);},
    rate:r=>{if(ref.current)ref.current.playbackRate=r;},mute:m=>{if(ref.current)ref.current.muted=m;},volume:n=>{if(ref.current)ref.current.volume=n;},
  }),[]);
  useEffect(()=>{
    const v=ref.current!;let disposed=false,failed=false,resume=document.hidden&&latest.current.autoPlay!==false;
    playAttempt.current++;wantsPlay.current=latest.current.autoPlay!==false;
    const started=performance.now(); let firstFrame: number | undefined;
    const p=latest.current;
    let ended=false, hasPlayed=false, scrubbing=false, seekLandedAtEnd=false;
    const atTerminalTime=()=>Number.isFinite(v.duration)&&v.duration>0&&v.currentTime>=v.duration-.015;
    const finish=()=>{
      if(disposed||failed||ended||!hasPlayed||!wantsPlay.current||!latest.current.active||
        scrubbing||v.seeking||!Number.isFinite(v.duration)||v.duration<=0)return;
      // Some streams deliver their terminal timeupdate without dispatching ended.
      // A seek that lands at the exact end must not masquerade as natural playback.
      if(v.ended ? v.currentTime<v.duration-.25 : !atTerminalTime()){seekLandedAtEnd=false;return;}
      if(seekLandedAtEnd)return;
      ended=true;latest.current.onEnded?.();
    };
    const seeking=()=>{scrubbing=true;clearStall();};
    const seeked=()=>{scrubbing=false;seekLandedAtEnd=atTerminalTime();if(!v.ended&&!seekLandedAtEnd)ended=false;};
    const activity=(playing:boolean)=>p.checkOnly?undefined:void pluginCommand("media.activity",{sessionId:p.media.sessionId,version:p.media.version,playing}).then(()=>{if(!playing)window.dispatchEvent(new Event("hpp.playback.idle"));}).catch(()=>{});
    let nativeFallback=false, stallTimer:number|undefined;
    const clearStall=()=>{window.clearTimeout(stallTimer);stallTimer=undefined;};
    const watchStall=()=>{
      if(!hasPlayed||stallTimer!==undefined||!latest.current.onSustainedStall||!Number.isFinite(v.duration)||v.seeking||document.hidden)return;
      const at=v.currentTime;
      stallTimer=window.setTimeout(()=>{
        stallTimer=undefined;
        if(disposed||failed||!latest.current.active||!wantsPlay.current||v.paused||v.seeking||v.ended||
          document.hidden||v.readyState>=3||Math.abs(v.currentTime-at)>.15||(hls.current?.levels.length??0)>1)return;
        latest.current.onSustainedStall?.();
      },6000);
    };
    const nativeHls=p.media.format==="hls" && !!(v.canPlayType("application/vnd.apple.mpegurl") || v.canPlayType("application/x-mpegURL"));
    const fail=(reason?:string)=>{
      if(disposed||failed)return;
      clearStall();
      const engine=hls.current;
      if(engine && nativeHls && !nativeFallback){
        nativeFallback=true;hls.current=null;
        const time=v.currentTime;
        engine.destroy();
        queueMicrotask(()=>{if(!disposed){fallbackTime=time;v.src=p.media.url;v.load();}});
        return;
      }
      failed=true;latest.current.onError(reason);
    };
    let fallbackTime=0;
    const nativeError=()=>{
      if(nativeFallback&&!v.getAttribute("src"))return;
      const reasons:Record<number,string>={2:"读取视频失败（网络）",3:"视频解码失败",4:"设备不支持此播放格式"};
      fail(reasons[v.error?.code??0]||"播放器无法加载此线路");
    };
    const metadata=()=>{const target=fallbackTime||p.position;if(target>0&&Number.isFinite(v.duration)&&target<v.duration){v.currentTime=target;}if(latest.current.active&&wantsPlay.current)play();};
    const playing=()=>{if(!disposed){hasPlayed=true;clearStall();activity(true);latest.current.onPlaying();}};
    const paused=()=>{if(!disposed&&v.paused){clearStall();activity(false);latest.current.onTime(v.currentTime);if(!v.ended){if(wantsPlay.current&&latest.current.active&&v.readyState<3)latest.current.onWaiting();else latest.current.onPause();}}};
    const visibility=()=>{
      if(document.hidden&&(!latest.current.active||!videoInPictureInPicture(v))){
        resume=resume||!v.paused||(wantsPlay.current&&v.readyState<3);
        clearStall();v.pause();hls.current?.stopLoad();
      }else if(resume){
        resume=false;if(latest.current.active&&wantsPlay.current){hls.current?.startLoad(v.currentTime);play();}
      }
    };
    const presentationChanged=()=>{if(document.hidden&&latest.current.active)visibility();};
    for(const event of pictureInPictureEvents)v.addEventListener(event,presentationChanged);
    v.muted=p.muted;v.volume=p.volume;v.playbackRate=p.rate;
    v.addEventListener("loadedmetadata",metadata);v.addEventListener("error",nativeError);v.addEventListener("playing",playing);v.addEventListener("pause",paused);v.addEventListener("ended",finish);v.addEventListener("timeupdate",finish);v.addEventListener("seeked",seeked);v.addEventListener("seeking",seeking);v.addEventListener("waiting",watchStall);document.addEventListener("visibilitychange",visibility);
    if(p.media.format==="hls"&&hlsPlaybackPath(v)==="mse"){
      const engine=new Hls({enableWorker:true,workerPath,startLevel:-1,capLevelToPlayerSize:!p.checkOnly,autoStartLoad:p.active&&!document.hidden,startPosition:Math.max(0,p.position),backBufferLength:30,interstitialsController:undefined,contentSteeringController:undefined,enableInterstitialPlayback:false});
      hls.current=engine;engine.loadSource(p.media.url);engine.attachMedia(v);
      engine.on(Hls.Events.ERROR,(_,data)=>{
        if(!data.fatal)return;
        const code=data.response?.code;
        fail(typeof code==="number"&&code>=400 ? `播放线路返回 HTTP ${code}` :
          data.type===Hls.ErrorTypes.NETWORK_ERROR?"读取 HLS 线路失败":"HLS 解码失败");
      });
    }else v.src=p.media.url;
    if(!p.checkOnly)playbackTiming(p.media.sessionId,'media-load');
    let presentationCleanup:(()=>void)|undefined;
    if(!p.checkOnly) {
      // A prepared URL or metadata is not a visible picture. Wait for WebKit's
      // submitted frame; only older engines without rVFC use decoded frame data.
      let presented=false, paint:number|undefined;
      const signal=()=>{
        if(disposed||presented||document.hidden)return;
        presented=true;
        playbackTiming(p.media.sessionId,'first-frame',started);
        if(p.media.requestedAt!==undefined)playbackTiming(p.media.sessionId,'intent-to-first-frame',p.media.requestedAt);
        latest.current.onPresentedFrame?.();
      };
      const decoded=()=>{
        if(v.readyState<2||!v.videoWidth||paint!==undefined)return;
        paint=requestAnimationFrame(()=>{paint=requestAnimationFrame(signal);});
      };
      const hasFrameCallback=typeof v.requestVideoFrameCallback==="function";
      if(hasFrameCallback)firstFrame=v.requestVideoFrameCallback(signal);
      else {v.addEventListener("loadeddata",decoded);v.addEventListener("playing",decoded);}
      presentationCleanup=()=>{if(paint!==undefined)cancelAnimationFrame(paint);v.removeEventListener("loadeddata",decoded);v.removeEventListener("playing",decoded);};
    }
    const expiry=p.media.playback.expiresAt;
    const timer=expiry?window.setTimeout(()=>fail("播放地址已过期"),Math.max(1000,Math.min(2_147_483_647,expiry-Date.now()-5000))):undefined;
    return()=>{disposed=true;playAttempt.current++;clearStall();presentationCleanup?.();if(firstFrame!==undefined)v.cancelVideoFrameCallback(firstFrame);clearTimeout(timer);activity(false);document.removeEventListener("visibilitychange",visibility);for(const event of pictureInPictureEvents)v.removeEventListener(event,presentationChanged);v.removeEventListener("loadedmetadata",metadata);v.removeEventListener("error",nativeError);v.removeEventListener("playing",playing);v.removeEventListener("pause",paused);v.removeEventListener("ended",finish);v.removeEventListener("timeupdate",finish);v.removeEventListener("seeked",seeked);v.removeEventListener("seeking",seeking);v.removeEventListener("waiting",watchStall);hls.current?.destroy();hls.current=null;v.pause();v.removeAttribute("src");v.load();};
  },[props.media.sessionId,props.media.version]);
  useEffect(()=>{const v=ref.current;if(v){v.muted=props.muted;v.volume=props.volume;v.playbackRate=props.rate;}},[props.muted,props.volume,props.rate]);
  useEffect(()=>{const v=ref.current;if(!props.active||(document.hidden&&!videoInPictureInPicture(v))){v?.pause();hls.current?.stopLoad();}else if(hls.current)hls.current.startLoad(v?.currentTime||props.position);},[props.active,props.media.sessionId,props.media.version]);
  const dimensions=()=>{const v=ref.current!;if(Number.isFinite(v.duration))latest.current.onDuration(v.duration);if(v.videoWidth)latest.current.onSize(v.videoWidth,v.videoHeight);};
  const buffered=(v:HTMLVideoElement)=>{props.onBuffered(v.duration&&v.buffered.length?v.buffered.end(v.buffered.length-1)/v.duration:0);let ahead=0;for(let i=0;i<v.buffered.length;i++)if(v.buffered.start(i)<=v.currentTime+.1&&v.buffered.end(i)>v.currentTime)ahead=v.buffered.end(i)-v.currentTime;props.onBuffer?.(ahead);};
  return <div className={`absolute inset-0 overflow-hidden ${props.showAmbientBackdrop ? "" : "bg-black"}`} onClick={props.onClick}>
    {drawBackdrop && <canvas aria-hidden="true" ref={ambience} className="hg-video-ambience" />}
    <video ref={ref} playsInline preload="auto" autoPlay={props.autoPlay && props.active} crossOrigin="anonymous" poster={props.poster} className="w-full h-full" data-hg-main-video={props.checkOnly?undefined:""} data-hg-ambient={props.showAmbientBackdrop || undefined}
      style={{width:props.splitWidth,position:split?"absolute":undefined,left:split?0:undefined,objectFit:props.fit,objectPosition:props.fit==="cover"||props.centerZoom ? "50% 50%" : split && props.bleedToBottom ? "left bottom" : undefined,transform:`translate(${props.panX}px, ${props.panY}px) scale(${props.scale})`,transition:props.isGesturing?"none":"transform .18s ease"}}
      onLoadedMetadata={dimensions} onLoadedData={()=>{dimensions();const v=ref.current;if(v?.videoWidth)latest.current.onDecoded?.(v);}} onTimeUpdate={e=>{props.onTime(e.currentTarget.currentTime);buffered(e.currentTarget);}}
      onProgress={e=>buffered(e.currentTarget)}
      onPlay={()=>{if(!ref.current?.paused){wantsPlay.current=true;props.onWaiting();}}}
      onWaiting={()=>{if(!ref.current?.paused)props.onWaiting();}} onSeeking={()=>{if(!ref.current?.paused)props.onWaiting();}} onSeeked={()=>{const v=ref.current;if(v&&!v.paused&&v.readyState>=3)props.onPlaying();}}>
      {props.media.playback.subtitles?.filter(t=>t.format==="vtt").map((t,i)=><track key={t.url} kind="subtitles" src={t.url} label={t.label||t.language||`字幕 ${i+1}`} srcLang={t.language} default={t.default}/>)}
    </video>
  </div>;
});
