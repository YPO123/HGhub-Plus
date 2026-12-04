import { useEffect, useMemo, useRef, useState } from "react";
import type { InstalledPlugin } from "./client";
import type { Category, MediaDetail, MediaItem, Page, Section } from "./protocol";
import { MediaRow } from "./MediaCards";
import { recommendWorks, relatedRailLayout, removeRelatedTitleBadge } from "./relatedWorkRanking";
import { homeFinishedWorks, homeSectionItems, homeVideoCategories } from "./homeWatchState";
import { titledSeason } from "./seasonContinuation";
import { usePluginRequests } from "./usePluginRequests";

const EMPTY: readonly MediaItem[] = [];

export default function RelatedWorks({ plugin, detail, fromLibrary, open }: {
  plugin: InstalledPlugin; detail: MediaDetail; fromLibrary: readonly MediaItem[]; open: (item: MediaItem) => void;
}) {
  const request = usePluginRequests(), requestFallback = usePluginRequests(), rail = useRef<HTMLDivElement>(null);
  const [width,setWidth] = useState(0);
  useEffect(() => {
    const node = rail.current!;
    const measure = () => setWidth(node.clientWidth);
    const observer = new ResizeObserver(measure);
    measure(); observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const provider = plugin.meta.id, searchable = plugin.methods.includes("search.search");
  const cleaned = removeRelatedTitleBadge(detail.title);
  const query = titledSeason(cleaned)?.base || cleaned;
  const baseQuery = /^新(?=\p{Script=Han}{3})/u.test(query) ? query.slice(1) : query;
  const [name,setName] = useState<{query:string; items:readonly MediaItem[]; done:boolean}>({query:"",items:EMPTY,done:false});
  useEffect(() => {
    if (!searchable || !query) return;
    let live = true;
    void (async () => {
      const items: MediaItem[] = [];
      const cursors = new Set<string>();
      let cursor: string | undefined;
      try {
        for (let page=0; page<2 && live; page++) {
          const result: Page<MediaItem> = await request<Page<MediaItem>>("call", {
            id:provider, method:"search.search", args:{query:baseQuery,cursor,limit:40},
          }, 3000, {notifyAuth:false});
          items.push(...result.items);
          if (!result.next || cursors.has(result.next)) break;
          cursors.add(result.next);
          cursor = result.next;
        }
      } catch { /* Source suggestions already present in the detail stay usable. */ }
      if (live) setName({query,items,done:true});
    })();
    return () => { live=false; request.cancelAll(); };
  }, [provider,plugin.revision,plugin.endpoint?.url,query,baseQuery,searchable,request]);

  const { slots, cardWidth } = relatedRailLayout(width);
  const named = name.query===query ? name.items : EMPTY;
  const nameDone = !searchable || (name.query===query && name.done);
  const related = detail.related ?? EMPTY;
  const [fallback,setFallback] = useState<{ items: readonly MediaItem[]; forSlots: number } | null>(null);
  const ranked = useMemo(() => {
    const finished = homeFinishedWorks();
    return recommendWorks(detail, {related,named,library:fromLibrary,fallback:fallback?.items ?? EMPTY}, slots, item=>finished(provider,item));
  }, [detail,related,named,fromLibrary,fallback,slots,provider]);
  const needsFiller = nameDone && ranked.items.length < slots && (fallback === null || fallback.forSlots < slots);

  // Ask this provider for extra candidates only if naming and its direct related
  // entries cannot fill the measured first row.
  useEffect(() => {
    if (!needsFiller) return;
    let live = true;
    const call = <T,>(method:string,args:Record<string,unknown>) =>
      requestFallback<T>("call",{id:provider,method,args},2500,{notifyAuth:false});
    void (async () => {
      const tags = [...new Set(detail.tags ?? [])].slice(0,2);
      const result = await Promise.allSettled(tags.filter(() => searchable).map(tag=>call<Page<MediaItem>>("search.search",{query:tag,limit:20})));
      const more = result.flatMap(r=>r.status==="fulfilled"?r.value.items:[]);
      const discovered: MediaItem[] = [];
      const enough = () => {
        const finished = homeFinishedWorks();
        return recommendWorks(detail,{related,named,library:fromLibrary,fallback:[...more,...discovered]},slots,item=>finished(provider,item)).items.length >= slots;
      };
      if (live && !enough() && plugin.methods.includes("home.getSections")) {
        try { discovered.push(...homeSectionItems((await call<Page<Section>>("home.getSections",{limit:12})).items)); }
        catch { /* Discovery can continue to feed or catalog. */ }
      }
      if (live && !enough() && plugin.methods.includes("feed.list")) {
        try { discovered.push(...(await call<Page<MediaItem>>("feed.list",{limit:24})).items); }
        catch { /* Discovery can continue to catalog. */ }
      }
      if (live && !enough() && plugin.methods.includes("catalog.list") && plugin.methods.includes("catalog.getCategories")) {
        try {
          const categories = await call<Category[]>("catalog.getCategories",{});
          const matching = categories.filter(category=>tags.includes(category.label));
          const categoryId = homeVideoCategories(matching)[0] ?? homeVideoCategories(categories)[0];
          if (live && categoryId) discovered.push(...(await call<Page<MediaItem>>("catalog.list",{categoryId,limit:24})).items);
        } catch { /* Keep candidates from the other source methods. */ }
      }
      if (live) setFallback({items:[...more,...discovered],forSlots:slots});
    })();
    return () => { live=false; requestFallback.cancelAll(); };
  }, [needsFiller,detail,named,related,fromLibrary,slots,provider,plugin.methods,searchable,requestFallback]);

  const items = nameDone ? ranked.items : ranked.named;
  const label = ranked.named.length ? "相关作品" : "为你推荐";
  return <section className="hg-related" aria-label={items.length?label:undefined} data-has-items={!!items.length || undefined}>
    {items.length>0 && <div className="hg-section-title"><h3>{label}</h3></div>}
    <div ref={rail} className="hg-related-rail" tabIndex={items.length>slots && slots>0 ? 0 : undefined}>
      <MediaRow pluginId={provider} items={items} open={open} cardWidth={cardWidth}/>
    </div>
  </section>;
}
