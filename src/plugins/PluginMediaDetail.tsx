import {useQueuedSwipes} from "./useQueuedSwipes";
import { uniqueEpisodeLists, usePlayedEpisodes, notifyEpisodePlayed } from "./playedEpisodes";
import {recordPrivacyVisit,usePrivacyPlaybackProbe,type PrivacyVisit} from "../privacyPlayback";
import CollectionPoster from "./CollectionPoster";
import {captureVideoPosterStill,readVideoPosterStill,rememberVideoPosterStill,videoPosterKey} from "./VideoPosterStill";
import { useEffect, useMemo, useRef, useState } from "react";
import { useHost, libraryKey, likedEpisodeKey, type LocalProgress } from "./HostContext";
import { pluginCommand, pluginError, releaseMedia, onPluginAuthSuccess, onPluginAuthFailure, type InstalledPlugin, type PreparedMedia, type PlaybackChoices } from "./client";
import { NextEpisode } from './nextEpisode';
import { lowerPlaybackQuality } from "./adaptiveQuality";
import { playbackTiming } from './playbackTiming';
import { initialPlaybackSelection, rememberPlaybackSelection, type PlaybackSelection } from "./playbackSelection";
import { usePluginRequests } from "./usePluginRequests";
import {useHomeRecommendationLookahead,useSeasonLookahead,type SeasonTarget} from "./useSeasonLookahead";
import PluginPlayer from "./PluginPlayer";
import type { FeedPresentation } from "../components/Feed";
import { useAssetUrls } from "./MediaCards";
import RelatedWorks from "./RelatedWorks";
import { checkHomeMediaUrl } from "./homeMediaCheck";
import { hasSeasonHandoff, takeSeasonHandoff } from "./seasonHandoff";
import { crossWorkSeasonOf, crossesExplicitSeasons, findNextSeasonWork, nextVerifiedSeason, sameSeasonNeighbor } from "./seasonContinuation";
import type { Episode, MediaDetail, MediaItem, Page } from "./protocol";
import { Notice } from "./BrowsePages";
import CommentsPanel from "./CommentsPanel";
import MediaInteractions from "./MediaInteractions";
import { pluginProgressReporter } from "./progressReporter";
import SourceSwitcher from "./SourceSwitcher";
import type { SourceStart } from "./sourceMatching";
import ResolverChooser from "./ResolverChooser";
import ExternalPlayback from './ExternalPlayback';
import { useStore,type HomeWarmPreview } from "../store";
import { registerBackHandler } from "../back";
import { setMobileOrientation } from "../orientation";
import { isMobile } from "../environment";
import MediaDetailSheet from "./MediaDetailSheet";
import { clearHomeResume, findHomeContinuation, playbackEndAction, finishHomeEpisode, finishHomeTitle, rememberHomeResume, homeVisitPosition, appendPlaybackVisit, movePlaybackTrail, type HomeResume } from "./homeWatchState";
import { episodeInDetail, readEpisodeMetadata } from "./episodeMetadata";
import { homeTypeTags, recordHomeSourceExposure } from "./homeFeedback";
import { recordHomeDwell, watchDwell } from "./homeDwell";
import { cacheFraction, type CachedMedia } from "./mediaCache";
import { OFFLINE_QUEUE_CHANGED, cacheCurrentByDefault, enqueueOfflineEpisodes, offlineJob, readOfflineEpisodes, readOfflineProgress, rememberCacheCurrent, type OfflineWork } from "./offlineQueue";
import OfflineEpisodePanel from "./OfflineEpisodePanel";
import type { CheckedHomeMedia } from "./HomePlaybackProbe";
import { peekMetadata, readMetadata, storeMetadata } from './metadataCache';
import {playbackVisitEpisode,prepareVisitedPlayback,type ExactPlayback} from './visitedPlayback';

/** Only explicit season/episode identities can suggest alignment. Never infer from index. */
export function alignedEpisode(previous: Episode, episodes: Episode[]) {
  if (previous.episodeNumber === undefined) return undefined;
  const matches = episodes.filter(e => e.episodeNumber === previous.episodeNumber && e.season === previous.season);
  return matches.length === 1 ? matches[0] : undefined;
}
export default function PluginMediaDetail({ plugin: initialPlugin, mediaId: initialId, onBack, manage, active = true, start, onSwitch, presentation = {}, entryEpisodeId: initialEpisodeId, entryItem: initialItem, homeResume, homeArrival, homeHistory=false, historyPreviousVisits, takeHomeProbe, onHomeFailure, onPrepared, onPresentedFrame, stageSilently=false, holdUntilVisible=false }: {
  plugin: InstalledPlugin; mediaId: string; onBack?: () => void; manage: () => void; active?: boolean; presentation?: FeedPresentation; entryEpisodeId?: string; entryItem?: MediaItem; homeResume?: HomeResume; homeArrival?: boolean;
  homeHistory?:boolean; historyPreviousVisits?:readonly HomeResume[];
  takeHomeProbe?:()=>CheckedHomeMedia|undefined; onHomeFailure?:()=>void; onPrepared?:()=>void; onPresentedFrame?:()=>void; stageSilently?:boolean; holdUntilVisible?:boolean;
  start?: SourceStart; onSwitch: (pluginId: string, mediaId: string, start?: SourceStart) => void;
}) {
  const app = useStore();
  const viewActive = useRef(active); viewActive.current = active;
  const host = useHost(), request = usePluginRequests(), metadataRequest = usePluginRequests(), seasonRequest = usePluginRequests();
  const [continuousWork,setContinuousWork]=useState<{source:InstalledPlugin;id:string}>();
  const mediaId=continuousWork?.id??initialId;
  const activeSource=continuousWork&&host.sources.find(p=>p.meta.id===continuousWork.source.meta.id&&p.revision===continuousWork.source.revision);
  const plugin=activeSource??continuousWork?.source??initialPlugin;
  const initialWork=!continuousWork||continuousWork.id===initialId&&plugin.meta.id===initialPlugin.meta.id;
  const entryEpisodeId=initialWork?initialEpisodeId:undefined, entryItem=initialWork?initialItem:undefined;
  const [adoptSeasonPresentation] = useState(() => hasSeasonHandoff(start?.seasonHandoff));
  const [detail, setDetail] = useState<MediaDetail | null>(() => peekMetadata<MediaDetail>(plugin, 'media.getDetail', { id: mediaId }) || null), [error, setError] = useState("");
  const homePreview = presentation.mode === "preview";
  const [cacheMessage,setCacheMessage]=useState("");
  const [cacheKey,setCacheKey]=useState<string>(),[cachePercent,setCachePercent]=useState<number>();
  const [cacheAsk,setCacheAsk]=useState<false|"episode"|"series">(false);
  const cacheTimer=useRef<number|undefined>(undefined);
  useEffect(()=>()=>window.clearTimeout(cacheTimer.current),[]);
  const tellCacheStatus=(message:string,key?:string)=>{
    window.clearTimeout(cacheTimer.current);setCacheMessage(message);setCacheKey(key);setCachePercent(undefined);
    cacheTimer.current=window.setTimeout(()=>{setCacheMessage("");setCacheKey(undefined);setCachePercent(undefined);},2800);
  };
  useEffect(()=>{
    if(!cacheKey)return;
    let live=true, checking=false;
    const tick=()=>{
      if(!live||checking)return;
      const job=offlineJob(cacheKey);
      if(job?.phase==="done")setCachePercent(1);
      if(job?.phase==="error"){window.clearTimeout(cacheTimer.current);setCacheMessage("");setCacheKey(undefined);setCachePercent(undefined);return;}
      if(!job?.sessionId||job.phase!=="working")return;
      checking=true;
      void readOfflineProgress(job.sessionId).then(progress=>{if(live)setCachePercent(cacheFraction(progress));}).catch(()=>{}).finally(()=>{checking=false;});
    };
    tick();window.addEventListener(OFFLINE_QUEUE_CHANGED,tick);
    const timer=window.setInterval(tick,350);
    return ()=>{live=false;window.clearInterval(timer);window.removeEventListener(OFFLINE_QUEUE_CHANGED,tick);};
  },[cacheKey]);
  const [playIntent, setPlayIntent] = useState(0);
  const [autoReturn,setAutoReturn] = useState<{serial:number;episode?:Episode;season?:number;workTitle?:string;work?:boolean;manual?:boolean}>({serial:0});
  const pendingSeason = useRef<PreparedMedia | undefined>(undefined);
  const autoEpisodeAction=useRef<(()=>void)|undefined>(undefined), manualAdvanceRequested=useRef(false);
  const autoNavigation = useRef(0), seasonProbe = useRef<AbortController | undefined>(undefined);
  const discardSeason = () => {
    autoNavigation.current++;
    autoEpisodeAction.current=undefined;manualAdvanceRequested.current=false;
    seasonRequest.cancelAll();
    seasonProbe.current?.abort();
    seasonProbe.current = undefined;
    if (pendingSeason.current) releaseMedia(pendingSeason.current.sessionId);
    pendingSeason.current = undefined;
  };
  const [restoringEnd,setRestoringEnd]=useState(!!homeResume?.ended),[naturalEnd,setNaturalEnd]=useState(false),[restorePaused,setRestorePaused]=useState(false);
  const terminalVisit=useRef<HomeResume | undefined>(homeResume?.ended?homeResume:undefined);
  const playbackTrail=useRef<readonly HomeResume[]>(start?.playbackTrail??historyPreviousVisits??[]), forwardTrail=useRef<readonly HomeResume[]>([]);
  const internalCommit=useRef(false), trailBusy=useRef(false), inlineArchive=useRef<string | undefined>(homeResume?.cachedId);
  const releaseAfterCommit=useRef<string[]>([]);
  const eligibleSource=(id:string,revision?:string)=>latestHost.current.sources.find(p=>p.meta.id===id&&(!revision||revision===p.revision)&&
    (!latestHost.current.privacyGreen||!p.meta.mature)&&(!homePreview||!latestHost.current.prefs.homeAdultOnly||!!p.meta.mature));
  const extendTrail=(visit=terminalVisit.current??neutralDeparture.current??navigationVisit())=>appendPlaybackVisit(playbackTrail.current,visit);
  const advanceRecommendation = (manual=false) => {
    if(!manual&&!latestHost.current.prefs.autoNext)return;
    const previous=terminalVisit.current??neutralDeparture.current??navigationVisit(), trail=extendTrail(previous), ticket=autoNavigation.current;
    autoEpisodeAction.current=()=>{
      autoEpisodeAction.current=undefined;
      if(ticket!==autoNavigation.current||!viewActive.current||(!manual&&!latestHost.current.prefs.autoNext)){app.homeHandoff.current=null;return;}
      if(previous)presentation.onVisit?.(previous);
      const onCommit=manual&&fullPlayback?()=>markManualCompletion():undefined;
      if(homePreview){
        if(presentation.onHistoryNext){onCommit?.();presentation.onHistoryNext();}
        else if(presentation.onRecommend)presentation.onRecommend(trail,manual,onCommit,manual?queuedSwipes.handoff:undefined);else presentation.onNext?.();
        setNeutralAdvance(false);
      }else app.returnToHomeRecommendations(plugin.meta.id,mediaId,trail,pinnedRecommendation.current,onCommit,manual?queuedSwipes.handoff:undefined);
    };
    setAutoReturn(old=>({serial:old.serial+1,manual}));
  };
  const [fullPlayback, setFullPlayback] = useState(!!start||!!homeResume?.openFull);
  const [detailOpen, setDetailOpen] = useState((!homePreview && !start)||!!homeResume?.openDetails);
  const [detailMotion, setDetailMotion] = useState<"drag" | "settle" | "open" | null>(null);
  const detailSurface = useRef<HTMLDivElement>(null), detailTimer = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!active) { clearTimeout(detailTimer.current); detailTimer.current = undefined; setDetailMotion(null); }
  }, [active]);
  useEffect(() => () => { clearTimeout(detailTimer.current); discardSeason(); }, []);
  useEffect(() => { if (!active || detailOpen) discardSeason(); }, [active, detailOpen]);
  useEffect(() => { if (!detailOpen && detailMotion === "open") setDetailMotion(null); }, [detailOpen, detailMotion]);
  const [detailRound, setDetailRound] = useState(0);
  const [playbackRetry,setPlaybackRetry]=useState(0);
  const [needsDetail, setNeedsDetail] = useState(homeHistory || !entryEpisodeId || !homePreview || !!homeResume?.playlistId);
  const [episodePage, setEpisodePage] = useState(0);
  const playbackRequested = homePreview || fullPlayback;
  const [uiLeaving,setUiLeaving]=useState(false);
  const [uiArrival,setUiArrival]=useState<"home"|"play"|undefined>(homeArrival?"home":start?"play":undefined);
  const leaveTimer=useRef<number|undefined>(undefined);
  useEffect(()=>()=>window.clearTimeout(leaveTimer.current),[]);
  useEffect(()=>{
    if(!uiArrival)return;
    const timer=window.setTimeout(()=>setUiArrival(undefined),285);
    return()=>window.clearTimeout(timer);
  },[uiArrival]);
  const finishLeavePlayback = () => {
    leaveTimer.current=undefined;setUiLeaving(false);
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    if (presentation.fullscreenScope) presentation.fullscreenScope.current = false;
    if (isMobile) void setMobileOrientation(false).catch(() => {});
    const returnToDetails=!homePreview && (app.tab==="category" || app.tab==="search");
    if(homePreview)setUiArrival("home");
    setDetailOpen(returnToDetails); setFullPlayback(false); app.setFs(false); app.setClean(false); app.setTheater(false); app.setPlayerLocked(false);
    if (!homePreview && app.tab==="profile") { onBack?.(); return; }
    if (!homePreview && !returnToDetails) {
      const playing=current.current, item=detail || entryItem || entry?.item;
      if(playing && item) app.returnToHomeVideo({pluginId:plugin.meta.id,item,episodeId:playing.ep.id,playlistId:playing.playlistId,positionSec:Math.max(0,position.current)});
      else app.setTab("home");
    }
  };
  const returnHomeUiOnly=fullPlayback&&(homePreview||app.tab==="home");
  const leavePlayback = () => {
    if(leaveTimer.current!==undefined)return;
    discardSeason();
    const moving=detailSurface.current?.closest('[data-hg-back-slide="settle"]');
    if(!isMobile || !fullPlayback || moving || !returnHomeUiOnly || matchMedia("(prefers-reduced-motion: reduce)").matches){
      finishLeavePlayback();return;
    }
    setUiLeaving(true);
    leaveTimer.current=window.setTimeout(finishLeavePlayback,185);
  };
  const leaveRef = useRef(leavePlayback); leaveRef.current = leavePlayback;
  useEffect(() => { if (!fullPlayback || !active) return; app.setWatching(true); return () => app.setWatching(false); }, [fullPlayback, active]);
  useEffect(() => { if (!fullPlayback || !active) return; return registerBackHandler(() => {
    if (document.querySelector(".desktop-dock-panel.is-open")) return false;
    leaveRef.current(); return true;
  }); }, [fullPlayback, active]);
  const openDetail = () => { discardSeason(); setNeedsDetail(true); setDetailOpen(true); };
  const detailDirection = -1 as const;
  const detailSwipe = {
    direction: detailDirection,
    move(distance: number) {
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      detailSurface.current?.style.setProperty("--hg-detail-x", `max(0px, calc(100% - ${distance}px))`);
      if (detailMotion !== "drag") setDetailMotion("drag");
    },
    finish(commit: boolean) {
      if (detailTimer.current !== undefined) return;
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
        setDetailMotion(null);
        if (commit) openDetail();
        return;
      }
      setDetailMotion("settle");
      detailSurface.current?.style.setProperty("--hg-detail-x", commit ? "0px" : "100%");
      detailTimer.current = window.setTimeout(() => {
        detailTimer.current = undefined;
        setDetailMotion(commit ? "open" : null);
        if (commit) openDetail();
      }, 205);
    },
    locked: () => detailTimer.current !== undefined,
  };
  const [playlist, setPlaylist] = useState(""), [episode, setEpisode] = useState<Episode | null>(null);
  const [confirmedEntry,setConfirmedEntry] = useState<Awaited<ReturnType<typeof readEpisodeMetadata>>>();
  const episodeInfoId = homeResume?.episodeId || entryEpisodeId;
  useEffect(()=>{
    if(!homePreview || !active || !episodeInfoId || episode?.id!==episodeInfoId) return;
    let live=true;
    void readEpisodeMetadata(plugin,mediaId,episodeInfoId,homeResume?.playlistId,()=>live).then(info=>{if(live)setConfirmedEntry(info);}).catch(()=>{});
    return ()=>{live=false;};
  },[homePreview,active,episodeInfoId,episode?.id,plugin.meta.id,plugin.revision,mediaId,homeResume?.playlistId]);
  const [media, setMedia] = useState<PreparedMedia | null>(null), [busy, setBusy] = useState(false);
  const readyCallback=useRef(onPrepared);readyCallback.current=onPrepared;
  useEffect(()=>{if(active&&holdUntilVisible&&media?.url&&!media.choices.external&&!busy)readyCallback.current?.();},
    [active,holdUntilVisible,media,busy]);
  const [choices, setChoices] = useState<PreparedMedia["choices"] | null>(null);
  const [switching, setSwitching] = useState(false), startedFromSource = useRef(false);
  const selection = useRef(initialPlaybackSelection(plugin.meta.id));
  const attempted = useRef(new Set<string>()), qualityAttempted = useRef(new Set<string>()), manualQuality=useRef(false);
  const sequence = useRef(0), position = useRef(0), refreshed = useRef(false), current = useRef<{ ep: Episode; playlistId?: string } | null>(null);
  const detailRef = useRef<MediaItem | null>(detail || entryItem || null), latestHost = useRef(host); detailRef.current = detail || entryItem || null; latestHost.current = host;
  const session = useRef<PreparedMedia | null>(null), lastSave = useRef(0);
  const completed = useRef(false), startedCurrent = useRef(false), progressWrite = useRef(Promise.resolve());
  const failedWhileHidden = useRef(false);
  const transitioning = useRef(false), bufferAhead = useRef(0), playing = useRef(false);
  const durationRef = useRef(0), pagePending = useRef(''), pausedByViewer=useRef(false);
  const prefetch = useMemo(() => new NextEpisode({
    prepare: (params, requestId) => pluginCommand<PreparedMedia>('media.prepare', { ...params, requestId }, { notifyAuth: false }),
    cancel: requestId => { void pluginCommand('cancel', { requestId }).catch(() => {}); },
    release: releaseMedia,
    warm: async (media, params, signal) => {
      if (!viewActive.current || !playing.current || document.hidden || signal.aborted) return false;
      const args = params.args as { playlistId?: string; episodeId: string };
      const saved = await pluginCommand<LocalProgress | null>('library.progress.get', { pluginId: plugin.meta.id, mediaId, playlistId: args.playlistId, episodeId: args.episodeId });
      if (!viewActive.current || !playing.current || document.hidden || signal.aborted) return false;
      const result = await pluginCommand<{ bytes: number }>('media.preload', { sessionId: media.sessionId, positionSec: saved?.positionSec || 0 });
      return result.bytes > 0;
    },
    stopWarm: sessionId => { void pluginCommand('media.preload.cancel', { sessionId }).catch(() => {}); },
    activate: sessionId => pluginCommand('media.activity', { sessionId, playing: true }),
  }), [plugin.meta.id, plugin.revision, mediaId]);
  const environmentKey = JSON.stringify(host.plugins.map(p => [p.meta.id, p.revision, p.enabled, p.endpoint?.url]));
  const preparationKey = (ep: Episode, listId: string | undefined, chosen: PlaybackSelection) => JSON.stringify([environmentKey, mediaId, listId, ep.id, chosen]);
  useEffect(() => {
    const clear = () => prefetch.clear();
    const hidden = () => { if (document.hidden) clear(); };
    const success = onPluginAuthSuccess(clear), failure = onPluginAuthFailure(clear);
    window.addEventListener('hpp.changed', clear); document.addEventListener('visibilitychange', hidden);
    return () => { clear(); success(); failure(); window.removeEventListener('hpp.changed', clear); document.removeEventListener('visibilitychange', hidden); };
  }, [prefetch, environmentKey]);
  useEffect(() => { if (!active || !fullPlayback || detailOpen) prefetch.clear(); }, [active, fullPlayback, detailOpen, prefetch]);
  const entry = host.library.find(e => libraryKey(e.pluginId, e.mediaId) === libraryKey(plugin.meta.id, mediaId));
  const playedEpisode = usePlayedEpisodes(plugin.meta.id, mediaId, active && !!detail);
  const canPlay = (!continuousWork||!!activeSource) && plugin.enabled && ["ready", "unloaded"].includes(plugin.status);
  const progress = useMemo(() => pluginProgressReporter(plugin.meta.id, mediaId, plugin.methods.includes("progress.report")), [plugin.meta.id, mediaId, plugin.revision]);
  useEffect(() => () => progress.pause(), [progress]);
  useEffect(()=>{const c=current.current;if(internalCommit.current&&c)progress.select(c.ep.id,position.current);},[progress]);
  const save = async () => {
    const c = current.current, d = detailRef.current, done = completed.current, played = startedCurrent.current, seconds = done ? 0 : position.current;
    if (!c || !d || (!played&&!done&&!session.current) || (terminalVisit.current?.ended && !startedCurrent.current)) return;
    const verified = c.playlistId ? c.ep : (confirmedEntry?.match?.id===c.ep.id ? confirmedEntry.match : episodeInDetail(detail,c.ep.id));
    const duration = durationRef.current || c.ep.durationSec || verified?.durationSec;
    // A pause/timeupdate already in flight cannot restore the old playhead after completion.
    const write = progressWrite.current.then(async () => {
      await pluginCommand("library.put", { pluginId: plugin.meta.id, item: d });
      await pluginCommand("library.progress.set", { pluginId: plugin.meta.id, mediaId, playlistId: c.playlistId, episodeId: c.ep.id, episodeNumber: verified?.episodeNumber ?? verified?.index, positionSec: seconds, durationSec: duration, completed: done, played });
    });
    progressWrite.current = write.catch(() => {});
    await write;
    if (played) notifyEpisodePlayed(plugin.meta.id,mediaId,c.playlistId,c.ep.id);
    await latestHost.current.refreshLibrary();
  };
  function markManualCompletion(){
    const c=current.current;
    if(!c||!startedCurrent.current||completed.current)return;
    completed.current=true;progress.end();
    finishHomeEpisode(plugin.meta.id,mediaId,c.ep.id);clearHomeResume(plugin.meta.id,mediaId,c.ep.id);
    void save().catch(e=>setError(pluginError(e)));
  }
  const saveRef = useRef(save); saveRef.current = save;
  useEffect(() => { if (detail) storeMetadata(plugin, 'media.getDetail', { id: mediaId }, detail); }, [detail]);
  useEffect(() => {
    if (!needsDetail) return;
    let live = true;
    void metadataRequest.read<MediaDetail>(plugin, 'media.getDetail', { id: mediaId }, detailRound > 0).then(d => {
      if (!live) return;
      setDetail(d);
      const liveList = d.playlists.find(p => p.id === current.current?.playlistId) ||
        d.playlists.find(p => p.episodes.some(ep => ep.id === current.current?.ep.id));
      const chosenList = liveList || d.playlists.find(p => p.id === (homeResume?.playlistId ?? entry?.lastProgress?.playlistId)) || d.playlists[0];
      setPlaylist(chosenList?.id || "");
      if (liveList && current.current) {
        const liveEpisode = liveList.episodes.find(ep => ep.id === current.current!.ep.id);
        if (liveEpisode) setEpisode(liveEpisode);
      }
      if (entry?.tracking) void host.put(plugin.meta.id, d).catch(e => setError(pluginError(e)));
    }).catch(e => { if (live && e?.code !== 'CANCELLED') setError(pluginError(e)); });
    return () => { live = false; };
  }, [plugin.meta.id, plugin.revision, mediaId, metadataRequest, needsDetail, detailRound]);
  useEffect(() => () => { autoStarted.current=false; startedFromSource.current=false; sequence.current++; if (session.current) releaseMedia(session.current.sessionId);releaseAfterCommit.current.splice(0).forEach(releaseMedia); void saveRef.current().catch(() => {}); }, []);
  useEffect(()=>{releaseAfterCommit.current.splice(0).forEach(releaseMedia);},[media]);
  useEffect(() => {
    if (!active || !canPlay) {
      if (!session.current || !canPlay) { autoStarted.current = false; startedFromSource.current = false; }
      progress.pause();
      sequence.current++; request.cancelAll();
      transitioning.current = false;
      setBusy(false);
      if (!canPlay) { if (session.current) releaseMedia(session.current.sessionId); session.current = null; setMedia(null); }
      void saveRef.current().catch(e => setError(pluginError(e)));
    } else if (current.current && playbackRequested && (failedWhileHidden.current || !session.current || (session.current.playback.expiresAt && session.current.playback.expiresAt <= Date.now() + 5000))) {
      autoStarted.current = true;
      failedWhileHidden.current = false;
      void play(current.current.ep, 'refresh', current.current.playlistId);
    }
  }, [active, canPlay]);
  const play = async (ep: Episode, reason: "play" | "refresh" | "switch" | "fallback" | "quality" = "play", listId: string | undefined = playlist || undefined, chosen = selection.current, proposedPosition?: number, checkedMedia?: PreparedMedia, onCommit?:()=>void) => {
    if (!viewActive.current || !canPlay) { if (checkedMedia) releaseMedia(checkedMedia.sessionId); return; }
    discardSeason();
    if(terminalVisit.current&&terminalVisit.current.episodeId!==ep.id){terminalVisit.current=undefined;setRestoringEnd(false);setRestorePaused(false);setNaturalEnd(false);}
    const n = ++sequence.current;
    const started = performance.now();
    const previousSelection=selection.current;
    setBusy(true); setError(""); if(reason!=="quality")setChoices(null); transitioning.current = reason !== 'refresh';
    if (reason !== 'refresh') { playing.current = false; progress.pause(); }
    const sameEpisode = current.current?.ep.id === ep.id && current.current.playlistId === listId;
    if (reason !== "refresh") { void save().catch(() => {}); request.cancelAll(); }
    const readSavedProgress = () => request<LocalProgress | null>('library.progress.get', { pluginId: plugin.meta.id, mediaId, playlistId: listId, episodeId: ep.id });
    if (n !== sequence.current) return;
    setEpisode(ep);
    const previousSession = session.current;
    try {
      if (reason === "play" && !checkedMedia) {
        setChoices(null);
        chosen = { ...chosen, streamIndex: 0, resolverStreamIndex: 0 };
      }
      if (reason === "switch") refreshed.current = false;
      if (reason === "play" || reason === "switch") { attempted.current.clear(); qualityAttempted.current.clear(); }
      if (reason === "play") manualQuality.current=false;
      selection.current = chosen;
      const { serverId, ...options } = chosen;
      let openedArchive:string|undefined;
      const prepared = async () => {
        if (checkedMedia) return checkedMedia;
        if(homePreview && reason==="play" && (homeHistory||homeResume?.cachedId && homeResume.episodeId===ep.id && homeResume.playlistId===listId)){
          try{
            const archives=await request<CachedMedia[]>("media.offline.list",{},1500,{notifyAuth:false});
            const exact=archives.filter(row=>row.pluginId===plugin.meta.id&&row.mediaId===mediaId&&row.episodeId===ep.id&&
              (!row.playlistId||row.playlistId===listId));
            const archive=exact.find(row=>row.id===homeResume?.cachedId)??(homeHistory&&exact.length===1?exact[0]:undefined);
            if(n===sequence.current&&archive){
              const local=await request<PreparedMedia>("media.offline.open",{id:archive.id},4000,{notifyAuth:false});
              openedArchive=archive.id;return local;
            }
          }catch(error){if(n!==sequence.current||(error as {code?:string}).code==="CANCELLED")throw error;}
        }
        if (reason === 'play') {
          const cached = await prefetch.take(preparationKey(ep, listId, chosen));
          if (cached) { playbackTiming(cached.sessionId, 'prepared-hit', started); return cached; }
        } else prefetch.clear();
        if (n !== sequence.current) throw { code: 'CANCELLED' };
        if (reason === 'refresh' && previousSession) return request<PreparedMedia>('media.refresh', { sessionId: previousSession.sessionId, version: previousSession.version });
        return request<PreparedMedia>("media.prepare", { id: plugin.meta.id, ...options, args: { mediaId, episodeId: ep.id, playlistId: listId, serverId, reason: reason === "refresh" ? "refresh" : "play" } });
      };
      const [preparedResult, savedResult] = await Promise.allSettled([
        prepared(),
        reason === 'play' && proposedPosition===undefined ? (sameEpisode ? progressWrite.current.then(() => n === sequence.current ? readSavedProgress() : null) : readSavedProgress()) : Promise.resolve(null),
      ]);
      if (preparedResult.status === 'rejected') throw preparedResult.reason;
      const r = preparedResult.value;
      if (savedResult.status === 'rejected' && !checkedMedia && !openedArchive) { releaseMedia(r.sessionId); throw savedResult.reason; }
      if (n !== sequence.current) { if (r.sessionId !== previousSession?.sessionId) releaseMedia(r.sessionId); return; }
      if (reason === 'play') {
        if(!sameEpisode)onCommit?.();
        completed.current = false; startedCurrent.current = false;
        position.current = proposedPosition ?? (savedResult.status==='fulfilled' ? savedResult.value?.positionSec : 0) ?? 0; refreshed.current = false;
        progress.select(ep.id, position.current);
        current.current = { ep, playlistId: listId };
        inlineArchive.current=openedArchive;
      }
      if(!openedArchive)selection.current = rememberPlaybackSelection(r, chosen);
      r.requestedAt = started;
      session.current = r; setMedia(r); setChoices(r.choices);
      bufferAhead.current = 0; durationRef.current = 0; playing.current = false;
      if (previousSession && previousSession.sessionId !== r.sessionId) releaseMedia(previousSession.sessionId);
      playbackTiming(r.sessionId, 'prepared', started);
      void save().catch(e => setError(pluginError(e)));
      return r.choices.resolverRoute;
    } catch (e) {
      if (n !== sequence.current) return;
      if(reason==="quality"){selection.current=previousSelection;return;}
      if(homePreview && !fullPlayback)onHomeFailure?.();
      setEpisode(current.current?.ep || ep); setError(pluginError(e));
      const available = (e as { playbackChoices?: PreparedMedia["choices"] })?.playbackChoices;
      if (available) setChoices(available);
      if (available?.external) {
        if (session.current) releaseMedia(session.current.sessionId);
        session.current = null; setMedia(null); setEpisode(ep);
        current.current = { ep, playlistId: listId };
      }
    } finally { if (n === sequence.current) { transitioning.current = false; setBusy(false); } }
  };
  useEffect(() => {
    if (!start || internalCommit.current || !active || !canPlay || startedFromSource.current || (!detail && start.playlistId)) return;
    startedFromSource.current = true;
    if (!start.playlistId || !detail) {
      const match = detail?.playlists.flatMap(list => list.episodes).find(ep => ep.id === start.episodeId);
      void play(match || { id:start.episodeId, index:1 }, "play", undefined, selection.current, start.positionSec)
        .catch(e=>setError(pluginError(e)));
      return;
    }
    let live = true;
    void (async () => {
      let list = detail.playlists.find(p => p.id === start.playlistId);
      const cursors = new Set<string>();
      while (list && !list.episodes.some(e => e.id === start.episodeId) && list.next && !cursors.has(list.next) && plugin.methods.includes("media.listEpisodes")) {
        cursors.add(list.next);
        const page = await metadataRequest.read<Page<Episode>>(plugin, 'media.listEpisodes', { mediaId, playlistId: list.id, cursor: list.next, limit: 100 });
        if (!live) return;
        const ids = new Set(list.episodes.map(e => e.id));
        list = { ...list, next: page.next, episodes: [...list.episodes, ...page.items.filter(e => { if (ids.has(e.id)) return false; ids.add(e.id); return true; })] };
      }
      if (!live) return;
      const ep = list?.episodes.find(e => e.id === start.episodeId);
      if (!list || !ep || ep.locked) { setError("候选分集已变化或不可播放，请重新选择分集。"); return; }
      const loadedList = list;
      setDetail(old => old && ({ ...old, playlists: old.playlists.map(p => p.id === loadedList.id ? loadedList : p) }));
      const verified = takeSeasonHandoff(start.seasonHandoff, plugin.meta.id, mediaId, ep.id, list.id);
      setPlaylist(list.id); void play(ep, "play", list.id, verified?.selection ?? selection.current, start.positionSec, verified?.media);
    })().catch(e => { if (live) setError(pluginError(e)); });
    return () => { live = false; };
  }, [start, !!detail, active, canPlay]);
  const autoStarted = useRef(false);
  useEffect(() => {
    if (internalCommit.current || !playbackRequested || (!detail && !homeResume?.cachedId && (!entryEpisodeId && !homeResume || !!homeResume?.playlistId)) || start || !active || !canPlay || autoStarted.current) return;
    autoStarted.current = true;
    const checked=homePreview&&!homeResume ? takeHomeProbe?.() : undefined;
    if(checked) {
      if(checked.playlistId)setPlaylist(checked.playlistId);
      void play(checked.ep,"play",checked.playlistId,checked.selection,undefined,checked.media);
      return;
    }
    if (homePreview && homeResume && (homeResume.cachedId || !homeResume.playlistId)) {
      const localEpisode=episodeInDetail(detail,homeResume.episodeId,homeResume.playlistId);
      if(homeResume.playlistId)setPlaylist(homeResume.playlistId);
      void play(localEpisode??{ id:homeResume.episodeId,index:1 }, "play", homeResume.playlistId, selection.current, homeResume.positionSec);
      return;
    }
    if (homePreview && entryEpisodeId && !homeResume) { void play({ id: entryEpisodeId, index: 1 }, "play", undefined); return; }
    if (!detail) return;
    let live = true;
    void (async () => {
      const resume = homePreview ? homeResume : entry?.lastProgress;
      let list = detail.playlists.find(p => p.id === resume?.playlistId) || detail.playlists[0];
      if (!list) { if(homePreview&&!fullPlayback)onHomeFailure?.();setError("暂无可播放分集"); return; }
      const wanted = resume?.episodeId || entryEpisodeId;
      const cursors = new Set<string>();
      while ((!list.episodes.length || (wanted && !list.episodes.some(e => e.id === wanted))) && list.next && !cursors.has(list.next) && plugin.methods.includes("media.listEpisodes")) {
        cursors.add(list.next);
        const page = await metadataRequest.read<Page<Episode>>(plugin, 'media.listEpisodes', {mediaId,playlistId:list.id,cursor:list.next,limit:100});
        if (!live) return;
        const known = new Set(list.episodes.map(e=>e.id));
        list={...list,next:page.next,episodes:[...list.episodes,...page.items.filter(e=>!known.has(e.id))]};
      }
      if (!live) return;
      const loaded = list;
      setDetail(old=>old && ({...old,playlists:old.playlists.map(p=>p.id===loaded.id?loaded:p)}));
      const first=list.episodes.find(e=>e.id===wanted) || list.episodes[0];
      setPlaylist(list.id);
      if (!first || first.locked) { if(homePreview&&!fullPlayback)onHomeFailure?.();setError(first?.lockReason || "请选择可播放的分集"); return; }
      void play(first,"play",list.id,selection.current,homeResume?.episodeId===first.id ? homeResume.positionSec : undefined);
    })().catch(e=>{if(live){if(homePreview&&!fullPlayback)onHomeFailure?.();setError(pluginError(e));}});
    return()=>{live=false;};
  }, [!!detail, start, active, canPlay, playbackRequested,playbackRetry]);
  const selectPlayback = (update: Partial<PlaybackSelection>, pinQuality = false) => {
    manualQuality.current=pinQuality;
    const c = current.current; if (c) void play(c.ep, "switch", c.playlistId, { ...selection.current, ...update });
  };
  const adaptQuality=()=>{
    const c=current.current, loaded=session.current;
    if(!active||!c||!loaded||busy||transitioning.current||completed.current||manualQuality.current||!host.prefs.playbackFallback)return;
    const step=lowerPlaybackQuality(loaded.choices,qualityAttempted.current);
    if(!step)return;
    qualityAttempted.current.add(step.key);
    void play(c.ep,"quality",c.playlistId,{...selection.current,...step.update});
  };
  const failed = (reason?:string) => {
    if (busy) return;
    if (!active) { failedWhileHidden.current = true; return; }
    const c = current.current; if (!c) return;
    if (!refreshed.current) { refreshed.current = true; void play(c.ep, "refresh", c.playlistId); }
    else {
      const key = (s: PlaybackSelection) => JSON.stringify([s.serverId, s.streamIndex, s.resolverId, s.resolverStreamIndex]);
      attempted.current.add(key(selection.current));
      const alternatives: PlaybackSelection[] = [];
      if (choices?.resolver) for (const stream of choices.resolver.streams) alternatives.push({ ...selection.current, resolverStreamIndex: stream.index });
      if (choices) for (const stream of choices.source.streams) {
        if (stream.index !== selection.current.streamIndex) alternatives.push({ ...selection.current, streamIndex: stream.index, resolverStreamIndex: 0 });
      }
      const next = host.prefs.playbackFallback && alternatives.find(s => !attempted.current.has(key(s)));
      if (next) { attempted.current.add(key(next)); void play(c.ep, "fallback", c.playlistId, next); }
      else {
        if(homePreview && !fullPlayback)onHomeFailure?.();
        setError(`${reason||"播放失败"}。已尝试可用线路，可手动切换或重试。`);
      }
    }
  };
  const currentList = detail?.playlists.find(p => p.id === playlist);
  const more = async () => {
    if (!currentList?.next) return; setBusy(true);
    try {
      const result = await metadataRequest.read<Page<Episode>>(plugin, 'media.listEpisodes', { mediaId, playlistId: playlist, cursor: currentList.next, limit: 100 });
      setDetail(d => d ? { ...d, playlists: d.playlists.map(p => p.id === playlist ? { ...p, episodes: [...p.episodes, ...result.items.filter(e => !p.episodes.some(old => old.id === e.id))], next: result.next } : p) } : d);
    } catch (e) { setError(pluginError(e)); } finally { setBusy(false); }
  };
  const chooseList = (id: string) => {
    setEpisodePage(0); setPlaylist(id); const old = current.current?.ep, list = detail?.playlists.find(p => p.id === id);
    const aligned = old && list && alignedEpisode(old, list.episodes);
    if (aligned) { setEpisode(aligned); setError("已按季集编号定位，请选择分集播放。"); }
    else { setEpisode(null); if (old) setError("无法唯一对齐季集编号，请重新选集。"); }
  };
  const resume = entry?.lastProgress;
  const cover = detail?.cover || entryItem?.cover;
  const poster = useAssetUrls(plugin.meta.id, cover ? [cover] : [])[0];
  const posterKey=videoPosterKey(plugin,mediaId);
  const [firstFrame,setFirstFrame]=useState<{key:string;url:string}>();
  const still=(firstFrame?.key===posterKey?firstFrame.url:undefined)??readVideoPosterStill(posterKey);
  const playbackPoster=poster||still;
  const capturePoster=(video:HTMLVideoElement)=>{
    if(poster||still||!active||media?.format!=="progressive"||position.current>.25||video.currentTime>.25)return;
    const url=captureVideoPosterStill(video);
    if(url){rememberVideoPosterStill(posterKey,url);setFirstFrame({key:posterKey,url});}
  };
  const episodeSlot=currentList?.episodes.findIndex(e=>e.id===episode?.id)??-1;
  const previousEpisode=episodeSlot>0?currentList?.episodes[episodeSlot-1]:undefined;
  const nextEpisode=episodeSlot>=0?currentList?.episodes[episodeSlot+1]:undefined;
  const prepareNext = () => {
    if (!active || document.hidden || !fullPlayback || detailOpen || busy || !playing.current || !currentList || !session.current || current.current?.playlistId !== currentList.id || current.current?.ep.id !== episode?.id || bufferAhead.current < Math.min(12, durationRef.current > 0 ? Math.max(2,durationRef.current-position.current-.2) : 12)) return;
    if (!nextEpisode && currentList.next && plugin.methods.includes('media.listEpisodes')) {
      const cursor = currentList.next, listId = currentList.id;
      if (pagePending.current === JSON.stringify([listId, cursor])) return;
      pagePending.current = JSON.stringify([listId, cursor]);
      void metadataRequest.read<Page<Episode>>(plugin, 'media.listEpisodes', { mediaId, playlistId: listId, cursor, limit: 100 }).then(page => {
        setDetail(d => d && ({ ...d, playlists: d.playlists.map(p => p.id !== listId || p.next !== cursor ? p : {
          ...p, next: page.next === cursor ? null : page.next,
          episodes: [...p.episodes, ...page.items.filter(e => !p.episodes.some(old => old.id === e.id))],
        }) }));
      }).catch(() => {});
      return;
    }
    if (!nextEpisode || nextEpisode.locked) return;
    const chosen = { ...selection.current, streamIndex: 0, resolverStreamIndex: 0 };
    const { serverId, ...options } = chosen;
    prefetch.offer(preparationKey(nextEpisode, currentList.id, chosen), { id: plugin.meta.id, ...options,
      args: { mediaId, episodeId: nextEpisode.id, playlistId: currentList.id, serverId, reason: 'preload' },
    }, durationRef.current > 0 && durationRef.current - position.current < 60);
  };
  const advancing = useRef(false);
  const previousVisit=[...playbackTrail.current].reverse().find(v=>eligibleSource(v.pluginId,v.playback?.revision));
  const followingVisit=forwardTrail.current.find(v=>eligibleSource(v.pluginId,v.playback?.revision));
  const corresponds=(visit:HomeResume|undefined,ep:Episode,listId?:string)=>!!visit&&visit.pluginId===plugin.meta.id&&
    visit.item.id===mediaId&&visit.episodeId===ep.id&&(visit.playlistId??"")===(listId??"");
  const canonicalPrevious=episode&&sameSeasonNeighbor(currentList,episode.id,-1);
  const canonicalNext=episode&&sameSeasonNeighbor(currentList,episode.id,1);
  const seasonHint=useSeasonLookahead(plugin,detail,currentList,episode?.id,active&&canPlay&&!detailOpen);
  const seasonHintPoster=useAssetUrls(plugin.meta.id,seasonHint.target?.detail.cover?[seasonHint.target.detail.cover]:[])[0];
  const [incomingSeason,setIncomingSeason]=useState<SeasonTarget&{resume?:boolean;playhead?:number}>();
  const queuedSwipes=useQueuedSwipes();
  const warmRecommendation=useHomeRecommendationLookahead(plugin,detail,episode??undefined,active&&canPlay&&fullPlayback&&!homePreview&&!detailOpen&&
    !!episode&&currentList?.episodes.at(-1)?.id===episode.id&&!currentList?.next&&!seasonHint.target&&!followingVisit);
  const recommendedPreview=!seasonHint.pending&&!seasonHint.target?warmRecommendation:undefined;
  const pinnedRecommendation=useRef<HomeWarmPreview|undefined>(undefined);
  const [neutralAdvance,setNeutralUi]=useState(false);
  const neutralActive=useRef(false);
  const setNeutralAdvance=(next:boolean)=>{neutralActive.current=next;setNeutralUi(next);};
  const [neutralRetry,setNeutralRetry]=useState(false);
  const neutralResolved=useRef(false), neutralStartedHandoff=useRef(false), neutralDeparture=useRef<HomeResume|undefined>(undefined);
  const beginNeutral=()=>{pinnedRecommendation.current=recommendedPreview;neutralDeparture.current=terminalVisit.current??navigationVisit();neutralResolved.current=false;neutralStartedHandoff.current=false;setNeutralRetry(false);setNeutralAdvance(true);};
  const reverseNeutral=()=>{pinnedRecommendation.current=undefined;neutralDeparture.current=undefined;discardSeason();if(app.homePreparing)app.cancelHomePreparation();setNeutralAdvance(false);};
  useEffect(()=>{
    if(!neutralAdvance){neutralDeparture.current=undefined;pinnedRecommendation.current=undefined;return;}
    if(app.homePreparing)neutralStartedHandoff.current=true;
    if(!active||detailOpen)setNeutralAdvance(false);
    else if(neutralStartedHandoff.current&&!app.homePreparing)setNeutralRetry(true);
  },[active,detailOpen,neutralAdvance,app.homePreparing]);
  const resolveNeutral=()=>{
    if(!neutralAdvance||seasonHint.pending||neutralResolved.current||!viewActive.current)return;
    neutralResolved.current=true;
    if(seasonHint.target&&!followingVisit&&!(homeHistory&&presentation.onHistoryNext)){
      setNeutralAdvance(false);enterSeason(seasonHint.target);return;
    }
    if(advancing.current)manualAdvanceRequested.current=true;
    const ticket=autoNavigation.current;
    void advanceAfterEnd(true).finally(()=>{if(ticket===autoNavigation.current&&!autoEpisodeAction.current&&!advancing.current)setNeutralRetry(true);});
  };
  useEffect(resolveNeutral,[neutralAdvance,seasonHint.pending]);
  const retryNeutral=()=>{neutralResolved.current=false;neutralStartedHandoff.current=false;pinnedRecommendation.current=undefined;setNeutralRetry(false);resolveNeutral();};
  const commitVisit=(source:InstalledPlugin,prepared:Omit<ExactPlayback,"media">&{media?:PreparedMedia},visit?:HomeResume)=>{
    setNeutralAdvance(false);
    void save().catch(()=>{});
    const old=session.current, currentMedia=prepared.media;
    if(old&&old.sessionId!==currentMedia?.sessionId)releaseAfterCommit.current.push(old.sessionId);
    discardSeason();sequence.current++;request.cancelAll();
    prefetch.clear();
    internalCommit.current=true;startedFromSource.current=true;
    const {detail:loaded,episode:ep,listId}=prepared;
    session.current=currentMedia??null;current.current={ep,playlistId:listId};detailRef.current=loaded;
    completed.current=false;startedCurrent.current=false;playing.current=false;transitioning.current=false;failedWhileHidden.current=false;
    refreshed.current=false;attempted.current.clear();qualityAttempted.current.clear();manualQuality.current=false;
    bufferAhead.current=0;durationRef.current=ep.durationSec??0;pagePending.current="";lastVisit.current="";
    position.current=visit?.positionSec??0;inlineArchive.current=prepared.cachedId;
    selection.current=prepared.cachedId||!currentMedia?prepared.selection:rememberPlaybackSelection(currentMedia,prepared.selection);
    terminalVisit.current=visit?.ended?visit:undefined;pausedByViewer.current=!!visit?.playback?.paused;
    if(source.meta.id===plugin.meta.id&&loaded.id===mediaId)progress.select(ep.id,position.current);
    setRestoringEnd(!!visit?.ended);setRestorePaused(!!visit?.playback?.paused&&!visit.ended);setNaturalEnd(false);
    setContinuousWork({source,id:loaded.id});setDetail(loaded);setEpisode(ep);setPlaylist(listId??"");
    setEpisodePage(Math.floor(Math.max(0,(loaded.playlists.find(p=>p.id===listId)?.episodes.findIndex(e=>e.id===ep.id)??0))/50));
    if(!homeHistory)setFullPlayback(true);
    setDetailOpen(false);setBusy(!currentMedia);setError("");setChoices(currentMedia?.choices??null);setMedia(currentMedia??null);
    storeMetadata(source,"media.getDetail",{id:loaded.id},loaded);
    if(currentMedia)currentMedia.requestedAt=performance.now();
  };
  useEffect(()=>{
    if(!incomingSeason||!active||!canPlay||mediaId!==incomingSeason.detail.id||current.current?.ep.id!==incomingSeason.episode.id)return;
    const target=incomingSeason;
    void play(target.episode,"play",target.list.id,selection.current,target.resume?target.playhead:0).finally(()=>{
      setIncomingSeason(old=>old===target?undefined:old);
    });
  },[incomingSeason,active,canPlay,mediaId]);
  const enterSeason=(target:SeasonTarget)=>{
    if(!viewActive.current||!eligibleSource(plugin.meta.id,plugin.revision))return;
    playbackTrail.current=extendTrail();forwardTrail.current=[];
    if(fullPlayback)markManualCompletion();
    commitVisit(plugin,{detail:target.detail,episode:target.episode,listId:target.list.id,selection:initialPlaybackSelection(plugin.meta.id)});
    setIncomingSeason(target);
  };
  const navigateVisit=async(direction:-1|1,manual:boolean)=>{
    const departed=terminalVisit.current??navigationVisit();
    if(!departed)return false;
    const move=movePlaybackTrail(playbackTrail.current,forwardTrail.current,departed,direction,v=>!!eligibleSource(v.pluginId,v.playback?.revision));
    if(!move)return false;
    if(trailBusy.current||autoEpisodeAction.current)return true;
    const source=eligibleSource(move.visit.pluginId,move.visit.playback?.revision);
    if(!source)return false;
    trailBusy.current=true;
    const generation=autoNavigation.current, identity=sequence.current;
    const live=()=>viewActive.current&&generation===autoNavigation.current&&identity===sequence.current&&
      !!eligibleSource(move.visit.pluginId,source.revision)&&(manual||latestHost.current.prefs.autoNext);
    try{
      const prepared=await prepareVisitedPlayback(source,move.visit,seasonRequest,live);
      if(!live()){if(prepared)releaseMedia(prepared.media.sessionId);return true;}
      if(!prepared){tellCacheStatus("暂时无法恢复这一集，滑动可重试");return true;}
      const apply=()=>{
        if(!live()){releaseMedia(prepared.media.sessionId);return;}
        pendingSeason.current=undefined;
        playbackTrail.current=move.back;forwardTrail.current=move.forward;
        if(manual&&direction===1&&fullPlayback)markManualCompletion();
        commitVisit(source,prepared,move.visit);
      };
      if(manual){apply();return true;}
      pendingSeason.current=prepared.media;
      autoEpisodeAction.current=()=>{autoEpisodeAction.current=undefined;apply();};
      setAutoReturn(old=>({serial:old.serial+1,episode:prepared.episode,workTitle:prepared.detail.title,manual:false}));
    }catch{if(live())tellCacheStatus("暂时无法恢复这一集，滑动可重试");}
    finally{trailBusy.current=false;}
    return true;
  };
  const resolvingPrevious=useRef(false);
  const advanceEpisode = async(direction:-1|1)=>{
    if(!active)return;
    if(!current.current&&fullPlayback&&episode&&detail&&currentList?.episodes.some(e=>e.id===episode.id)){
      current.current={ep:episode,playlistId:currentList.id};
    }
    if(!current.current)return;
    if(direction===1){
      if(neutralActive.current){queuedSwipes.add();return;}
      // A new gesture can settle before React repaints the prior page.
      // The cursor, not the painted episode or media request, is authoritative.
      const cursor=current.current, metadata=detailRef.current;
      const catalog=metadata&&"playlists" in metadata?metadata as MediaDetail:detail;
      const list=catalog?.playlists.find(p=>p.id===cursor.playlistId);
      const nextKnown=sameSeasonNeighbor(list,cursor.ep.id,1);
      const following=forwardTrail.current.find(v=>eligibleSource(v.pluginId,v.playback?.revision));
      if(fullPlayback&&nextKnown&&list&&catalog&&!corresponds(following,nextKnown,list.id)){
        const picked={ ...selection.current, streamIndex:0,resolverStreamIndex:0 };
        playbackTrail.current=extendTrail();forwardTrail.current=[];markManualCompletion();
        commitVisit(plugin,{detail:catalog,episode:nextKnown,listId:list.id,selection:picked});
        setIncomingSeason({detail:catalog,episode:nextKnown,list,resume:true});
        return;
      }
      if(fullPlayback&&cursor.ep.id!==episode?.id){beginNeutral();return;}
      // This click is tied to the card the gesture could already show. Never
      // turn an unresolved drag into a delayed jump to a different title.
      if(seasonHint.pending){beginNeutral();return;}
      if(seasonHint.target&&!followingVisit&&!(homeHistory&&presentation.onHistoryNext)){
        enterSeason(seasonHint.target);return;
      }
      if(fullPlayback){beginNeutral();return;}
      if(!canonicalNext&&!nextEpisode&&!followingVisit){beginNeutral();return;}
      await advanceAfterEnd(true);return;
    }
    if(advancing.current||autoEpisodeAction.current)discardSeason();
    if(incomingSeason){setIncomingSeason(undefined);sequence.current++;request.cancelAll();setBusy(false);}
    const c=current.current;
    let backList=currentList, sameSeason=canonicalPrevious, adjacent=previousEpisode;
    if(homeHistory&&!sameSeason&&!adjacent&&(!backList||!backList.episodes.some(ep=>ep.id===c.ep.id))){
      if(resolvingPrevious.current)return;
      resolvingPrevious.current=true;
      const live=()=>viewActive.current&&current.current===c&&!!eligibleSource(plugin.meta.id,plugin.revision);
      try {
        const loaded=detail??await metadataRequest.read<MediaDetail>(plugin,"media.getDetail",{id:mediaId});
        const found=loaded.id===mediaId&&await findHomeContinuation(loaded,c.ep.id,c.playlistId,(playlistId,cursor)=>
          plugin.methods.includes("media.listEpisodes")?metadataRequest.read<Page<Episode>>(plugin,"media.listEpisodes",{mediaId,playlistId,cursor,limit:100}):
            Promise.resolve({items:[],next:cursor}),live);
        if(!live())return;
        if(!found){tellCacheStatus("没能确认上一集，下滑可重试");return;}
        backList=found.list;
        const index=backList.episodes.findIndex(ep=>ep.id===c.ep.id);
        sameSeason=sameSeasonNeighbor(backList,c.ep.id,-1);
        adjacent=index>0?backList.episodes[index-1]:undefined;
        setDetail({...loaded,playlists:loaded.playlists.map(list=>list.id===found.list.id?found.list:list)});
        setPlaylist(backList.id);
      }catch{if(live())tellCacheStatus("没能确认上一集，下滑可重试");return;}
      finally{resolvingPrevious.current=false;}
    }
    const nextBack=sameSeason??(adjacent&&!adjacent.locked?adjacent:undefined);
    if((!nextBack||corresponds(previousVisit,nextBack,backList?.id))&&await navigateVisit(-1,true))return;
    if(nextBack){
      const departed=terminalVisit.current??navigationVisit();
      if(departed)forwardTrail.current=[departed,...forwardTrail.current].slice(0,80);
      setRestoringEnd(false);setRestorePaused(false);setNaturalEnd(false);terminalVisit.current=undefined;
      await play(nextBack,"play",backList?.id);
    }else if(homeHistory) presentation.onPrevious?.();
  };
  useEffect(()=>{
    if(!active||detailOpen||!fullPlayback){if(queuedSwipes.count.current)queuedSwipes.reset();return;}
    if(!neutralAdvance&&episode&&queuedSwipes.take())void advanceEpisode(1);
  },[active,detailOpen,fullPlayback,neutralAdvance,episode?.id,mediaId]);
  const privateVisit=(seconds=position.current):PrivacyVisit|undefined=>{
    const c=current.current,item=detailRef.current;
    if(!c||!item||completed.current||!Number.isFinite(seconds))return;
    const start={episodeId:c.ep.id,playlistId:c.playlistId,positionSec:Math.max(0,seconds)};
    if(homePreview)return {kind:"home",resume:{...start,pluginId:plugin.meta.id,item:{id:item.id,title:item.title,type:item.type,episodeCount:item.episodeCount},openFull:fullPlayback,openDetails:detailOpen}};
    return {kind:"media",pluginId:plugin.meta.id,mediaId,start:{...start,playlistId:c.playlistId??""}};
  };
  usePrivacyPlaybackProbe(app.privacyPlayback,active&&host.privacyGuard&&!host.privacyGreen,privateVisit);
  function navigationVisit(seconds=position.current,ended=false):HomeResume|undefined{
    const c=current.current,item=detailRef.current;
    if(!c||!item)return;
    return {pluginId:plugin.meta.id,item:{id:item.id,title:item.title,cover:item.cover,description:item.description,type:item.type,year:item.year,
      episodeCount:item.episodeCount,totalEpisodes:item.totalEpisodes},episodeId:c.ep.id,playlistId:c.playlistId,
      positionSec:homeVisitPosition(seconds,durationRef.current || c.ep.durationSec,ended),ended:ended||undefined,
      cachedId:inlineArchive.current,playback:{episode:playbackVisitEpisode(c.ep),selection:{...selection.current},
      paused:startedCurrent.current&&pausedByViewer.current,revision:plugin.revision}};
  }
  const lastVisit = useRef("");
  const rememberVisit = (seconds: number, force = false) => {
    const c = current.current, item = detailRef.current;
    if (c && item && viewActive.current && !completed.current && !terminalVisit.current) {
      const visit=navigationVisit(seconds);
      if(visit)presentation.onVisit?.(visit);
      // In-memory swipe history keeps the exact latest frame; disk writes stay rate limited.
      const key = JSON.stringify([c.playlistId,c.ep.id,Math.floor(seconds)]);
      if (!force && lastVisit.current === key) return;
      lastVisit.current = key;
      if(host.privacyGuard&&!host.privacyGreen)recordPrivacyVisit(privateVisit(seconds));
      if(visit)rememberHomeResume(visit);
    }
  };
  const confirmSeasonPlayback = async (prepared: PreparedMedia | undefined, allowed: () => boolean) => {
    if (!allowed() || !prepared?.url || prepared.choices.external ||
        (prepared.choices.resolverRoute && !prepared.choices.resolverRoute.selectedId)) {
      if (prepared) releaseMedia(prepared.sessionId);
      return false;
    }
    pendingSeason.current = prepared;
    const controller = new AbortController();
    seasonProbe.current = controller;
    const timer = window.setTimeout(() => controller.abort(), 4000);
    const available = await checkHomeMediaUrl(prepared, controller.signal).catch(() => false);
    window.clearTimeout(timer);
    if (seasonProbe.current === controller) seasonProbe.current = undefined;
    if (available && allowed()) return true;
    if (pendingSeason.current === prepared) { pendingSeason.current = undefined; releaseMedia(prepared.sessionId); }
    return false;
  };
  const queueNextWork = async (from:MediaDetail, expected: NonNullable<ReturnType<typeof crossWorkSeasonOf>>, allowed: () => boolean, manual:boolean) => {
    const warmed=seasonHint.target;
    const season = warmed&&warmed.detail.id!==from.id?warmed:await findNextSeasonWork(from, expected, plugin.methods.includes("search.search") ? (query,cursor) =>
      seasonRequest<Page<MediaItem>>("call", {id:plugin.meta.id, method:"search.search", args:{query,cursor,limit:40}}, 3500, {notifyAuth:false}) : undefined,
      id => seasonRequest<MediaDetail>("call", {id:plugin.meta.id, method:"media.getDetail", args:{id}}, 3500, {notifyAuth:false}), allowed);
    if (!season) return false;
    const {detail:loaded,episode,list} = season;
    const chosen = initialPlaybackSelection(plugin.meta.id), { serverId, ...options } = chosen;
    const key = preparationKey(episode, list.id, chosen)+loaded.id;
    prefetch.offer(key, { id:plugin.meta.id, ...options, args:{mediaId:loaded.id,episodeId:episode.id,playlistId:list.id,serverId,reason:"preload"} }, true);
    const prepared = await prefetch.take(key);
    if (!prepared || !await confirmSeasonPlayback(prepared, allowed)) return false;

    storeMetadata(plugin, "media.getDetail", {id:loaded.id}, loaded);
    autoEpisodeAction.current=()=>{
      autoEpisodeAction.current=undefined;
      const checked = pendingSeason.current; pendingSeason.current=undefined;
      if (!allowed() || !checked) {
        if (checked) releaseMedia(checked.sessionId);
        app.homeHandoff.current=null;
        return;
      }
      playbackTrail.current=extendTrail();forwardTrail.current=[];
      if(manualAdvanceRequested.current&&fullPlayback)markManualCompletion();
      commitVisit(plugin,{detail:loaded,episode,listId:list.id,media:checked,selection:chosen});
    };
    setAutoReturn(old=>({serial:old.serial+1,episode,season:expected.number,workTitle:loaded.title,manual}));
    return true;
  };
  const advanceAfterEnd = async (manual=false) => {
    const c = current.current, item = detailRef.current, n = sequence.current, nav = autoNavigation.current;
    if (!c || !item || autoEpisodeAction.current) return;
    if(advancing.current){if(manual)manualAdvanceRequested.current=true;return;}
    manualAdvanceRequested.current=manual;
    advancing.current = true;
    const live = () => viewActive.current && n === sequence.current && nav === autoNavigation.current && (manualAdvanceRequested.current || completed.current);
    const shouldAdvance=()=>manualAdvanceRequested.current || latestHost.current.prefs.autoNext;
    const recommend=()=>advanceRecommendation(manualAdvanceRequested.current);
    try {
      const loaded = detail || await metadataRequest.read<MediaDetail>(plugin, 'media.getDetail', {id:mediaId});
      if (!live()) return;
      if (loaded.id !== mediaId) { if (shouldAdvance()) tellCacheStatus("没能确认下一集，上滑可重试"); return; }
      const found = await findHomeContinuation(loaded,c.ep.id,c.playlistId,(playlistId,cursor)=>
        plugin.methods.includes('media.listEpisodes')
          ? metadataRequest.read<Page<Episode>>(plugin,'media.listEpisodes',{mediaId,playlistId,cursor,limit:100})
          : Promise.resolve({items:[],next:cursor}),live);
      if (!live()) return;
      if (!found && !homePreview && !neutralDeparture.current) { if(shouldAdvance())tellCacheStatus("没能确认下一集，上滑可重试");return; }
      const actual = found?.list.episodes.find(ep => ep.id === c.ep.id);
      const boundary = !!actual && !!found?.next && crossesExplicitSeasons(actual, found.next);
      const season = found && (!found.next || boundary) ? nextVerifiedSeason(loaded, found.list, c.ep.id, found.next) : undefined;
      const next = sameSeasonNeighbor(found?.list,c.ep.id,1) ?? season?.episode ?? (boundary ? undefined : found?.next);
      const list = season?.list ?? found?.list;
      // Playlist neighbors are authoritative inside a season. The recorded
      // neighbor can supply its former playhead, never skip a canonical episode.
      if(shouldAdvance()&&(!next||next.locked||corresponds(followingVisit,next,list?.id))&&
        await navigateVisit(1,manualAdvanceRequested.current))return;
      if(!live())return;
      if (completed.current && found && !found.next && !season) {
        const count = Math.max(loaded.episodeCount ?? 0, found.list.episodes.length);
        // The current edge of an ongoing series is not the end of the series.
        if (loaded.status !== "ongoing" && (loaded.totalEpisodes === undefined || found.list.episodes.length >= loaded.totalEpisodes)) {
          finishHomeTitle(plugin.meta.id, item, count);
        }
      }
      const auto = shouldAdvance();
      if(auto && !next && !season && found && !found.next && (pinnedRecommendation.current||homeHistory&&presentation.onHistoryNext)){
        recommend();return;
      }
      if (auto && !next && !season && found && !found.next) {
        const expected = crossWorkSeasonOf(loaded, found.list, c.ep.id);
        const permitted = () => {
          const latest = latestHost.current, provider = latest.sources.find(p => p.meta.id===plugin.meta.id);
          return live() && shouldAdvance() && provider?.revision===plugin.revision &&
            (!plugin.meta.mature || latest.prefs.mature) && (!homePreview || !latest.prefs.homeAdultOnly || !!plugin.meta.mature);
        };
        if (expected && permitted() && await queueNextWork(loaded, expected, permitted, manualAdvanceRequested.current)) return;
        if (!live()) return;
      }
      const action = playbackEndAction(shouldAdvance(),next);
      if (action !== "episode" || !next) {
        // A later manual opening must not replay the just-finished episode.
        if (completed.current) {
          if (next && !next.locked && !season) rememberHomeResume({pluginId:plugin.meta.id,item,episodeId:next.id,playlistId:found!.list.id,positionSec:0});
          else clearHomeResume(plugin.meta.id,mediaId,c.ep.id);
        }
        if(action==="recommendation") recommend();
        return;
      }
      if (!list) return;
      const chosen = { ...selection.current, streamIndex: 0, resolverStreamIndex: 0 };
      if (season) {
        const key = preparationKey(next, list.id, chosen), { serverId, ...options } = chosen;
        prefetch.offer(key, { id: plugin.meta.id, ...options, args: { mediaId, episodeId: next.id, playlistId: list.id, serverId, reason: "preload" } }, true);
        const prepared = await prefetch.take(key);
        if (!await confirmSeasonPlayback(prepared, () => live() && shouldAdvance())) {
          if (live() && shouldAdvance()) recommend();
          return;
        }
      }
      autoEpisodeAction.current=()=>{
        autoEpisodeAction.current=undefined;
        const prepared = season ? pendingSeason.current : undefined;
        pendingSeason.current = undefined;
        if (!live() || !shouldAdvance() || (season && !prepared)) {
          if (prepared) releaseMedia(prepared.sessionId);
          return;
        }
        setNeedsDetail(true);
        setDetail({...loaded,playlists:loaded.playlists.map(p=>p.id===found?.list.id?found.list:p)});
        setPlaylist(list.id);
        setEpisodePage(Math.floor(Math.max(0,list.episodes.findIndex(ep=>ep.id===next.id)) / 50));
        setNeutralAdvance(false);setDetailOpen(false);if(!homeHistory)setFullPlayback(true);setPlayIntent(v=>v+1);
        if (!season) rememberHomeResume({pluginId:plugin.meta.id,item,episodeId:next.id,playlistId:list.id,positionSec:0});
        playbackTrail.current=extendTrail();forwardTrail.current=[];
        setRestoringEnd(false);setRestorePaused(false);setNaturalEnd(false);terminalVisit.current=undefined;
        const manual=manualAdvanceRequested.current;
        void play(next,"play",list.id,chosen,!manual || season ? 0 : undefined,prepared,manual&&fullPlayback?markManualCompletion:undefined);
      };
      setAutoReturn(old=>({serial:old.serial+1,episode:next,season:season?.episode.season,manual:manualAdvanceRequested.current}));
    } catch (e) {
      if (live() && (e as {code?:string}).code!=="CANCELLED") {
        if(shouldAdvance()) tellCacheStatus("没能确认下一集，上滑可重试"); else setError(pluginError(e));
      }
    } finally { advancing.current=false; }
  };
  const refresh = () => {
    const c=current.current;
    if(c){refreshed.current=false;attempted.current.clear();void play(c.ep,"refresh",c.playlistId);}
    else if(homePreview){
      setError("");autoStarted.current=false;
      if(!entryEpisodeId || homeResume?.playlistId){setDetail(null);setNeedsDetail(true);setDetailRound(n=>n+1);}
      setPlaybackRetry(n=>n+1);
    }
  };
  const beginEpisode = (ep: Episode) => {
    if(!fullPlayback)setUiArrival("play");
    setPlayIntent(v=>v+1);
    setFullPlayback(true); setDetailOpen(false); autoStarted.current = true;
    if (current.current?.ep.id === ep.id && current.current.playlistId === (playlist || undefined) && media) return;
    if(current.current && startedCurrent.current)playbackTrail.current=extendTrail();
    forwardTrail.current=[];
    void play(ep);
  };
  const beginPlayback = () => {
    setPlayIntent(v=>v+1);
    if (current.current && current.current.playlistId !== (playlist || undefined)) {
      const first = currentList?.episodes.find(ep=>!ep.locked);
      if (first) beginEpisode(first);
      else setError("请先加载并选择可播放分集。");
      return;
    }
    if(!fullPlayback)setUiArrival("play");
    setFullPlayback(true); setDetailOpen(false);
    if (!media && !busy) {
      if (current.current) { autoStarted.current = true; void play(current.current.ep, "refresh", current.current.playlistId); }
      else { autoStarted.current = false; }
    }
  };
  const highlighted = episode?.id || resume?.episodeId;
  const episodeLabel = episode?.label?.trim();
  const resumeLabel = completed.current || (!episode && resume?.positionSec === 0) ? "从头播放"
    : !episode ? (resume ? "继续观看" : "立即播放")
    : !episodeLabel || /^\d+$/.test(episodeLabel) ? `继续看第 ${episodeLabel || episode.episodeNumber || episode.index} 集`
    : /^第\s*\d+\s*集$/.test(episodeLabel) ? `继续看${episodeLabel}` : `继续观看 · ${episodeLabel}`;
  const canonicalEpisodeLists=useMemo(()=>uniqueEpisodeLists(detail?.playlists),[detail?.playlists]);
  const hasPlayedEpisode=(id:string)=>playedEpisode(currentList?.id,id,canonicalEpisodeLists.get(id));
  const pagedEpisodes = currentList?.episodes.slice(episodePage * 50, (episodePage + 1) * 50) || [];
  const episodesPanel = <div className="hg-episode-picker"><div className="hg-section-title"><h3>选集</h3><span>{detail?.episodeCount ? `共 ${detail.episodeCount} 集` : `${currentList?.episodes.length || 0} 集`}</span></div>
    {(detail?.playlists.length || 0) > 1 && <div className="hpp-playlists" aria-label="播放列表">{detail?.playlists.map(p=><button key={p.id} aria-pressed={p.id===playlist} className={p.id===playlist?"selected":""} disabled={busy} onClick={()=>chooseList(p.id)}>{p.label||p.id}</button>)}</div>}
    {(currentList?.episodes.length || 0) > 50 && <div className="hg-episode-ranges" aria-label="分集范围">{Array.from({length:Math.ceil((currentList?.episodes.length || 0)/50)},(_,i)=><button key={i} aria-pressed={episodePage===i} onClick={()=>setEpisodePage(i)}>{i*50+1}–{Math.min((i+1)*50,currentList!.episodes.length)}</button>)}</div>}
    {[...new Set(pagedEpisodes.map(e=>e.season))].map(season=><section key={season??"none"}>{season!==undefined&&<h4>{detail?.seasons?.find(s=>s.number===season)?.label||`第 ${season} 季`}</h4>}<div className="hpp-episodes">{pagedEpisodes.filter(e=>e.season===season).map(ep=><button key={ep.id} title={ep.lockReason||ep.title} className={highlighted===ep.id?"selected":""} data-played={hasPlayedEpisode(ep.id)||undefined} aria-label={(ep.label||`第 ${ep.index} 集`)+(hasPlayedEpisode(ep.id)?"，已播放过":"")} aria-pressed={highlighted===ep.id} data-unavailable={ep.locked||!canPlay||undefined} disabled={busy||ep.locked||!canPlay} onClick={()=>beginEpisode(ep)}><span>{ep.episodeNumber??ep.index}</span>{ep.locked&&<small>不可用</small>}</button>)}</div></section>)}
    {!currentList?.episodes.length && <p className="hg-episode-empty">{detail ? "暂无分集，可尝试其他播放列表" : "正在读取分集…"}</p>}
    {currentList?.next && plugin.methods.includes("media.listEpisodes") && <button className="hg-load-episodes" disabled={busy} onClick={()=>void more()}>加载更多分集</button>}</div>;
  const playbackPanel=<><Notice error={error}/><div className="hpp-playback-options" aria-label="播放选择">{choices && <>
    <PlaybackOptions stage="源" choices={choices.source} disabled={busy} onServer={serverId=>selectPlayback({serverId:serverId||undefined,streamIndex:0,resolverStreamIndex:0})} onStream={streamIndex=>selectPlayback({streamIndex,resolverStreamIndex:0},true)}/>
    {choices.resolver && <PlaybackOptions stage="解析器" choices={choices.resolver} disabled={busy} onServer={serverId=>selectPlayback({resolverServers:{...selection.current.resolverServers,[choices.resolver!.pluginId]:serverId},resolverStreamIndex:0})} onStream={resolverStreamIndex=>selectPlayback({resolverStreamIndex},true)}/>}</>}
    <button disabled={busy||!active} onClick={refresh}>刷新播放</button><button disabled={busy||!active} onClick={()=>selectPlayback({serverId:undefined,resolverId:undefined,streamIndex:0,resolverStreamIndex:0,resolverServers:{}})}>使用默认播放选择</button>
    <button disabled={busy||!detail} onClick={()=>setSwitching(true)}>换源</button>
    {choices?.resolverRoute && <ResolverChooser key={choices.resolverRoute.host} route={choices.resolverRoute} busy={busy||!active} select={(resolverId,resolverHost)=>{const c=current.current;return c?play(c.ep,"switch",c.playlistId,{...selection.current,resolverId,resolverHost,resolverStreamIndex:0}):Promise.resolve(undefined);}}/>}</div></>;
  const relatedPanel = detail?.id===mediaId && active && canPlay && (!plugin.meta.mature || host.prefs.mature) ?
    <RelatedWorks key={JSON.stringify([plugin.meta.id,plugin.revision,plugin.endpoint?.url,mediaId])} plugin={plugin} detail={detail}
      fromLibrary={host.library.filter(row=>row.pluginId===plugin.meta.id).map(row=>row.item)}
      open={item=>onSwitch(plugin.meta.id,item.id)}/> : null;
  const detailPanel=detail?<><div className="legacy-detail-summary"><span className="legacy-detail-poster"><CollectionPoster pluginId={plugin.meta.id} mediaId={mediaId} title={detail.title} asset={cover} episodeId={detail.entryEpisodeId} mediaType={detail.type} originalUrl={poster} knownStill={still}/></span><div><h2>{detail.title}</h2><p>{plugin.meta.name}</p>{detail.score!==undefined&&<strong>{detail.score.toFixed(1)} 分</strong>}<p>{detail.episodeCount||currentList?.episodes.length||0} 集</p></div></div><h3>简介</h3><p className="hpp-description">{detail.description||"暂无简介"}</p>
    <button onClick={()=>void host.put(plugin.meta.id,detail,{tracking:!entry?.tracking}).catch(e=>setError(pluginError(e)))}>{entry?.tracking?"取消追更":"追更"}</button>
    {relatedPanel}
    {!!resume && resume.positionSec > 0 && <button disabled={busy} onClick={()=>{const list=detail.playlists.find(p=>p.id===resume.playlistId),ep=list?.episodes.find(e=>e.id===resume.episodeId);if(list&&ep){setPlaylist(list.id);void play(ep,"play",list.id);}else setError("上次分集暂未加载，请加载对应播放列表后选集。");}}>继续观看 · {Math.floor(resume.positionSec)} 秒</button>}
    {active&&<MediaInteractions plugin={plugin} detail={detail}/>}<button onClick={manage}>管理此插件</button></>:<p>{error||"正在读取作品…"}</p>;
  const favoriteAction = () => { const item = detail || entryItem; if (item) void host.put(plugin.meta.id,item,{tracking:!entry?.tracking}).catch(e=>setError(pluginError(e))); };
  const selectedEpisode = current.current;
  const itemTags = homeTypeTags(detail,entryItem);
  const dwellTags=useRef(itemTags);dwellTags.current=itemTags;
  const likedEpisode = selectedEpisode ? {
    pluginId:plugin.meta.id, mediaId, playlistId:selectedEpisode.playlistId || "", episodeId:selectedEpisode.ep.id,
    title:detail?.title || entryItem?.title || presentation.title || mediaId, tags:itemTags,
    episodeLabel:selectedEpisode.ep.label || `第 ${selectedEpisode.ep.episodeNumber ?? selectedEpisode.ep.index} 集`,
  } : undefined;
  const episodeLiked = !!likedEpisode && host.likedEpisodes.some(e => likedEpisodeKey(e) === likedEpisodeKey(likedEpisode));
  const cacheListId=selectedEpisode?.playlistId || currentList?.id;
  const cacheWork=(ep:Episode,listId=cacheListId):OfflineWork=>({
    pluginId:plugin.meta.id,mediaId,playlistId:listId,episode:ep,
    title:detail?.title || entryItem?.title || presentation.title || mediaId,
    description:detail?.description || entryItem?.description,year:detail?.year ?? entryItem?.year,cover,detail:detail??undefined,
    selection:{...selection.current},
  });
  const putCache=(works:OfflineWork[])=>{
    const keys=enqueueOfflineEpisodes(works.filter(work=>!work.episode.locked));
    if(keys.length)tellCacheStatus(keys.length===1?"正在缓存本集…":`正在后台缓存 ${keys.length} 集…`,keys[0]);
    else tellCacheStatus("没有新的可缓存分集");
  };
  const cacheCurrent=(remember=false)=>{
    if(!selectedEpisode || transitioning.current){tellCacheStatus("请等本集开始播放");return;}
    if(remember)rememberCacheCurrent(plugin.meta.id,mediaId);
    setCacheAsk(false);
    putCache([cacheWork({...selectedEpisode.ep,durationSec:durationRef.current || selectedEpisode.ep.durationSec})]);
  };
  const loadCacheSeries=async()=>{
    const loaded=await readMetadata<MediaDetail>(plugin,'media.getDetail',{id:mediaId});
    let list=loaded.playlists.find(p=>p.id===cacheListId);
    if(!list && !cacheListId && selectedEpisode){
      const matches=loaded.playlists.filter(p=>p.episodes.some(ep=>ep.id===selectedEpisode.ep.id));
      list=matches.length===1 ? matches[0] : matches.find(p=>p.kind==="main");
      if(!list && matches.length>1)throw new Error("请先在作品详情里选择播放列表");
    }
    if(!list) return {id:cacheListId,episodes:selectedEpisode?[selectedEpisode.ep]:[]};
    const listId=list.id;
    const episodes=await readOfflineEpisodes(list,plugin.methods.includes('media.listEpisodes') ?
      cursor=>readMetadata<Page<Episode>>(plugin,'media.listEpisodes',{mediaId,playlistId:listId,cursor,limit:100}) : undefined);
    return {id:listId,episodes};
  };
  const cacheAll=()=>{
    setCacheAsk(false);
    tellCacheStatus("正在读取可缓存分集…");
    void Promise.all([loadCacheSeries(),pluginCommand<CachedMedia[]>("media.offline.list").catch(()=>[])]).then(([list,cached])=>{
      const existing=new Set(cached.filter(c=>c.pluginId===plugin.meta.id&&c.mediaId===mediaId&&(!c.playlistId||c.playlistId===list.id)).map(c=>c.episodeId));
      putCache(list.episodes.filter(ep=>!existing.has(ep.id)).map(ep=>cacheWork(ep,list.id)));
    })
      .catch(()=>tellCacheStatus("暂时无法读取全系列，可在缓存选集里重试"));
  };
  const requestEpisodeCache=()=>{
    if(!selectedEpisode || transitioning.current){tellCacheStatus("请等本集开始播放");return;}
    const count=detail?.episodeCount ?? detail?.totalEpisodes ?? entryItem?.episodeCount ?? entryItem?.totalEpisodes;
    const series=(count??0)>1 || (currentList?.episodes.length??0)>1 || !!currentList?.next;
    setCacheAsk(series && !cacheCurrentByDefault(plugin.meta.id,mediaId) ? "series" : "episode");
  };
  useEffect(()=>setCacheAsk(false),[selectedEpisode?.ep.id,active]);
  const visitDwell=useMemo(()=>{
    if(!episode?.id) return undefined;
    const episodeId=episode.id;
    return watchDwell(seconds=>recordHomeDwell(plugin.meta.id,mediaId,episodeId,seconds,Date.now(),dwellTags.current));
  },[plugin.meta.id,mediaId,episode?.id]);
  useEffect(()=>{
    if(!active || detailOpen || !visitDwell) return;
    const visibility=()=>{if(document.hidden)visitDwell.checkpoint();};
    document.addEventListener("visibilitychange",visibility);
    return ()=>{document.removeEventListener("visibilitychange",visibility);visitDwell.finish();};
  },[active,detailOpen,visitDwell]);
  const currentEpisodeNumber = episode ? (selectedEpisode?.playlistId ? episode.episodeNumber ?? episode.index :
    (confirmedEntry?.match?.id===episode.id ? confirmedEntry.match.episodeNumber ?? confirmedEntry.match.index : undefined)) : undefined;
  return <div ref={detailSurface} data-hg-return-home-ui={returnHomeUiOnly||undefined} data-hg-player-exiting={uiLeaving||undefined} data-hg-player-arrival={uiArrival} className={`legacy-media-page ${fullPlayback ? "hg-watching" : homePreview ? "hg-discovering" : "hg-detail-entry"}`}>
    {active && !busy && choices?.external && <div className="absolute inset-x-4 top-4 z-50"><ExternalPlayback key={choices.external.url} target={choices.external}/></div>}
    {playbackRequested &&
    <PluginPlayer {...presentation} adoptSeasonPresentation={adoptSeasonPresentation} restartAtEnd={restoringEnd} restorePaused={restorePaused} playIntent={playIntent} mode={fullPlayback ? "full" : "preview"} onOpenDetail={openDetail} detailSwipe={isMobile && !fullPlayback && homePreview ? detailSwipe : undefined} media={canPlay?media:null} preparing={busy && (transitioning.current || !media)} autoReturn={{serial:autoReturn.serial,go:autoEpisodeAction.current,fromRoute:!!autoReturn.work || (!autoReturn.episode&&!homePreview),manual:autoReturn.manual}} viewActive={active} active={active && !holdUntilVisible && !detailOpen && !transitioning.current} navigationActive={active && !holdUntilVisible && !detailOpen && (fullPlayback||neutralAdvance||!!incomingSeason||homePreview && !fullPlayback || !transitioning.current)} position={position.current} error={error} onRetry={refresh}
      previousPreview={neutralAdvance?{title:detail?.title||entryItem?.title||"上一条",poster:playbackPoster}:fullPlayback||homeHistory ? previousVisit&&!canonicalPrevious ? {title:previousVisit.item.title} : previousEpisode ? {title:previousEpisode.label || '上一集',poster:playbackPoster} : presentation.previousPreview : presentation.previousPreview}
      nextPreview={seasonHint.target&&!followingVisit&&!(homeHistory&&presentation.onHistoryNext)&&(fullPlayback||homeHistory||naturalEnd)?{title:seasonHint.target.detail.title,poster:seasonHintPoster}:autoReturn.episode && autoEpisodeAction.current ? {title:autoReturn.workTitle || (autoReturn.season ? `第 ${autoReturn.season} 季 · 第 ${autoReturn.episode.episodeNumber ?? autoReturn.episode.index} 集` : (autoReturn.episode.label || `第 ${autoReturn.episode.episodeNumber ?? autoReturn.episode.index} 集`)),poster:playbackPoster} : (fullPlayback||homeHistory) && followingVisit&&!canonicalNext ? {title:followingVisit.item.title} : (fullPlayback||homeHistory) && nextEpisode ? {title:nextEpisode.label || '下一集',poster:playbackPoster} : recommendedPreview??presentation.nextPreview}
      onPanelChange={panel=>{if(panel==='detail'||panel==='episodes')setNeedsDetail(true);}}
      title={(homePreview&&!fullPlayback?entryItem?.title:undefined)||detail?.title||entryItem?.title||presentation.title} author={detail?.author?.name||plugin.meta.name} description={detail?.description||entryItem?.description} score={detail?.score??entryItem?.score} poster={playbackPoster} onVideoDecoded={capturePoster} holdUnresolvedNeighbors={homeHistory} onPresentedFrame={onPresentedFrame} stageSilently={stageSilently||(!homePreview&&app.homePreparing)}
      qualityLabel={(choices?.resolver || choices?.source)?.streams.find(s=>s.index===(choices?.resolver || choices?.source)?.streamIndex)?.label}
      episodeLabel={episode?.label || (currentEpisodeNumber===undefined?undefined:String(currentEpisodeNumber))} episodeNumber={currentEpisodeNumber} episodeCount={detail?.episodeCount||entryItem?.episodeCount||confirmedEntry?.count||currentList?.episodes.length}
      social={detail&&active?<MediaInteractions compact plugin={plugin} detail={detail}/>:undefined}
      onBack={fullPlayback ? leavePlayback : onBack} favorite={!!entry?.tracking} onFavorite={detail||entryItem?favoriteAction:undefined} episodeLiked={episodeLiked} onEpisodeLike={likedEpisode?()=>{host.toggleEpisodeLike(likedEpisode,episodeLiked?undefined:cover);if(!episodeLiked&&host.prefs.autoCacheLiked)cacheCurrent();}:undefined}
      onEpisodeCache={likedEpisode?requestEpisodeCache:undefined} cacheMessage={cacheMessage} cachePercent={cachePercent}
      cachePrompt={cacheAsk?{current:()=>cacheCurrent(cacheAsk==="series"),all:cacheAsk==="series"?cacheAll:undefined,close:()=>setCacheAsk(false)}:undefined}
      onPreviousEpisode={presentation.neutralAdvance?presentation.onPrevious:neutralAdvance||(!busy||!!incomingSeason)&&(previousVisit||canonicalPrevious||previousEpisode&&!previousEpisode.locked)?()=>{if(neutralAdvance){if(!queuedSwipes.take())reverseNeutral();return;}if(app.homePreparing)app.cancelHomePreparation();void advanceEpisode(-1);}:undefined}
      onNextEpisode={fullPlayback && episode ? ()=>void advanceEpisode(1) : undefined}
      onPrevious={neutralAdvance?reverseNeutral:homeHistory?(previousEpisode||canonicalPrevious||previousVisit||!currentList?.episodes.some(row=>row.id===episode?.id)||presentation.onPrevious?()=>void advanceEpisode(-1):undefined):presentation.onPrevious}
      onNext={(homeHistory||homePreview&&naturalEnd&&!presentation.onHistoryNext)?()=>void advanceEpisode(1):presentation.onNext}
      nextPending={false}
      neutralAdvance={neutralAdvance||presentation.neutralAdvance} neutralRetry={neutralAdvance&&neutralRetry&&!app.homePreparing?retryNeutral:presentation.neutralRetry} neutralPreview={neutralAdvance?pinnedRecommendation.current:undefined} allowUnknownAdvance={presentation.allowUnknownAdvance||fullPlayback||!neutralAdvance&&!canonicalNext&&!nextEpisode&&!seasonHint.target}
      onQuickSkip={homeHistory||naturalEnd||restoringEnd?undefined:presentation.onQuickSkip}
      panels={{detail:detailPanel,episodes:episodesPanel,playback:playbackPanel,cache:selectedEpisode?<OfflineEpisodePanel
        pluginId={plugin.meta.id} mediaId={mediaId} playlistId={cacheListId} initial={currentList?.episodes||[selectedEpisode.ep]}
        currentId={selectedEpisode.ep.id} load={loadCacheSeries}
        workOf={cacheWork} onQueue={putCache} onRememberCurrent={()=>rememberCacheCurrent(plugin.meta.id,mediaId)}/>:undefined,comments:plugin.methods.includes("comments.list")?<CommentsPanel embedded plugin={plugin} mediaId={mediaId} episodeId={current.current?.ep.id}/>:undefined}}
      onPosition={(t,duration,foregroundRate)=>{if(completed.current || transitioning.current || (media?.sessionId!==session.current?.sessionId || media?.version!==session.current?.version))return;if(foregroundRate && playing.current && !detailOpen)visitDwell?.sample({now:performance.now(),position:t,rate:foregroundRate});else visitDwell?.interrupt();position.current=t;durationRef.current=duration||0;rememberVisit(t);progress.update(t,duration);prepareNext();if(Date.now()-lastSave.current>5000){lastSave.current=Date.now();void save().catch(e=>setError(pluginError(e)));}}}
      onBuffer={seconds=>{bufferAhead.current=seconds;prepareNext();}}
      onSustainedStall={adaptQuality}
      onWaiting={()=>{visitDwell?.interrupt();playing.current=false;prefetch.stopWarm();}}
      onPlaying={()=>{if(transitioning.current || (media?.sessionId!==session.current?.sessionId || media?.version!==session.current?.version))return;completed.current=false;playing.current=true;pausedByViewer.current=false;terminalVisit.current=undefined;setRestoringEnd(false);setRestorePaused(false);setNaturalEnd(false);if(!startedCurrent.current&&current.current){
        startedCurrent.current=true;
        notifyEpisodePlayed(plugin.meta.id,mediaId,current.current.playlistId,current.current.ep.id);
        void save().catch(e=>setError(pluginError(e)));
      }rememberVisit(position.current,true);progress.playing();if(homePreview && viewActive.current && !detailOpen && !document.hidden)recordHomeSourceExposure(plugin.meta.id,mediaId);prepareNext();}}
      onStopped={()=>{if(neutralAdvance||presentation.neutralAdvance)return;visitDwell?.interrupt();playing.current=false;prefetch.stopWarm();if(transitioning.current || (media?.sessionId!==session.current?.sessionId || media?.version!==session.current?.version))return;pausedByViewer.current=true;rememberVisit(position.current,true);progress.pause();void save().catch(e=>setError(pluginError(e)));}}
      onEnded={()=>{if(transitioning.current || (media?.sessionId!==session.current?.sessionId || media?.version!==session.current?.version))return;if(completed.current)return;visitDwell?.finish();progress.end();terminalVisit.current=navigationVisit(position.current,true);if(terminalVisit.current)presentation.onVisit?.(terminalVisit.current);completed.current=true;setNaturalEnd(true);position.current=0;playing.current=false;void save().catch(e=>setError(pluginError(e)));if(active){if(homePreview||fullPlayback){const c=current.current;if(c){finishHomeEpisode(plugin.meta.id,mediaId,c.ep.id);clearHomeResume(plugin.meta.id,mediaId,c.ep.id);}if(!neutralAdvance){if(homePreview&&!homeHistory&&presentation.onHistoryNext)advanceRecommendation();else void advanceAfterEnd();}}else if(host.prefs.autoNext)presentation.onNext?.();}}} onFailure={failed}/>}
    {(detailOpen || detailMotion === "drag" || detailMotion === "settle") && active && <MediaDetailSheet modal={detailOpen} dismissByRightSwipe={isMobile} dismissByDownSwipe={isMobile} swipeMotion={detailMotion} item={detail || entryItem || null} poster={poster} source={plugin.meta.name} pluginId={plugin.meta.id} feedbackTags={itemTags}
      favorite={!!entry?.tracking} onFavorite={favoriteAction}
      cachePanel={canPlay && (selectedEpisode || currentList) ? <OfflineEpisodePanel pluginId={plugin.meta.id}
        mediaId={mediaId} playlistId={cacheListId} initial={currentList?.episodes||(selectedEpisode?[selectedEpisode.ep]:[])}
        currentId={selectedEpisode?.ep.id} load={loadCacheSeries} workOf={cacheWork} onQueue={putCache}
        onRememberCurrent={()=>rememberCacheCurrent(plugin.meta.id,mediaId)}/> : undefined} onClose={()=>{setDetailOpen(false);if(!homePreview&&!fullPlayback)onBack?.();}}
      onPlay={beginPlayback} busy={busy || !canPlay || !detail || (!media && !currentList?.episodes.some(ep=>!ep.locked) && !currentList?.next)}
      playLabel={busy ? "正在准备…" : resumeLabel}
      error={error} onRetry={()=>{setError("");setDetailRound(v=>v+1);}}>
      {episodesPanel}
      {detailOpen && detail && <div className="hg-detail-secondary"><button aria-pressed={!!entry?.tracking} onClick={()=>void host.put(plugin.meta.id,detail,{tracking:!entry?.tracking}).catch(e=>setError(pluginError(e)))}>{entry?.tracking ? "已追更" : "追更这部作品"}</button>{relatedPanel}<details><summary>更多作品信息</summary><MediaInteractions plugin={plugin} detail={detail}/><button onClick={manage}>管理此片源</button></details></div>}
    </MediaDetailSheet>}
    {switching&&detail&&active&&<SourceSwitcher plugin={plugin} detail={detail} previousEpisode={current.current?.ep} getPosition={()=>position.current} beforeSwitch={save} onConfirm={(id,nextId,next)=>onSwitch(id,nextId,next?{...next,playbackTrail:extendTrail()}:undefined)} onClose={()=>setSwitching(false)}/>}
  </div>;
}

function PlaybackOptions({ stage, choices, disabled, onServer, onStream }: {
  stage: string; choices: PlaybackChoices; disabled: boolean; onServer: (id: string) => void; onStream: (index: number) => void;
}) {
  return <div>
    {choices.servers.length > 1 && <label>{stage}播放线路<select aria-label={`${stage}播放线路`} disabled={disabled} value={choices.serverId || ""} onChange={e => onServer(e.target.value)}>
      <option value="">插件默认</option>{choices.servers.map(server => <option key={server.id} value={server.id}>{server.label || server.id}</option>)}
    </select></label>}
    {choices.streams.length > 1 && <label>{stage}清晰度 / 播放流<select aria-label={`${stage}播放流`} disabled={disabled} value={choices.streamIndex} onChange={e => onStream(Number(e.target.value))}>
      {choices.streams.map(stream => <option key={stream.index} value={stream.index}>{stream.label || [stream.height && `${stream.height}p`, stream.codec, stream.format || stream.kind].filter(Boolean).join(" · ") || `播放流 ${stream.index + 1}`}</option>)}
    </select></label>}
  </div>;
}
