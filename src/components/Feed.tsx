import React, { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { toggleVideoPictureInPicture } from "../privacyMode";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { setMobileOrientation } from "../orientation";
import { isMobile } from "../environment";
import { fmtTime } from "../format";
import { relativeSeekTarget, useSeekInput } from "../useSeekInput";
import {useHost} from "../plugins/HostContext";
import { landscapeDock, LANDSCAPE_PILL_HEIGHT } from "./landscapeDock";
import { mobileVideoFraming, mobileVideoLayout } from "../mobileVideoLayout";
import { useStore } from "../store";
import PlaybackRateSlider from "./PlaybackRateSlider";
import { createPortal } from "react-dom";
import { PlaybackWindowActions } from "./DesktopChrome";
import { Sheet } from "./ui";
import VideoSurface, { type VideoHandle } from "./VideoSurface";
import PlayerControls from "./PlayerControls";
import EpisodeLikeButton from "./EpisodeLikeButton";
import PlaybackLock, { SidePlaybackLock } from "./PlaybackLock";
import { registerBackHandler } from "../back";
import { cacheScrubChoice } from "./cacheScrub";
import CacheQuickMenu,{cacheMenuRows,type CachePrompt} from "./CacheQuickMenu";
import { playerHaptic } from "../haptics";
import {speedHoldCrossing,speedHoldLane,speedHoldRate,type SpeedHoldAction} from "./speedHoldGesture";
import ActionBurst,{useActionBurst} from "./ActionBurst";
import { IOS_BACK_EDGE } from "../iosBackGesture";
import { useVerticalSwipe } from './useVerticalSwipe';
import { landscapeSkip, landscapeTapZone, playbackTaps } from './playbackTaps';
import type { HomeResume } from "../plugins/homeWatchState";
import type { PreparedMedia } from "../plugins/client";
import { IMore, IFeedVolumeMute, IPip, IBack, IBoltF, IChevR, IChevronDown, IChevronUp, IClose, ICommentF, ICompress, IDownload, IGrid, IExpand, IList, ILockF, IPauseF, IPlayF, IRotate, ISearch, ISettings, IStarF, IVol, IVolMute } from "../icons";

export type PlayerPanel = "detail" | "episodes" | "comments" | "playback" | "cache";
type GestureMode = "idle" | "hold" | "horizontal" | "landscapeScrub" | "detail" | "pan";
type SurfacePanel = PlayerPanel | "more" | "speed";
export interface FeedPresentation {
  playIntent?: number; restartAtEnd?: boolean; restorePaused?:boolean; onVisit?: (visit:HomeResume)=>void; onHistoryNext?:()=>void; mode?: "preview" | "full"; onOpenDetail?: () => void;
  detailSwipe?: { direction: -1 | 1; move: (distance: number) => void; finish: (commit: boolean) => void; locked: () => boolean };
  title?: string; author?: string; description?: string; score?: number; poster?: string;
  episodeLabel?: string; episodeNumber?: number; qualityLabel?: string; episodeCount?: number; favorite?: boolean; onFavorite?: () => void; episodeLiked?: boolean; onEpisodeLike?: () => void; onEpisodeCache?: () => void; cacheMessage?:string; cachePercent?:number; cachePrompt?:CachePrompt;
  panels?: Partial<Record<PlayerPanel, ReactNode>>; social?: ReactNode; topLeading?: ReactNode;
  onPanelChange?: (panel: PlayerPanel) => void;
  onBack?: () => void; onNext?: () => void; onQuickSkip?:()=>void; onRecommend?: (trail?:readonly HomeResume[],manual?:boolean,onCommit?:()=>void,swipes?:import("../store").QueuedRecommendationSwipes) => void; onPrevious?: () => void; onNextEpisode?: () => void; onPreviousEpisode?: () => void;
  queueIndex?: number; total?: number; preservePresentation?:boolean; adoptSeasonPresentation?:boolean; fullscreenScope?: { current: boolean }; autoReturn?: { serial:number; go?:()=>void; fromRoute:boolean; manual?:boolean };
  nextPending?:boolean; onNextPending?:()=>void;
  neutralAdvance?:boolean;
  neutralRetry?:()=>void;
  allowUnknownAdvance?:boolean;
  previousPreview?: { title: string; poster?: string }; nextPreview?: { title: string; poster?: string };
}
export interface FeedProps extends FeedPresentation {
  media: PreparedMedia | null; position: number; active?: boolean; viewActive?: boolean; navigationActive?: boolean; preparing?: boolean; error?: string; onRetry?: () => void;
  onPosition: (t: number, duration?: number, foregroundRate?:number) => void; onFailure: (reason?:string) => void;
  onPresentedFrame?:()=>void; stageSilently?:boolean; holdUnresolvedNeighbors?:boolean; neutralPreview?:{title:string;poster?:string};
  onVideoDecoded?: (video:HTMLVideoElement)=>void;
  onPlaying?: () => void; onStopped?: () => void; onEnded?: () => void;
  onBuffer?: (seconds: number) => void; onWaiting?: () => void; onSustainedStall?: () => void;
}
/** Restored from 5f88442 Feed: shared desktop chrome and mobile gestures.
 * Plugin adapters own metadata, sessions and persistence; this component owns presentation. */
export default function Feed({media, position, active=true, viewActive=active, navigationActive=active, preparing=false, error="", onRetry, onPosition, onFailure, onPlaying, onStopped, onEnded, onBuffer, onWaiting, onSustainedStall, onVideoDecoded, onPresentedFrame, stageSilently, holdUnresolvedNeighbors, neutralAdvance, neutralRetry, allowUnknownAdvance, neutralPreview,
 title="", author="", description="", score, poster:posterUrl, episodeLabel="", episodeNumber, qualityLabel, episodeCount=0, favorite=false, onFavorite, episodeLiked=false, onEpisodeLike, onEpisodeCache, cacheMessage, cachePercent, cachePrompt,
 playIntent=0, restartAtEnd=false, restorePaused=false, mode="full", onOpenDetail, detailSwipe, panels={}, social, topLeading, onPanelChange, onBack, onNext, onQuickSkip, onPrevious, onNextEpisode, onPreviousEpisode, queueIndex=0, total=1, preservePresentation=false, adoptSeasonPresentation=false, fullscreenScope, autoReturn, previousPreview, nextPreview, nextPending, onNextPending}: FeedProps) {
  const store=useStore(), {muted,setMuted,volume,setVolume}=store;
  const {prefs}=useHost();
  const activeRef = useRef(active); activeRef.current = active;
  const viewActiveRef = useRef(viewActive); viewActiveRef.current = viewActive;
  const isDesktop=!isMobile, preview=mode==="preview";
  // Share the mobile feed layout without changing full-player episode navigation.
  const watchFeed=!isDesktop && !preview && !!onBack;
  const feedLayout=preview || watchFeed;
  const showWorkLink=preview && episodeCount!==1;
  useEffect(() => {
    if (!active || store.platform !== "ios" || !media?.url) return;
    const native=window as Window & {webkit?:{messageHandlers?:{hghubNativeGlass?:{postMessage:(request:unknown)=>void}}}};
    const arm=()=>{if(!document.hidden)native.webkit?.messageHandlers?.hghubNativeGlass?.postMessage({watchPlaybackVolume:true});};
    const revealAudio=()=>{
      if(!activeRef.current||document.hidden)return;
      videoRef.current?.mute(false);
      setMuted(false);
      if(volume===0)setVolume(.7);
    };
    window.addEventListener("hghub-system-volume-change",revealAudio);
    window.addEventListener("hghub-native-glass-ready",arm);
    document.addEventListener("visibilitychange",arm);
    arm();
    return ()=>{
      window.removeEventListener("hghub-system-volume-change",revealAudio);
      window.removeEventListener("hghub-native-glass-ready",arm);
      document.removeEventListener("visibilitychange",arm);
    };
  },[active,store.platform,media?.url,setMuted,volume,setVolume]);
  const boxRef=useRef<HTMLDivElement>(null), copyRef=useRef<HTMLDivElement>(null), videoRef=useRef<VideoHandle>(null);
  const [copyTop,setCopyTop]=useState<number>();
  const lastWheel=useRef(0);
  const playKey=media ? `${media.sessionId}:${media.version}` : "pending", playUrl=media?.url;
  const [hint,setHint]=useState("");
  const [landscapeScrubTime,setLandscapeScrubTime]=useState<number|null>(null);
  const [jumpCue,setJumpCue]=useState<{side:"left"|"right";seconds:number}>();
  const jumpTimer=useRef<number|undefined>(undefined);
  useEffect(()=>{setJumpCue(undefined);return()=>window.clearTimeout(jumpTimer.current);},[playKey]);
  const toast=(message:string,_kind?:string)=>setHint(message);
  useEffect(()=>{if(!hint)return;const t=window.setTimeout(()=>setHint(""),2200);return()=>window.clearTimeout(t);},[hint]);
  const [subtitle,setSubtitle]=useState(-1);
  useEffect(()=>setSubtitle(media?.playback.subtitles?.filter(t=>t.format==="vtt").findIndex(t=>t.default)??-1),[playKey]);
  const cachePromptRef=useRef(cachePrompt);cachePromptRef.current=cachePrompt;
  const cacheMenuRef=useRef<HTMLDivElement>(null);
  const pauseAnchor=useRef<HTMLButtonElement>(null);
  const [cacheChoice,setCacheChoice]=useState<ReturnType<typeof cacheScrubChoice>>();
  const cacheChoiceRef=useRef<ReturnType<typeof cacheScrubChoice>>(undefined);
  const scrubCacheChoice=(y:number,originY:number)=>{
    if(!cachePromptRef.current)return;
    const choice=cacheScrubChoice(y,originY,cacheMenuRows(cacheMenuRef.current));
    if(choice!==cacheChoiceRef.current){cacheChoiceRef.current=choice;setCacheChoice(choice);if(choice)playerHaptic("tap");}
  };
  const releaseCacheChoice=(y:number|null,originY:number)=>{
    const choice=y===null?"close":cacheScrubChoice(y,originY,cacheMenuRows(cacheMenuRef.current));
    cacheChoiceRef.current=undefined;setCacheChoice(undefined);
    if(choice)cachePromptRef.current?.[choice]?.();
  };
  useEffect(()=>{
    if(!cachePrompt){cacheChoiceRef.current=undefined;setCacheChoice(undefined);return;}
    const dismiss=(event:PointerEvent)=>{
      if(event.target instanceof Element && !event.target.closest(".hg-cache-scope,[data-feed-action=like]"))cachePromptRef.current?.close();
    };
    document.addEventListener("pointerdown",dismiss);
    const unregister=registerBackHandler(()=>{cachePromptRef.current?.close();return true;},10);
    return ()=>{document.removeEventListener("pointerdown",dismiss);unregister();};
  },[!!cachePrompt]);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [vsize, setVsize] = useState({ w: 0, h: 0 });
  const [surfaceSize, setSurfaceSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    if (isDesktop || !boxRef.current) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSurfaceSize(old => old.w === width && old.h === height ? old : { w: width, h: height });
    });
    observer.observe(boxRef.current);
    return () => observer.disconnect();
  }, [isDesktop]);
  const [buffered, setBuffered] = useState(0);
  const [playback, setPlayback] = useState<{ key: string; phase: 'loading' | 'playing' | 'paused' }>({ key: playKey, phase: 'loading' });
  const heldEnd=useRef<string | undefined>(undefined);
  const atRestoredEnd=!!media&&restartAtEnd&&heldEnd.current!==playKey;
  const atRestoredPause=!!media&&(restartAtEnd||restorePaused)&&heldEnd.current!==playKey;
  const phase = preparing ? 'loading' : atRestoredPause ? 'paused' : playback.key !== playKey ? 'loading' : playback.phase;
  const paused = phase === 'paused', waiting = phase === 'loading';
  const setPhase = (phase: typeof playback.phase) => setPlayback({ key: playKey, phase });
  const {playerLocked:controlsLocked,setPlayerLocked:setControlsLocked}=store;
  const {playbackRate: rate, setPlaybackRate: setRate} = store;
  const [err, setErr] = useState("");
  /* 取播放地址失败后手动重试：递增即重新触发拉取 */
  const [panel, setPanel] = useState<SurfacePanel | null>(null);
  const [speedPosition, setSpeedPosition] = useState<React.CSSProperties>({});
  const speedButton = useRef<HTMLButtonElement | null>(null);
  const speedOptions = useRef<HTMLDivElement | null>(null);
  const closeSpeed = () => {
    setPanel(null);
    speedButton.current?.focus({preventScroll:true});
  };
  const openSpeed = (button: HTMLButtonElement) => {
    const rect = button.getBoundingClientRect(), viewport = window.innerWidth;
    speedButton.current = button;
    const width = Math.min(420, viewport - 24);
    const left = Math.max(12, Math.min(viewport - width - 12, rect.left + rect.width / 2 - width / 2));
    const y = rect.bottom + 8;
    setSpeedPosition({left, width, ...(y + 90 <= window.innerHeight - 12 ? {top:y} : {bottom:window.innerHeight - rect.top + 8})});
    setPanel("speed");
  };
  useEffect(() => {
    if (panel !== "speed" || !active) return;
    speedOptions.current?.querySelector<HTMLElement>('[role="slider"]')?.focus({preventScroll:true});
    const close = () => setPanel(null);
    window.addEventListener("resize", close);
    return () => window.removeEventListener("resize", close);
  }, [panel, active]);

  useEffect(() => { if (panel && panel !== "more" && panel !== "speed") onPanelChange?.(panel); }, [panel, onPanelChange]);
  const resumeAfterOverlay = useRef(false);
  useEffect(() => {
    if (!active) resumeAfterOverlay.current = !paused;
    else if (!restartAtEnd && !restorePaused && resumeAfterOverlay.current) { resumeAfterOverlay.current = false; videoRef.current?.play(); }
  }, [active]);
  useEffect(() => { if (playIntent && active) videoRef.current?.play(); }, [playIntent]);
  useEffect(() => { setPanel(null); wake(); }, [mode]);
  /* 续播：拿到时长后再 seek 一次（只对进入时那一条生效） */
  const theater = store.theater;
  const setTheater = store.setTheater;
  const fs = store.fs;
  const setFs = store.setFs;
  const clean = store.clean;
  const setClean = store.setClean;

  /* 追踪手机视口是否已处于物理/系统横屏状态（window.innerWidth > window.innerHeight） */
  const [vpLandscape, setVpLandscape] = useState(
    () => typeof window !== "undefined" && window.innerWidth > window.innerHeight,
  );

  const tapsRef = useRef<ReturnType<typeof playbackTaps> | null>(null);
  const taps = tapsRef.current ??= playbackTaps((fn,ms)=>window.setTimeout(fn,ms), id=>window.clearTimeout(id), Date.now);
  const clearTapTimer = taps.clear;

  /* 桌面：鼠标闲置 2.8s 自动隐藏播放器 UI（沉浸） */
  const [idle, setIdle] = useState(false);
  const idleTimer = useRef<number | undefined>(undefined);
  const wake = useCallback(() => {
    setIdle(false);
    window.clearTimeout(idleTimer.current);
    idleTimer.current = window.setTimeout(() => setIdle(true), 2800);
  }, []);
  useEffect(() => {
    if (!isDesktop) return undefined;
    wake();
    return () => window.clearTimeout(idleTimer.current);
  }, [isDesktop, wake]);
  useEffect(() => {
    if (paused) { setIdle(false); window.clearTimeout(idleTimer.current); }
  }, [paused]);
  const [fullscreen, setFullscreen] = useState(()=>!!document.fullscreenElement);

  /* —— 移动端手势 & 竖屏横片缩放 —— */
  const [holdRate,setHoldRate]=useState<number|null>(null),[speedLock,setSpeedLock]=useState<number|null>(null);
  const holdSpeed=holdRate!==null;
  const holdRef = useRef(false);
  const holdTune=useRef<{lane:number;startRate:number;rate:number}>({lane:0,startRate:2,rate:2});
  const speedHoldAction=useRef<SpeedHoldAction>(null);
  const [speedPreview,setSpeedPreview]=useState<SpeedHoldAction>(null);
  const showSpeedAction=(action:SpeedHoldAction)=>{
    if (speedHoldAction.current===action) return;
    speedHoldAction.current=action;
    setSpeedPreview(action);
  };
  const speedBadgeLocked=speedPreview==="lock"||(speedLock!==null&&speedPreview!=="unlock");
  /* 竖屏下横屏视频适应模式 + 双指无级缩放/平移 */
  const [portraitFit, setPortraitFit] = useState<"contain" | "cover">("contain");
  const [manualFraming,setManualFraming]=useState(false);
  const [duoOuter,setDuoOuter]=useState(()=>document.documentElement.hasAttribute("data-hghub-closed"));
  useEffect(()=>{
    if(store.platform!=="ios")return;
    const root=document.documentElement;
    const sync=()=>setDuoOuter(root.hasAttribute("data-hghub-closed"));
    const observer=new MutationObserver(sync);
    observer.observe(root,{attributes:true,attributeFilter:["data-hghub-closed"]});
    sync();return()=>observer.disconnect();
  },[store.platform]);
  const [zoom, setZoom] = useState({ scale: 1, x: 0, y: 0, gesturing: false });
  const [loadingNextHint,setLoadingNextHint]=useState(false);
  const [gestureFinished,notifyGestureFinished]=useState(0);
  const loadingNextTimer=useRef<number|undefined>(undefined);
  const announceLoadingNext=()=>{
    onNextPending?.();
    setLoadingNextHint(true);window.clearTimeout(loadingNextTimer.current);
    loadingNextTimer.current=window.setTimeout(()=>setLoadingNextHint(false),1800);
  };
  useEffect(()=>()=>window.clearTimeout(loadingNextTimer.current),[]);
  const firstPlayingAt=useRef<number | undefined>(undefined);
  const failedPreview=useRef(false);failedPreview.current=!!(err||error);
  const manualNext=onNext?()=>{
    if(onQuickSkip && !document.hidden && !failedPreview.current &&
      (firstPlayingAt.current===undefined || performance.now()-firstPlayingAt.current<4000)) onQuickSkip();
    onNext();
  }:undefined;
  const neutralPaused=useRef<{key:string;resume:boolean}|undefined>(undefined);
  useLayoutEffect(()=>{
    if(neutralAdvance){
      const video=videoRef.current?.el();
      if(!neutralPaused.current||neutralPaused.current.key!==playKey){
        neutralPaused.current={key:playKey,resume:!!video&&!video.paused&&!video.ended};
        if(video&&!video.paused)video.pause();
      }
    }else if(neutralPaused.current){
      const old=neutralPaused.current;neutralPaused.current=undefined;
      if(old.key===playKey&&old.resume&&active)void videoRef.current?.play();
    }
  },[neutralAdvance,playKey,active]);
  const swipe = useVerticalSwipe(!isDesktop && navigationActive && !controlsLocked && !panel && zoom.scale <= 1.05,
    preview ? onPrevious : onPreviousEpisode, preview ? nextPending&&!allowUnknownAdvance ? undefined : manualNext : onNextEpisode,
    !!nextPending&&!allowUnknownAdvance,announceLoadingNext,previousPreview,nextPreview??(allowUnknownAdvance?{title:"正在加载下一条…"}:undefined),!allowUnknownAdvance&&(!preview||holdUnresolvedNeighbors)&&!nextPreview,!!holdUnresolvedNeighbors&&!previousPreview);
  const pinchRef = useRef<{
    dist0: number; midX0: number; midY0: number; scale0: number; x0: number; y0: number;
  } | null>(null);
  /* 进度条拖动 */
  const barSeek = useSeekInput({ time, duration, enabled: active && !controlsLocked, resetKey: playKey,
    relative: !isDesktop && !vpLandscape, mobilePointer: !isDesktop, tapToSeek: true, onSeek: (t) => { setErr(""); setTime(t); videoRef.current?.seek(t, "mobile_bar"); } });
  const barPct = barSeek.dragging && duration > 0 ? barSeek.time / duration : null;
  const gesture = useRef<{
    x: number; y: number; startX: number; startY: number; t: number; timer: number | null;
    mode: GestureMode; pointerId:number; fromBackEdge:boolean; control:HTMLElement|null;
    detailX: number; detailTime: number; detailVelocity: number;
    screenSeek?: {key: string; startTime: number; duration: number; width: number; target: number};
  } | null>(null);

  const suppressedControlClick=useRef<HTMLElement|null>(null);
  /* 倍速：长按 / 锁定 → 2.0x，否则用基准倍速 */
  const effRate = holdRate ?? speedLock ?? rate;
  /* 进度条显示百分比（拖动时用拖动值） */
  const barProgress = barPct ?? (duration ? (landscapeScrubTime ?? time) / duration : 0);
  const adaptiveVideo=mobileVideoLayout(surfaceSize.w,surfaceSize.h,vsize.w,vsize.h,{
    duoOuter:store.platform==="ios"&&duoOuter,blur:prefs.duoOuterBlur,forceFill:prefs.duoOuterForceFill,manual:manualFraming,immersive:fs||fullscreen||clean,
  });
  const framing=mobileVideoFraming(adaptiveVideo,manualFraming?zoom.scale:undefined);
  const playbackScale=framing.scale;
  useEffect(()=>{
    if(duoOuter){setManualFraming(false);setZoom({scale:1,x:0,y:0,gesturing:false});}
  },[prefs.duoOuterForceFill]);
  /* 是否为横屏视频（16:9 等宽大于高） */
  const isLandscapeVideo = vsize.w > vsize.h && vsize.h > 0;

  /* 借鉴 stclock1988/hghub-ios (PlayerView.swift keepPlayingThroughTransition)：
     iOS 在横竖屏几何旋转或全屏视图层级切换期间，系统底层 AVPlayer / WebKit 视频层可能被短暂挂起暂停。
     在过渡窗口期内分批重申 play()，确保旋转/全屏切换不中断播放。 */
  const keepPlayingTimers = useRef<number[]>([]);
  const stopRotationPlay = useCallback(() => {
    keepPlayingTimers.current.forEach(id=>window.clearTimeout(id));
    keepPlayingTimers.current = [];
  }, []);
  const keepPlayingThroughTransition = useCallback(() => {
    stopRotationPlay();
    const el = videoRef.current?.el();
    if (!el || el.paused || el.ended) return;
    keepPlayingTimers.current = [50,150,300,500,800,1200].map(delay=>window.setTimeout(() => {
      const v = videoRef.current?.el();
      if (activeRef.current && v && v.paused && !v.ended) videoRef.current?.play();
    },delay));
  }, [stopRotationPlay]);
  const startFromPause=()=>{
    if(atRestoredPause)heldEnd.current=playKey;
    if(atRestoredEnd)videoRef.current?.seek(0);
    videoRef.current?.play();
  };
  const togglePlayback = () => { stopRotationPlay(); if(atRestoredPause)startFromPause();else videoRef.current?.toggle(); };
  const centerButtonAt = useRef(-Infinity);
  const tapCenterButton = () => {
    if(cachePrompt)return;
    if(!isDesktop && vpLandscape){
      const now=performance.now();
      if(now-centerButtonAt.current<260)return;
      centerButtonAt.current=now;
    }
    clearTapTimer();
    if(paused)startFromPause();else togglePlayback();
  };
  const tapVideo = (clientX?:number) => {
    if (!activeRef.current || controlsLocked || panel || !playUrl) return;
    const playback=()=>{ if (activeRef.current) togglePlayback(); };
    const chrome=()=>{ if (activeRef.current) setClean(c=>!c); };
    const frame=boxRef.current?.getBoundingClientRect();
    if(isDesktop||!vpLandscape||clientX===undefined||!frame){taps.tap(playback,chrome);return;}
    const zone=landscapeTapZone(clientX,frame.left,frame.width);
    const reveal=()=>{if(activeRef.current)setClean(false);};
    if(zone==="center"){
      taps.tap(chrome,()=>{reveal();playback();},zone);
      return;
    }
    taps.tap(reveal,()=>{
      const video=videoRef.current?.el();
      if(!activeRef.current||!video)return;
      const jump=landscapeSkip(video.currentTime,video.duration,zone);
      if(!jump||Math.abs(jump.delta)<.05)return;
      videoRef.current?.seek(jump.target,"landscape_double_tap");setTime(jump.target);
      setJumpCue({side:zone,seconds:Math.round(Math.abs(jump.delta))});
      window.clearTimeout(jumpTimer.current);
      jumpTimer.current=window.setTimeout(()=>setJumpCue(undefined),850);
    },zone);
  };

  const localRotation = useRef(adoptSeasonPresentation && !!store.homeHandoff.current?.forced), rotationRequest = useRef(0);
  useEffect(() => { if (adoptSeasonPresentation) store.homeHandoff.current = null; }, [adoptSeasonPresentation]);
  const forcedRotation = fullscreenScope ?? localRotation;
  const [rotating,setRotating] = useState(false);
  const viewport = useRef(vpLandscape);
  useEffect(() => {
    if (isDesktop) return;
    const onViewportChange = () => {
      const isLand = window.innerWidth > window.innerHeight;
      if (isLand === viewport.current) return;
      viewport.current = isLand;
      clearTapTimer();
      setVpLandscape(isLand);
      if (viewActive && !preview && !forcedRotation.current) {
        setFs(isLand);
        keepPlayingThroughTransition();
      }
    };
    onViewportChange();
    window.addEventListener("resize", onViewportChange);
    window.addEventListener("orientationchange", onViewportChange);
    return () => {
      window.removeEventListener("resize", onViewportChange);
      window.removeEventListener("orientationchange", onViewportChange);
    };
  }, [isDesktop, viewActive, preview, setFs, keepPlayingThroughTransition, clearTapTimer]);

  const releaseRotation = useCallback(() => {
    rotationRequest.current++;
    if (!forcedRotation.current) return;
    forcedRotation.current = false;
    void setMobileOrientation(false).catch(()=>{});
  }, [forcedRotation]);
  useEffect(() => {
    if (!viewActive && !preservePresentation && !store.homeHandoff.current) {
      if (forcedRotation.current) setFs(false);
      setClean(false);setControlsLocked(false);
      releaseRotation(); stopRotationPlay(); setRotating(false);
    }
    return () => {
      // Sibling cards share a native orientation lock. A media switch isn't leaving the home player.
      if (fullscreenScope) rotationRequest.current++;
      else if (!store.homeHandoff.current) releaseRotation();
      stopRotationPlay();
    };
  }, [viewActive,preservePresentation,fullscreenScope,forcedRotation,releaseRotation,stopRotationPlay,setFs,setClean,setControlsLocked]);

  const enterFs = async () => {
    if (!activeRef.current || rotating) return;
    clearTapTimer();
    const ticket = ++rotationRequest.current;
    forcedRotation.current = true;
    setRotating(true);
    // Call play while UIKit/WebKit still has the user gesture from the button.
    if (!atRestoredPause && videoRef.current?.el()?.paused) videoRef.current?.play();
    try {
      const rotation = setMobileOrientation(true);
      const retry = window.setTimeout(keepPlayingThroughTransition,0);
      await rotation.finally(()=>window.clearTimeout(retry));
      if (ticket !== rotationRequest.current || !activeRef.current) return;
      setClean(false);
      setFs(true);
      keepPlayingThroughTransition();
    } catch {
      if (ticket === rotationRequest.current && activeRef.current) {
        releaseRotation();
        setHint("无法切换屏幕方向");
        setRotating(false);
      }
    } finally { if (ticket === rotationRequest.current) setRotating(false); }
  };
  const exitFs = () => {
    clearTapTimer();
    releaseRotation();
    setRotating(false);
    keepPlayingThroughTransition();
    setClean(false);
    setFs(false);
  };

  const [autoArrival,setAutoArrival]=useState<{key:string;title?:string;poster?:string}|null>(null);
  useEffect(()=>{setAutoArrival(null);},[playKey]);
  const handledAutoReturn=useRef(0);
  useEffect(()=>{
    const action = autoReturn?.go;
    if(!action || !autoReturn.serial || handledAutoReturn.current===autoReturn.serial || !viewActive || !active || gesture.current || swipe.locked.current) return;
    handledAutoReturn.current=autoReturn.serial;
    const goNext=()=>{
      if(!viewActiveRef.current) return;
      if(!autoReturn.manual&&!autoReturn.fromRoute&&!isDesktop&&nextPreview)setAutoArrival({key:playKey,...nextPreview});
      if(autoReturn.fromRoute) store.homeHandoff.current={forced:forcedRotation.current,fs,clean,locked:controlsLocked};
      action();
    };
    if(neutralAdvance || autoReturn.fromRoute || autoReturn.manual || isDesktop || controlsLocked || panel || zoom.scale>1.05 || !swipe.advance(goNext,boxRef.current?.clientHeight || window.innerHeight)) goNext();
  },[autoReturn?.serial,autoReturn?.go,viewActive,active,gestureFinished,swipe.settling]);

  const go=(delta:number)=>{ if(!active || controlsLocked || panel) return; if(preview) delta>0 ? manualNext?.() : onPrevious?.(); else delta>0 ? onNextEpisode?.() : onPreviousEpisode?.(); };
  const onTimeTick=(t:number)=>{
    setTime(t);
    const v=videoRef.current?.el();
    onPosition(t,v?.duration,activeRef.current && !document.hidden && v && !v.paused && !v.seeking && !v.ended && v.readyState>=2 ? v.playbackRate : undefined);
  };
  const onDurationTick=(d:number)=>setDuration(d);
  useEffect(()=>{setTime(position);setDuration(0);setErr("");setManualFraming(false);setPortraitFit("contain");setZoom({scale:1,x:0,y:0,gesturing:false});},[playKey]);
  useEffect(()=>()=>{clearTapTimer();if(viewActiveRef.current && !fullscreenScope && !store.homeHandoff.current){store.setClean(false);store.setFs(false);setControlsLocked(false);}},[]);
  useEffect(()=>{videoRef.current?.rate(effRate);},[effRate,playKey]);
  useEffect(()=>{if(!panel || !active)return;return registerBackHandler(()=>{setPanel(null);return true;},10);},[panel,active]);
  useEffect(()=>{const sync=()=>setFullscreen(!!document.fullscreenElement);document.addEventListener("fullscreenchange",sync);return()=>document.removeEventListener("fullscreenchange",sync);},[]);
  const toggleFull=()=>{const el=boxRef.current?.closest(".win-main");if(document.fullscreenElement)void document.exitFullscreen();else void el?.requestFullscreen().catch(()=>toast("当前环境无法进入全屏"));};
  useEffect(()=>{
    if(!active || controlsLocked)return;
    const key=(e:KeyboardEvent)=>{
      if(e.defaultPrevented || document.querySelector("dialog[open]") || (e.target as HTMLElement).closest("input,textarea,select,button,[contenteditable=true]"))return;
      if(panel){if(e.key==="Escape"){e.preventDefault();setPanel(null);}return;}
      switch(e.key.toLowerCase()){
        case "arrowdown":e.preventDefault();go(1);break;case "arrowup":e.preventDefault();go(-1);break;
        case " ":e.preventDefault();togglePlayback();break;
        case "arrowleft":e.preventDefault();videoRef.current?.seek(time-5);break;case "arrowright":e.preventDefault();videoRef.current?.seek(time+5);break;
        case "pageup":if(!preview){e.preventDefault();onPreviousEpisode?.();}break;case "pagedown":if(!preview){e.preventDefault();onNextEpisode?.();}break;
        case "m":setMuted(v=>!v);break;case "t":break;case "f":isDesktop?toggleFull():(fs?exitFs():enterFs());break;
        case "c":if(panels.comments)setPanel("comments");break;case "e":if(preview)onOpenDetail?.();else if(panels.episodes)setPanel("episodes");break;
      }
      wake();
    };window.addEventListener("keydown",key);return()=>window.removeEventListener("keydown",key);
  },[active,controlsLocked,panel,time,onNext,onPrevious,fs,preview,onNextEpisode,onPreviousEpisode]);
  const showDetails = () => { if (!isDesktop && fs && panels.detail) { setPanel('detail'); return; } setPanel(null); if (onOpenDetail) onOpenDetail(); else setPanel("detail"); };
  const starBurst=useActionBurst();
  const mediaActions = (labels: boolean) => <>
    <EpisodeLikeButton liked={episodeLiked} labels={labels} onLike={onEpisodeLike} onCache={labels && panels.cache ? ()=>setPanel("cache") : onEpisodeCache}
      onCacheScrub={labels?undefined:scrubCacheChoice} onCacheRelease={labels?undefined:releaseCacheChoice}/>
    <button type="button" data-feed-action="favorite" onClick={()=>{if(onFavorite){playerHaptic("sharp");if(!favorite)starBurst.pop();onFavorite();}}} disabled={!onFavorite} aria-label={favorite?"取消追更":"收藏并追更"} aria-pressed={favorite}><span className="hg-action-glyph"><span className={starBurst.burst?"hg-action-kick":undefined} key={starBurst.burst}><IStarF size={28}/></span><ActionBurst pulse={starBurst.burst}/></span>{labels&&<small>{favorite?"已收藏":"收藏"}</small>}</button>
    <button type="button" data-feed-action="mute" data-mute-hidden={!labels&&!muted||undefined} disabled={!labels&&!muted} aria-hidden={!labels&&!muted||undefined} aria-label={muted?"取消静音":"静音"} aria-pressed={muted} onClick={()=>setMuted(m=>!m)}><span>{muted?<IFeedVolumeMute size={28}/>:<IVol size={28}/>}</span>{labels&&<small>{muted?"已静音":"静音"}</small>}</button>
  </>;
  const chooseRate = (value:number) => { setSpeedLock(null);setRate(value); };
  const panelContent=panel && panel!=="speed" && <><header className="legacy-panel-heading"><h2>{{detail:"作品详情",episodes:"选集",comments:"评论",playback:"画质与线路",cache:"缓存选集",more:"更多播放选项"}[panel]}</h2><button aria-label="关闭面板" onClick={()=>setPanel(null)}><IClose size={18}/></button></header><div className="legacy-panel-body">
    {panel === "more" ? <div className="hg-more-menu">
      <div className="hg-more-rate-group"><PlaybackRateSlider rate={rate} onRate={chooseRate}/></div>
      <div className="hg-more-media-actions" role="group" aria-label="媒体操作">{mediaActions(true)}</div>
      <div className="hg-more-shortcuts">
        {(onOpenDetail || panels.detail) && <button onClick={showDetails}><IList size={18}/>作品详情</button>}
        {panels.playback && <button onClick={()=>setPanel("playback")}><ISettings size={18}/>画质与线路</button>}
        {panels.cache&&<button onClick={()=>setPanel("cache")}><IGrid size={18}/>缓存选集</button>}
        <button onClick={()=>{setPanel(null);void togglePip();}}><IPip size={18}/>画中画</button>
        <button onClick={()=>{setPanel(null);lockControls();}}><ILockF size={18}/>锁定播放控制</button>
        {onBack&&<button onClick={onBack}><IBack size={18}/>退出播放</button>}
        {panels.comments && <button onClick={()=>setPanel("comments")}><ICommentF size={18}/>评论</button>}
      </div>
      <details><summary>操作说明</summary><p>{isDesktop ? "空格 播放/暂停 · ← → 快退/快进 · M 静音 · F 全屏 · E 选集" : "竖屏：单击播放/暂停、双击切换沉浸 · 横屏：中间单击显隐、双击播放/暂停，左右双击各跳 10 秒、在画面上左右滑动快退/快进 · 点击或拖动进度条定位 · 长按临时倍速 · 双指缩放画面"}</p></details>
    </div> : panels[panel]}
    {panel==="playback"&&media?.playback.subtitles?.some(t=>t.format==="vtt")&&<label className="flex flex-col gap-2 mt-4">字幕<select aria-label="字幕" value={subtitle} onChange={e=>{const n=Number(e.target.value);setSubtitle(n);const v=videoRef.current?.el();if(v)Array.from(v.textTracks).forEach((t,i)=>{t.mode=i===n?"showing":"disabled";});}}><option value={-1}>字幕关闭</option>{media.playback.subtitles.filter(t=>t.format==="vtt").map((t,i)=><option key={t.url} value={i}>{t.label||t.language||`字幕 ${i+1}`}</option>)}</select></label>}
  </div></>;
  /* —— 双指捏合缩放 & 平移（Pinch-to-Zoom & Pan） —— */
  const cancelSingleGesture = () => {
    swipe.cancel();
    clearTapTimer();
    const g = gesture.current;
    if (g?.timer) window.clearTimeout(g.timer);
    gesture.current = null;
    if(g)notifyGestureFinished(n=>n+1);
    if (g?.mode === "detail") detailSwipe?.finish(false);
    if (g?.mode === "landscapeScrub") setLandscapeScrubTime(null);
    if (holdRef.current) {
      holdRef.current = false;
      setHoldRate(null);
    }
    showSpeedAction(null);
  };

  const onTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (isDesktop || controlsLocked || panel) return;
    if (e.touches.length === 2) {
      cancelSingleGesture();
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      const dist0 = Math.max(12, Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY));
      const midX0 = (t0.clientX + t1.clientX) / 2;
      const midY0 = (t0.clientY + t1.clientY) / 2;
      pinchRef.current = {
        dist0,
        midX0,
        midY0,
        scale0: playbackScale,
        x0: zoom.x,
        y0: zoom.y,
      };
    }
  };

  const onTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (isDesktop || controlsLocked) return;
    if (e.touches.length === 2 && pinchRef.current) {
      const p = pinchRef.current;
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      const dist = Math.max(12, Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY));
      const midX = (t0.clientX + t1.clientX) / 2;
      const midY = (t0.clientY + t1.clientY) / 2;
      const nextScale = Math.max(0.85, Math.min(3.5, p.scale0 * (dist / p.dist0)));
      const rawDx = midX - p.midX0;
      const rawDy = midY - p.midY0;
      const dx = rawDx;
      const dy = rawDy;
      const maxX = Math.max(0, (nextScale - 1) * window.innerWidth * 0.55);
      const maxY = Math.max(0, (nextScale - 1) * window.innerHeight * 0.55);
      const nextX = Math.max(-maxX, Math.min(maxX, p.x0 + dx));
      const nextY = Math.max(-maxY, Math.min(maxY, p.y0 + dy));
      setManualFraming(true);
      setZoom({ scale: nextScale, x: nextX, y: nextY, gesturing: true });
    }
  };

  const onTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (isDesktop) return;
    if (pinchRef.current && e.touches.length < 2) {
      pinchRef.current = null;
      setZoom((prev) =>
        prev.scale < 1.08
          ? { scale: 1, x: 0, y: 0, gesturing: false }
          : { ...prev, gesturing: false },
      );
    }
  };

  /* —— 长按倍速 / 左滑详情 / 单击暂停或播放 / 双击沉浸 —— */
  const onDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isDesktop || controlsLocked || !navigationActive || panel || !e.isPrimary || pinchRef.current || gesture.current || e.button !== 0) return;
    const control=(e.target as HTMLElement).closest<HTMLElement>('button,a,input,select,textarea,summary,.hpp-home-errors,[role=dialog]');
    if(control&&!control.hasAttribute("data-hg-swipe-through"))return;
    suppressedControlClick.current=null;
    if((!preview||allowUnknownAdvance)&&swipe.locked.current)swipe.interruptSettle();
    if(swipe.locked.current)return;
    const el = e.currentTarget;
    const fromBackEdge=store.platform==="ios"&&e.pointerType==="touch"&&e.clientX<=IOS_BACK_EDGE&&!!(onBack||fs);
    if(!control&&!fromBackEdge)try { el.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    const g = {
      x: e.clientX, y: e.clientY, startX: e.clientX, startY: e.clientY,
      pointerId:e.pointerId,fromBackEdge,control,
      t: Date.now(), detailX: e.clientX, detailTime: performance.now(), detailVelocity: 0,
      mode: "idle" as GestureMode,
      timer: window.setTimeout(() => {
        const cur = gesture.current;
        if (neutralAdvance || !activeRef.current || !cur || cur.mode !== "idle" || cur.control || cur.fromBackEdge || pinchRef.current) return;
        clearTapTimer();
        cur.mode = "hold";
        document.dispatchEvent(new Event("hg:playback-gesture-claimed"));
        holdRef.current = true;
        const center=store.lastHoldRate.current;
        holdTune.current={lane:0,startRate:center,rate:center};
        setHoldRate(center);
        showSpeedAction(null);
        playerHaptic("keyTick");
      }, 380) as unknown as number,
    };
    gesture.current = g;
  };

  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (pinchRef.current) {
      cancelSingleGesture();
      return;
    }
    const g = gesture.current;
    if (!g || g.pointerId!==e.pointerId || isDesktop || !e.isPrimary) return;
    const rawDx = e.clientX - g.x;
    const rawDy = e.clientY - g.y;
    const dx = rawDx;
    const dy = rawDy;

    /* 水平从记忆档位逐级切换；转为纵向手势时保留选中的倍速。 */
    if (g.mode === "hold") {
      const tune=holdTune.current;
      if(!speedHoldAction.current)tune.lane=speedHoldLane(e.clientX-g.startX,tune.lane,e.clientY-g.startY,tune.startRate);
      const selected=speedHoldRate(tune.lane,tune.startRate), changed=selected!==tune.rate;
      const next=speedHoldCrossing(speedLock!==null,e.clientY-g.startY,speedHoldAction.current,tune.lane!==0||selected!==tune.startRate);
      if(changed){tune.rate=selected;setHoldRate(selected);}
      showSpeedAction(next.action);
      if(next.pulse||changed)playerHaptic("keyTick");
      return;
    }

    if (g.mode === "idle") {
      const horizontal = Math.abs(dx), vertical = Math.abs(dy);
      if (horizontal > 12 && horizontal > vertical * 1.25) {
        clearTapTimer();
        if (g.timer) window.clearTimeout(g.timer);
        if(g.control||g.fromBackEdge||detailSwipe?.locked()){g.mode="horizontal";return;}
        const el=videoRef.current?.el(), width=boxRef.current?.clientWidth??0;
        if (vpLandscape && activeRef.current && el && Number.isFinite(el.duration) && el.duration>0 && width>0) {
          g.mode="landscapeScrub";
          g.screenSeek={key:playKey,startTime:el.currentTime,duration:el.duration,width,target:el.currentTime};
          document.dispatchEvent(new Event("hg:playback-gesture-claimed"));
        } else {
          g.mode = active && !fs && zoom.scale <= 1.05 && detailSwipe && dx * detailSwipe.direction > 0 ? "detail" : "horizontal";
        }
      } else if ((vertical > 12 && vertical > horizontal * 1.15) || (vertical > 24 && vertical >= horizontal)) {
        clearTapTimer();
        if (g.timer) window.clearTimeout(g.timer);
        g.mode = "pan";
        if(g.control)suppressedControlClick.current=g.control;
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
        document.dispatchEvent(new Event("hg:playback-gesture-claimed"));
      }
    }

    if (g.mode === "landscapeScrub" && g.screenSeek) {
      const q=g.screenSeek;
      q.target=Math.min(Math.max(0,q.duration-.15),relativeSeekTarget(q.startTime,e.clientX-g.startX,q.width,q.duration));
      setLandscapeScrubTime(q.target);
      return;
    }
    if (g.mode === "detail") {
      const now = performance.now(), elapsed = now - g.detailTime;
      if (elapsed > 0) g.detailVelocity = ((e.clientX - g.detailX) * (detailSwipe?.direction ?? -1)) / elapsed;
      g.detailTime = now;
      g.detailX = e.clientX;
      detailSwipe?.move(Math.max(0, dx * detailSwipe.direction));
    } else if (g.mode === "pan") swipe.move(dy, boxRef.current?.clientHeight || window.innerHeight);

  };

  const onUp = (e?: React.PointerEvent<HTMLDivElement>, cancelled = false) => {
    if (pinchRef.current) return;
    const g = gesture.current;
    if (!g || (e&&e.pointerId!==g.pointerId)) return;
    gesture.current = null;
    notifyGestureFinished(n=>n+1);
    if (g.timer) window.clearTimeout(g.timer);

    if (g.mode === "hold") {
      holdRef.current = false;
      setHoldRate(null);
      if (!cancelled) {
        const rate = holdTune.current.rate;
        store.rememberHoldRate(rate);
        if (speedHoldAction.current) setSpeedLock(speedHoldAction.current==="lock"?rate:null);
      }
      showSpeedAction(null);
      return;
    }
    if (g.mode === "detail") {
      const distance = e ? (e.clientX - g.startX) * (detailSwipe?.direction ?? -1) : 0;
      const flick = performance.now() - g.detailTime < 85 && g.detailVelocity > .48;
      detailSwipe?.finish(!cancelled && !!e && (distance >= Math.min(140, e.currentTarget.clientWidth * .23) || (distance >= 34 && flick)));
      return;
    }
    if (g.mode === "landscapeScrub") {
      setLandscapeScrubTime(null);
      const q=g.screenSeek;
      if(!cancelled && q && activeRef.current && vpLandscape && q.key===playKey) {
        videoRef.current?.seek(q.target,"landscape_relative_swipe");
        setTime(q.target);
      }
      return;
    }
    if (g.mode === "horizontal") return;

    // WebKit can coalesce a fast touch into a release without a last move.
    if(!cancelled&&e&&g.mode==="idle"&&Math.abs(e.clientY-g.startY)>Math.max(24,Math.abs(e.clientX-g.startX)*1.15)){
      g.mode="pan";if(g.control)suppressedControlClick.current=g.control;
    }
    if (g.mode === 'pan') {
      if (!cancelled && e) swipe.finish(e.clientY - g.startY, Date.now() - g.t, boxRef.current?.clientHeight || window.innerHeight);
      else swipe.cancel();
      return;
    }
    if (cancelled || !active || g.mode !== "idle" || g.control || g.fromBackEdge) return;
    const moveDist = e ? Math.hypot(e.clientX - g.x, e.clientY - g.y) : 0;
    if (Date.now() - g.t < 260 && moveDist < 16) tapVideo(e?.clientX);
  };

  useEffect(() => {
    if (!navigationActive || controlsLocked || panel) {
      clearTapTimer();
      onUp(undefined, true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [navigationActive, controlsLocked, panel]);

  useEffect(() => () => {
    clearTapTimer();
    stopRotationPlay();
    // A video loading, failing or switching may not cancel a finger already on the feed.
    if(gesture.current?.mode==="pan"||gesture.current?.mode==="idle")return;
    if (gesture.current?.timer) window.clearTimeout(gesture.current.timer);
    if (gesture.current?.mode === "detail") detailSwipe?.finish(false);
    gesture.current = null;
  }, [playKey]);

  const lockControls = () => { clearTapTimer(); setPanel(null); setControlsLocked(true); };

  /* 长按倍速 / 双指缩放 / 全屏期间禁止外层列表原生滚动 */
  useEffect(() => {
    if (isDesktop) return undefined;
    const el = boxRef.current;
    if (!el) return undefined;
    const fn = (e: TouchEvent) => {
      if ((e.target as HTMLElement).closest('[role=dialog]')) return;
      if (holdRef.current || pinchRef.current || fs || e.touches.length >= 2) {
        e.preventDefault();
      }
    };
    el.addEventListener("touchmove", fn, { passive: false });
    return () => el.removeEventListener("touchmove", fn);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDesktop, fs]);

  const togglePip = async () => {
    try {
      if(!await toggleVideoPictureInPicture(videoRef.current?.el()))toast("当前环境不支持画中画", "info");
    } catch { toast("画中画开启失败", "info"); }
  };

  const showAmbientBackdrop=adaptiveVideo.blur && playbackScale<=1.05;
  const effectiveFit: "contain" | "cover" = isDesktop
    ? "contain"
    : isLandscapeVideo
      ? (fs || vpLandscape ? "contain" : portraitFit)
      : framing.cover ? "cover" : "contain";

  const dockedLandscape=!isDesktop&&!preview&&isLandscapeVideo&&!vpLandscape&&!fs&&!fullscreen&&!clean;
  useEffect(()=>{
    const box=boxRef.current, copy=copyRef.current;
    if(!dockedLandscape||!box||!copy)return;
    const update=()=>setCopyTop(copy.getBoundingClientRect().top-box.getBoundingClientRect().top);
    const observer=new ResizeObserver(update);
    observer.observe(box);observer.observe(copy);update();
    return()=>observer.disconnect();
  },[dockedLandscape,watchFeed,controlsLocked,title,episodeLabel]);
  const dock=dockedLandscape&&surfaceSize.w>0&&surfaceSize.h>0
    ? landscapeDock(surfaceSize.w,surfaceSize.h,vsize.w,vsize.h,
      watchFeed?(copyTop??surfaceSize.h-126):surfaceSize.h-55,
      effectiveFit==="cover") : undefined;

  return (
    <div className="hg-swipe-viewport absolute inset-0 overflow-hidden bg-black" style={{touchAction:!isDesktop&&!panel?"none":undefined}}
      onClickCapture={e=>{const control=suppressedControlClick.current;if(e.detail!==0&&control?.contains(e.target as Node)){e.preventDefault();e.stopPropagation();suppressedControlClick.current=null;}}}
      onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd} onTouchCancel={onTouchEnd}
      onPointerDown={onDown} onPointerMove={e=>{if(isDesktop)wake();else onMove(e);}}
      onPointerUp={e=>onUp(e,false)} onPointerCancel={e=>onUp(e,true)} onLostPointerCapture={e=>onUp(e,true)}>
      {!isDesktop && (swipe.offset !== 0 || swipe.staged) && swipe.previews.map((item, i) => <div key={i} aria-hidden="true" className="hg-swipe-neighbor" style={{transform:'translate3d(0,' + (swipe.offset + (i ? swipe.height : -swipe.height)) + 'px,0)',transition:swipe.settling?'transform 220ms cubic-bezier(.2,.7,.2,1)':'none'}}>
        {!(i===1&&swipe.waitingNext&&!item)&&<>{(item?.poster || (!item&&!preview && posterUrl)) && <img src={item?.poster || posterUrl} alt=""/>}<strong>{item?.title || (i ? '加载下一条…' : '上一条')}</strong></>}
      </div>)}
      {loadingNextHint&&navigationActive&&preview&&<div className="hg-next-loading-hint" role="status">正在加载下一条</div>}
      {autoArrival?.key===playKey&&preparing&&!error&&<div aria-hidden="true" className="hg-swipe-neighbor hg-swipe-arrival">
        {(autoArrival.poster||posterUrl)&&<img src={autoArrival.poster||posterUrl} alt=""/>}<strong>{autoArrival.title||"加载下一集…"}</strong>
      </div>}
    <div
      style={{transform:swipe.offset ? 'translate3d(0,' + swipe.offset + 'px,0)' : undefined,transition:swipe.settling?'transform 220ms cubic-bezier(.2,.7,.2,1)':'none'}}
      data-hg-landscape-dock={!!dock||undefined}
      className={`hg-player-ui mode-${mode} absolute inset-0 overflow-hidden bg-black player-root ${controlsLocked ? "is-locked" : ""} ${!isDesktop && fs ? "is-mobile-fullscreen" : ""} ${watchFeed ? "hg-watch-feed" : ""} ${feedLayout && !showWorkLink ? "hg-no-work-link" : ""} ${isDesktop ? "player-surface" : ""} ${theater ? "is-theater" : ""} ${!preview && isDesktop && idle && !paused && !panel ? "is-idle" : ""}`}>
      {neutralAdvance&&<div className="absolute inset-0 grid place-items-center bg-black z-[80]" role="status" aria-live="polite">{neutralPreview?.poster&&<img alt="" src={neutralPreview.poster} className="absolute inset-0 h-full w-full object-contain opacity-70"/>}<div className="relative flex flex-col gap-2 items-center text-sm text-white/70">{neutralPreview?.title&&<strong>{neutralPreview.title}</strong>}{neutralRetry?<><span>暂时无法加载下一条</span><button data-hg-swipe-through className="rounded-full bg-white/10 px-4 py-2" onClick={neutralRetry}>重试</button></>:<span className="sr-only">正在加载下一条…</span>}</div></div>}
      <div className="absolute inset-0" inert={controlsLocked||neutralAdvance}>
      <div ref={boxRef} onWheel={e=>{
        if(!preview || !isDesktop || controlsLocked || panel || fs || Math.abs(e.deltaY)<35 || Date.now()-lastWheel.current<700 || (e.target as HTMLElement).closest("button,input,select"))return;
        lastWheel.current=Date.now();go(e.deltaY>0?1:-1);
      }}
        className="absolute inset-y-0 left-0 overflow-hidden"
        style={{ right: isDesktop && panel ? 372 : 0, transition: "right .3s cubic-bezier(.2,0,0,1)" }}>
        {[playKey].map((vid) => {
          const isActive = true;
          return (
            <section
              key="surface"
              style={!isActive && fs ? { display: "none" } : undefined}
              className={`relative w-full h-full snap-start snap-always ${fs && isActive ? "" : "overflow-hidden"}`}>
              {isActive && playUrl ? (
                <div className={!isDesktop && fs ? "fs-immersive" : "absolute inset-0"}>
                  <div
                    className="absolute inset-0 overflow-hidden"
                    style={{ touchAction: "none", ...(dock?{top:dock.pictureTop,bottom:"auto",height:dock.pictureHeight}:{}) }}>
                    <VideoSurface
                      ref={videoRef}
                      media={media!} position={position}
                      poster={fs ? undefined : posterUrl}
                      onDecoded={onVideoDecoded}
                      onPresentedFrame={onPresentedFrame}
                      autoPlay={!restartAtEnd&&!restorePaused&&!neutralAdvance}
                      active={active&&!neutralAdvance}
                      
                      muted={muted||!!stageSilently||!!neutralAdvance}
                      volume={volume}
                      rate={effRate}
                      fit={effectiveFit}
                      splitWidth={framing.splitWidth}
                      centerZoom={duoOuter&&manualFraming&&playbackScale>1.05}
                      showAmbientBackdrop={showAmbientBackdrop}
                      bleedToBottom={framing.splitWidth!==undefined}
                      scale={framing.renderScale}
                      panX={zoom.x}
                      panY={zoom.y}
                      isGesturing={zoom.gesturing}
                      onClick={() => { if (isDesktop) tapVideo(); }}
                      onTime={onTimeTick}
                      onDuration={onDurationTick}
                      onSize={(w, h) => setVsize({ w, h })}
                      onPlaying={() => { firstPlayingAt.current??=performance.now(); setPhase('playing'); setErr(""); onPlaying?.(); }}
                      onPause={() => { setPhase('paused'); onStopped?.(); }}
                      onWaiting={() => { setPhase('loading'); onWaiting?.(); }}
                      onEnded={() => { setPhase("paused"); onEnded?.(); }} onBuffered={setBuffered}
                      onBuffer={onBuffer}
                      onSustainedStall={onSustainedStall}
                      onError={reason => { setErr(reason||"播放失败"); onFailure(reason); }}
                    />
                  </div>

                  {landscapeScrubTime!==null && <div aria-hidden="true" className="pointer-events-none absolute z-40 left-1/2 top-[18%] -translate-x-1/2 rounded-lg bg-black/70 px-3 py-1 text-sm font-semibold tabular-nums text-white">{fmtTime(landscapeScrubTime)} / {fmtTime(duration)}</div>}
                  {/* 暂停 / 缓冲 / 报错恢复 */}
                  {(!isDesktop && vpLandscape ? !clean && !waiting : paused) && !controlsLocked && !err && !holdSpeed && (!panel || panel==="speed") && (
                    <div className="absolute inset-0 z-10 grid place-items-center pointer-events-none">
                      <button ref={pauseAnchor} type="button" data-hg-swipe-through aria-label={paused?"播放":"暂停"} aria-hidden={!!cachePrompt||undefined} style={{...(store.platform === "ios" ? {} : { background: "rgba(0,0,0,.55)", boxShadow: "inset 0 0 0 1px rgba(255,255,255,.12)" }), visibility:cachePrompt?"hidden":undefined}} onClick={tapCenterButton} className="hg-resume-glass pointer-events-auto w-[66px] h-[66px] rounded-full flex items-center justify-center backdrop-blur-md">
                        {paused?<IPlayF size={28} className="hg-ink ml-0.5"/>:<IPauseF size={26} className="hg-ink"/>}
                      </button>
                      {paused && !isDesktop && !vpLandscape && !cachePrompt && <button type="button" className="hg-rotate-screen" disabled={rotating} onClick={()=>void enterFs()}><IRotate size={15}/>旋转屏幕</button>}
                    </div>
                  )}
                  {!isDesktop && vpLandscape && jumpCue && !panel && <div role="status" className="hg-landscape-jump" data-side={jumpCue.side}>{jumpCue.side==="left"?"−":"+"}{jumpCue.seconds} 秒</div>}
                  {waiting && !err && !paused && (
                    <div role="status" aria-label="正在加载视频" className="absolute inset-0 z-10 flex items-center justify-center pointer-events-none"><div className="w-9 h-9 spinner" /></div>
                  )}
                  {err && (
                    <div className="absolute inset-0 z-30 flex items-center justify-center pointer-events-none">
                      <div className="rounded-xl p-5 flex flex-col items-center gap-3 text-[13px] hg-ink-2 pointer-events-auto" style={{ background: "rgba(0,0,0,.74)" }}>
                        <span>{!preview&&episodeNumber!==undefined?`第 ${episodeNumber} 集暂时无法加载`:"视频暂时无法加载"}</span>
                        <span className="text-[10.5px] hg-ink-4 max-w-[240px] text-center break-all">{error || err}</span>
                        <button data-hg-swipe-through className="px-4 py-1.5 rounded-full hg-chip-strong hg-link text-[12.5px] font-semibold pressable"
                          onClick={() => { setErr(""); onRetry?.(); }}>
                          重新加载
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Keep speed feedback at the top, out of the center of the picture. */}
                  {!isDesktop && (!clean || holdSpeed) && (holdSpeed || speedLock) && (
                    <button type="button"
                      data-speed-badge={speedBadgeLocked?"locked":"temporary"}
                      aria-label={speedBadgeLocked?(holdSpeed?"倍速已锁定":"解除倍速锁定"):"临时倍速中"}
                      tabIndex={holdSpeed?-1:0}
                      onClick={() => {
                        if (!holdSpeed && speedLock) setSpeedLock(null);
                      }}
                      className={`absolute left-1/2 -translate-x-1/2 z-30 flex items-center gap-1.5 px-3 h-7 rounded-full backdrop-blur-md text-[12px] font-bold ${holdSpeed ? "pointer-events-none" : "pressable"} ${speedBadgeLocked ? holdSpeed ? "bg-primary text-on-primary" : "hg-speed-badge-resting" : "hg-chip hg-gold"}`}
                      style={{ top: vpLandscape ? 14 : "calc(var(--sat, 0px) + 54px)", transition:"none" }}>
                      {speedBadgeLocked?<ILockF size={12}/>:<IBoltF size={12}/>}
                      {effRate}×
                    </button>
                  )}

                  {/* 移动端全屏控件与亮画面衬底一起显隐。 */}
                  {!isDesktop && fs && !clean && !controlsLocked && (!panel || panel === "speed") && (
                    <>
                      {vpLandscape && <div className="hg-fs-edge-shade" aria-hidden="true"/>}
                      <SidePlaybackLock locked={false} onToggle={lockControls}/>
                      <div className="hg-fs-menu-actions">
                        {panels.episodes && <button type="button" aria-label="选集" onClick={()=>setPanel("episodes")}><IList size={21}/></button>}
                        <button type="button" aria-label="更多" onClick={()=>setPanel("more")}><IMore size={21}/></button>
                      </div>
                      {zoom.scale > 1.05 && (
                        <button
                          onClick={() => setZoom({ scale: 1, x: 0, y: 0, gesturing: false })}
                          className="hg-chip-strong hg-fs-reset absolute z-40 px-3 h-8 rounded-full backdrop-blur-md text-[11.5px] font-semibold flex items-center gap-1 pressable elev-1">
                          还原缩放 ({zoom.scale.toFixed(1)}x)
                        </button>
                      )}
                      <div className="hg-fs-seek absolute z-30">
                        <div className="relative h-full" onPointerDown={e=>e.stopPropagation()}>
                          <input aria-label="播放进度" type="range" {...barSeek.inputProps} className="absolute inset-0 w-full h-full opacity-0 z-10" />
                          <div className={`absolute inset-x-0 bottom-[10px] rounded-full transition-all ${barPct !== null ? "h-[5px]" : "h-[3px]"}`}
                            style={{ background: "rgba(255,255,255,.3)" }}>
                            <div className="h-full rounded-full bg-white" style={{ width: `${barProgress * 100}%` }} />
                          </div>
                          {barPct !== null && (
                            <div className="absolute left-1/2 -translate-x-1/2 -top-8 px-2.5 py-1 rounded-md hg-chip-strong backdrop-blur-md text-[12px] font-bold tabular-nums whitespace-nowrap">
                              {fmtTime(barPct * (duration || 0))} / {fmtTime(duration)}
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="hg-fs-footer absolute z-40 flex items-center gap-3">
                        <span className="shrink-0 text-[11.5px] font-semibold hg-ink-2 tabular-nums">{fmtTime(time)}</span>
                        <button
                          aria-label={`播放速度 ${rate} 倍`} aria-haspopup="dialog"
                          onClick={e=>openSpeed(e.currentTarget)}
                          className={`ml-auto shrink-0 flex items-center gap-1 px-2.5 h-8 rounded-full text-[12px] font-bold pressable ${effRate !== 1 ? "bg-primary text-on-primary" : "hg-chip hg-ink-2"}`}>
                          <IBoltF size={12} />{effRate}x
                        </button>
                        <span className="shrink-0 text-[11.5px] hg-ink-4 tabular-nums">{fmtTime(duration)}</span>
                        <button type="button" aria-label="退出全屏" className="hg-fs-exit" onClick={exitFs}><ICompress size={21}/></button>
                      </div>
                    </>
                  )}
                </div>
              ) : (
                <div className="absolute inset-0">
                  {posterUrl && <img src={posterUrl} alt="" className="w-full h-full object-contain"/>}{!error && <div className="absolute inset-0 flex items-center justify-center text-white/60 text-xs flex-col gap-2">{preparing&&title&&<strong>{title}{!preview&&episodeNumber!==undefined?` · 第 ${episodeNumber} 集`:""}</strong>}<span>正在准备播放…</span></div>}
                  <div className="absolute inset-0" style={{ background: "rgba(0,0,0,.25)" }} />
                </div>
              )}

              {/* 取不到播放地址时播放器不会创建，错误提示要放在播放器外面，否则只会停在封面 */}
              {isActive && !playUrl && !!error && (
                <div className="absolute inset-0 z-30 flex items-center justify-center pointer-events-none">
                  <div className="rounded-xl p-5 flex flex-col items-center gap-3 text-[13px] hg-ink-2 pointer-events-auto" style={{ background: "rgba(0,0,0,.74)" }}>
                    <span>{!preview&&episodeNumber!==undefined?`第 ${episodeNumber} 集暂时无法加载`:"视频暂时无法加载"}</span>
                    <span className="text-[10.5px] hg-ink-4 max-w-[240px] text-center break-all">{error || err}</span>
                    <button data-hg-swipe-through className="px-4 py-1.5 rounded-full hg-chip-strong hg-link text-[12.5px] font-semibold pressable"
                      onClick={() => { setErr(""); setPhase('loading'); onRetry?.(); }}>
                      重新加载
                    </button>
                  </div>
                </div>
              )}

              {/* 竖屏下观看横屏视频：快捷「放大铺满 / 完整显示 / 全屏横屏」与双指缩放复位胶囊 */}
              {isActive && !!playUrl && !paused && !fs && !clean && !isDesktop && !controlsLocked && (dock || (!isLandscapeVideo || preview) && zoom.scale > 1.05) && (
                <div
                  className="absolute left-1/2 -translate-x-1/2 z-20 flex items-center gap-2"
                  data-hg-landscape-pills={!!dock||undefined}
                  style={dock?{top:dock.controlsTop,minHeight:LANDSCAPE_PILL_HEIGHT,whiteSpace:"nowrap"}:{top:"64%"}}>
                  {dock && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          if (zoom.scale > 1.05) {
                            setZoom({ scale: 1, x: 0, y: 0, gesturing: false });
                            setPortraitFit("contain");
                          } else {
                            setPortraitFit((f) => (f === "contain" ? "cover" : "contain"));
                          }
                        }}
                        className="hg-chip-strong backdrop-blur-md px-3 h-7 rounded-full text-[11.5px] font-semibold flex items-center gap-1.5 pressable elev-1">
                        {zoom.scale > 1.05
                          ? `还原缩放 (${zoom.scale.toFixed(1)}x)`
                          : portraitFit === "contain"
                            ? "放大铺满"
                            : "完整适应"}
                      </button>
                      <button
                        type="button"
                        onClick={enterFs}
                        className="hg-chip-strong backdrop-blur-md px-3 h-7 rounded-full text-[11.5px] font-semibold flex items-center gap-1 pressable elev-1">
                        <IExpand size={12} />横屏全屏
                      </button>
                    </>
                  )}
                  {(!isLandscapeVideo || preview) && zoom.scale > 1.05 && (
                    <button
                      type="button"
                      onClick={() => setZoom({ scale: 1, x: 0, y: 0, gesturing: false })}
                      className="hg-chip-strong backdrop-blur-md px-3 h-7 rounded-full text-[11.5px] font-semibold flex items-center gap-1 pressable elev-1">
                      还原缩放 ({zoom.scale.toFixed(1)}x)
                    </button>
                  )}
                </div>
              )}

              {feedLayout && !fs && !clean && !controlsLocked && <>
                <header className="hg-preview-heading">
                  <div className="hg-preview-leading">{watchFeed ? <button type="button" className="hg-watch-feed-back" aria-label="返回" onClick={onBack}><IBack size={22}/></button> : topLeading || <span className="hg-preview-source">{author}</span>}</div>
                  <div className="hg-preview-top-icons">
                    {preview && <button aria-label="搜索" onClick={()=>store.setTab("search")}><ISearch size={22}/></button>}
                    <button className="hg-speed-trigger" aria-label={`播放速度 ${rate} 倍`} aria-haspopup="dialog" aria-expanded={panel==="speed"} onClick={e=>openSpeed(e.currentTarget)}>{rate}×</button>
                    {watchFeed && panels.episodes && <button aria-label="选集" onClick={()=>setPanel("episodes")}><IList size={22}/></button>}
                    {watchFeed && <button aria-label="更多" onClick={()=>setPanel("more")}><IMore size={22}/></button>}
                  </div>
                </header>
                <div className="hg-preview-actions" data-cache-menu-open={!!cachePrompt||undefined}>{mediaActions(false)}
                  {cachePrompt&&<CacheQuickMenu prompt={cachePrompt} choice={cacheChoice} menuRef={cacheMenuRef} pauseAnchor={paused?pauseAnchor:undefined}/>}
                </div>
                <div className="hg-preview-copy" ref={copyRef}><h1 title={title}>{title}</h1><div className="hg-preview-meta"><span>{author}</span>{episodeNumber!==undefined && episodeCount!==1 && <span className="hg-preview-episode">第 {episodeNumber} 集{watchFeed && episodeCount ? ` / 共 ${episodeCount} 集` : ""}</span>}{score!==undefined&&<strong>评分 {score.toFixed(1)}</strong>}</div>{(preview || description) && <button onClick={showDetails} className="hg-preview-synopsis"><span>{description || "发现下一部值得看的故事"}</span><b>展开</b></button>}</div>
                <div className="hg-preview-footer">{showWorkLink && <button className="hg-preview-watch" onClick={showDetails}><IPlayF size={17}/><span>观看完整作品{episodeCount ? ` · 共 ${episodeCount} 集` : ""}</span><IChevR size={20}/></button>}
                  <input aria-label={preview?"预览进度":"播放进度"} type="range" data-pressing={barSeek.dragging} {...barSeek.inputProps} style={{...barSeek.inputProps.style,"--progress":`${barProgress*100}%`} as React.CSSProperties}/>
                </div>
                {isDesktop&&<div className="hg-preview-pager"><button aria-label="上一个" disabled={!onPrevious} onClick={()=>go(-1)}><IChevronUp size={20}/></button><button aria-label="下一个" disabled={!onNext} onClick={()=>go(1)}><IChevronDown size={20}/></button><small>{queueIndex+1} / {total}</small></div>}
              </>}
              {!feedLayout && !clean && !fs && !controlsLocked && (title || onBack) && <header className="hg-watch-heading"
                onMouseDown={e=>{if(isDesktop&&e.button===0&&!(e.target as HTMLElement).closest("button,input,select,a")){e.preventDefault();const win=getCurrentWindow();void (e.detail===2?win.toggleMaximize():win.startDragging()).catch(()=>{});}}}>
                {onBack&&<button aria-label="返回" onClick={onBack}><IBack size={22}/></button>}
                <div className="hg-watch-title"><h1>{title}</h1><p>{episodeLabel ? `${/^第/.test(episodeLabel)?episodeLabel:`第 ${episodeLabel} 集`}${episodeCount?` / 共 ${episodeCount} 集`:""}` : author}{qualityLabel ? ` · ${qualityLabel}` : ""}</p></div>
                {!isDesktop&&<>{muted&&<button data-feed-action="mute" aria-label="取消静音" onClick={()=>setMuted(false)}><span><IVolMute size={23}/></span></button>}{panels.episodes&&<button aria-label="选集" onClick={()=>setPanel("episodes")}><IList size={24}/></button>}<button aria-label="更多" onClick={()=>setPanel("more")}><IMore size={24}/></button></>}
                {isDesktop&&store.watching&&<PlaybackWindowActions/>}
              </header>}
            </section>
          );
        })}
      </div>

      {/* 桌面控制条 */}
      {!feedLayout && !clean && (isDesktop || !fs) && (
        <PlayerControls
          paused={paused} time={time} duration={duration} buffered={buffered} rate={rate}
          muted={muted} volume={volume} theater={theater} fullscreen={fullscreen}
          visible={active && (!isDesktop || !idle || paused || !!panel)}
          seekEnabled={active && !controlsLocked}
          seekKey={playKey}
          nextDisabled={!onNextEpisode}
          nextTitle="下一集"
          onToggle={togglePlayback}
          onSeek={(t, source) => { videoRef.current?.seek(t, source); setTime(t); }}
          onRate={(r) => { chooseRate(r); videoRef.current?.rate(r); }}
          onMute={() => setMuted((m) => !m)}
          onVolume={(v) => setVolume(v)}
          favorite={favorite} onFavorite={onFavorite?()=>{playerHaptic("sharp");onFavorite();}:undefined}
          onPip={togglePip}
          onLock={lockControls}
          onTheater={undefined}
          onFullscreen={isDesktop ? toggleFull : enterFs}
          onNext={onNextEpisode} onPrevious={onPreviousEpisode}
          mobile={!isDesktop} landscape={vpLandscape} tapToSeek onEpisodes={panels.episodes?()=>setPanel("episodes"):undefined} onMore={()=>setPanel("more")}
        />
      )}

      {panel === "speed" && active && createPortal(
        <div className="hg-speed-layer" onClick={closeSpeed}>
          <div ref={speedOptions} className="hg-speed-popover" style={speedPosition} role="dialog" aria-modal="true" aria-label="播放速度" onClick={e=>e.stopPropagation()}>
            <PlaybackRateSlider rate={rate} onRate={chooseRate}/>
          </div>
        </div>, document.body)}
      {isDesktop ? <div className={`desktop-dock-panel ${panel && panel!=="speed" ? "is-open" : ""}`}><div className="desktop-dock-inner">{panelContent}</div></div> : fs ? (panel && panel!=="speed" && active && <div className="hg-fs-panel-layer">
        <button type="button" tabIndex={-1} aria-label="收起右侧面板" className="hg-fs-panel-dismiss" onClick={()=>setPanel(null)}/>
        <div role="dialog" aria-modal="true" aria-label={panel==="episodes"?"选集":panel==="more"?"更多操作":"播放面板"} className="hg-fs-side-panel">{panelContent}</div>
      </div>) : <Sheet dismissByDownSwipe open={!!panel && panel!=="speed" && active} z="z-[60]" onClose={() => setPanel(null)}><div role="dialog" aria-modal="true" aria-label="播放面板" className="hg-player-sheet flex flex-col">{panelContent}</div></Sheet>}
      </div>
      {(hint || cacheMessage)&&<div role="status" className="absolute top-1/3 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-full bg-black/70 text-white text-xs pointer-events-none">{hint || cacheMessage}{!hint && cacheMessage?.includes("缓存") && !cacheMessage.includes("无法") &&
        <div className="hg-cache-hint-bars" aria-hidden="true"><i/><i data-running={cachePercent===undefined||undefined}><b style={{width:cachePercent===undefined?undefined:`${cachePercent*100}%`}}/></i><i data-done={cachePercent===1||undefined}/></div>}</div>}
      {controlsLocked && <PlaybackLock active={active} fullscreen={!isDesktop && fs} onUnlock={() => { setControlsLocked(false); wake(); }} />}
    </div>
    </div>
  );
}
