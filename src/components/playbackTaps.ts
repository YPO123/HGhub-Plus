const TAP_INTERVAL = 260;

/** A double tap must never also fire the pending pause. */
export function playbackTaps(
  schedule: (fn:()=>void, delay:number)=>number,
  cancel: (id:number)=>void,
  now: ()=>number,
) {
  let timer: number | undefined, first = 0, group = "";
  const clear = () => { if (timer !== undefined) cancel(timer); timer = undefined; };
  const tap = (single:()=>void, double:()=>void, nextGroup = "") => {
    const time = now();
    if (timer !== undefined && time - first < TAP_INTERVAL && group === nextGroup) { clear(); double(); return; }
    if (timer !== undefined) clear();
    first = time; group = nextGroup;
    timer = schedule(() => { timer = undefined; single(); }, TAP_INTERVAL);
  };
  return { tap, clear };
}

export function landscapeTapZone(clientX: number, left: number, width: number) {
  const x = width > 0 ? (clientX - left) / width : .5;
  return x < .25 ? "left" : x <= .75 ? "center" : "right";
}

export function landscapeSkip(time: number, duration: number, zone: "left" | "right") {
  if (!Number.isFinite(time) || !Number.isFinite(duration) || duration <= 0) return;
  const from = Math.max(0, Math.min(duration - .15, time));
  const target = Math.max(0, Math.min(duration - .15, from + (zone === "left" ? -10 : 10)));
  return { target, delta: target - from };
}
