const TAP_INTERVAL = 260;

/** A double tap must never also fire the pending pause. */
export function playbackTaps(
  schedule: (fn:()=>void, delay:number)=>number,
  cancel: (id:number)=>void,
  now: ()=>number,
) {
  let timer: number | undefined, first = 0;
  const clear = () => { if (timer !== undefined) cancel(timer); timer = undefined; };
  const tap = (single:()=>void, double:()=>void) => {
    const time = now();
    if (timer !== undefined && time - first < TAP_INTERVAL) { clear(); double(); return; }
    if (timer !== undefined) clear();
    first = time;
    timer = schedule(() => { timer = undefined; single(); }, TAP_INTERVAL);
  };
  return { tap, clear };
}

/** Keep the same meanings in landscape even when the controls are hidden. */
export const playbackTapActions = (landscape: boolean, playback: () => void, chrome: () => void, duoInner = false) =>
  landscape && !duoInner ? [chrome, playback] as const : [playback, chrome] as const;
