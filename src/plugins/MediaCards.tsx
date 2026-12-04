import { formatPlayCount } from "../format";
import { IPlayF } from "../icons";
import type { MediaItem } from "./protocol";
import CollectionPoster from "./CollectionPoster";
export {useAssetUrls} from "./useAssetUrls";

export default function MediaCards({ pluginId, items, open, landscape=false }: {pluginId:string;items:MediaItem[];open:(item:MediaItem)=>void;landscape?:boolean}) {
  return <div className={`hpp-cards ${landscape?"hpp-landscape":""}`}>{items.map((item,index)=>{
    return <button className="hpp-media-card" key={`${item.id}-${index}`} onClick={()=>open(item)}><div className="hpp-poster"><CollectionPoster pluginId={pluginId} mediaId={item.id} title={item.title} asset={item.cover} preferredAsset={landscape?item.backdrop:undefined} episodeId={item.entryEpisodeId} mediaType={item.type}/>{item.badge&&<small>{item.badge}</small>}</div><strong>{item.title}</strong><p>{[item.year,item.type,item.episodeCount?`${item.episodeCount} 集`:null].filter(Boolean).join(" · ")}</p></button>;
  })}</div>;
}

export function RowCard({ v, onOpen, pluginId, cardWidth }: { v: MediaItem; onOpen: () => void; pluginId: string; cardWidth?: number }) {
  const plays = formatPlayCount(v.stats?.plays);
  return (
    <button onClick={onOpen} style={cardWidth ? { flex: `0 0 ${cardWidth}px`, width: cardWidth, minWidth: 0 } : undefined} className="legacy-row-card w-[104px] shrink-0 text-left snap-start pressable group">
      <div className="relative w-full rounded-(--r-sm) overflow-hidden bg-s1 elev-1" style={{ paddingTop: "133%" }}>
        <CollectionPoster pluginId={pluginId} mediaId={v.id} title={v.title} asset={v.cover} episodeId={v.entryEpisodeId} mediaType={v.type}/>
        <div className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/75 to-transparent" />
        <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-md text-[8.5px] font-bold brand-grad">
          {v.badge || (v.status === "finished" ? "完结" : v.episodeCount ? `${v.episodeCount}集` : v.type || "")}
        </span>
        {plays!==undefined&&<span className="absolute bottom-1.5 right-1.5 flex items-center gap-0.5 text-[9px] font-semibold text-white/90 tsh"><IPlayF size={9} />{plays}</span>}
      </div>
      <div className="mt-1.5 text-[11.5px] font-medium text-on clamp-1 leading-tight">{v.title}</div>
      <div className="text-[10px] text-mut clamp-1 mt-0.5">{v.tags?.slice(0, 2).join(" · ")}</div>
    </button>
  );
}


export function MediaRow({pluginId,items,open,cardWidth}:{pluginId:string;items:MediaItem[];open:(item:MediaItem)=>void;cardWidth?:number}) {return <>{items.map(item=><RowCard key={item.id} v={item} pluginId={pluginId} cardWidth={cardWidth} onOpen={()=>open(item)}/>)}</>;}
