import {useEffect,useState} from "react";
import {IPauseF,IPlayF,IRefresh} from "../icons";
import {usePosterHold} from "./usePosterHold";
import CollectionPoster from "./CollectionPoster";
import {readOfflineProgress,retryOfflineJob,toggleOfflineJob,type DownloadRow} from "./offlineQueue";
import {cacheFraction,type CacheProgress} from "./mediaCache";

export const downloadSelectionId=(key:string)=>`download:${key}`;
type SelectionProps={selection?:ReadonlySet<string>;toggle:(ids:string[])=>void;beginSelection:(ids:string[])=>void;busy:boolean};

export default function DownloadPosterWall({jobs,active,...selection}:SelectionProps&{jobs:readonly DownloadRow[];active:boolean}){
  if(!jobs.length)return null;
  return <section className="hpp-downloads" aria-label="下载任务">
    <h2 className="library-grid-title">下载任务 <small>{jobs.length}</small></h2>
    <ul className="hpp-local-library hpp-cached-wall">
      {jobs.map(job=><DownloadCard key={job.key} job={job} active={active} {...selection}/>)}
    </ul>
  </section>;
}

function DownloadCard({job,active,selection,toggle,beginSelection,busy}:SelectionProps&{job:DownloadRow;active:boolean}){
  const [reading,setReading]=useState<{id:string;value:CacheProgress}|null>(null);
  useEffect(()=>{
    if(!active||job.phase!=="working"||!job.sessionId)return;
    const id=job.sessionId;
    let live=true,timer:number|undefined;
    const tick=async()=>{
      try{
        const value=await readOfflineProgress(id);
        if(live&&value)setReading({id,value});
      }catch{/* The queue still owns the error and retry state. */}
      if(live)timer=window.setTimeout(tick,350);
    };
    void tick();
    return()=>{live=false;window.clearTimeout(timer);};
  },[job.phase,job.sessionId,active]);
  const ids=[downloadSelectionId(job.key)];
  const checked=selection?.has(ids[0]);
  const canHold=!selection&&!busy&&job.phase!=="removing";
  const hold=usePosterHold(()=>beginSelection(ids),canHold);
  const progress=job.sessionId&&reading?.id===job.sessionId?reading?.value:undefined;
  const fraction=cacheFraction(progress);
  const percent=fraction===undefined?undefined:progress?.phase==="finishing"?100:Math.floor(fraction*100);
  const failed=job.phase==="error";
  const paused=job.phase==="paused", removing=job.phase==="removing", waiting=job.phase==="queued";
  const action=failed?"重试":paused?"继续下载":"暂停下载";
  const caption=removing?"正在删除…":paused?"已暂停":failed?"缓存失败":job.phase==="queued"?"等待下载":progress?.phase==="poster"?"保存海报…":progress?.phase==="retrying"?"正在续传…":progress?.phase==="finishing"?"正在整理…":progress?.phase==="saving"?"下载中":"正在准备…";
  return <li className="hpp-cached-card hpp-download-card" data-download-state={job.phase}>
    <button type="button" className="hpp-cached-poster hpp-download-surface" disabled={removing||busy} {...hold}
      aria-pressed={checked} aria-label={`${selection?"选择下载任务":action} ${job.title} ${job.label}`}
      onKeyDown={e=>{if(canHold&&(e.key==="ContextMenu"||(e.shiftKey&&e.key==="F10"))){e.preventDefault();beginSelection(ids);}}}
      onClick={()=>{if(selection)toggle(ids);else if(failed)retryOfflineJob(job.key);else toggleOfflineJob(job.key);}}>
      <CollectionPoster pluginId={job.pluginId} mediaId={job.mediaId} title={job.title} asset={job.cover}/>
      <div className="hpp-download-shade">
        {failed?
          <span className="hpp-download-retry"><IRefresh size={18}/><span>重试</span></span>:
          <span className="hpp-download-meter" data-indeterminate={percent===undefined&&!waiting&&!paused&&!removing||undefined}>
            <svg viewBox="0 0 52 52" aria-hidden="true"><circle className="track" cx="26" cy="26" r="22"/><circle className="arc" cx="26" cy="26" r="22" pathLength="100" strokeDasharray={percent===undefined?(waiting||paused||removing?"0 100":"24 100"):`${percent} 100`}/></svg>
            <span aria-hidden="true">{removing?null:paused?<IPlayF size={18}/>:<IPauseF size={18}/>}</span>
          </span>}
        <span className="hpp-download-phase">{caption}{percent!==undefined&&!removing?` · ${percent}%`:""}</span>
      </div>
      {selection&&<span className={"hpp-cached-checkbox"+(checked?" is-checked":"")} aria-hidden="true">{checked?"✓":""}</span>}
      {job.label&&<span className="hpp-cached-episode">{job.label}</span>}
    </button>
    <h3 title={job.title}>{job.title}</h3>
    {job.error&&<small className="hpp-download-error" title={job.error}>{job.error}</small>}
  </li>;
}
