import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { platform } from "./environment";
import type { CachedSeriesPlayback } from "./plugins/cachedEpisodeRows";
import { rememberHomeResume, type HomeResume } from "./plugins/homeWatchState";
import type {PrivacyVisit} from "./privacyPlayback";
import type { SourceStart } from "./plugins/sourceMatching";
export type Tab = "home" | "category" | "search" | "profile";
export type Theme = "dark" | "light";
export const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3];
const playbackRateKey = "hpp.playbackRate";
export type PageInput = { kind:"cached"; entry:CachedSeriesPlayback } | { kind: "plugins"; focusId?: string } | { kind: "settings" } | { kind: "media"; pluginId: string; mediaId: string; start?: SourceStart } | { kind: "categorySection"; pluginId: string; categoryId: string; title: string } | { kind: "section"; pluginId: string; sectionId: string; title?: string } | { kind: "live"; pluginId: string } | { kind: "articles"; pluginId: string } | { kind: "article"; pluginId: string; articleId: string } | { kind: "feed"; pluginId: string } | { kind: "recommendations"; pluginId: string };
export type Page = PageInput & { key: string };
export type AppViewSnapshot={tab:Tab;stack:Page[];fs:boolean;clean:boolean;locked:boolean;home?:HomeResume};
function read<T>(key: string, fallback: T): T { try { return JSON.parse(localStorage.getItem(key) || "null") ?? fallback; } catch { return fallback; } }
function useApplication() {
  const [theme, setTheme] = useState<Theme>(() => read<string>("hpp.theme", "dark") === "light" ? "light" : "dark");
  const [startPage, setStartPage] = useState<Tab>(() => { const value = read<string>("hpp.startPage", "home"); return ["home", "search", "category", "profile"].includes(value) ? value as Tab : "home"; });
  const [cardColumns, setCardColumns] = useState<number>(() => { const value = read<number>("hpp.cardColumns", 0); return [4, 5, 6, 7, 8].includes(value) ? value : 0; });
  const [tab, setTabRaw] = useState<Tab>(startPage), [stack, setStack] = useState<Page[]>([]);
  const [muteOnStartup, setMuteOnStartup] = useState(() => read<boolean>("hpp.startMuted", true) !== false);
  const [volume, setVolume] = useState(() => { const v = read("hpp.volume", 0.7); return typeof v === "number" && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.7; });
  const [playbackRate, setPlaybackRateRaw] = useState(() => {
    const value = read<number>(playbackRateKey, 1);
    return PLAYBACK_RATES.includes(value) ? value : 1;
  });
  const setPlaybackRate = useCallback((value: number) => {
    if (!PLAYBACK_RATES.includes(value)) return;
    setPlaybackRateRaw(value);
    try { localStorage.setItem(playbackRateKey, JSON.stringify(value)); }
    catch { setError("无法保存播放速度"); }
  }, []);
  const lastHoldRate = useRef(2);
  const privacyPlayback=useRef<(()=>PrivacyVisit|undefined)|null>(null);
  const homeHandoff = useRef<{ forced:boolean; fs:boolean; clean:boolean; locked:boolean } | null>(null);
  const [homeAdvance,setHomeAdvance] = useState(0);
  const [homeReturn,setHomeReturn] = useState<{serial:number;resume:HomeResume}|null>(null);
  const returnToHomeVideo=useCallback((resume:HomeResume)=>{
    rememberHomeResume(resume);
    setHomeReturn(previous=>({serial:(previous?.serial??0)+1,resume}));
    setTabRaw("home");setStack([]);
  },[]);
  const homeCompletedSeries = useRef<{pluginId:string;mediaId:string}|null>(null);
  const returnToHomeRecommendations = useCallback((pluginId:string, mediaId:string)=>{
    homeCompletedSeries.current={pluginId,mediaId};
    setTabRaw("home");setStack([]);setHomeAdvance(n=>n+1);
  },[]);
  const [watching, setWatching] = useState(false);
  const [muted, setMuted] = useState(muteOnStartup);
  const [playerLocked,setPlayerLocked]=useState(false);
  const [theater, setTheater] = useState(false), [fs, setFs] = useState(false), [clean, setClean] = useState(false);
  const [strictSecurity, setStrict] = useState(true), [strictSecurityReady, setSecurityReady] = useState(false), [securityPending, setPending] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    document.documentElement.classList.toggle("theme-light", theme === "light"); document.documentElement.style.colorScheme = theme;
    try { localStorage.setItem("hpp.theme", JSON.stringify(theme)); localStorage.setItem("hpp.startMuted", JSON.stringify(muteOnStartup)); localStorage.setItem("hpp.volume", JSON.stringify(volume)); } catch { setError("无法保存应用偏好"); }
  }, [theme, muteOnStartup, volume]);
  useEffect(() => {
    try { localStorage.setItem("hpp.startPage", JSON.stringify(startPage)); localStorage.setItem("hpp.cardColumns", JSON.stringify(cardColumns)); }
    catch { setError("无法保存应用偏好"); }
  }, [startPage, cardColumns]);
  useEffect(() => { void invoke<{strict_security:boolean}>("app_boot").then(v => { setStrict(v.strict_security); setSecurityReady(true); }).catch(() => setError("无法读取网络设置")); }, []);
  const setStrictSecurity = useCallback(async (strict: boolean) => { setPending(true); try { setStrict(await invoke<boolean>("security_set", { strict })); } finally { setPending(false); } }, []);
  const setTab = useCallback((tab: Tab) => { setTabRaw(tab); setStack([]); }, []);
  const push = useCallback((p: PageInput) => setStack(old => [...old, { ...p, key: crypto.randomUUID() }]), []);
  const replace = useCallback((p: PageInput) => setStack(old => [...old.slice(0, -1), { ...p, key: crypto.randomUUID() }]), []);
  const pop = useCallback(() => setStack(old => old.slice(0, -1)), []);
  const captureView=():AppViewSnapshot=>({tab,stack,fs,clean,locked:playerLocked});
  const restoreView=(view:AppViewSnapshot)=>{
    setTabRaw(view.tab);setStack(view.stack);setFs(view.fs);setClean(view.clean);setPlayerLocked(view.locked);
    setWatching(false);setHomeAdvance(0);homeHandoff.current=null;homeCompletedSeries.current=null;
    setHomeReturn(old=>view.home?{serial:(old?.serial??0)+1,resume:view.home}:null);
  };
  return {lastHoldRate,privacyPlayback,captureView,restoreView,playerLocked,setPlayerLocked,homeHandoff, homeAdvance, homeReturn, returnToHomeVideo, homeCompletedSeries, returnToHomeRecommendations, watching, setWatching, platform, theme, setTheme, startPage, setStartPage, cardColumns, setCardColumns, tab, setTab, stack, push, replace, pop, muteOnStartup, setMuteOnStartup, volume, setVolume, muted, setMuted, playbackRate, setPlaybackRate, theater, setTheater, fs, setFs, clean, setClean, strictSecurity, strictSecurityReady, securityPending, setStrictSecurity, error };
}
const Context = createContext<ReturnType<typeof useApplication>>(null!);
export const useStore = () => useContext(Context);
export function AppProvider({children}: {children: React.ReactNode}) { const value = useApplication(); return <Context.Provider value={value}>{children}</Context.Provider>; }
