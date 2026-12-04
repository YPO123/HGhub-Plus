import { useRef, useState, type PointerEvent } from "react";
import { playerHaptic } from "../haptics";
import { PLAYBACK_RATES } from "../store";

const last = PLAYBACK_RATES.length - 1;

export function relativeRateDetent(base: number, delta: number, stepWidth: number) {
  return Math.max(0, Math.min(last, base + Math.trunc(delta / stepWidth)));
}

export default function PlaybackRateSlider({ rate, onRate }: { rate: number; onRate: (rate: number) => void }) {
  const index = PLAYBACK_RATES.indexOf(rate);
  const drag = useRef<{ id: number; x: number; step: number; index: number } | null>(null);
  const [held, setHeld] = useState(false);

  function select(next: number) {
    playerHaptic("keyTick");
    onRate(PLAYBACK_RATES[next]);
  }

  function start(event: PointerEvent<HTMLInputElement>) {
    if (!event.isPrimary || event.button !== 0 || drag.current) return;
    event.preventDefault();
    event.stopPropagation();
    const input = event.currentTarget;
    input.focus({ preventScroll: true });
    drag.current = { id: event.pointerId, x: event.clientX, step: Math.max(22, Math.min(40, input.clientWidth / last)), index };
    input.setPointerCapture(event.pointerId);
    setHeld(true);
    playerHaptic("keyTick");
  }

  function move(event: PointerEvent<HTMLInputElement>) {
    const current = drag.current;
    if (!current || current.id !== event.pointerId) return;
    const delta = event.clientX - current.x;
    const next = relativeRateDetent(current.index, delta, current.step);
    if ((next === 0 && delta <= -current.step) || (next === last && delta >= current.step)) current.x = event.clientX;
    else current.x += (next - current.index) * current.step;
    if (next === current.index) return;
    current.index = next;
    select(next);
  }

  function finish(event: PointerEvent<HTMLInputElement>) {
    if (drag.current?.id !== event.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    drag.current = null;
    setHeld(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  }

  return <div className="hg-rate-control">
    <div className="hg-speed-title">播放速度<span>{rate}×</span></div>
    <div className="hg-rate-slider" data-held={held || undefined}>
      <div className="hg-rate-scale" aria-hidden="true">
        <div className="hg-rate-track">
          <span className="hg-rate-fill" style={{ width: `${100 * index / last}%` }} />
          <span className="hg-rate-thumb" style={{ left: `${100 * index / last}%` }} />
        </div>
        {PLAYBACK_RATES.map((value, i) => <span key={value} className="hg-rate-tick" data-selected={i === index || undefined} style={{ left: `${100 * i / last}%` }}>
          <i />{value}×
        </span>)}
      </div>
      <input type="range" aria-label="播放速度" aria-valuetext={`${rate} 倍`} min={0} max={last} step={1} value={index}
        onPointerDown={start} onPointerMove={move} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}
        onClick={event => { if (event.detail > 0) event.preventDefault(); }}
        onChange={event => { const next = Number(event.currentTarget.value); if (!drag.current && next !== index) select(next); }}
      />
    </div>
  </div>;
}
