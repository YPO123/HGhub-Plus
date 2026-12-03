type Source = {meta:{id:string;mature?:boolean}};
type Mode = {homeAdultOnly:boolean;homeMode:"all"|"single"|"multiple";homeIds:readonly string[]};

/** Search and browse use their own source choices, not this home-only selector. */
export function selectHomeSources<T extends Source>(available:readonly T[], prefs:Mode) {
  if(prefs.homeAdultOnly) return available.filter(p=>p.meta.mature===true);
  if(prefs.homeMode==="all") return [...available];
  return prefs.homeIds.flatMap(id=>available.find(p=>p.meta.id===id) ?? []).slice(0,prefs.homeMode==="single"?1:undefined);
}
