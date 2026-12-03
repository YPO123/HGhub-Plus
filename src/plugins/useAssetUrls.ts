import { useEffect, useRef, useState } from "react";
import type { ImageRef } from "./protocol";
import {assetIdentity,planAssetUrls} from "./assetUrlPlan";
import { pluginCommand, releaseMedia } from "./client";

export function useAssetUrls(pluginId:string,assets:ImageRef[]) {
  const store=useRef({pluginId:"",urls:new Map<string,string>(),sessions:new Map<string,Set<string>>()});
  const [,refresh]=useState(0),[policyEpoch,setPolicyEpoch]=useState(0);
  const encoded=JSON.stringify(assets);
  const keys=assets.map(assetIdentity);
  const cleanup=()=>{
    const state=store.current;
    for(const id of state.sessions.keys())releaseMedia(id);
    state.sessions.clear();state.urls.clear();state.pluginId="";
  };
  useEffect(()=>{
    const invalidate=()=>{cleanup();setPolicyEpoch(v=>v+1);};
    window.addEventListener("hpp.changed",invalidate);
    return()=>{window.removeEventListener("hpp.changed",invalidate);cleanup();};
  },[]);
  useEffect(()=>{
    let live=true;
    const state=store.current;
    if(state.pluginId!==pluginId){cleanup();state.pluginId=pluginId;}
    const wanted=new Set(keys);
    for(const [id,owned] of state.sessions){
      if(![...owned].some(key=>wanted.has(key))){state.sessions.delete(id);releaseMedia(id);}
    }
    for(const key of state.urls.keys())if(!wanted.has(key))state.urls.delete(key);
    const compact=state.sessions.size>=8;
    const missing=planAssetUrls(assets,compact?new Map():state.urls);
    const oldSessions=compact?[...state.sessions.keys()]:[];
    void (async()=>{
      for(let start=0;start<missing.length;start+=120){
        const chunk=missing.slice(start,start+120);
        const result=await pluginCommand<{sessionId:string;urls:string[]}>("assets.prepare",{id:pluginId,assets:chunk.map(([,value])=>value)});
        if(!live){releaseMedia(result.sessionId);return;}
        const owned=new Set<string>();
        for(let i=0;i<chunk.length;i++)if(result.urls[i]){const key=chunk[i][0];owned.add(key);state.urls.set(key,result.urls[i]);}
        state.sessions.set(result.sessionId,owned);refresh(v=>v+1);
      }
      if(live)for(const id of oldSessions){state.sessions.delete(id);releaseMedia(id);}
    })().catch(()=>{/* Previously visible artwork stays available when the next batch fails. */});
    return()=>{live=false;};
  },[pluginId,encoded,policyEpoch]);
  return keys.map(key=>store.current.pluginId===pluginId ? store.current.urls.get(key)||"" : "");
}
