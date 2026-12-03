import type { Tab,Theme } from "../store";
import type { LibraryEntry, LocalProgress, LikedEpisode, Preferences } from "./HostContext";
import type { MediaItem } from "./protocol";
import type { Subscription } from "./updateClient";
import { normalizeHomeTags } from "./homeRecommendations";

const string=(v:unknown,max=256)=>typeof v==="string"?v.slice(0,max):"";
const obj=(v:unknown):Record<string,unknown>=>v&&typeof v==="object"&&!Array.isArray(v)?v as Record<string,unknown>:{};
const rows=(v:unknown,max:number)=>Array.isArray(v)?v.slice(0,max).map(obj):[];
const ids=(v:unknown)=>Array.isArray(v)?[...new Set(v.filter(x=>typeof x==="string"&&x.length<257))].slice(0,120):[];
const yesNo=["mature","homeAdultOnly","playbackFallback","autoNext","homeAutoPlay","autoCacheLiked","duoOuterBlur","duoOuterForceFill"] as const;
const lists=["homeIds","searchIds","order","hiddenHomeIds","hiddenSections"] as const;

export function portablePreferences(input:unknown) {
  const p=obj(input), result:Partial<Preferences>={};
  for(const k of yesNo)if(typeof p[k]==="boolean")result[k]=p[k];
  for(const k of lists)if(Array.isArray(p[k]))result[k]=ids(p[k]);
  for(const k of ["homeMode","searchMode"] as const)if(p[k]==="all"||p[k]==="single"||p[k]==="multiple")result[k]=p[k];
  if(p.sectionOrder && Object.prototype.hasOwnProperty.call(p,"sectionOrder"))result.sectionOrder=Object.fromEntries(Object.entries(obj(p.sectionOrder)).slice(0,120).map(([k,v])=>[k.slice(0,256),ids(v)]));
  if(p.categorySorts && Object.prototype.hasOwnProperty.call(p,"categorySorts"))result.categorySorts=Object.fromEntries(Object.entries(obj(p.categorySorts)).filter((entry):entry is [string,string]=>entry[0].length<=256&&typeof entry[1]==="string"&&entry[1].length<=128).slice(0,120));
  return result;
}
export function portableInterface(input:unknown):{theme?:Theme;startPage?:Tab;cardColumns?:number;muteOnStartup?:boolean;volume?:number;playbackRate?:number} {
  const m=obj(input);
  return {
    theme:m.theme==="dark"||m.theme==="light"?m.theme:undefined,
    startPage:m.startPage==="home"||m.startPage==="search"||m.startPage==="category"||m.startPage==="profile"?m.startPage:undefined,
    cardColumns:typeof m.cardColumns==="number"&&[0,4,5,6,7,8].includes(m.cardColumns)?m.cardColumns:undefined,
    muteOnStartup:typeof m.muteOnStartup==="boolean"?m.muteOnStartup:undefined,
    volume:typeof m.volume==="number"&&m.volume>=0&&m.volume<=1?m.volume:undefined,
    playbackRate:typeof m.playbackRate==="number"&&[.5,.75,1,1.25,1.5,2].includes(m.playbackRate)?m.playbackRate:undefined,
  };
}
export function portableLikes(input:unknown):LikedEpisode[] {
  return rows(input,1500).flatMap(r=>{
    const pluginId=string(r.pluginId),mediaId=string(r.mediaId),episodeId=string(r.episodeId),title=string(r.title,240);
    return pluginId&&mediaId&&episodeId&&title?[{pluginId,mediaId,episodeId,title,playlistId:string(r.playlistId),
      episodeLabel:string(r.episodeLabel,120),tags:normalizeHomeTags(r.tags),likedAt:typeof r.likedAt==="number"&&Number.isFinite(r.likedAt)?r.likedAt:Date.now()}]:[];
  });
}
type PortableLibraryEntry=Pick<LibraryEntry,"pluginId"|"item"|"tracking"|"favorite"|"lastProgress">;
export function portableLibrary(input:unknown):PortableLibraryEntry[] {
  return rows(input,1500).flatMap(r=>{
    const pluginId=string(r.pluginId),item=obj(r.item);
    const id=string(item.id),title=string(item.title,240),tracking=r.tracking===true,favorite=r.favorite===true;
    const progress=obj(r.lastProgress), episodeId=string(progress.episodeId), playlistId=string(progress.playlistId);
    const nonnegative=(v:unknown):v is number=>typeof v==="number"&&Number.isFinite(v)&&v>=0;
    const lastProgress:LocalProgress|undefined=episodeId&&nonnegative(progress.positionSec)&&nonnegative(progress.at)
      ? {pluginId,mediaId:id,episodeId,positionSec:progress.positionSec,at:progress.at,
        ...(playlistId?{playlistId}:{}),
        ...(nonnegative(progress.durationSec)?{durationSec:progress.durationSec}:{}),
        ...(nonnegative(progress.episodeNumber)?{episodeNumber:progress.episodeNumber}:{}),
        ...(typeof progress.completed==="boolean"?{completed:progress.completed}:{})}
      :undefined;
    if(!pluginId||!id||!title||!(tracking||favorite||lastProgress))return [];
    const safe:MediaItem={id,title,tags:normalizeHomeTags(item.tags)};
    if(typeof item.episodeCount==="number"&&Number.isInteger(item.episodeCount)&&item.episodeCount>=0)safe.episodeCount=item.episodeCount;
    return [{pluginId,item:safe,tracking,favorite,...(lastProgress?{lastProgress}:{})}];
  });
}
export function portableSubscriptions(input:unknown):Pick<Subscription,"location"|"name"|"description">[] {
  return rows(input,80).flatMap(r=>{
    try{
      const url=new URL(string(r.location,1024));
      if(url.protocol!=="https:"||url.username||url.password||url.search||url.hash)return [];
      return [{location:url.href,name:string(r.name,100),description:string(r.description,240)}];
    }catch{return [];}
  });
}
export function portableDislikes(input:unknown):{pluginId:string;mediaId:string;scope:"source"|"type";tags:string[]}[] {
  return rows(input,1500).flatMap(r=>{
    const pluginId=string(r.pluginId),mediaId=string(r.mediaId),scope=r.scope,tags=normalizeHomeTags(r.tags);
    return pluginId&&mediaId&&(scope==="source"||(scope==="type"&&tags.length))?[{pluginId,mediaId,scope,tags}]:[];
  });
}
export function readDislikes() {
  try{return portableDislikes(JSON.parse(localStorage.getItem("hpp.home.negative-feedback.v1")??"[]"));}catch{return [];}
}
type AccountFields={pluginId:string;hash:string;fields:Record<string,string>};
export function portableAccounts(v:unknown):AccountFields[] {
  const allowed=new Set(["username","account","email","login","user","userid","user_id","phone","password","pass","passwd","pwd"]);
  return rows(v,160).flatMap(row=>{
    const pluginId=string(row.pluginId),hash=string(row.hash,64);
    const fields=Object.fromEntries(Object.entries(obj(row.fields)).filter(([k,x])=>allowed.has(k.toLowerCase())&&typeof x==="string"&&x.length<=512)) as Record<string,string>;
    return pluginId&&/^[a-f0-9]{64}$/.test(hash)&&Object.keys(fields).length?[{pluginId,hash,fields}]:[];
  });
}
export type PortablePlugin = {id:string;name:string;hash:string;enabled:boolean;url?:string};
export function portablePlugins(input:unknown):PortablePlugin[]{
  return rows(input,160).flatMap(r=>{
    const id=string(r.id),name=string(r.name,180),hash=string(r.hash,64);
    if(!id||!/^[a-f0-9]{64}$/.test(hash)||typeof r.enabled!=="boolean")return [];
    return [{id,name:name||id,hash,enabled:r.enabled,url:portableSubscriptions([{location:r.url}])[0]?.location}];
  });
}
export function migrationData(input:unknown) {
  const p=obj(input);
  if(p.version!==1)throw new Error("此迁移版本不受支持");
  return {version:1, preferences:portablePreferences(p.preferences), appearance:portableInterface(p.appearance),
    likes:portableLikes(p.likes), dislikes:portableDislikes(p.dislikes),library:portableLibrary(p.library),
    subscriptions:portableSubscriptions(p.subscriptions), plugins:portablePlugins(p.plugins), accounts:portableAccounts(p.accounts)};
}
