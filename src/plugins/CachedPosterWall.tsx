import {IPlayF} from "../icons";
import {usePosterHold} from "./usePosterHold";
import CollectionPoster from "./CollectionPoster";
import {cachedSeries,type CachedMedia,type CachedSeries} from "./mediaCache";
import "./cached-poster-wall.css";

export default function CachedPosterWall({items,open,busy,selection,toggle,beginSelection,active}:{
  items:CachedMedia[];open:(show:CachedSeries)=>void;busy:boolean;active:boolean;selection?:ReadonlySet<string>;toggle:(ids:string[])=>void;beginSelection:(ids:string[])=>void;
}) {
  const shows=cachedSeries(items);
  return <ul className="hpp-local-library hpp-cached-wall" aria-label="已缓存海报墙">
    {shows.map(show=><CachedCard key={show.key} show={show} open={()=>open(show)}
      active={active} busy={busy} selection={selection} toggle={toggle} beginSelection={beginSelection}/>)}
  </ul>;
}

function CachedCard({show,open,busy,selection,toggle,beginSelection,active}:{
  active:boolean;show:CachedSeries;open:()=>void;busy:boolean;selection?:ReadonlySet<string>;toggle:(ids:string[])=>void;beginSelection:(ids:string[])=>void;
}){
  const {artwork:entry,episodes}=show;
  const ids=episodes.map(e=>e.id);
  const badge=episodes.length>1?`共 ${episodes.length} 集`:entry.episodeLabel;
  const checked=selection?(ids.every(id=>selection.has(id))?true:ids.some(id=>selection.has(id))?"mixed":false):undefined;
  const hold=usePosterHold(()=>beginSelection(ids),!selection&&!busy);
  return <li className="hpp-local-entry hpp-cached-card">
    <button type="button" className="hpp-cached-open" {...hold}
      onKeyDown={e=>{if(!selection&&!busy&&(e.key==="ContextMenu"||(e.shiftKey&&e.key==="F10"))){e.preventDefault();beginSelection(ids);}}}
      onClick={()=>selection?toggle(ids):open()} aria-pressed={checked} aria-label={`${selection?"选择":"查看已缓存的"} ${entry.title} ${badge}`} disabled={!!selection&&busy}>
      <div className="hpp-cached-poster" style={{aspectRatio:"2 / 3"}}>
        <CollectionPoster pluginId={entry.pluginId} mediaId={entry.mediaId} title={entry.title} download={entry} retryMissing={active}/>
        {selection?<span className={"hpp-cached-checkbox"+(checked?" is-checked":"")} aria-hidden="true">{checked==="mixed"?"−":checked?"✓":""}</span>:
          <span className="hpp-cached-playmark" aria-hidden="true"><IPlayF size={14}/></span>}
        {badge&&<span className="hpp-cached-episode">{badge}</span>}
      </div>
      <h3 title={entry.title}>{entry.title}</h3>
    </button>
  </li>;
}
