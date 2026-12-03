import { useEffect } from "react";
import { ILock, ILockF, IUnlock } from "../icons";

export function SidePlaybackLock({ locked, onToggle }: { locked: boolean; onToggle: () => void }) {
  const action = locked ? "解锁播放控制" : "锁定播放控制";
  return <button type="button" data-playback-unlock={locked ? true : undefined} aria-label={action}
    title={action} aria-pressed={locked} onClick={onToggle} className="hg-fs-side-lock">
    {locked ? <ILock size={17} strokeWidth={1.75}/> : <IUnlock size={17} strokeWidth={1.75}/>}
  </button>;
}

/** Shield pointer input and playback shortcuts without pausing the media. */
export default function PlaybackLock({ active, onUnlock, fullscreen = false }: { active: boolean; onUnlock: () => void; fullscreen?: boolean }) {
  useEffect(() => {
    if (!active) return;
    const block = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, [contenteditable='true'], [data-playback-unlock]")) return;
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if ([" ", "Enter", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown", "f", "t", "m", "l", "s", "c", "e"].includes(key)) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    };
    window.addEventListener("keydown", block, true);
    return () => window.removeEventListener("keydown", block, true);
  }, [active]);

  return <div data-playback-lock-shield className="absolute inset-0 z-50" style={{ touchAction: "none" }}
    onPointerDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()} onWheel={e => e.stopPropagation()}>
    {fullscreen ? <SidePlaybackLock locked onToggle={onUnlock}/> : <button type="button" data-playback-unlock aria-label="解锁播放控制" title="解锁播放控制" aria-pressed
      onClick={onUnlock} className="playback-unlock absolute right-3 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full flex items-center justify-center">
      <ILockF size={19} />
    </button>}
  </div>;
}
