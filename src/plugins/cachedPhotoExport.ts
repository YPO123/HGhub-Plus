import {pluginCommand, releaseMedia, type PreparedMedia} from "./client";
import type {CachedMedia} from "./mediaCache";

export function cachedPhotoProblem(entry:CachedMedia) {
  if(entry.format!=="progressive" && entry.format!=="hls")return "这个缓存格式不能存入相册。";
}

function photoHandler() {
  return (window as Window & {webkit?:{messageHandlers?:{hghubCachedPhoto?:{postMessage:(value:unknown)=>void}}}}).webkit?.messageHandlers?.hghubCachedPhoto;
}

export async function saveCachedPhoto(entry:CachedMedia) {
  const problem=cachedPhotoProblem(entry);
  if(problem)throw new Error(problem);
  const handler=photoHandler();
  if(!handler)throw new Error("只有安装了 HGhub+ 的 iPhone 才能保存到系统相册。");
  const staged=entry.format==="hls" ? await pluginCommand<{manifest:string;ticket:string}>("media.offline.export_hls",{id:entry.id}) : undefined;
  const media=staged ? undefined : await pluginCommand<PreparedMedia>("media.offline.open",{id:entry.id});
  try {
    if(media && media.format!=="progressive")throw new Error("缓存格式与记录不一致。");
    const requestId=crypto.randomUUID();
    return await new Promise<string>((resolve,reject)=>{
      const cleanup=()=>{window.removeEventListener("hghub-cached-photo-result",complete);window.clearTimeout(timer);};
      const complete=(event:Event)=>{
        const data=(event as CustomEvent<{requestId?:string;ok?:boolean;message?:string}>).detail;
        if(data?.requestId!==requestId)return;
        cleanup();
        if(data.ok)resolve(data.message||"已存到相册。");
        else reject(new Error(data.message||"未能存到相册。"));
      };
      const timer=window.setTimeout(()=>{cleanup();reject(new Error("相册长时间没有响应，请重试。"));},staged?240_000:120_000);
      window.addEventListener("hghub-cached-photo-result",complete);
      try {handler.postMessage(staged ? {requestId,manifest:staged.manifest,ticket:staged.ticket} : {requestId,sessionId:media!.sessionId,url:media!.url});}
      catch(error){cleanup();reject(error);}
    });
  } finally {if(media)releaseMedia(media.sessionId);if(staged)void pluginCommand("media.offline.export_cleanup",{ticket:staged.ticket}).catch(()=>{});}
}

/** Serial imports prevent competing permission prompts and keep one temporary file at a time. */
export async function saveCachedPhotos(entries:CachedMedia[], progress:(entry:CachedMedia,index:number,total:number)=>void) {
  const supported=entries.filter(entry=>!cachedPhotoProblem(entry));
  const skipped=entries.length-supported.length;
  let saved=0,failed=0,firstError="";
  for(const [index,entry] of supported.entries()){
    progress(entry,index+1,supported.length);
    try{await saveCachedPhoto(entry);saved++;}
    catch(error){failed++;if(!firstError)firstError=error instanceof Error?error.message:String(error);}
  }
  return {saved,failed,skipped,firstError};
}
