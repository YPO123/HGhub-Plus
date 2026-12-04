import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { playerHaptic } from "../haptics";
import { PLAYBACK_RATES } from "../store";

const last = PLAYBACK_RATES.length - 1;
const pitch = 56;
const clamp = (position: number) => Math.max(0, Math.min(last, position));

export default function PlaybackRateSlider({ rate, onRate }: { rate: number; onRate: (rate: number) => void }) {
  const index = Math.max(0, PLAYBACK_RATES.indexOf(rate));
  const surface = useRef<HTMLDivElement>(null);
  const latest = useRef({ index, onRate });
  latest.current = { index, onRate };
  const gesture = useRef<{ id: number; x: number; y: number; base: number; selected: number; tap: number; moved: boolean } | null>(null);
  const wheelRemainder = useRef(0);
  const [position, setPosition] = useState<number | null>(null);

  function choose(next: number, previous = latest.current.index) {
    if (next === previous) return;
    playerHaptic("keyTick");
    latest.current.onRate(PLAYBACK_RATES[next]);
  }

  function down(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || event.button !== 0 || gesture.current) return;
    event.preventDefault();
    event.stopPropagation();
    const el = event.currentTarget;
    const row = (event.target as HTMLElement).closest<HTMLElement>("[data-rate-index]");
    const starting = latest.current.index;
    el.focus({ preventScroll: true });
    gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY, base: starting, selected: starting, tap: row ? Number(row.dataset.rateIndex) : starting, moved: false };
    el.setPointerCapture(event.pointerId);
    setPosition(starting);
    playerHaptic("keyTick");
  }

  function drag(event: PointerEvent<HTMLDivElement>) {
    const g = gesture.current;
    if (!g || g.id !== event.pointerId) return;
    event.stopPropagation();
    if (Math.abs(event.clientX - g.x) > 4) g.moved = true;
    if (!g.moved) return;
    // Like a picker wheel: pull existing labels left to reveal faster rates.
    const raw = g.base + (g.x - event.clientX) / pitch;
    const next = clamp(raw);
    if (raw !== next) { g.base = next; g.x = event.clientX; }
    setPosition(next);
    const detent = Math.round(next);
    if (detent !== g.selected) {
      const previous = g.selected;
      g.selected = detent;
      choose(detent, previous);
    }
  }

  function release(event: PointerEvent<HTMLDivElement>, cancel = false) {
    const g = gesture.current;
    if (!g || g.id !== event.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    gesture.current = null;
    setPosition(null);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (!cancel && !g.moved && Math.hypot(event.clientX - g.x, event.clientY - g.y) <= 6) choose(g.tap);
  }

  function key(event: KeyboardEvent<HTMLDivElement>) {
    const next = event.key === "ArrowLeft" || event.key === "ArrowDown" ? index - 1
      : event.key === "ArrowRight" || event.key === "ArrowUp" ? index + 1
      : event.key === "Home" ? 0 : event.key === "End" ? last : null;
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    choose(clamp(next));
  }

  useEffect(() => {
    const el = surface.current;
    if (!el) return;
    let reset: number | undefined;
    const wheel = (event: WheelEvent) => {
      const delta = Math.abs(event.deltaX) >= Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      if (!delta || event.ctrlKey || gesture.current) return;
      event.preventDefault();
      const change = delta * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? pitch : 1);
      if (wheelRemainder.current * change < 0) wheelRemainder.current = 0;
      wheelRemainder.current += change;
      window.clearTimeout(reset);
      reset = window.setTimeout(() => { wheelRemainder.current = 0; }, 160);
      const steps = Math.trunc(wheelRemainder.current / pitch);
      if (steps) {
        wheelRemainder.current -= steps * pitch;
        choose(clamp(latest.current.index + steps));
      }
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => { el.removeEventListener("wheel", wheel); window.clearTimeout(reset); };
  }, []);

  return <div className="hg-rate-control">
    <div className="hg-speed-title">播放速度<span>{rate}×</span></div>
    <div ref={surface} className="hg-rate-wheel" data-held={position !== null || undefined} role="slider" aria-label="播放速度"
      aria-orientation="horizontal" aria-valuemin={PLAYBACK_RATES[0]} aria-valuemax={PLAYBACK_RATES[last]} aria-valuenow={rate}
      aria-valuetext={`${rate} 倍`} tabIndex={0}
      onPointerDown={down} onPointerMove={drag} onPointerUp={e => release(e)}
      onPointerCancel={e => release(e, true)} onLostPointerCapture={e => release(e, true)}
      onClick={e => e.stopPropagation()} onKeyDown={key}>
      <div className="hg-rate-wheel-highlight" aria-hidden="true" />
      <div className="hg-rate-wheel-mask" aria-hidden="true">
        <div className="hg-rate-wheel-track" style={{ transform: `translate3d(${-((position ?? index) + .5) * pitch}px,0,0)` }}>
          {PLAYBACK_RATES.map((value, i) => <span key={value} data-rate-index={i} data-selected={i === index || undefined}>{value}×</span>)}
        </div>
      </div>
    </div>
  </div>;
}
