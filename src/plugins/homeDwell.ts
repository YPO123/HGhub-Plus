import { importedHomeWeights } from "./migrationWeights";
import { normalizeHomeTags } from "./homeRecommendations";

// The recommendation aggregates are local and are not reported to any plugin.
const KEY = 'hpp.home.foreground-watch.v1';
const EVENT = 'hpp-home-watch-changed';
const DAY = 86_400_000, KEEP_DAYS = 14;
const MIN_WATCH = 4, SAVE_EVERY = 5, MAX_EPISODE_PER_DAY = 600;
type Row = {pluginId:string; mediaId:string; episodeId:string; day:number; seconds:number; tags?:string[]};
type Frame = {now:number; position:number; rate:number};

export const HOME_DWELL_CHANGED = EVENT;

export function watchDwell(add: (seconds:number)=>void) {
  let previous:Frame|undefined, pending=0, qualified=false;
  const sync = () => { if (qualified && pending>0) add(pending);pending=0; };
  return {
    sample(frame:Frame) {
      const before=previous;previous=frame;
      if(!before) return;
      const wall=(frame.now-before.now)/1000, moved=frame.position-before.position;
      if(wall<=0 || wall>2 || moved<0 || moved>wall*Math.max(before.rate,frame.rate)+.3) return;
      if(moved===0) return;
      pending+=Math.min(wall,moved/Math.max(.25,frame.rate));
      if(pending>=MIN_WATCH) qualified=true;
      if(qualified && pending>=SAVE_EVERY) sync();
    },
    interrupt() { previous=undefined; },
    checkpoint() { previous=undefined;if(qualified)sync(); },
    finish() { previous=undefined;sync();qualified=false; },
  };
}

const dayAt=(now:number)=>Math.floor(now/DAY);
function rowsToday(now:number):Row[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '[]');
    const day = dayAt(now);
    return Array.isArray(raw) ? raw.filter((r):r is Row=>!!r &&
      typeof r.pluginId==='string' && typeof r.mediaId==='string' && typeof r.episodeId==='string' &&
      Number.isInteger(r.day) && r.day<=day && day-r.day<KEEP_DAYS && Number.isFinite(r.seconds) && r.seconds>0) : [];
  } catch {return [];}
}
function save(rows:Row[]) {
  try { localStorage.setItem(KEY,JSON.stringify(rows.slice(-1200))); } catch {return;}
  globalThis.window?.dispatchEvent(new Event(EVENT));
}
export function recordHomeDwell(pluginId:string,mediaId:string,episodeId:string,seconds:number,now=Date.now(),tags?:readonly string[]) {
  if(!Number.isFinite(seconds) || seconds<=0 || !episodeId) return;
  const rows=rowsToday(now), day=dayAt(now);
  const at=rows.findIndex(r=>r.day===day && r.pluginId===pluginId && r.mediaId===mediaId && r.episodeId===episodeId);
  if(at>=0 && rows[at].seconds>=MAX_EPISODE_PER_DAY) return;
  const previous=at>=0 ? rows.splice(at,1)[0] : undefined;
  const normalized=normalizeHomeTags(tags);
  rows.push({pluginId,mediaId,episodeId,day,seconds:Math.min(MAX_EPISODE_PER_DAY,(previous?.seconds ?? 0)+seconds),tags:normalized.length ? normalized : previous?.tags});
  save(rows);
}
export function homeDwellSignals(now=Date.now()) {
  const {source,tags}=importedHomeWeights(0,now), day=dayAt(now);
  for(const r of rowsToday(now)) {
    const effective=Math.min(MAX_EPISODE_PER_DAY,r.seconds)*Math.pow(.5,(day-r.day)/7);
    source.set(r.pluginId,(source.get(r.pluginId) ?? 0)+effective);
    const labels=normalizeHomeTags(r.tags);
    if(!labels.length) continue;
    const byTag=tags.get(r.pluginId) ?? new Map<string,number>();
    for(const tag of labels) byTag.set(tag,(byTag.get(tag) ?? 0)+effective/labels.length);
    tags.set(r.pluginId,byTag);
  }
  return {source,tags};
}
export function clearHomeDwell(items?:{pluginId:string;mediaId:string}[]) {
  if(!items) {save([]);return;}
  const deleted = new Set(items.map(i=>JSON.stringify([i.pluginId,i.mediaId])));
  save(rowsToday(Date.now()).filter(r=>!deleted.has(JSON.stringify([r.pluginId,r.mediaId]))));
}
