export const fmtTime=(value:number)=>{const s=Math.max(0,Math.floor(Number.isFinite(value)?value:0));return `${Math.floor(s/60)}:${(s%60).toString().padStart(2,"0")}`;};

export function formatPlayCount(value: number | undefined): string | undefined {
  if (value === undefined || !Number.isFinite(value) || value < 0) return undefined;
  if (value < 10_000) return String(Math.floor(value));
  const compact = (n: number) => Number(n.toFixed(1)).toString();
  if (value >= 1_000_000_000) return compact(value / 1_000_000_000) + "B";
  if (Math.round(value / 100) >= 10_000) return compact(value / 1_000_000) + "M";
  return compact(value / 1_000) + "K";
}
