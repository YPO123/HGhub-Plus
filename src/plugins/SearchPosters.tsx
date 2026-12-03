import { IHeartF, IPlayF } from "../icons";
import CollectionPoster from "./CollectionPoster";
import { formatPlayCount } from "../format";
import type { SearchHit } from "./searchModel";

const count = (n: number) => n >= 10000 ? `${(n / 10000).toFixed(1).replace(/\.0$/, "")}万` : String(n);
type Poster = { hit: SearchHit; group: SearchHit[]; index: number };

function SourcePosters({ pluginId, posters, name, open }: { pluginId: string; posters: Poster[]; name: string; open: (group: SearchHit[]) => void }) {
  return <>{posters.map(({ hit: { item: v }, group, index }) => {
    const badge = v.badge || (v.status === "finished" ? "已完结" : v.episodeCount ? `更新至${v.episodeCount}集` : "");
    const plays = formatPlayCount(v.stats?.plays ?? v.stats?.hot);
    const sources = new Set(group.map(h => h.pluginId)).size;
    return <button key={v.id} onClick={() => open(group)} style={{ order: index }}
      className="legacy-search-poster relative w-full overflow-hidden text-left bg-s1 elev-1 pressable block rounded-(--r-sm)">
      <div className="relative aspect-[3/4] overflow-hidden bg-s2 rounded-(--r-sm)">
      <CollectionPoster pluginId={pluginId} mediaId={v.id} title={v.title} asset={v.cover} episodeId={v.entryEpisodeId} mediaType={v.type}/>

      {badge && <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-md text-[9px] font-bold brand-grad elev-1">{badge}</span>}
      {plays !== undefined && <span className="absolute top-1.5 right-1.5 flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-black/45 backdrop-blur-sm text-[9px] font-semibold text-white/90"><IPlayF size={9}/>{plays}</span>}
      </div>
      <div className="px-1 pb-2 pt-1.5">
        <div className="text-[13px] font-semibold text-on leading-snug clamp-2">{v.title}</div>
        {(v.year || v.tags?.length) && <p className="search-result-meta">{[v.year, ...(v.tags || []).slice(0, 3)].filter(Boolean).join(" · ")}</p>}
        <div className="flex items-center justify-between gap-1 mt-1">
          <span className="text-[11px] text-mut truncate">{v.author?.name || name}{sources > 1 ? ` · ${sources} 个来源` : ""}</span>
          {v.stats?.likes !== undefined && <span className="flex shrink-0 items-center gap-0.5 text-[11px] text-mut"><IHeartF size={10}/>{count(v.stats.likes)}</span>}
        </div>
        <div className="search-result-badges"><span>{name}{sources>1?` · ${sources} 个来源`:""}</span>{badge&&<span>{badge}</span>}</div>
      </div>
    </button>;
  })}</>;
}

export default function SearchPosters({ groups, names, open, viewMode = "grid" }: { viewMode?: "grid" | "detail"; groups: SearchHit[][]; names: Record<string, string>; open: (group: SearchHit[]) => void }) {
  const batches = new Map<string, Poster[]>();
  groups.forEach((group, index) => {
    const hit = group.find(h => h.item.cover) || group[0];
    batches.set(hit.pluginId, [...batches.get(hit.pluginId) || [], { hit, group, index }]);
  });
  return <div className={`legacy-search-grid refined-results-${viewMode}`}>{[...batches].map(([pluginId, posters]) => <SourcePosters key={pluginId} pluginId={pluginId} posters={posters} name={names[pluginId]} open={open}/>)}</div>;
}
