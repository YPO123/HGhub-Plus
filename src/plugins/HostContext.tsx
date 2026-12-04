import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { onPluginAuthFailure, onPluginAuthSuccess, pluginCommand, pluginError, type InstalledPlugin } from "./client";
import type { ImageRef, MediaItem } from "./protocol";
import { checkTrackedTitles, trackingCheckedToday } from "./tracking";
import { readLibraryPoster, usePosterWarmup } from "./libraryPoster";
import {MEDIA_CACHE_CHANGED,type CachedMedia} from "./mediaCache";
import { withRequestDeadline } from "./requestDeadline";
import { clearMetadataCache } from './metadataCache';
import {privacyEnabled,visibleContentPreferences} from "../privacyMode";
import { emptyUpdateState, pendingUpdates, tickPluginUpdates, type UpdateState } from "./updateClient";

export interface LocalProgress { pluginId: string; mediaId: string; playlistId?: string; episodeId: string; episodeNumber?: number; positionSec: number; durationSec?: number; completed?: boolean; at: number }
export interface LibraryEntry { pluginId: string; mediaId: string; item: MediaItem; favorite: boolean; tracking: boolean; updatedAt: number; lastProgress?: LocalProgress; latestLabel?: string }
export interface LikedEpisode {
  pluginId: string; mediaId: string; playlistId: string; episodeId: string;
  title: string; episodeLabel: string; likedAt: number; tags?:string[];
}
export const likedEpisodeKey = ({pluginId, mediaId, episodeId}: Pick<LikedEpisode, "pluginId" | "mediaId" | "episodeId">) => JSON.stringify([pluginId, mediaId, episodeId]);
const LIKES_KEY = "hpp.liked-episodes";
function readLikedEpisodes(): LikedEpisode[] {
  try {
    const saved = JSON.parse(localStorage.getItem(LIKES_KEY) || "[]");
    return Array.isArray(saved) ? saved.filter(e => e && typeof e.episodeId === "string" && typeof e.mediaId === "string" && typeof e.pluginId === "string") : [];
  } catch { return []; }
}
export interface Preferences { homeMode: "all" | "single" | "multiple"; homeIds: string[]; order: string[]; hiddenHomeIds: string[]; hiddenSections: string[]; sectionOrder: Record<string, string[]>; categorySorts: Record<string,string>; searchMode: "all" | "single" | "multiple"; searchIds: string[]; mature: boolean; homeAdultOnly:boolean; privacyTriplet:boolean; playbackFallback: boolean; autoNext: boolean; homeAutoPlay: boolean; autoCacheLiked: boolean; duoOuterBlur:boolean; duoOuterForceFill:boolean }
const defaults: Preferences = { homeMode: "all", homeIds: [], order: [], hiddenHomeIds: [], hiddenSections: [], sectionOrder: {}, categorySorts: {}, searchMode: "all", searchIds: [], mature: false, homeAdultOnly:false, privacyTriplet:false, playbackFallback: true, autoNext: true, homeAutoPlay: true, autoCacheLiked:false, duoOuterBlur:true, duoOuterForceFill:true };
export function readPreferences(): Preferences {
  try {
    const raw = JSON.parse(localStorage.getItem("hpp.preferences") || "{}"), p = { ...defaults };
    for (const key of ["homeMode", "searchMode"] as const) if (["all", "single", "multiple"].includes(raw[key])) p[key] = raw[key];
    for (const key of ["homeIds", "searchIds", "order", "hiddenHomeIds", "hiddenSections"] as const) if (Array.isArray(raw[key])) p[key] = [...new Set<string>(raw[key].filter((v: unknown) => typeof v === "string"))];
    if (raw.sectionOrder && typeof raw.sectionOrder === "object" && !Array.isArray(raw.sectionOrder)) p.sectionOrder = Object.fromEntries(Object.entries(raw.sectionOrder).filter(([,v]) => Array.isArray(v)).map(([id,v]) => [id, [...new Set((v as unknown[]).filter((id): id is string => typeof id === "string"))]]));
    if (raw.categorySorts && typeof raw.categorySorts === "object" && !Array.isArray(raw.categorySorts)) p.categorySorts=Object.fromEntries(Object.entries(raw.categorySorts).filter((entry):entry is [string,string]=>typeof entry[1]==="string"));
    p.mature = raw.mature === true; p.homeAdultOnly=raw.homeAdultOnly===true; p.privacyTriplet=raw.privacyTriplet===true&&p.mature&&p.homeAdultOnly; p.playbackFallback = raw.playbackFallback !== false; p.autoNext = raw.autoNext !== false; p.homeAutoPlay = raw.homeAutoPlay !== false; p.autoCacheLiked=raw.autoCacheLiked===true; p.duoOuterBlur=raw.duoOuterBlur!==false; p.duoOuterForceFill=raw.duoOuterForceFill!==false; return p;
  } catch { return defaults; }
}
const Ctx = createContext<{
  plugins: InstalledPlugin[]; sources: InstalledPlugin[]; library: LibraryEntry[]; error: string; sourcesError: string; ready: boolean; libraryReady: boolean;
  reload: () => Promise<void>; refreshLibrary: () => Promise<void>; prefs: Preferences; setPrefs: (p: Partial<Preferences>) => void;
  privacyGuard:boolean; privacyGreen:boolean; setPrivacyUnlocked:(value:boolean)=>void; setPrivacyOption:(value:boolean)=>void;
  put: (pluginId: string, item: MediaItem, changes?: { favorite?: boolean; tracking?: boolean; latestLabel?: string }) => Promise<void>;
  likedEpisodes: LikedEpisode[];
  mergeMigrationLikes: (items:LikedEpisode[])=>void;
  toggleEpisodeLike: (episode: Omit<LikedEpisode, "likedAt">, cover?:ImageRef) => void;
  checkTracking: (manual?: boolean) => Promise<Awaited<ReturnType<typeof checkTrackedTitles>> | undefined>;
  authPrompt: { id: string; message: string } | null; clearAuth: () => void;
  updates: UpdateState; refreshUpdates: () => Promise<void>;
}>(null!);
export const useHost = () => useContext(Ctx);
export const libraryKey = (pluginId: string, mediaId: string) => JSON.stringify([pluginId, mediaId]);
export function HostProvider({ children }: { children: React.ReactNode }) {
  const [plugins, setPlugins] = useState<InstalledPlugin[]>([]), [library, setLibrary] = useState<LibraryEntry[]>([]), [error, setError] = useState(""), [ready, setReady] = useState(false), [libraryReady, setLibraryReady] = useState(false);
  const [sourcesError, setSourcesError] = useState(""), sourceLoad = useRef(0);
  const [likedEpisodes, setLikedEpisodes] = useState<LikedEpisode[]>(readLikedEpisodes);
  const mergeMigrationLikes=useCallback((items:LikedEpisode[])=>{
    setLikedEpisodes(old=>{
      const known=new Set(old.map(likedEpisodeKey));
      return [...old,...items.filter(item=>{const key=likedEpisodeKey(item);if(known.has(key))return false;known.add(key);return true;})];
    });
  },[]);
  const toggleEpisodeLike = useCallback((episode: Omit<LikedEpisode, "likedAt">, cover?:ImageRef) => {
    const key = likedEpisodeKey(episode);
    if(cover)void readLibraryPoster(episode.pluginId,episode.mediaId,cover);
    setLikedEpisodes(old => old.some(e => likedEpisodeKey(e) === key)
      ? old.filter(e => likedEpisodeKey(e) !== key) : [{...episode, likedAt: Date.now()}, ...old]);
  }, []);
  useEffect(() => { try { localStorage.setItem(LIKES_KEY, JSON.stringify(likedEpisodes)); } catch { setError("无法保存点赞记录"); } }, [likedEpisodes]);
  const trackingRun = useRef<Promise<Awaited<ReturnType<typeof checkTrackedTitles>>> | null>(null);
  const lastAttempt = useRef(0);
  const [authPrompt, setAuthPrompt] = useState<{ id: string; message: string } | null>(null);
  const [updates, setUpdates] = useState(emptyUpdateState), startup = useRef<Promise<UpdateState> | null>(null), updateBusy = useRef(false);
  const refreshUpdates = useCallback(async () => { setUpdates(await pluginCommand<UpdateState>("updates.state")); }, []);
  useEffect(() => {
    let live = true;
    // StrictMode can subscribe twice; one host startup operation belongs to this app lifetime.
    if (!startup.current) startup.current = pluginCommand<UpdateState>("updates.startup", { requestId: crypto.randomUUID() });
    void startup.current.then(state => { if (live) setUpdates(state); }).catch(e => { if (live) setError(pluginError(e)); });
    const changed = () => { void refreshUpdates().catch(e => setError(pluginError(e))); };
    window.addEventListener("hpp.updates.changed", changed);
    return () => { live = false; window.removeEventListener("hpp.updates.changed", changed); };
  }, [refreshUpdates]);
  useEffect(() => {
    if (!updates.policy.autoInstall || !pendingUpdates(updates).length) return;
    let live = true;
    const tick = async () => {
      if (updateBusy.current) return; updateBusy.current = true;
      try { const state = await tickPluginUpdates(); if (live) setUpdates(state); }
      catch (e) { if (live) setError(pluginError(e)); } finally { updateBusy.current = false; }
    };
    const timer = window.setInterval(() => void tick(), 5000);
    const idle = () => { void tick(); };
    window.addEventListener("hpp.playback.idle", idle);
    return () => { live = false; clearInterval(timer); window.removeEventListener("hpp.playback.idle", idle); };
  }, [updates.policy.autoInstall, updates.items.map(i => `${i.id}:${i.status}:${i.version}`).join("|")]);
  const [savedPrefs,setPreferences]=useState<Preferences>(readPreferences);
  const [privacyUnlocked,setPrivacyUnlocked]=useState(false);
  const privacyGuard=privacyEnabled(savedPrefs),privacyGreen=privacyGuard&&!privacyUnlocked;
  const prefs=useMemo(()=>visibleContentPreferences(savedPrefs,privacyUnlocked),[savedPrefs,privacyUnlocked]);
  const setPrefs=useCallback((p:Partial<Preferences>)=>setPreferences(old=>{
    const next={...old,...p};
    if(!next.mature||!next.homeAdultOnly)next.privacyTriplet=false;
    return next;
  }),[]);
  const setPrivacyOption=useCallback((value:boolean)=>{
    setPrivacyUnlocked(value);
    setPrefs({privacyTriplet:value});
  },[setPrefs]);
  useEffect(() => { try { localStorage.setItem("hpp.preferences", JSON.stringify(savedPrefs)); } catch { setError("无法保存显示偏好"); } }, [savedPrefs]);
  const refreshLibrary = useCallback(async () => { setLibrary(await pluginCommand<LibraryEntry[]>("library.list")); }, []);
  const reload = useCallback(async () => {
    const run=++sourceLoad.current;
    setSourcesError("");
    try {
      const result=await withRequestDeadline(pluginCommand<InstalledPlugin[]>("list"), 7_000);
      if(run===sourceLoad.current)setPlugins(result);
    } catch (e) {
      if(run===sourceLoad.current)setSourcesError(pluginError(e));
    } finally {
      if(run===sourceLoad.current)setReady(true);
    }
  }, []);
  useEffect(() => {
    void reload(); void refreshLibrary().catch(e => setError(pluginError(e))).finally(()=>setLibraryReady(true));
    const changed = () => { clearMetadataCache(); void reload(); void refreshLibrary().catch(e => setError(pluginError(e))).finally(()=>setLibraryReady(true)); };
    window.addEventListener("hpp.changed", changed); return () => window.removeEventListener("hpp.changed", changed);
  }, [reload, refreshLibrary]);
  useEffect(() => onPluginAuthFailure(f => { clearMetadataCache(); if (!f.silent) setAuthPrompt(f); }), []);
  useEffect(() => onPluginAuthSuccess(id => { clearMetadataCache(); setAuthPrompt(old => old?.id === id ? null : old); }), []);
  const sources = useMemo(() => plugins.filter(p => p.enabled && p.meta.kind !== "resolver" && ["ready", "unloaded"].includes(p.status) && (prefs.mature || prefs.homeAdultOnly || !p.meta.mature)).sort((a,b) => {
    const index = (id: string) => { const n=prefs.order.indexOf(id);return n<0?10000:n; }; return index(a.meta.id)-index(b.meta.id);
  }), [plugins, prefs]);
  const [downloadPosters,setDownloadPosters]=useState<CachedMedia[]>([]);
  useEffect(()=>{
    let live=true;
    const list=()=>void pluginCommand<CachedMedia[]>("media.offline.list").then(rows=>{if(live)setDownloadPosters(rows);}).catch(()=>{});
    if(ready)list();
    window.addEventListener(MEDIA_CACHE_CHANGED,list);
    return()=>{live=false;window.removeEventListener(MEDIA_CACHE_CHANGED,list);};
  },[ready]);
  const posterRows=useMemo(()=>{
    const known=new Map(library.filter(row=>row.item.cover).map(row=>[libraryKey(row.pluginId,row.mediaId),row.item.cover]));
    const usable=new Set(sources.map(source=>source.meta.id));
    const asRow=(row:{pluginId:string;mediaId:string})=>({pluginId:row.pluginId,mediaId:row.mediaId,asset:usable.has(row.pluginId)?known.get(libraryKey(row.pluginId,row.mediaId)):undefined});
    return [
      library.filter(e=>e.tracking).sort((a,b)=>b.updatedAt-a.updatedAt).map(asRow),
      library.filter(e=>e.lastProgress).sort((a,b)=>(b.lastProgress?.at??0)-(a.lastProgress?.at??0)).map(asRow),
      library.filter(e=>e.favorite).sort((a,b)=>b.updatedAt-a.updatedAt).map(asRow),
      likedEpisodes.map(asRow),
      downloadPosters.map(asRow)
    ];
  },[library,likedEpisodes,sources,downloadPosters]);
  usePosterWarmup("local",posterRows,ready&&libraryReady);
  const put = useCallback(async (pluginId: string, item: MediaItem, changes: { favorite?:boolean; tracking?:boolean; latestLabel?:string } = {}) => {
    await pluginCommand("library.put", { pluginId, item, ...changes });
    if (item.cover && (changes.tracking || changes.favorite)) void readLibraryPoster(pluginId, item.id, item.cover);
    await refreshLibrary();
  }, [refreshLibrary]);
  const checkTracking = useCallback(async (manual = false) => {
    if (trackingRun.current) return trackingRun.current;
    if (!ready || !library.some(e => e.tracking) || !sources.some(source => library.some(e => e.tracking && e.pluginId === source.meta.id))) return;
    if (!manual && (trackingCheckedToday() || Date.now() - lastAttempt.current < 15 * 60_000)) return;
    lastAttempt.current = Date.now();
    const run = checkTrackedTitles(sources, library);
    trackingRun.current = run;
    try { const result = await run; if (result.changed) await refreshLibrary(); return result; }
    finally { if (trackingRun.current === run) trackingRun.current = null; }
  }, [ready, sources, library, refreshLibrary]);
  useEffect(() => {
    const tick = () => { if (!document.hidden) void checkTracking().catch(e => console.warn("追更检查", e)); };
    tick();
    document.addEventListener("visibilitychange", tick);
    const timer = window.setInterval(tick, 60_000);
    return () => { document.removeEventListener("visibilitychange", tick); window.clearInterval(timer); };
  }, [checkTracking]);
  // While locked, don't let management, history or toasts reveal a source
  // that is adult-marked or can't yet be classified.
  const greenIds=new Set(privacyGreen?plugins.filter(plugin=>!plugin.meta.mature).map(p=>p.meta.id):[]);
  const visibleLibrary=privacyGreen?library.filter(row=>greenIds.has(row.pluginId)):library;
  const visibleLikes=privacyGreen?likedEpisodes.filter(row=>greenIds.has(row.pluginId)):likedEpisodes;
  const visiblePlugins=privacyGreen?plugins.filter(p=>greenIds.has(p.meta.id)):plugins;
  const visibleAuth=privacyGreen&&authPrompt&&!greenIds.has(authPrompt.id)?null:authPrompt;
  return <Ctx.Provider value={{ plugins:visiblePlugins, sources, library:visibleLibrary, error: sourcesError || error, sourcesError, ready, libraryReady, reload, refreshLibrary, prefs, setPrefs, privacyGuard,privacyGreen,setPrivacyUnlocked,setPrivacyOption,put, likedEpisodes:visibleLikes, mergeMigrationLikes, toggleEpisodeLike, checkTracking, authPrompt:visibleAuth, clearAuth: () => setAuthPrompt(null), updates, refreshUpdates }}>{children}</Ctx.Provider>;
}
