import {useEffect,useRef} from "react";
import {checkHomeMediaUrl} from "./homeMediaCheck";
import {pluginCommand,releaseMedia,type InstalledPlugin,type PreparedMedia} from "./client";
import {readMetadata} from "./metadataCache";
import {initialPlaybackSelection,type PlaybackSelection} from "./playbackSelection";
import type {Episode,MediaDetail,MediaItem} from "./protocol";

export type CheckedHomeMedia={media:PreparedMedia;ep:Episode;playlistId?:string;selection:PlaybackSelection};
export const homeCheckKey=(plugin:InstalledPlugin,item:MediaItem)=>JSON.stringify([plugin.meta.id,plugin.revision,item.id,item.entryEpisodeId]);

export function homeProbeEntry(item:MediaItem,detail?:MediaDetail) {
  if(item.entryEpisodeId) return {ep:{id:item.entryEpisodeId,index:1}};
  const list=detail?.playlists[0], ep=list?.episodes[0];
  return list && ep && !ep.locked ? {ep,playlistId:list.id} : undefined;
}

const noop=()=>{};
export default function HomePlaybackProbe({plugin,item,fallback,done}:{
  plugin:InstalledPlugin;item:MediaItem;fallback:boolean;done:(result:CheckedHomeMedia|null|undefined)=>void;
}) {
  const doneRef=useRef(done);doneRef.current=done;
  useEffect(()=>{
    let live=true, expired=false, reported=false, owner:PreparedMedia|undefined, req:string|undefined;
    const abortCheck=new AbortController();
    const abort=()=>{
      expired=true;
      if(req)void pluginCommand("cancel",{requestId:req},{notifyAuth:false}).catch(noop);
      abortCheck.abort();
      if(owner){releaseMedia(owner.sessionId);owner=undefined;}
    };
    const complete=(result:CheckedHomeMedia|null|undefined)=>{
      if(!live||reported)return;
      reported=true;doneRef.current(result);
    };
    const timer=window.setTimeout(()=>{abort();complete(undefined);},8500);
    void (async()=>{
      try {
        const detail=item.entryEpisodeId?undefined:await readMetadata<MediaDetail>(plugin,"media.getDetail",{id:item.id},false,false);
        const entry=homeProbeEntry(item,detail);
        if(expired||!live)return;
        if(!entry){complete(undefined);return;}
        const first=initialPlaybackSelection(plugin.meta.id);
        const choices=[first];
        const known=new Set([JSON.stringify(first)]);
        const add=(choice: PlaybackSelection)=>{
          const key=JSON.stringify(choice);
          if(!known.has(key)){known.add(key);choices.push(choice);}
        };
        const addAlternatives=(options:PreparedMedia["choices"],selection:PlaybackSelection)=>{
          if(!fallback)return;
          for(const server of options.source.servers){
            if(server.id!==(options.source.serverId??selection.serverId))add({...first,serverId:server.id,streamIndex:0,resolverStreamIndex:0});
          }
          for(const stream of options.resolver?.streams??[]){
            if(stream.index!==options.resolver?.streamIndex)add({...selection,resolverStreamIndex:stream.index});
          }
          for(const stream of options.source.streams){
            if(stream.index!==options.source.streamIndex)add({...selection,streamIndex:stream.index,resolverStreamIndex:0});
          }
        };
        let inconclusive=false,i=0;
        for(;i<choices.length && i<3 && live && !expired;i++){
          const selection=choices[i],{serverId,...options}=selection;
          req=crypto.randomUUID();
          let media:PreparedMedia;
          try{
            media=await pluginCommand<PreparedMedia>("media.prepare",{id:plugin.meta.id,...options,requestId:req,args:{mediaId:item.id,episodeId:entry.ep.id,playlistId:entry.playlistId,serverId,reason:"preload"}},{notifyAuth:false});
          }catch(error){
            const failure=error as {code?:string;playbackChoices?:PreparedMedia["choices"]}|null;
            // Never probe other routes to work around a sign-in or access requirement.
            if(failure?.code==="AUTH_REQUIRED"||failure?.code==="AUTH_EXPIRED"){complete(null);return;}
            if(failure?.playbackChoices)addAlternatives(failure.playbackChoices,selection);
            inconclusive=true;
            continue;
          }finally{req=undefined;}
          if(!live||expired){releaseMedia(media.sessionId);return;}
          owner=media;
          addAlternatives(media.choices,selection);
          let ok=false;
          try{ok=await checkHomeMediaUrl(media,abortCheck.signal);}catch{inconclusive=true;}
          if(!live||expired)return;
          if(ok){
            owner=undefined;
            complete({...entry,media,selection});
            return;
          }
          releaseMedia(media.sessionId);owner=undefined;
        }
        complete(inconclusive||i<choices.length?undefined:null);
      } catch {
        // A network error during speculative loading is not a confirmed playback failure.
        if(!expired)complete(undefined);
      } finally {
        clearTimeout(timer);
        if(owner){releaseMedia(owner.sessionId);owner=undefined;}
      }
    })();
    return ()=>{live=false;clearTimeout(timer);abort();};
  },[homeCheckKey(plugin,item),plugin.endpoint?.url,fallback]);
  return null;
}
