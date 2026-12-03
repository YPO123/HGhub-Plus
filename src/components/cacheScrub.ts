export type CacheChoice="current"|"all"|"close";
export type CacheHitRow={choice:CacheChoice;top:number;bottom:number};

// Only a deliberate move into a real row commits. Staying on the heart or
// moving beyond the menu must never start a download.
export function cacheScrubChoice(y:number,originY:number,rows:readonly CacheHitRow[]):CacheChoice|undefined {
  if(!Number.isFinite(y)||!Number.isFinite(originY)||Math.abs(y-originY)<10)return;
  return rows.find(row=>y>=row.top&&y<row.bottom)?.choice;
}
