export const IOS_BACK_EDGE = 32;
export function isIosBackSwipe(startX:number,startY:number,endX:number,endY:number,viewport:number,edgeOnly=true) {
  const dx=endX-startX,dy=Math.abs(endY-startY);
  return startX>=0 && (!edgeOnly || startX<=IOS_BACK_EDGE) && dx>=Math.min(88,viewport*.22) && dx>dy*1.7;
}
