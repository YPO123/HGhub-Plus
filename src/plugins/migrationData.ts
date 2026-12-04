import type { Tab,Theme } from "../store";
import type { LibraryEntry, LocalProgress, LikedEpisode, Preferences } from "./HostContext";
import type { MediaItem } from "./protocol";
import type { Subscription } from "./updateClient";
import { normalizeHomeTags } from "./homeRecommendations";

const string=(v:unknown,max=256)=>typeof v==="string"?v.slice(0,max):"";
const obj=(v:unknown):Record<string,unknown>=>v&&typeof v==="object"&&!Array.isArray(v)?v as Record<string,unknown>:{};
const rows=(v:unknown,max=Infinity)=>Array.isArray(v)?v.slice(0,max).map(obj):[];
const ids=(v:unknown)=>Array.isArray(v)?[...new Set(v.filter((x):x is string=>typeof x==="string"&&x.length<257))]:[];
const yesNo=["mature","homeAdultOnly","privacyTriplet","playbackFallback","autoNext","homeAutoPlay","autoCacheLiked","duoOuterBlur","duoOuterForceFill"] as const;
const lists=["homeIds","searchIds","order","hiddenHomeIds","hiddenSections"] as const;

export function portablePreferences(input:unknown) {
  const p=obj(input), result:Partial<Preferences>={};
  for(const k of yesNo)if(typeof p[k]==="boolean")result[k]=p[k];
  for(const k of lists)if(Array.isArray(p[k]))result[k]=ids(p[k]);
  for(const k of ["homeMode","searchMode"] as const)if(p[k]==="all"||p[k]==="single"||p[k]==="multiple")result[k]=p[k];
  if(p.sectionOrder && Object.prototype.hasOwnProperty.call(p,"sectionOrder"))result.sectionOrder=Object.fromEntries(Object.entries(obj(p.sectionOrder)).map(([k,v])=>[k.slice(0,256),ids(v)]));
  if(p.categorySorts && Object.prototype.hasOwnProperty.call(p,"categorySorts"))result.categorySorts=Object.fromEntries(Object.entries(obj(p.categorySorts)).filter((entry):entry is [string,string]=>entry[0].length<=256&&typeof entry[1]==="string"&&entry[1].length<=128));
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
    playbackRate:typeof m.playbackRate==="number"&&[.5,.75,1,1.25,1.5,2,2.5,3].includes(m.playbackRate)?m.playbackRate:undefined,
  };
}
export function portableLikes(input:unknown):LikedEpisode[] {
  return rows(input).flatMap(r=>{
    const pluginId=string(r.pluginId),mediaId=string(r.mediaId),episodeId=string(r.episodeId),title=string(r.title,240);
    return pluginId&&mediaId&&episodeId&&title?[{pluginId,mediaId,episodeId,title,playlistId:string(r.playlistId),
      episodeLabel:string(r.episodeLabel,120),tags:normalizeHomeTags(r.tags),likedAt:typeof r.likedAt==="number"&&Number.isFinite(r.likedAt)?r.likedAt:Date.now()}]:[];
  });
}
export type PortableLibraryEntry=Pick<LibraryEntry,"pluginId"|"item"|"tracking"|"favorite"|"lastProgress"|"latestLabel"> & {keep?:true};
export type MigrationProgress=LocalProgress & {watched?:boolean;played?:boolean};
const nonnegative=(v:unknown):v is number=>typeof v==="number"&&Number.isFinite(v)&&v>=0;
function portableProgress(row:unknown,pluginId:string,mediaId:string):MigrationProgress|undefined {
  const p=obj(row),episodeId=string(p.episodeId),playlistId=string(p.playlistId);
  return pluginId&&mediaId&&episodeId&&nonnegative(p.positionSec)&&Number.isSafeInteger(p.at)&&nonnegative(p.at)
    ? {pluginId,mediaId,episodeId,positionSec:p.positionSec,at:p.at,
      ...(playlistId?{playlistId}:{}),
      ...(nonnegative(p.durationSec)?{durationSec:p.durationSec}:{}),
      ...(nonnegative(p.episodeNumber)?{episodeNumber:p.episodeNumber}:{}),
      ...(typeof p.completed==="boolean"?{completed:p.completed}:{}),
      ...(typeof p.watched==="boolean"?{watched:p.watched}:{}),
      ...(p.played===true?{played:true}:{})}
    :undefined;
}
export function portableHistory(input:unknown) {
  return rows(input).flatMap(r=>{const value=portableProgress(r,string(r.pluginId),string(r.mediaId));return value?[value]:[];});
}
export type MigrationWeight=[pluginId:string,tag:string,watch:number,penalty:number];
function portableWeights(input:unknown):MigrationWeight[] {
  if(!Array.isArray(input))return [];
  return input.flatMap(r=>{
    if(!Array.isArray(r))return [];
    const [id,tag,watch,penalty]=r;
    return typeof id==="string"&&id.length>0&&id.length<=256&&typeof tag==="string"&&
      (tag===""||normalizeHomeTags([tag])[0]===tag)&&nonnegative(watch)&&nonnegative(penalty)
      ? [[id,tag,watch,penalty] as MigrationWeight]:[];
  });
}
export function portableLibrary(input:unknown):PortableLibraryEntry[] {
  return rows(input).flatMap(r=>{
    const pluginId=string(r.pluginId),item=obj(r.item);
    const id=string(item.id),title=string(item.title,240),tracking=r.tracking===true,favorite=r.favorite===true;
    const lastProgress=portableProgress(r.lastProgress,pluginId,id);
    if(!pluginId||!id||!title||!(tracking||favorite||lastProgress||r.keep===true))return [];
    const safe:MediaItem={id,title,tags:normalizeHomeTags(item.tags)};
    if(typeof item.episodeCount==="number"&&Number.isInteger(item.episodeCount)&&item.episodeCount>=0)safe.episodeCount=item.episodeCount;
    return [{pluginId,item:safe,tracking,favorite,...(r.keep===true?{keep:true as const}:{}),...(lastProgress?{lastProgress}:{}),...(typeof r.latestLabel==="string"?{latestLabel:string(r.latestLabel,200)}:{})}];
  });
}
export function portableSubscriptions(input:unknown):Pick<Subscription,"location"|"name"|"description">[] {
  return rows(input).flatMap(r=>{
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
  return rows(input).flatMap(r=>{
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
    subscriptions:portableSubscriptions(p.subscriptions), plugins:portablePlugins(p.plugins), accounts:portableAccounts(p.accounts),
    history:portableHistory(p.history), weights:portableWeights(p.weights), searchHistory:ids(p.searchHistory),
    updates:typeof obj(p.updates).checkOnStartup==="boolean"&&typeof obj(p.updates).autoInstall==="boolean"
      ? {checkOnStartup:obj(p.updates).checkOnStartup as boolean,autoInstall:obj(p.updates).autoInstall as boolean}:undefined};
}
