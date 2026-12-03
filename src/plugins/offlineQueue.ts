import { pluginCommand, pluginError, releaseMedia, type PreparedMedia } from "./client";
import { MEDIA_CACHE_CHANGED, type CacheProgress, type CachedMedia } from "./mediaCache";
import type { Episode, ImageRef, MediaDetail } from "./protocol";
import {withRequestDeadline} from "./requestDeadline";
import type { PlaybackSelection } from "./playbackSelection";

export type OfflineWork = {
  pluginId:string; mediaId:string; playlistId?:string; episode:Episode;
  title:string; description?:string; year?:number; cover?:ImageRef; detail?:MediaDetail; selection:PlaybackSelection;
};
export type OfflineJob = {key:string;label:string;phase:"queued"|"working"|"paused"|"removing"|"done"|"error";sessionId?:string;error?:string};
type JobDisplay = Pick<OfflineWork,"title"|"pluginId"|"mediaId"|"cover">;
export type DownloadRow = OfflineJob & JobDisplay;
export const OFFLINE_QUEUE_CHANGED="hpp.offline.queue.changed";
export const OFFLINE_CACHE_FAILED="hpp.offline.cache.failed";
const failureStorage="hpp.offline.failures.v1";
type OfflineFailure = {key:string;label:string;reason:string;work:OfflineWork};
const failures=new Map<string,OfflineFailure>();
let loadedFailures=false;
function readFailures(){
  if(loadedFailures)return;
  loadedFailures=true;
  try{
    const saved:unknown=JSON.parse(localStorage.getItem(failureStorage)||"[]");
    if(!Array.isArray(saved))return;
    for(const f of saved.slice(0,100).reverse()){
      if(typeof f?.work?.pluginId!=="string"||typeof f.work.mediaId!=="string"||typeof f.work.title!=="string"||
        typeof f.work.episode?.id!=="string"||!Number.isFinite(f.work.episode.index)||typeof f.work.selection!=="object"||
        !f.work.selection||typeof f.label!=="string"||typeof f.reason!=="string"||f.key!==offlineEpisodeKey(f.work))continue;
      failures.set(f.key,f);
    }
  }catch{/* Storage failures do not block current downloads. */}
}
function persistFailures(){
  try{
    // Don’t persist ResourceRef headers/transform data, URLs or playback sessions.
    const rows=[...failures.values()].reverse().map(({work,...failure})=>({...failure,work:{
      pluginId:work.pluginId,mediaId:work.mediaId,playlistId:work.playlistId,
      title:work.title,description:work.description,year:work.year,
      episode:{id:work.episode.id,index:work.episode.index,episodeNumber:work.episode.episodeNumber,label:work.episode.label,durationSec:work.episode.durationSec},
      selection:work.selection,
    }}));
    localStorage.setItem(failureStorage,JSON.stringify(rows));
  }catch{/* In-memory failure list remains usable. */}
}
export function offlineFailureReason(error:unknown){
  const code=(error as {code?:string}|null)?.code, message=pluginError(error);
  if(/缓存已满|缓存空间|磁盘|No space left/i.test(message))return "存储空间不足";
  if(code==="NETWORK"||code==="TIMEOUT"||/网络|传输中断|超时|disconnected/i.test(message))return "网络连接中断或超时";
  if(code==="AUTH_REQUIRED"||code==="AUTH_EXPIRED"||/登录凭据/.test(message))return "片源需要有效的登录或离线权限";
  if(code==="UNSUPPORTED"||/不支持|受保护|离线授权/.test(message))return "片源不支持离线缓存";
  return "未能保存，可重试";
}
export function failedOfflineJobs(){
  readFailures();
  return [...failures.values()].reverse().map(({work,...failure})=>({...failure,title:work.title,pluginId:work.pluginId,phase:states.get(failure.key)?.phase??"error"}));
}
export function retryOfflineJob(key:string){
  readFailures();
  const failure=failures.get(key);
  if(failure)enqueueOfflineEpisodes([failure.work]);
}

const states=new Map<string,OfflineJob>();
const displays=new Map<string,JobDisplay>();
type Attempt={stopped:boolean;requestId?:string;sessionId?:string};
const attempts=new Map<string,Attempt>();
const jobs=new Map<string,OfflineWork>();
const inFlight=new Map<string,Promise<void>>();
const notifyQueue=()=>window.dispatchEvent(new Event(OFFLINE_QUEUE_CHANGED));
export function downloadRows():DownloadRow[]{
  readFailures();
  const rows=new Map<string,DownloadRow>();
  for(const failure of failures.values()){
    const {title,pluginId,mediaId,cover}=failure.work;
    rows.set(failure.key,{key:failure.key,label:failure.label,phase:"error",error:failure.reason,title,pluginId,mediaId,cover});
  }
  for(const [key,job] of states){
    const display=displays.get(key);
    if(display&&(job.phase==="queued"||job.phase==="working"||job.phase==="paused"||job.phase==="removing"))rows.set(key,{...display,...job});
  }
  return [...rows.values()].reverse();
}
let queue=Promise.resolve();
const choiceKey=(pluginId:string,mediaId:string)=>"hpp.offline.one."+JSON.stringify([pluginId,mediaId]);
export function cacheCurrentByDefault(pluginId:string,mediaId:string) {
  try{return localStorage.getItem(choiceKey(pluginId,mediaId))==="1";}catch{return false;}
}
export function rememberCacheCurrent(pluginId:string,mediaId:string) {
  try{localStorage.setItem(choiceKey(pluginId,mediaId),"1");}catch{/* optional preference */}
}
export const offlineEpisodeKey=(work:OfflineWork)=>JSON.stringify([work.pluginId,work.mediaId,work.playlistId??"",work.episode.id]);
export function offlineJob(key:string):OfflineJob|undefined {
  readFailures();
  const failure=failures.get(key);
  return states.get(key) ?? (failure ? {key,label:failure.label,phase:"error",error:failure.reason} : undefined);
}
export const readOfflineProgress=(sessionId:string)=>pluginCommand<CacheProgress|null>("media.offline.progress",{sessionId});
function state(job:OfflineJob) {
  states.set(job.key,job);
  if(states.size>1200)for(const [key,v] of states){if(v.phase==="done"||v.phase==="error"){states.delete(key);displays.delete(key);break;}}
  notifyQueue();
}
function stopAttempt(key:string){
  const attempt=attempts.get(key);
  if(!attempt)return;
  attempt.stopped=true;
  if(attempt.requestId)void pluginCommand("cancel",{requestId:attempt.requestId},{notifyAuth:false}).catch(()=>{});
  if(attempt.sessionId) releaseMedia(attempt.sessionId);
}
export function toggleOfflineJob(key:string){
  const job=offlineJob(key), work=jobs.get(key);
  if(!job||!work)return;
  if(job.phase==="paused"){schedule(key,work,job.label);return;}
  if(job.phase!=="queued"&&job.phase!=="working")return;
  stopAttempt(key);
  state({...job,phase:"paused"});
}
export async function removeOfflineJob(key:string){
  const job=offlineJob(key), work=jobs.get(key)??failures.get(key)?.work;
  if(!job||!work||job.phase==="done"||job.phase==="removing")return;
  const display=displays.get(key);
  if(!display)displays.set(key,work);
  const running=inFlight.get(key);
  stopAttempt(key);
  state({...job,phase:"removing",error:undefined});
  try{
    await running;
    await pluginCommand("media.offline.drop_partial",{
      pluginId:work.pluginId,mediaId:work.mediaId,playlistId:work.playlistId,episodeId:work.episode.id,
    },{notifyAuth:false});
    if(failures.delete(key))persistFailures();
    if(states.get(key)?.phase==="done")return;
    states.delete(key);displays.delete(key);attempts.delete(key);jobs.delete(key);
    notifyQueue();
  }catch{
    if(states.get(key)?.phase==="done")return;
    state({...job,phase:job.phase==="error"?"error":"paused",error:"删除失败，请重新选择后再试"});
  }
}
function schedule(key:string,work:OfflineWork,label:string){
  const attempt:Attempt={stopped:false};
  attempts.set(key,attempt);
  jobs.set(key,work);
  displays.set(key,work);
  state({key,label,phase:"queued"});
  queue=queue.then(()=>{
    if(attempt.stopped||attempts.get(key)!==attempt||states.get(key)?.phase!=="queued")return;
    const running=runDownload(key,work,label,attempt);
    inFlight.set(key,running);
    return running.finally(()=>{if(inFlight.get(key)===running)inFlight.delete(key);});
  });
}
async function runDownload(key:string,work:OfflineWork,label:string,attempt:Attempt){
  let cover=work.cover, detail=work.detail;
  state({key,label,phase:"working"});
  try {
    if(!detail||!cover){
      const requestId=attempt.requestId=crypto.randomUUID();
      const loaded=await withRequestDeadline(pluginCommand<MediaDetail>("call",{id:work.pluginId,method:"media.getDetail",args:{id:work.mediaId},requestId},{notifyAuth:false}),3500,()=>{
        void pluginCommand("cancel",{requestId},{notifyAuth:false}).catch(()=>{});
      }).catch(()=>undefined);
      detail=loaded??detail;
      cover=cover??detail?.cover;
      attempt.requestId=undefined;
    }
    if(attempt.stopped)return;
    const updated={...work,cover,detail}; jobs.set(key,updated);displays.set(key,updated);
    const {serverId,...selection}=work.selection;
    // Separate session from the visible player so pausing never cancels playback.
    const requestId=attempt.requestId=crypto.randomUUID();
    const prepared=await pluginCommand<PreparedMedia>("media.prepare",{
      id:work.pluginId, ...selection, requestId,args:{
        mediaId:work.mediaId,playlistId:work.playlistId,episodeId:work.episode.id,serverId,reason:"preload"
      }},{notifyAuth:false});
    attempt.requestId=undefined;
    attempt.sessionId=prepared.sessionId;
    if(attempt.stopped)return;
    state({key,label,phase:"working",sessionId:attempt.sessionId});
    await pluginCommand<CachedMedia>("media.offline.save",{
      sessionId:attempt.sessionId,title:work.title,episodeLabel:label,metadata:{cover,detail:offlineDetailSnapshot(detail),description:detail?.description??work.description,year:detail?.year??work.year,
        episodeNumber:work.episode.episodeNumber??work.episode.index,durationSec:work.episode.durationSec}
    },{notifyAuth:false});
    // If it committed before pause/delete arrived, preserve and publish the completed download.
    if(failures.delete(key))persistFailures();
    jobs.delete(key);
    state({key,label,phase:"done"});
    window.dispatchEvent(new Event(MEDIA_CACHE_CHANGED));
  } catch(e) {
    if(attempt.stopped)return;
    const reason=offlineFailureReason(e);
    failures.delete(key);failures.set(key,{key,label,reason,work:{...work,cover}});
    jobs.delete(key);
    if(failures.size>100)failures.delete(failures.keys().next().value!);
    persistFailures();
    state({key,label,phase:"error",error:reason});
    window.dispatchEvent(new CustomEvent(OFFLINE_CACHE_FAILED,{detail:{reason}}));
  } finally {
    if(attempt.sessionId)releaseMedia(attempt.sessionId);
    if(attempts.get(key)===attempt)attempts.delete(key);
  }
}
// Only display fields and stable episode identity belong to the offline archive.
export function offlineDetailSnapshot(d?:MediaDetail) {
  if(!d||!Array.isArray(d.playlists))return undefined;
  const {id,title,type,description,year,tags,score,episodeCount,status,totalEpisodes,entryEpisodeId,seasons}=d;
  return {id,title,type,description,year,tags,score,episodeCount,status,totalEpisodes,entryEpisodeId,seasons,
    playlists:d.playlists.slice(0,12).map(({id,label,kind,episodes})=>({id,label,kind,episodes:episodes.slice(0,250).map(
      ({id,index,label,title,episodeNumber,season,durationSec,locked})=>({id,index,label,title,episodeNumber,season,durationSec,locked}))}))};
}
export function enqueueOfflineEpisodes(works:readonly OfflineWork[]) {
  readFailures();
  const queued:string[]=[];
  for(const work of works) {
    const key=offlineEpisodeKey(work), existing=states.get(key);
    if(existing&&["queued","working","paused","removing"].includes(existing.phase))continue;
    const label=work.episode.label || `第 ${work.episode.episodeNumber ?? work.episode.index} 集`;
    schedule(key,work,label);queued.push(key);
  }
  return queued;
}

export async function readOfflineEpisodes(
  list:import("./protocol").Playlist,
  fetchPage?: (cursor:string)=>Promise<import("./protocol").Page<Episode>>,
) {
  const items=new Map(list.episodes.map(ep=>[ep.id,ep])), seen=new Set<string>();
  let cursor=list.next;
  while(cursor) {
    if(!fetchPage||seen.has(cursor)||seen.size>=100)throw new Error("分集列表未完整返回");
    seen.add(cursor);
    const page=await fetchPage(cursor);
    for(const ep of page.items) if(!items.has(ep.id))items.set(ep.id,ep);
    cursor=page.next;
  }
  return [...items.values()];
}
