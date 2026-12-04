// Blend local explicit likes with a smaller recent viewing signal.
type Like = { pluginId: string; mediaId: string; episodeId: string; tags?: readonly string[] };
export const HOME_EXPLORE_RATE = .20;

export function normalizeHomeTags(input:unknown) {
  return Array.isArray(input) ? [...new Set(input.filter((t):t is string=>typeof t==='string')
    .map(t=>t.normalize('NFKC').toLowerCase().replace(/^\s*#\s*/, '').trim().replace(/\s+/g,' '))
    .filter(t=>t.length>0 && t.length<=40))].slice(0,12) : [];
}

export function homeLikesByTag(likes:readonly Like[], knownTags?:ReadonlyMap<string,readonly string[]>) {
  const result=new Map<string,Map<string,number>>(), seen=new Set<string>();
  for(const like of likes) {
    const key=JSON.stringify([like.pluginId,like.mediaId,like.episodeId]);
    if(seen.has(key)) continue;
    seen.add(key);
    const tags=normalizeHomeTags(like.tags?.length ? like.tags : knownTags?.get(JSON.stringify([like.pluginId,like.mediaId])));
    if(!tags.length) continue;
    const byTag=result.get(like.pluginId) ?? new Map<string,number>();
    for(const tag of tags) byTag.set(tag,(byTag.get(tag) ?? 0)+1/Math.sqrt(tags.length));
    result.set(like.pluginId,byTag);
  }
  return result;
}

type TagSignal<T> = {of:(item:T)=>unknown; likes:ReadonlyMap<string,ReadonlyMap<string,number>>; dwell:ReadonlyMap<string,ReadonlyMap<string,number>>};
export type HomePopularity = {plays?:number; hot?:number; chartRank?:number};
type RankingFeedback<T> = {
  popularityOf?:(item:T)=>HomePopularity;
  quickSkipSource?:ReadonlyMap<string,number>; quickSkipWorkOf?:(item:T)=>number;
  source?:ReadonlyMap<string,number>; tags?:ReadonlyMap<string,ReadonlyMap<string,number>>;
  trial?:ReadonlyMap<string,number>; trialTarget?:number; offset?:number;
};
function sampleWeights(weights:readonly number[],random:()=>number) {
  let draw=random()*weights.reduce((sum,n)=>sum+n,0);
  const index=weights.findIndex(n=>(draw-=n)<0);
  return index<0 ? weights.length-1 : index;
}

export function homeLikesBySource(likes: readonly Like[]) {
  const counts = new Map<string, number>(), seen = new Set<string>();
  for (const like of likes) {
    const key = JSON.stringify([like.pluginId,like.mediaId,like.episodeId]);
    if (!seen.has(key)) {
      seen.add(key);
      counts.set(like.pluginId,(counts.get(like.pluginId) ?? 0)+1);
    }
  }
  return counts;
}

export function rankHomeRecommendations<T>(
  items: readonly T[], sourceOf: (item:T)=>string, likes: ReadonlyMap<string,number>,
  recent: readonly string[] = [], random = Math.random, dwell: ReadonlyMap<string,number> = new Map(), tags?:TagSignal<T>, feedback:RankingFeedback<T>={},
): T[] {
  const pools = new Map<string,{item:T; tagBoost:number; tagPenalty:number; pop:HomePopularity; popularityBoost:number; quickSkip:number}[]>();
  for (const item of items) {
    const key = sourceOf(item);
    const labels=tags ? normalizeHomeTags(tags.of(item)) : [];
    const tagBoost=tags ? Math.max(0,...labels.map(tag=>
      Math.min(2.5,Math.log2(1+(tags.likes.get(key)?.get(tag) ?? 0))) +
      Math.min(.65,Math.log2(1+(tags.dwell.get(key)?.get(tag) ?? 0)/90)/4))) : 0;
    const tagPenalty=Math.max(0,...labels.map(tag=>feedback.tags?.get(key)?.get(tag) ?? 0));
    const entry={item,tagBoost,tagPenalty,pop:feedback.popularityOf?.(item)??{},popularityBoost:0,quickSkip:feedback.quickSkipWorkOf?.(item)??0}, pool=pools.get(key);
    if (pool) pool.push(entry); else pools.set(key,[entry]);
  }
  // Each source and each counter have their own scale. Unknown fields are neutral.
  const observed=(n?:number):n is number=>typeof n==="number"&&Number.isFinite(n)&&n>=0;
  if(feedback.popularityOf)for(const pool of pools.values()){
    const sorted=(metric:"plays"|"hot")=>pool.map(({pop})=>pop[metric]).filter(observed).sort((a,b)=>a-b);
    const plays=sorted("plays"),hot=sorted("hot");
    const percentile=(value:number|undefined,values:number[])=>{
      if(!observed(value)||value===0||values.length<2)return 0;
      let low=0,high=values.length;
      while(low<high){const middle=(low+high)>>>1;if(values[middle]<value)low=middle+1;else high=middle;}
      return low/(values.length-1);
    };
    for(const entry of pool){
      const {plays:views,hot:heat,chartRank}=entry.pop;
      const chart=observed(chartRank)&&chartRank>=1?.65/(1+.22*(chartRank-1)):0;
      const count=.45*Math.max(percentile(views,plays),percentile(heat,hot));
      entry.popularityBoost=Math.max(chart,count);
    }
  }
  // The full viewing-time boost stays below a single like on an otherwise unranked source.
  const preference=(id:string)=>Math.min(4,Math.log2(1+(likes.get(id) ?? 0)))+
    Math.min(.85,Math.log2(1+(dwell.get(id) ?? 0)/120)/4);
  const ranked:T[] = [];
  const trial=new Map(feedback.trial);
  let last = recent.at(-1);
  let streak = last !== undefined && recent.at(-2) === last ? 2 : last !== undefined ? 1 : 0;
  while (pools.size) {
    const allowed = [...pools.keys()].filter(id=>pools.size===1 || streak<2 || id!==last);
    // Stage one: only plugin signals. Item tags never affect which plugin wins.
    const weights = allowed.map(id=>(1+preference(id))*Math.max(.10,Math.pow(.48,feedback.source?.get(id) ?? 0))*(1-(feedback.quickSkipSource?.get(id)??0)));
    const trialTarget=feedback.trialTarget ?? 0;
    const cold=allowed.filter(id=>(trial.get(id) ?? 0)<trialTarget && !(feedback.source?.get(id) ?? 0));
    const scheduled=cold.length>0 && ((feedback.offset ?? 0)+ranked.length)%3===0;
    const early=scheduled ? cold.filter(id=>(trial.get(id) ?? 0)===Math.min(...cold.map(x=>trial.get(x) ?? 0))) : [];
    const chosen = scheduled ? early[Math.floor(random()*early.length)] :
      allowed[random()<HOME_EXPLORE_RATE ? Math.floor(random()*allowed.length) : sampleWeights(weights,random)];
    trial.set(chosen,(trial.get(chosen) ?? 0)+1);
    // Stage two: personalized tags and light popularity bias within the chosen plugin.
    const pool = pools.get(chosen)!;
    const index = !pool.some(entry=>entry.tagBoost || entry.tagPenalty || entry.popularityBoost || entry.quickSkip) || random()<HOME_EXPLORE_RATE ?
      Math.floor(random()*pool.length) : sampleWeights(pool.map(entry=>(1+entry.tagBoost)*(1+entry.popularityBoost)*Math.max(.12,Math.pow(.46,entry.tagPenalty))*(1-entry.quickSkip)),random);
    ranked.push(pool[index].item);
    pool[index]=pool[pool.length-1];
    pool.pop();
    if (!pool.length) pools.delete(chosen);
    streak = chosen===last ? streak+1 : 1;
    last = chosen;
  }
  return ranked;
}
