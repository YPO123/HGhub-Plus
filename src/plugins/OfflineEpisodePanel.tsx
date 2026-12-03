import { useEffect, useState } from "react";
import { pluginCommand, pluginError } from "./client";
import { MEDIA_CACHE_CHANGED, type CachedMedia } from "./mediaCache";
import { OFFLINE_QUEUE_CHANGED, offlineEpisodeKey, offlineJob, type OfflineWork } from "./offlineQueue";
import type { Episode } from "./protocol";

export default function OfflineEpisodePanel({pluginId,mediaId,playlistId,initial,currentId,load,workOf,onQueue,onRememberCurrent,canQueue=true,initialCached=[]}:{
  pluginId:string;mediaId:string;playlistId?:string;initial:readonly Episode[];currentId?:string;
  load:()=>Promise<{id?:string;episodes:Episode[]}>;workOf:(ep:Episode,playlistId?:string)=>OfflineWork;onQueue:(works:OfflineWork[])=>void;onRememberCurrent:()=>void;canQueue?:boolean;initialCached?:readonly CachedMedia[];
}) {
  const [resolvedId,setResolvedId]=useState(playlistId);
  const [episodes,setEpisodes]=useState<readonly Episode[]>(initial);
  const [selected,setSelected]=useState<Set<string>>(new Set());
  const [cached,setCached]=useState<readonly CachedMedia[]>(initialCached),[,redraw]=useState(0);
  const [loading,setLoading]=useState(true),[error,setError]=useState("");
  useEffect(()=>{
    let live=true;setLoading(true);setError("");setSelected(new Set());setEpisodes(initial);setResolvedId(playlistId);
    void load().then(list=>{if(live){setEpisodes(list.episodes);setResolvedId(list.id);}}).catch(e=>{if(live)setError(pluginError(e));}).finally(()=>{if(live)setLoading(false);});
    return ()=>{live=false;};
  },[pluginId,mediaId,playlistId]);
  useEffect(()=>{
    let live=true;
    const sync=()=>{void pluginCommand<CachedMedia[]>("media.offline.list").then(items=>{if(live)setCached(items);}).catch(()=>{});};
    const jobs=()=>redraw(i=>i+1);
    sync();window.addEventListener(MEDIA_CACHE_CHANGED,sync);window.addEventListener(OFFLINE_QUEUE_CHANGED,jobs);
    return ()=>{live=false;window.removeEventListener(MEDIA_CACHE_CHANGED,sync);window.removeEventListener(OFFLINE_QUEUE_CHANGED,jobs);};
  },[]);
  const status=(ep:Episode)=>{
    const job=offlineJob(offlineEpisodeKey(workOf(ep,resolvedId)));
    if(job?.phase==="queued")return "排队中";
    if(job?.phase==="working")return "缓存中";
    if(cached.some(c=>c.pluginId===pluginId&&c.mediaId===mediaId&&c.episodeId===ep.id&&(!c.playlistId||c.playlistId===resolvedId)))return "已缓存";
    if(ep.locked)return "不可用";
    if(job?.phase==="error")return "缓存失败 · 可重试";
    return "";
  };
  const eligible=canQueue?episodes.filter(ep=>["","缓存失败 · 可重试"].includes(status(ep))):[];
  const current=eligible.find(ep=>ep.id===currentId);
  const chosen=eligible.filter(ep=>selected.has(ep.id));
  return <div className="hg-offline-picker">
    <div className="hg-offline-picker-actions">
      <button type="button" disabled={!current} onClick={()=>{if(current){onRememberCurrent();onQueue([workOf(current,resolvedId)]);}}}>缓存本集</button>
      <button type="button" disabled={loading||!!error||!eligible.length} onClick={()=>setSelected(new Set(eligible.map(ep=>ep.id)))}>全选</button>
      <button type="button" disabled={!selected.size} onClick={()=>setSelected(new Set())}>清空</button>
    </div>
    <div className="hg-offline-episodes">{episodes.map(ep=>{
      const label=ep.label||`第 ${ep.episodeNumber??ep.index} 集`, s=status(ep), checked=selected.has(ep.id);
      return <button type="button" key={ep.id} aria-label={s?`${label} · ${s}`:label} aria-pressed={checked} disabled={!canQueue||!!s&&s!=="缓存失败 · 可重试"}
        onClick={()=>setSelected(old=>{const next=new Set(old);if(checked)next.delete(ep.id);else next.add(ep.id);return next;})}><strong>{label}</strong>{s&&<small>{s}</small>}</button>;
    })}</div>
    {!canQueue&&<p role="status">片源当前不可用，已下载的集仍可离线播放。</p>}
    {loading&&<p role="status">正在读取全部集数…</p>}
    {error&&<p role="alert">暂时无法读取全部集数。仍可选择已载入的分集。{error}</p>}
    <button type="button" className="hg-offline-confirm" disabled={!chosen.length} onClick={()=>onQueue(chosen.map(ep=>workOf(ep,resolvedId)))}>后台缓存 {chosen.length} 集</button>
  </div>;
}
