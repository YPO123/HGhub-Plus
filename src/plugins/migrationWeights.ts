import type { MigrationWeight } from "./migrationData";

const KEY="hpp.home.migrated-weights.v1";
interface ImportedWeights {sources:Record<string,[number,number,number]>; tags:[string,string,number,number,number][]}
function read():ImportedWeights {
  try {
    const rows=JSON.parse(localStorage.getItem(KEY)||"null");
    return rows?.sources&&Array.isArray(rows.tags)?rows:{sources:{},tags:[]};
  } catch {return {sources:{},tags:[]};}
}
const decay=(value:number,at:number,now:number)=>now-at<14*86_400_000 ? value*Math.pow(.5,Math.max(0,now-at)/(7*86_400_000)) : 0;
export function importedHomeWeights(index:0|1,now=Date.now()) {
  const rows=read(),source=new Map<string,number>(),tags=new Map<string,Map<string,number>>();
  const add=(map:Map<string,number>,key:string,watch:number,penalty:number,at:number)=>{
    const value=index===0?decay(watch,at,now):penalty;
    if(value>0)map.set(key,value);
  };
  for(const [id,row] of Object.entries(rows.sources))add(source,id,...row);
  for(const [id,tag,watch,penalty,at] of rows.tags){
    const group=tags.get(id)??new Map<string,number>();
    add(group,tag,watch,penalty,at);
    if(group.size)tags.set(id,group);
  }
  return {source,tags};
}
export function mergeImportedHomeWeights(rows:readonly MigrationWeight[],now=Date.now()) {
  const saved=read(),sources=new Map(Object.entries(saved.sources)),tags=new Map(saved.tags.map(r=>[JSON.stringify(r.slice(0,2)),r]));
  for(const [id,tag,watch,penalty] of rows){
    // Re-importing the same backup isn't an additional view or dislike.
    if(tag)tags.set(JSON.stringify([id,tag]),[id,tag,watch,penalty,now]);
    else sources.set(id,[watch,penalty,now]);
  }
  localStorage.setItem(KEY,JSON.stringify({sources:Object.fromEntries(sources),tags:[...tags.values()]}));
  for(const type of ["hpp-home-watch-changed","hpp-home-feedback-changed"])window.dispatchEvent(new Event(type));
}
export function snapshotMigrationWeights(
  watch:{source:ReadonlyMap<string,number>;tags:ReadonlyMap<string,ReadonlyMap<string,number>>},
  dislikes:{source:ReadonlyMap<string,number>;tags:ReadonlyMap<string,ReadonlyMap<string,number>>}
):MigrationWeight[] {
  const rows:MigrationWeight[]=[];
  for(const id of new Set([...watch.source.keys(),...dislikes.source.keys(),...watch.tags.keys(),...dislikes.tags.keys()])){
    const seconds=watch.source.get(id)??0,penalty=dislikes.source.get(id)??0;
    if(seconds||penalty)rows.push([id,"",seconds,penalty]);
    const a=watch.tags.get(id),b=dislikes.tags.get(id);
    for(const tag of new Set([...(a?.keys()??[]),...(b?.keys()??[])]))rows.push([id,tag,a?.get(tag)??0,b?.get(tag)??0]);
  }
  return rows.sort((a,b)=>b[2]+b[3]-a[2]-a[3]);
}
