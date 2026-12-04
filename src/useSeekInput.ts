import { useEffect, useRef, useState, type ChangeEvent, type PointerEvent } from "react";

type Props = {
  time: number; duration: number; enabled?: boolean; resetKey?: string; relative?: boolean;
  onSeek: (time: number, input: string) => void;
  onInteraction?: (phase: string, input: string, target: number, pointerTarget?: number) => void;
};

export function relativeSeekTarget(base: number, deltaX: number, width: number, duration: number) {
  return Math.max(0, Math.min(duration, base + (width > 0 ? deltaX / width * duration : 0)));
}

/** Preview pointer movement locally; commit a single seek on release. Keyboard stays native. */
export function useSeekInput({ time, duration, enabled = true, resetKey, relative = false, onSeek, onInteraction }: Props) {
  const [preview, setPreview] = useState<number | null>(null);
  const pointer = useRef<{ id: number; x: number; base: number; width: number; moved: boolean; target: number; el: HTMLInputElement } | null>(null);
  const latest = useRef({ onSeek, onInteraction }); latest.current = { onSeek, onInteraction };
  const seekable = enabled && Number.isFinite(duration) && duration > 0;
  const release = () => {
    const p = pointer.current; pointer.current = null;
    if (p?.el.hasPointerCapture(p.id)) p.el.releasePointerCapture(p.id);
  };
  const cancel = () => {
    const p = pointer.current;
    if (p) latest.current.onInteraction?.("cancel", p.moved ? "drag" : "click", p.target);
    release(); setPreview(null);
  };
  useEffect(() => { cancel(); }, [seekable, duration, resetKey, relative]);
  useEffect(() => () => { release(); }, []);
  const targetAt = (e: PointerEvent<HTMLInputElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return rect.width ? Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) * duration : 0;
  };
  const displayTime = preview ?? time;
  return {
    time: displayTime, dragging: preview !== null,
    inputProps: {
      disabled: !seekable, min: 0, max: seekable ? duration : 1, step: .01,
      value: Math.max(0, Math.min(displayTime, seekable ? duration : 0)),
      style: { touchAction: "none" },
      onPointerDown: (e: PointerEvent<HTMLInputElement>) => {
        if (!seekable || e.button !== 0 || pointer.current) return;
        e.preventDefault();
        e.currentTarget.focus({ preventScroll: true });
        const target = relative ? time : targetAt(e);
        pointer.current = { id: e.pointerId, x: e.clientX, base: time, width: e.currentTarget.getBoundingClientRect().width, moved: false, target, el: e.currentTarget };
        e.currentTarget.setPointerCapture(e.pointerId);
        setPreview(target);
        latest.current.onInteraction?.("down", "pointer", time, target);
        if (!relative) latest.current.onInteraction?.("change", "click", target);
      },
      onPointerMove: (e: PointerEvent<HTMLInputElement>) => {
        const p = pointer.current;
        if (!p || p.id !== e.pointerId) return;
        if (Math.abs(e.clientX - p.x) > 3) p.moved = true;
        if (relative && !p.moved) return;
        p.target = relative ? relativeSeekTarget(p.base, e.clientX - p.x, p.width, duration) : targetAt(e);
        setPreview(p.target);
        latest.current.onInteraction?.("change", p.moved ? "drag" : "click", p.target);
      },
      onPointerUp: (e: PointerEvent<HTMLInputElement>) => {
        const p = pointer.current;
        if (!p || p.id !== e.pointerId) return;
        if (relative) e.preventDefault();
        const moved = relative ? p.moved : p.moved || Math.abs(e.clientX - p.x) > 3;
        const target = relative ? p.target : targetAt(e);
        const input = moved ? "drag" : "click";
        release(); setPreview(null);
        latest.current.onInteraction?.("up", input, relative && !moved ? p.base : target);
        if (seekable && (!relative || moved)) latest.current.onSeek(target, input);
      },
      onClick: (e: React.MouseEvent<HTMLInputElement>) => {
        if (relative && e.detail > 0) e.preventDefault();
      },
      onPointerCancel: cancel,
      onLostPointerCapture: () => { if (pointer.current) cancel(); },
      onBlur: cancel,
      onChange: (e: ChangeEvent<HTMLInputElement>) => {
        if (!seekable || pointer.current) return;
        const target = Number(e.target.value);
        latest.current.onInteraction?.("change", "keyboard", target);
        latest.current.onSeek(target, "keyboard");
      },
    },
  };
}
