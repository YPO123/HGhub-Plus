import {useRef} from "react";
import {IBack,IChevR} from "../icons";
import CollectionPoster from "./CollectionPoster";
import type {MediaItem} from "./protocol";

export default function HotRankCarousel({pluginId,items,open}:{pluginId:string;items:MediaItem[];open:(item:MediaItem)=>void}) {
  const rail=useRef<HTMLDivElement>(null);
  const step=(direction:number)=>{
    const el=rail.current, first=el?.firstElementChild;
    if(el && first)el.scrollBy({left:direction*(first.clientWidth+12),behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"instant":"smooth"});
  };
  return <div className="hpp-hot-ranked">
    <div className="hpp-hot-controls" aria-label="热播榜翻页">
      <button aria-label="前一部" onClick={()=>step(-1)}><IBack size={19}/></button>
      <button aria-label="后一部" onClick={()=>step(1)}><IChevR size={19}/></button>
    </div>
    <div ref={rail} className="hpp-hot-rail" role="list" aria-label="热播榜">
      {items.map((item,i)=>{
        return <div role="listitem" key={item.id}><button className="hpp-hot-card" onClick={()=>open(item)}>
          <CollectionPoster pluginId={pluginId} mediaId={item.id} title={item.title} asset={item.cover} preferredAsset={item.backdrop} episodeId={item.entryEpisodeId} mediaType={item.type}/>
          <span className="hpp-hot-number" aria-label={`第 ${i+1} 名`}>{String(i+1).padStart(2,"0")}</span>
          <span className="hpp-hot-copy"><strong>{item.title}</strong>
            <small>{[item.badge || (item.episodeCount?`共 ${item.episodeCount} 集`:undefined),item.tags?.slice(0,2).join(" · ")].filter(Boolean).join(" · ")}</small>
          </span>
        </button></div>;
      })}
    </div>
  </div>;
}
