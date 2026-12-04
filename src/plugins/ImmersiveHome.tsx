import {readVideoPosterStill,videoPosterKey} from "./VideoPosterStill";
import { useEffect, useMemo, useRef, useState } from "react";
import { IChevronDown, IChevronUp, IClose, IGrid, IRefresh, Logo } from "../icons";
import { useHost } from "./HostContext";
import { pluginError, type InstalledPlugin } from "./client";
import type { Category, MediaItem, Page, Section } from "./protocol";
import { usePluginRequests } from "./usePluginRequests";
import PluginMediaDetail from "./PluginMediaDetail";
import { Notice, type OpenMedia } from "./BrowsePages";
import { useStore } from "../store";
import { setMobileOrientation } from "../orientation";
import { useAssetUrls } from './MediaCards';
import { releaseMedia } from './client';
import HomePlaybackProbe, { homeCheckKey, type CheckedHomeMedia } from './HomePlaybackProbe';
import { BROWSE_DEADLINE_MS } from "./requestDeadline";
import { readMetadata } from "./metadataCache";
import { homeSavedWorkKeys, isHomeSavedWorkExcluded } from "./homeRecommendationExclusions";
import { hasHomeResumeRecord, homeExclusions, homeFinishedWorks, homeMediaKey, readHomeResume, nextHomeRecommendation, homeChartItems, homeSectionItems, homeVideoCategories, isHomeArticle, pinHomeNeighbor, resolveHomeSwipe, type HomeResume } from './homeWatchState';

import { selectHomeSources } from "./homeSourceMode";
import { HOME_FEEDBACK_CHANGED, HOME_SOURCE_TRIAL, homeDislikes, homeQuickSkips, recordHomeQuickSkip, homeSourceExposures, homeTypeTags } from "./homeFeedback";
import { HOME_DWELL_CHANGED, homeDwellSignals } from "./homeDwell";
import { homeLikesBySource, homeLikesByTag, rankHomeRecommendations } from "./homeRecommendations";

type QueueItem = { plugin: InstalledPlugin; item: MediaItem; resume?: HomeResume; arrived?:boolean };
type SourcePage = { method: string; args: Record<string, unknown>; cursor?: string; done: boolean; seen: Set<string> };
const shuffle = <T,>(items: T[]) => {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [result[i], result[j]] = [result[j], result[i]]; }
  return result;
};

export const playbackSources = (sources: InstalledPlugin[]) => sources.filter(p => p.methods.includes("media.resolvePlayback") && ["feed.list", "home.getSections", "catalog.list"].some(m => p.methods.includes(m)));

export default function ImmersiveHome(props: { open: OpenMedia; manage: () => void; settings: () => void; active?: boolean }) {
  const { prefs, sources, ready, sourcesError, reload } = useHost(), app = useStore();
  const [started, setStarted] = useState(false);
  const active = props.active !== false;
  const [visited, setVisited] = useState(active);
  useEffect(() => { if (active) setVisited(true); }, [active]);
  useEffect(() => { setStarted(false); }, [prefs.homeAutoPlay]);
  const startedByHandoff = useRef(0);
  useEffect(()=>{
    if(!active || !app.homeAdvance || startedByHandoff.current===app.homeAdvance) return;
    startedByHandoff.current=app.homeAdvance;
    setStarted(true);
  },[active,app.homeAdvance]);
  useEffect(()=>{
    if(!active || prefs.homeAutoPlay || started || (app.homeAdvance && startedByHandoff.current===app.homeAdvance) || !app.homeHandoff.current) return;
    if(app.homeHandoff.current.forced) void setMobileOrientation(false).catch(()=>{});
    app.homeHandoff.current=null;app.setFs(false);app.setClean(false);
  },[active,prefs.homeAutoPlay,started,app.homeAdvance]);
  const available = playbackSources(sources);
  const hasSelection = selectHomeSources(available,prefs).length>0;
  if (!active && !visited) return null;
  if (sourcesError && !sources.length) return <div className="legacy-home bg-black flex flex-col items-center justify-center gap-4 text-white/60 text-xs"><Logo size={42}/><Notice error={sourcesError}/><button onClick={()=>void reload()}>重试加载片源</button></div>;
  if (!prefs.homeAutoPlay && !started && !app.homeReturn) return <div className="legacy-home bg-black flex flex-col items-center justify-center gap-4 text-white/60 text-xs"><Logo size={42}/>{!ready ? <p>正在加载…</p> : <>{hasSelection && <button className="rounded-full px-5 py-2 bg-white/10" onClick={() => setStarted(true)}>开始首页播放</button>}<button onClick={available.length ? props.settings : props.manage}>{available.length ? "选择片源" : "添加片源"}</button></>}</div>;
  return <HomePlayback key={(prefs.homeAdultOnly?"adult":"normal")+":"+(app.homeReturn?.serial??0)} {...props}/>;
}

function HomePlayback({ open, manage, settings, active = true }: { open: OpenMedia; manage: () => void; settings: () => void; active?: boolean }) {
  const host = useHost(), request = usePluginRequests(), app = useStore();
  const fullscreenScope = useRef(false);
  const homeView = useRef(active); homeView.current = active;
  useEffect(()=>()=>{
    if (fullscreenScope.current) {
      fullscreenScope.current=false;
      void setMobileOrientation(false).catch(()=>{});
    }
    if (homeView.current && !app.homeHandoff.current) { app.setFs(false);app.setClean(false);app.setPlayerLocked(false); }
  },[]);

  const returning = useRef(app.homeReturn?.resume);
  const available = playbackSources(host.sources);
  const chosen = selectHomeSources(available,host.prefs);
  const signature = JSON.stringify(chosen.map(p => [p.meta.id,p.revision,p.endpoint?.url]));
  const [feedbackRevision, refreshFeedback]=useState(0);
  useEffect(()=>{const update=()=>refreshFeedback(n=>n+1);window.addEventListener(HOME_FEEDBACK_CHANGED,update);return ()=>window.removeEventListener(HOME_FEEDBACK_CHANGED,update);},[]);
  const [queue, setQueue] = useState<QueueItem[]>([]), [index, setIndex] = useState(0), [busy, setBusy] = useState(false);
  const likes = useMemo(()=>homeLikesBySource(host.likedEpisodes),[host.likedEpisodes]);
  const latestLikes = useRef(likes); latestLikes.current = likes;
  const tagLikes=useMemo(()=>{
    const known=new Map(host.library.flatMap(e=>e.item.tags?.length ? [[homeMediaKey(e.pluginId,e.mediaId),e.item.tags] as const] : []));
    return homeLikesByTag(host.likedEpisodes,known);
  },[host.likedEpisodes,host.library]);
  const savedWorks = useMemo(() => homeSavedWorkKeys(host.library), [host.library]);
  const latestSavedWorks = useRef(savedWorks); latestSavedWorks.current = savedWorks;
  const shown = useRef<QueueItem|undefined>(undefined);
  const anchorRef = useRef<QueueItem|undefined>(undefined);
  anchorRef.current = queue[index] ?? shown.current;
  const heldSaved = useRef(new Map<string,QueueItem>());
  const viewingAnchor = () => {
    const entry = anchorRef.current;
    return entry ? {pluginId: entry.plugin.meta.id, item: entry.item} : readHomeResume();
  };
  const recommendationExclusions = () => {
    const excluded = homeExclusions(), finished = homeFinishedWorks();
    const anchor = viewingAnchor();
    return (pluginId: string, item: MediaItem) => isHomeSavedWorkExcluded(latestSavedWorks.current, pluginId, item, anchor) ||
      finished(pluginId, item) || excluded(pluginId, item);
  };
  const latestTagLikes=useRef(tagLikes);latestTagLikes.current=tagLikes;
  const [dwell] = useState(()=>({current:homeDwellSignals()}));
  useEffect(()=>{const updated=()=>{dwell.current=homeDwellSignals();};window.addEventListener(HOME_DWELL_CHANGED,updated);return ()=>window.removeEventListener(HOME_DWELL_CHANGED,updated);},[dwell]);
  const highWater = useRef(0);
  const chartRanks=useRef(new Map<string,number>()), chartFetched=useRef(new Set<string>());
  const checks = useRef(new Map<string, CheckedHomeMedia | true | false>());
  const [checkRevision, updateChecks] = useState(0);
  const clearChecks = () => {
    for (const result of checks.current.values()) if (result && result!==true) releaseMedia(result.media.sessionId);
    checks.current.clear();
  };
  const keyOf = ({plugin,item}:QueueItem) => homeCheckKey(plugin,item);
  const checked = (entry:QueueItem) => entry.resume ? true : checks.current.get(keyOf(entry));
  const markFailed = (entry:QueueItem) => {
    const key=keyOf(entry), previous=checks.current.get(key);
    if(previous && previous!==true) releaseMedia(previous.media.sessionId);
    checks.current.set(key,false); updateChecks(n=>n+1);
  };
  highWater.current = Math.max(highWater.current,index);
  const rankTail = (existing:QueueItem[], added:QueueItem[] = []) => {
    const prefix = existing.slice(0,highWater.current+1);
    const excluded = recommendationExclusions();
    const valid=({plugin,item}:QueueItem)=>!excluded(plugin.meta.id,item) && checks.current.get(homeCheckKey(plugin,item))!==false;
    const anchor = viewingAnchor();
    const pending=existing.slice(prefix.length).filter(entry => {
      const {plugin,item}=entry;
      if(isHomeSavedWorkExcluded(latestSavedWorks.current,plugin.meta.id,item,anchor))
        heldSaved.current.set(homeMediaKey(plugin.meta.id,item.id),entry);
      return valid(entry);
    });
    const reopened:QueueItem[]=[];
    for(const [key,entry] of heldSaved.current) {
      if(valid(entry)) { heldSaved.current.delete(key); reopened.push(entry); }
    }
    const {fixed,pool}=pinHomeNeighbor(pending,[...added,...reopened],valid);
    const anchored=[...prefix,...fixed];
    const skipped=homeQuickSkips(host.privacyGreen);
    const recent=anchored.slice(-2).map(entry=>entry.plugin.meta.id);
    return [...anchored,...rankHomeRecommendations(pool,entry=>entry.plugin.meta.id,latestLikes.current,recent,Math.random,dwell.current.source,{of:entry=>homeTypeTags(entry.item),likes:latestTagLikes.current,dwell:dwell.current.tags},{...homeDislikes(),quickSkipSource:skipped.source,quickSkipWorkOf:({plugin,item})=>skipped.works.get(homeMediaKey(plugin.meta.id,item.id))??0,trial:homeSourceExposures(),trialTarget:HOME_SOURCE_TRIAL,offset:anchored.length,popularityOf:({plugin,item})=>({plays:item.stats?.plays,hot:item.stats?.hot,chartRank:chartRanks.current.get(homeMediaKey(plugin.meta.id,item.id))})})];
  };
  useEffect(()=>{
    // Reweight future recommendations on library and feedback changes without remounting the current video.
    setQueue(old=>old.length>highWater.current+1 || heldSaved.current.size ? rankTail(old) : old);
  },[likes,savedWorks,index,feedbackRevision]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [libraryGraceElapsed, setLibraryGraceElapsed] = useState(false);
  useEffect(()=>{
    if(!host.ready||host.libraryReady)return;
    // History can seed the home feed if it is quick, but cannot block recommendations.
    const timer=window.setTimeout(()=>setLibraryGraceElapsed(true),650);
    return()=>window.clearTimeout(timer);
  },[host.ready,host.libraryReady]);
  const starting = host.ready && (host.libraryReady || libraryGraceElapsed || hasHomeResumeRecord());
  const [retryToken,setRetryToken]=useState(0);
  const pages = useRef(new Map<string, SourcePage>()), failedSources = useRef(new Set<string>()), generation = useRef(0), loading = useRef(false), ids = useRef(new Set<string>());
  const [more, setMore] = useState(false);
  const skippedSeries = useRef<{pluginId:string;mediaId:string}|undefined>(undefined);
  const load = async (pageBudget = 6, sourceIds?: Set<string>) => {
    if (loading.current) return;
    loading.current = true; setBusy(true);
    const epoch = generation.current;
    let appended = false;
    const publish = (batch:QueueItem[]) => {
      if(epoch!==generation.current)return false;
      const excluded = recommendationExclusions(), anchor = viewingAnchor();
      const added = batch.filter(({plugin,item}) => {
        const key = homeMediaKey(plugin.meta.id, item.id);
        const skip=skippedSeries.current ?? app.homeCompletedSeries.current;
        if (ids.current.has(key) || (skip?.pluginId===plugin.meta.id && skip.mediaId===item.id)) return false;
        if (isHomeSavedWorkExcluded(latestSavedWorks.current, plugin.meta.id, item, anchor)) {
          ids.current.add(key); heldSaved.current.set(key,{plugin,item}); return false;
        }
        if (excluded(plugin.meta.id,item)) return false;
        ids.current.add(key); return true;
      });
      if (added.length) {
        setQueue(old => rankTail(old,added));
        appended = true;
      }
      return !!added.length;
    };
    const chart=(plugin:InstalledPlugin,sections:Section[])=>{
      const items=homeChartItems(sections);
      for(const {item,rank} of items){
        const key=homeMediaKey(plugin.meta.id,item.id);
        if(rank<(chartRanks.current.get(key)??Infinity))chartRanks.current.set(key,rank);
      }
      return items;
    };
    await Promise.all(shuffle(chosen.filter(p=>!failedSources.current.has(p.meta.id) && (!sourceIds || sourceIds.has(p.meta.id)))).map(async plugin => {
      const id = plugin.meta.id;
      let state = pages.current.get(id);
      if (state?.done) return [];
      try {
        if (!state) {
          const method = plugin.methods.includes("feed.list") ? "feed.list" : plugin.methods.includes("home.getSections") ? "home.getSections" : "catalog.list";
          const args: Record<string, unknown> = {};
          if (method === "catalog.list") {
            const categories = await request<Category[]>("call", { id, method: "catalog.getCategories", args: {} }, BROWSE_DEADLINE_MS);
            args.categoryId = shuffle(homeVideoCategories(categories))[0];
            if (!args.categoryId) { if (epoch === generation.current) pages.current.set(id, { method, args, done: true, seen: new Set() }); return []; }
          }
          state = { method, args, done: false, seen: new Set() };
        }
        if (epoch !== generation.current) return [];
        const result = await request<Page<MediaItem> | Page<Section>>("call", { id, method: state.method, args: { ...state.args, cursor: state.cursor, limit: 20 } }, BROWSE_DEADLINE_MS);
        if (epoch !== generation.current) return [];
        if (state.cursor) state.seen.add(state.cursor);
        state.done = !result.next || state.seen.has(result.next);
        state.cursor = result.next || undefined;
        pages.current.set(id, state);
        setErrors(old => { const next = { ...old }; delete next[id]; return next; });
        if(state.method==="home.getSections"){
          const sections=(result as Page<Section>).items;
          chart(plugin,sections);
          publish(homeSectionItems(sections).map(item=>({plugin,item})));
        }else{
          publish((result as Page<MediaItem>).items.map(item=>({plugin,item})));
          // The feed is primary; a provider's optional chart must not block it.
          if(plugin.methods.includes("home.getSections")&&!chartFetched.current.has(id)){
            chartFetched.current.add(id);
            void readMetadata<Page<Section>>(plugin,"home.getSections",{limit:20},false,false).then(page=>{
              if(epoch!==generation.current)return;
              const entries=chart(plugin,page.items);
              if(entries.length&&!publish(entries.slice(0,6).map(({item})=>({plugin,item}))))
                setQueue(old=>rankTail(old));
            }).catch(()=>{});
          }
        }
        return [];
      } catch (e) {
        if (epoch === generation.current) {
          failedSources.current.add(id);
          setErrors(old => ({ ...old, [id]: `${plugin.meta.name}：${pluginError(e)}` }));
        }
        return [];
      }
    }));
    if (epoch !== generation.current) return;
    setMore(chosen.some(p => !failedSources.current.has(p.meta.id) && !pages.current.get(p.meta.id)?.done));
    loading.current = false; setBusy(false);
    // Some pages contain only finished or duplicate titles. Continue across valid cursors.
    if (!appended && chosen.some(p => { const page = pages.current.get(p.meta.id); return !failedSources.current.has(p.meta.id) && page?.cursor && !page.done; }) &&
        pageBudget > 1) void load(pageBudget - 1,sourceIds);
  };
  useEffect(() => {
    if (!starting) return;
    generation.current++; request.cancelAll(); clearChecks(); updateChecks(n=>n+1); pages.current.clear(); failedSources.current.clear(); ids.current.clear(); heldSaved.current.clear(); chartRanks.current.clear(); chartFetched.current.clear(); loading.current = false;
    const handingOff=!!(skippedSeries.current ?? app.homeCompletedSeries.current);
    const explicit=returning.current;
    returning.current=undefined;
    let saved = explicit ?? (handingOff ? null : readHomeResume());
    if (!handingOff && !saved && !hasHomeResumeRecord()) {
      const latest = host.library.filter(e=>chosen.some(p=>p.meta.id===e.pluginId) && !isHomeArticle(e.item) && (e.lastProgress?.positionSec ?? 0)>0)
        .sort((a,b)=>(b.lastProgress?.at ?? 0)-(a.lastProgress?.at ?? 0))[0];
      if (latest?.lastProgress) saved = {...latest.lastProgress,item:latest.item};
    }
    const plugin = saved && (explicit ? host.sources : chosen).find(p => p.meta.id === saved.pluginId);
    const seed = plugin && saved && !isHomeArticle(saved.item) && (explicit || !homeExclusions()(saved.pluginId,saved.item,saved.episodeId)) ? [{plugin,item:saved.item,resume:saved,arrived:!!explicit}] : [];
    if (seed.length && saved) ids.current.add(homeMediaKey(saved.pluginId,saved.item.id));
    highWater.current=0; anchorRef.current=seed[0]; setQueue(seed); setIndex(0); setErrors({}); setMore(false); void load();
    return () => { generation.current++; request.cancelAll(); clearChecks(); };
  }, [starting, signature,retryToken]);
  const excluded = recommendationExclusions();
  const [pendingAdvance,setPendingAdvance] = useState<{stage:number; handoff?:boolean; includeCurrent?:boolean}|null>(null);
  const handledHomeAdvance = useRef(app.homeReturn ? app.homeAdvance : 0);
  const handoffPending=!!app.homeAdvance && app.homeAdvance!==handledHomeAdvance.current;
  const blocked = (entry:QueueItem) => {
    const series=skippedSeries.current;
    return checks.current.get(keyOf(entry))===false || (series?.pluginId===entry.plugin.meta.id && series.mediaId===entry.item.id) || (!entry.resume && excluded(entry.plugin.meta.id,entry.item));
  };
  const nextIndex = nextHomeRecommendation(queue,index,blocked);
  const currentEntry=queue[index];
  const current = currentEntry;
  // Foreground playback owns the selected card; only warm the next recommendation.
  const verifying = current ? queue[nextIndex] : undefined;
  const probe = active && verifying && checked(verifying)===undefined ? verifying : undefined;
  const acceptProbe = (entry:QueueItem, result:CheckedHomeMedia|null|undefined) => {
    if(result===undefined)return;
    if(result===null){markFailed(entry);return;}
    for(const [key,old] of checks.current) {
      if(old && old!==true && key!==keyOf(entry) && key!== (current ? keyOf(current) : "")){
        releaseMedia(old.media.sessionId);checks.current.delete(key);
      }
    }
    checks.current.set(keyOf(entry),result);updateChecks(n=>n+1);
  };
  const takeProbe = (entry:QueueItem) => {
    const key=keyOf(entry), result=checks.current.get(key);
    if(!result || result===true) return undefined;
    checks.current.set(key,true);
    if (result.media.playback.expiresAt && result.media.playback.expiresAt<=Date.now()+5000) {
      releaseMedia(result.media.sessionId);return undefined;
    }
    return result;
  };
  const completeAdvance = () => {skippedSeries.current=undefined;setPendingAdvance(null);};
  const lastRefill=useRef(0);
  const refreshNextWithoutAdvancing=()=>{
    if(nextIndex>=0||loading.current||pendingAdvance||!chosen.length||Date.now()-lastRefill.current<10000)return;
    lastRefill.current=Date.now();
    if(!more)pages.current.clear();
    void load(6);
  };
  const latestSelection=useRef({queue,active,pendingAdvance,index,blocked});
  latestSelection.current={queue,active,pendingAdvance,index,blocked};
  const selectShown=(key:string,direction:-1|1)=>{
    const latest=latestSelection.current;
    if(!latest.active||latest.pendingAdvance)return;
    const slot=resolveHomeSwipe(latest.queue,key,keyOf,entry=>direction<0?checks.current.get(keyOf(entry))!==false:!latest.blocked(entry));
    if(slot>=0&&(slot-latest.index)*direction>0)setIndex(slot);
  };
  const next = () => {
    if (nextIndex>=0) { selectShown(keyOf(queue[nextIndex]),1); return; }
    const latest=latestSelection.current;
    if(latest.active && !latest.pendingAdvance)setPendingAdvance({stage:0});
  };
  useEffect(()=>{
    if(!active || !handoffPending) return;
    handledHomeAdvance.current=app.homeAdvance;
    if(app.homeHandoff.current){
      const state=app.homeHandoff.current;
      fullscreenScope.current=state.forced;
      app.setFs(state.fs);app.setClean(state.clean);app.setPlayerLocked(state.locked);
      app.homeHandoff.current=null;
    }
    skippedSeries.current=app.homeCompletedSeries.current ?? undefined;
    app.homeCompletedSeries.current=null;
    setPendingAdvance({stage:0,handoff:true,includeCurrent:shown.current!==queue[index] || !queue[index]});
  },[active,app.homeAdvance]);
  useEffect(()=>{
    if(!active || !pendingAdvance || !starting) return;
    const target=nextHomeRecommendation(queue,index,blocked,pendingAdvance.includeCurrent);
    if(target>=0) {
      completeAdvance();setIndex(target);
      return;
    }
    if(busy || loading.current) return;
    if(more && pendingAdvance.stage===0) {
      setPendingAdvance({...pendingAdvance,stage:1});
      void load(10);
    } else if(pendingAdvance.stage<2 && chosen.length) {
      // Catalog sources can sample another category on a fresh pass, while seen
      // and completed titles are still excluded. Bound retries if there is nothing new.
      setPendingAdvance({...pendingAdvance,stage:2});
      pages.current.clear();
      void load(10);
    } else {
      completeAdvance();
    }
  },[active,pendingAdvance,starting,busy,queue,index,signature,checkRevision]);
  useEffect(()=>{
    if(active && !handoffPending && !pendingAdvance && current) shown.current=current;
  },[active,handoffPending,pendingAdvance,current]);
  const beforeIndex=queue.reduce((found,entry,i)=>i<index && checks.current.get(keyOf(entry))!==false?i:found,-1);
  const previous = () => { if (beforeIndex>=0) selectShown(keyOf(queue[beforeIndex]),-1); };
  const before = queue[beforeIndex], after = queue[nextIndex];
  const beforePoster = useAssetUrls(before?.plugin.meta.id || '', before?.item.cover ? [before.item.cover] : [])[0] || (before ? readVideoPosterStill(videoPosterKey(before.plugin,before.item.id)) : undefined);
  const afterPoster = useAssetUrls(after?.plugin.meta.id || '', after?.item.cover ? [after.item.cover] : [])[0] || (after ? readVideoPosterStill(videoPosterKey(after.plugin,after.item.id)) : undefined);
  useEffect(() => {
    if (!active || pendingAdvance || !more || loading.current) return;
    const pending = queue.slice(highWater.current+1).filter(({plugin,item})=>!excluded(plugin.meta.id,item));
    if (pending.length<4) { void load(); return; }
    // Refill liked sources before long batches from other sources crowd them out.
    const refill = chosen.filter(p=>{
      const id=p.meta.id, page=pages.current.get(id);
      return ((likes.get(id) ?? 0)>0 || (dwell.current.source.get(id) ?? 0)>=120) && page?.cursor && !page.done && pending.filter(x=>x.plugin.meta.id===id).length<2;
    });
    if (refill.length) void load(2,new Set(refill.map(p=>p.meta.id)));
  }, [active, index, queue.length, more, likes, pendingAdvance]);
  const sourceWarning = active && !app.fs && !app.clean && !app.watching && Object.keys(errors).length > 0
    ? <details className="hpp-home-errors"><summary>{Object.keys(errors).length} 个片源暂不可用</summary><div className="hpp-home-errors-popover">{Object.values(errors).map(e=><Notice key={e} error={e}/>)}<button disabled={busy} onClick={()=>{if(loading.current)return;const ids=new Set(failedSources.current);failedSources.current.clear();void load(6,ids);}}>重试片源</button></div></details> : undefined;
  return <div className="legacy-home">
    {current ? <PluginMediaDetail key={JSON.stringify([current.plugin.meta.id,current.plugin.revision,current.item.id])} active={active && !handoffPending && !pendingAdvance?.handoff} plugin={current.plugin} mediaId={current.item.id} entryEpisodeId={current.item.entryEpisodeId} entryItem={current.item} homeResume={current.resume} homeArrival={current.arrived} takeHomeProbe={()=>takeProbe(current)} onHomeFailure={()=>markFailed(current)} manage={manage} onSwitch={(pluginId,mediaId,start)=>app.push({kind:"media",pluginId,mediaId,start})} presentation={{mode:"preview",fullscreenScope,preservePresentation:handoffPending || !!pendingAdvance?.handoff,topLeading:sourceWarning,title:current.item.title,queueIndex:index,total:queue.length,nextPending:!after,onNextPending:refreshNextWithoutAdvancing,onNext:next,onRecommend:next,onQuickSkip:()=>recordHomeQuickSkip(current.plugin.meta.id,current.item.id,host.privacyGreen),onPrevious:before?previous:undefined,nextPreview:after?{title:after.item.title,poster:afterPoster}:undefined,previousPreview:before?{title:before.item.title,poster:beforePoster}:undefined}}/>
      : <div className="absolute inset-0 bg-black flex flex-col items-center justify-center gap-4 text-white/60 text-xs"><Logo size={42}/><p>{busy||!starting||probe||pendingAdvance?"正在加载…":host.prefs.homeAdultOnly?"暂无标记为成人的可播放片源":available.length?"暂无可播放内容":"添加片源后开始观看"}</p>{starting&&!busy&&!probe&&!pendingAdvance&&<button className="rounded-full px-5 py-2 bg-white/10" onClick={host.prefs.homeAdultOnly?manage:available.length?settings:manage}>{host.prefs.homeAdultOnly?"管理片源":available.length?"选择片源":"添加片源"}</button>}{starting&&chosen.length>0&&<button className="rounded-full px-5 py-2 bg-white/10" onClick={()=>setRetryToken(n=>n+1)}>{busy||probe||pendingAdvance?"重新加载":"重新加载推荐"}</button>}</div>}
    {current && pendingAdvance && busy && <div role="status" className="absolute top-1/3 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-full bg-black/70 text-white text-xs pointer-events-none">正在找下一部推荐…</div>}
    {probe && <HomePlaybackProbe key={keyOf(probe)} plugin={probe.plugin} item={probe.item} fallback={host.prefs.playbackFallback} done={result=>acceptProbe(probe,result)}/>}
    {!current && sourceWarning && <header className="hg-preview-heading"><div className="hg-preview-leading">{sourceWarning}</div></header>}
  </div>;
}

export function SourcePicker({ plugins, close, manage }: { plugins: InstalledPlugin[]; close: () => void; manage: () => void }) {
  const { prefs, setPrefs } = useHost(), ref = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState(prefs.homeMode), [ids, setIds] = useState(prefs.homeIds);
  useEffect(() => { const dialog = ref.current!; dialog.showModal(); return () => dialog.close(); }, []);
  return <dialog ref={ref} className="hpp-source-picker" aria-labelledby="source-picker-title" onCancel={close} onClick={e => { if (e.target === e.currentTarget) close(); }}>
    <div className="hpp-picker-heading"><div><h2 id="source-picker-title">选择首页片源</h2><p>从选中的片源随机播放，选择会自动记住</p></div><button aria-label="关闭片源选择" onClick={close}><IClose size={20}/></button></div>
    <div className="hpp-segmented" role="group" aria-label="片源选择模式">{([["single", "单选"], ["multiple", "多选"], ["all", "全选"]] as const).map(([id, title]) => <button key={id} aria-pressed={mode === id} onClick={() => { setMode(id); if (id === "single") setIds(ids.filter(v => plugins.some(p => p.meta.id === v)).slice(0, 1)); }}>{title}</button>)}</div>
    <div className="hpp-picker-list">{plugins.map(p => <label key={p.meta.id}><span className="hpp-plugin-icon"><IGrid size={20}/></span><span><strong>{p.meta.name}</strong><small>{p.meta.description || "已启用的数据源"}</small></span><input name="home-source" type={mode === "single" ? "radio" : "checkbox"} disabled={mode === "all"} checked={mode === "all" || ids.includes(p.meta.id)} onChange={e => setIds(mode === "single" ? [p.meta.id] : e.target.checked ? [...ids, p.meta.id] : ids.filter(id => id !== p.meta.id))}/></label>)}</div>
    {!plugins.length && <p className="hpp-muted">还没有可播放的片源。</p>}<footer><button onClick={() => { close(); manage(); }}>管理插件</button><button onClick={() => { setMode("multiple"); setIds([]); }}>清空选择</button><button className="primary" onClick={() => { setPrefs({ homeMode: mode, homeIds: ids }); close(); }}>保存选择</button></footer>
  </dialog>;
}
