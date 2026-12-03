import {pluginCommand,type PreparedMedia} from "./client";

export async function cachedStillFromNative(media:PreparedMedia,id:string):Promise<string|null>{
  const handler=(window as Window & {webkit?:{messageHandlers?:{hghubCachedPhoto?:{postMessage:(msg:unknown)=>void}}}}).webkit?.messageHandlers?.hghubCachedPhoto;
  if(!handler)return null;
  const staged=media.format==="hls"?await pluginCommand<{manifest:string;ticket:string}>("media.offline.export_hls",{id},{notifyAuth:false}).catch(()=>null):undefined;
  if(media.format==="hls"&&!staged)return null;
  const requestId=crypto.randomUUID();
  try{return await new Promise<string|null>(resolve=>{
    const finish=(jpeg:string|null)=>{
      window.removeEventListener("hghub-cached-still-result",receive);
      clearTimeout(timer);resolve(jpeg);
    };
    const receive=(event:Event)=>{
      const detail=(event as CustomEvent<{requestId?:string;jpeg?:string}>).detail;
      if(detail?.requestId!==requestId)return;
      finish(typeof detail.jpeg==="string"&&detail.jpeg.length>0&&detail.jpeg.length<250_000?detail.jpeg:null);
    };
    const timer=window.setTimeout(()=>finish(null),staged?14000:5700);
    window.addEventListener("hghub-cached-still-result",receive);
    try{handler.postMessage(staged?{operation:"poster",requestId,...staged}:{operation:"poster",requestId,sessionId:media.sessionId,url:media.url});}
    catch{finish(null);}
  });}finally{if(staged)void pluginCommand("media.offline.export_cleanup",{ticket:staged.ticket}).catch(()=>{});}
}
