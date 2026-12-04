import type { MediaItem, MediaType } from "./protocol";
import { importedHomeWeights } from "./migrationWeights";
import { normalizeHomeTags } from "./homeRecommendations";

type Scope = "source" | "type";
type Feedback = { pluginId:string; mediaId:string; scope:Scope; tags:string[] };
const KEY="hpp.home.negative-feedback.v1", EXPOSURE="hpp.home.source-trial.v1";
export const HOME_FEEDBACK_CHANGED="hpp-home-feedback-changed";
export const HOME_SOURCE_TRIAL=3;
const typeLabels:Partial<Record<MediaType,string>>={movie:"电影",series:"剧集",anime:"动漫",variety:"综艺",documentary:"纪录片",short:"短片",live:"直播"};
export function homeTypeTags(item?:Pick<MediaItem,"type"|"tags"> | null, fallback?:Pick<MediaItem,"type"|"tags"> | null) {
  const tags=normalizeHomeTags(item?.tags);
  if(tags.length) return tags;
  const fallbackTags=normalizeHomeTags(fallback?.tags);
  if(fallbackTags.length) return fallbackTags;
  const type=item?.type ?? fallback?.type;
  return type && typeLabels[type] ? ["@type/"+type] : [];
}
export const homeTagLabel=(tag:string)=>tag.startsWith("@type/") ? typeLabels[tag.slice(6) as MediaType] ?? tag : tag;

function readRows():Feedback[] {
  try {
    const rows=JSON.parse(localStorage.getItem(KEY) || "[]");
    return Array.isArray(rows) ? rows.filter((r):r is Feedback=>r && typeof r.pluginId==="string" &&
      typeof r.mediaId==="string" && (r.scope==="source" || r.scope==="type") && Array.isArray(r.tags)) : [];
  } catch {return [];}
}
export function homeWorkFeedback(pluginId:string,mediaId:string) {
  const own=readRows().filter(r=>r.pluginId===pluginId && r.mediaId===mediaId);
  return {source:own.some(r=>r.scope==="source"),type:own.some(r=>r.scope==="type")};
}
export function setHomeFeedback(pluginId:string,mediaId:string,scope:Scope,tags:readonly string[],selected:boolean) {
  const next=readRows().filter(r=>!(r.pluginId===pluginId && r.mediaId===mediaId && r.scope===scope));
  if(selected) {
    const labels=normalizeHomeTags(tags);
    if(scope==="type" && !labels.length) return false;
    next.push({pluginId,mediaId,scope,tags:scope==="type" ? labels : []});
  }
  try {localStorage.setItem(KEY,JSON.stringify(next.slice(-1500)));} catch {return false;}
  globalThis.window?.dispatchEvent(new Event(HOME_FEEDBACK_CHANGED));
  return true;
}
export function homeDislikes() {
  const {source,tags}=importedHomeWeights(1);
  for(const row of readRows()) {
    if(row.scope==="source") {source.set(row.pluginId,(source.get(row.pluginId) ?? 0)+1);continue;}
    const labels=normalizeHomeTags(row.tags);
    if(!labels.length) continue;
    const byTag=tags.get(row.pluginId) ?? new Map<string,number>();
    for(const tag of labels) byTag.set(tag,(byTag.get(tag) ?? 0)+1/Math.sqrt(labels.length));
    tags.set(row.pluginId,byTag);
  }
  return {source,tags};
}

function readExposures():[string,string[]][] {
  try {
    const entries=JSON.parse(localStorage.getItem(EXPOSURE) || "[]");
    return Array.isArray(entries) ? entries.filter((e):e is [string,string[]]=>Array.isArray(e) && typeof e[0]==="string" && Array.isArray(e[1])) : [];
  } catch {return [];}
}
export function recordHomeSourceExposure(pluginId:string,mediaId:string) {
  const entries=new Map(readExposures()), seen=entries.get(pluginId) ?? [];
  if(seen.includes(mediaId) || seen.length>=HOME_SOURCE_TRIAL) return;
  entries.delete(pluginId);
  entries.set(pluginId,[...seen,mediaId]);
  try {localStorage.setItem(EXPOSURE,JSON.stringify([...entries].slice(-200)));} catch { /* best effort */ }
}
export function homeSourceExposures() {
  return new Map(readExposures().map(([id,seen])=>[id,seen.length]));
}

// A quick skip is local, temporary, and counted once per work. It is not an explicit dislike.
const SKIP_TTL=2*86_400_000;
type QuickSkip=[pluginId:string,mediaId:string,at:number];
function quickSkipRows(green:boolean,now:number):QuickSkip[] {
  try {
    const value=JSON.parse(localStorage.getItem(green?"hpp.home.quick-skip.green":"hpp.home.quick-skip.v1") || "[]");
    return Array.isArray(value)?value.filter((r):r is QuickSkip=>Array.isArray(r)&&typeof r[0]==="string"&&typeof r[1]==="string"&&Number.isFinite(r[2])&&r[2]<=now&&now-r[2]<SKIP_TTL):[];
  } catch {return [];}
}
export function recordHomeQuickSkip(pluginId:string,mediaId:string,green:boolean,now=Date.now()) {
  const rows=quickSkipRows(green,now).filter(r=>r[0]!==pluginId||r[1]!==mediaId);
  rows.push([pluginId,mediaId,now]);
  try {localStorage.setItem(green?"hpp.home.quick-skip.green":"hpp.home.quick-skip.v1",JSON.stringify(rows.slice(-300)));} catch {return;}
  globalThis.window?.dispatchEvent(new Event(HOME_FEEDBACK_CHANGED));
}
export function homeQuickSkips(green:boolean,now=Date.now()) {
  const source=new Map<string,number>(),works=new Map<string,number>();
  for(const [pluginId,mediaId,at] of quickSkipRows(green,now)){
    const strength=1-(now-at)/SKIP_TTL;
    works.set(JSON.stringify([pluginId,mediaId]),.12*strength);
    source.set(pluginId,Math.min(.08,(source.get(pluginId)??0)+.015*strength));
  }
  return {source,works};
}
