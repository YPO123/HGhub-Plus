import type { Category, Episode, MediaItem, Section } from "./protocol";
import type { PlaybackSelection } from "./playbackSelection";

export interface HomeResume {
  pluginId: string; item: MediaItem; episodeId: string; playlistId?: string; positionSec: number; openFull?:boolean; openDetails?:boolean; ended?:boolean; cachedId?:string; playback?:{ episode:Episode; selection:PlaybackSelection; paused?:boolean; revision:string };
}
/** A finished visit is shown paused on its final frame, not autoplayed into the next work again. */
export function homeVisitPosition(position:number,duration:number|undefined,ended:boolean) {
  const seconds=Number.isFinite(position)?Math.max(0,position):0;
  return ended&&duration&&Number.isFinite(duration)&&duration>0?Math.max(0,duration-.2):seconds;
}
/** The continuous-player trail stays on its in-memory routes. No URLs, tokens or global history writes. */
export function samePlaybackVisit(a:HomeResume,b:HomeResume) {
  return a.pluginId===b.pluginId&&a.item.id===b.item.id&&a.episodeId===b.episodeId&&(a.playlistId??"")===(b.playlistId??"");
}
export function appendPlaybackVisit(trail:readonly HomeResume[],visit:HomeResume|undefined):readonly HomeResume[] {
  if(!visit)return trail;
  const last=trail.at(-1);
  return [...(last&&samePlaybackVisit(last,visit)?trail.slice(0,-1):trail),visit].slice(-80);
}
/** Back and forward move a cursor over exact visits, never over guessed season titles. */
export function movePlaybackTrail(
  back:readonly HomeResume[],forward:readonly HomeResume[],current:HomeResume,direction:-1|1,available:(visit:HomeResume)=>boolean,
) {
  const side=direction<0?back:forward;
  const index=direction<0?side.reduce((last,visit,i)=>available(visit)?i:last,-1):side.findIndex(available);
  if(index<0)return;
  const visit=side[index];
  return direction<0
    ? {visit,back:back.slice(0,index),forward:[current,...forward].slice(0,80)}
    : {visit,back:appendPlaybackVisit(back,current),forward:forward.slice(index+1)};
}
export function splicePlaybackTrail<T>(queue:readonly T[],index:number,target:number,visited:readonly T[],same:(entry:T,visit:T)=>boolean) {
  if(!visited.length)return {queue:[...queue],index:target};
  const before=queue.slice(0,target);
  // The still-mounted Home card may already stand for the same exact visit.
  // Replace that placeholder only; don't erase older visits to the same series.
  if(index<target&&before[index]&&visited.some(visit=>same(before[index],visit)))before.splice(index,1);
  return {queue:[...before,...visited,...queue.slice(target)],index:before.length+visited.length};
}
const LAST = "hpp.home.last-viewed.v1";
const DONE = "hpp.home.completed.v1";
export const homeMediaKey = (pluginId: string, mediaId: string) => JSON.stringify([pluginId, mediaId]);

// HPP articles are a separate capability, but mixed feed/section results may expose
// article cards as MediaItems. Use explicit grouping/tag metadata, not video titles.
const articleLabels = new Set(["图文", "圖文", "图文爆料", "圖文爆料", "吃瓜图文", "吃瓜圖文", "爆料", "articles", "article"]);
const isArticleLabel = (value?: string) => articleLabels.has(value?.normalize("NFKC").replace(/[\s·/／&、|｜_-]+/g,"").toLowerCase() ?? "");
export const isHomeArticle = (item: MediaItem) => isArticleLabel(item.badge) || item.tags?.some(isArticleLabel) === true;
export const homeSectionItems = (sections: readonly Section[]) =>
  sections.filter(section=>!isArticleLabel(section.title) && !isArticleLabel(section.id))
    .flatMap(section=>section.items.filter(item=>!isHomeArticle(item)));
export function homeChartItems(sections: readonly Section[]) {
  const result=new Map<string,{item:MediaItem;rank:number}>();
  for(const section of sections){
    const title=section.title?.normalize("NFKC").replace(/\s/g,"") ?? "";
    const chart=/^(?:rank|ranking|chart)(?::(?:hot|popular|plays|top))?$/i.test(section.id) ||
      /(?:热播榜|熱播榜|热播排行|熱播排行|播放排行|热门榜|熱門榜|热门排行|熱門排行|人气榜|人氣榜|排行榜)|^(?:top\d+|trending|mostplayed)$/i.test(title);
    if(!chart || isArticleLabel(section.title) || isArticleLabel(section.id))continue;
    section.items.slice(0,10).forEach((item,i)=>{
      if(!isHomeArticle(item) && (result.get(item.id)?.rank??Infinity)>i+1)result.set(item.id,{item,rank:i+1});
    });
  }
  return [...result.values()].sort((a,b)=>a.rank-b.rank);
}

export function homeVideoCategories(categories: readonly Category[]): string[] {
  return categories.flatMap(category => {
    if(isArticleLabel(category.label) || isArticleLabel(category.id)) return [];
    return category.children?.length ? homeVideoCategories(category.children) : [category.id];
  });
}

export function hasHomeResumeRecord() {
  try { return localStorage.getItem(LAST) !== null; } catch { return false; }
}
export function readHomeResume(): HomeResume | null {
  try {
    const v = JSON.parse(localStorage.getItem(LAST) || "null");
    return v && typeof v.pluginId === "string" && typeof v.item?.id === "string" &&
      typeof v.item?.title === "string" && typeof v.episodeId === "string" &&
      Number.isFinite(v.positionSec) && v.positionSec >= 0 ? v : null;
  } catch { return null; }
}
export function rememberHomeResume(visit: HomeResume) {
  const {cachedId: _cachedId,playback: _playback,...resume}=visit;
  try { localStorage.setItem(LAST, JSON.stringify(resume)); } catch { /* best effort */ }
}
export function clearHomeResume(pluginId: string, mediaId: string, episodeId: string) {
  const last = readHomeResume();
  if (last?.pluginId === pluginId && last.item.id === mediaId && last.episodeId === episodeId) {
    try { localStorage.setItem(LAST, "null"); } catch { /* best effort */ }
  }
}

type Completion = { episodeCount?: number; at: number; episodes?: string[]; finished?: boolean };
function completions(): Record<string, Completion> {
  try { return JSON.parse(localStorage.getItem(DONE) || "{}") || {}; } catch { return {}; }
}
export function finishHomeTitle(pluginId: string, item: MediaItem, episodeCount?: number) {
  const all = completions();
  const key = homeMediaKey(pluginId, item.id);
  all[key] = { ...all[key], finished:true, episodeCount, at: Date.now() };
  writeCompletions(all);
}
export function finishHomeEpisode(pluginId: string, mediaId: string, episodeId: string) {
  const all = completions(), key = homeMediaKey(pluginId,mediaId);
  all[key] = { ...all[key], episodes:[...new Set([...(all[key]?.episodes ?? []),episodeId])].slice(-500), at: Date.now() };
  writeCompletions(all);
}
function writeCompletions(all: Record<string, Completion>) {
  try { localStorage.setItem(DONE, JSON.stringify(Object.fromEntries(Object.entries(all).sort((a,b)=>b[1].at-a[1].at).slice(0, 4000)))); } catch { /* best effort */ }
}
export function homeFinishedWorks() {
  const all = completions();
  return (pluginId: string, item: MediaItem) => {
    const done = all[homeMediaKey(pluginId, item.id)];
    const count = Math.max(item.episodeCount ?? 0, item.totalEpisodes ?? 0);
    return !!done?.finished && (done.episodeCount === undefined || count <= done.episodeCount);
  };
}
export function homeExclusions() {
  const all = completions();
  return (pluginId: string, item: MediaItem, episodeId = item.entryEpisodeId) => {
    if (isHomeArticle(item)) return true;
    const done = all[homeMediaKey(pluginId, item.id)];
    const count = item.episodeCount ?? item.totalEpisodes;
    return !!done && (!!(episodeId && done.episodes?.includes(episodeId)) ||
      (!!done.finished && !(count !== undefined && done.episodeCount !== undefined && count > done.episodeCount)));
  };
}
export function clearHomeHistory(items?: {pluginId:string;mediaId:string}[]) {
  const last = readHomeResume();
  try {
    if (!items) { localStorage.removeItem(DONE); localStorage.setItem(LAST, "null"); return; }
    const all = completions();
    for (const {pluginId,mediaId} of items) {
      delete all[homeMediaKey(pluginId,mediaId)];
      if (last?.pluginId === pluginId && last.item.id === mediaId) clearHomeResume(pluginId,mediaId,last.episodeId);
    }
    writeCompletions(all);
  } catch { /* best effort */ }
}

/** Never guess a successor from labels or a preview clip ID not present in the playlist. */
export async function findHomeContinuation(
  detail: import("./protocol").MediaDetail,
  episodeId: string,
  playlistId: string | undefined,
  fetchPage: (id: string, cursor: string) => Promise<import("./protocol").Page<import("./protocol").Episode>>,
  canContinue: () => boolean,
) {
  const playlists = [...detail.playlists].sort((a,b)=>Number(b.id===playlistId)-Number(a.id===playlistId));
  for (const original of playlists) {
    let list = original;
    if (playlistId && list.id !== playlistId) continue;
    const cursors = new Set<string>();
    for (;;) {
      if (!canContinue()) return;
      const at = list.episodes.findIndex(ep=>ep.id===episodeId);
      const next = at >= 0 ? list.episodes[at+1] : undefined;
      if (next || (at >= 0 && !list.next)) return { list, next };
      if (!list.next || cursors.has(list.next)) break;
      cursors.add(list.next);
      const page = await fetchPage(list.id,list.next);
      const known = new Set(list.episodes.map(ep=>ep.id));
      list = { ...list, next:page.next, episodes:[...list.episodes,...page.items.filter(ep=>{if(known.has(ep.id))return false;known.add(ep.id);return true;})] };
    }
  }
}


export function playbackEndAction(autoNext:boolean, next?: {locked?:boolean}) {
  return !autoNext ? "stop" : next && !next.locked ? "episode" : "recommendation";
}

/** First eligible work ahead in the feed, never wrapping to watched entries. */
export function nextHomeRecommendation<T>(queue: readonly T[], index:number, blocked:(entry:T)=>boolean, includeCurrent=false) {
  return queue.findIndex((entry,i)=>i >= index + (includeCurrent ? 0 : 1) && !blocked(entry));
}

/** Keep the already advertised next card ahead of newly fetched/reweighted results. */
export function pinHomeNeighbor<T>(pending: readonly T[], added: readonly T[], available: (entry:T)=>boolean) {
  const index=pending.findIndex(available);
  return index<0 ? {fixed:[], pool:[...pending,...added]} :
    {fixed:[pending[index]],pool:[...pending.slice(0,index),...pending.slice(index+1),...added]};
}
export function resolveHomeSwipe<T>(queue:readonly T[], key:string, keyOf:(item:T)=>string, available:(item:T)=>boolean) {
  return queue.findIndex(item=>keyOf(item)===key&&available(item));
}
