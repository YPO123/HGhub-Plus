export type SpeedHoldAction="lock"|"unlock"|null;
/** Up locks. Down locks a selected lane, or unlocks an existing lock. */
export function speedHoldCrossing(locked:boolean,deltaY:number,previous:SpeedHoldAction,adjusted=false) {
  const intended:SpeedHoldAction=deltaY<0
    ? (!locked||adjusted?"lock":null)
    : adjusted?"lock":locked?"unlock":null;
  const action=intended!==null&&Math.abs(deltaY)>=(previous===intended?48:64)?intended:null;
  return {action,pulse:action!==null&&action!==previous};
}

const HOLD_RATES = [1.5, 2, 3];
export function validSpeedHoldRate(value: unknown): value is number {
  return typeof value === "number" && HOLD_RATES.includes(value);
}
/** Move one detent per 48 px from the remembered rate, with hysteresis when reversing. */
export function speedHoldLane(deltaX:number,lane:number,deltaY:number,baseRate:number) {
  if (lane!==0 && Math.abs(deltaY)>=32) return lane;
  const direction = deltaX<0 ? -1 : 1, distance = Math.abs(deltaX);
  const previous = lane*direction>0 ? Math.abs(lane) : 0;
  const crossed = Math.min(2,Math.floor(distance/48));
  const held = previous===2 && distance>74 ? 2 : previous>0 && distance>26 ? 1 : 0;
  const base = HOLD_RATES.indexOf(baseRate);
  const offset = Math.max(-base,Math.min(HOLD_RATES.length-1-base,direction*Math.max(crossed,held)));
  return offset || 0;
}
export function speedHoldRate(lane:number,baseRate:number) {
  return HOLD_RATES[HOLD_RATES.indexOf(baseRate)+lane];
}
