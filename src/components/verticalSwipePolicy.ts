export const waitingSwipeNotice = (distance:number) => distance <= -24;
export function verticalSwipeOffset(distance:number,height:number,available:boolean,waiting:boolean) {
  if(distance<0 && waiting) return -Math.min(height/2,-distance*.78);
  return Math.max(-height,Math.min(height,distance*(available?1:.2)));
}
export function shouldCommitVerticalSwipe(distance:number,elapsed:number,height:number,available:boolean,waiting:boolean) {
  return available&&!waiting&&(Math.abs(distance)>=Math.max(60,height*.16)||(Math.abs(distance)>=32&&Math.abs(distance)/Math.max(1,elapsed)>.55));
}
