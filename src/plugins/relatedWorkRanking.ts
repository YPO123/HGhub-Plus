import { isHomeArticle } from "./homeWatchState";
import { titledSeason } from "./seasonContinuation";
import { normalizedTitle } from "./searchModel";
import type { MediaItem } from "./protocol";

const bracketBadge = String.raw`(?:\[\s*(?:new|新)\s*!*\s*\]|\(\s*(?:new|新)\s*!*\s*\)|【\s*(?:new|新)\s*!*\s*】)`;
const prefixBadge = new RegExp(String.raw`^(?:${bracketBadge}|(?:new|新)\s*!+)\s*`, "iu");
const suffixBadge = new RegExp(String.raw`\s*${bracketBadge}$|(^|[^a-z])new\s*!+$|(^|[\s:·\-])新\s*!+$`, "iu");

export function removeRelatedTitleBadge(title: string) {
  return title.normalize("NFKC").trim().replace(prefixBadge, "")
    .replace(suffixBadge, (_match, separator, chineseSeparator) => separator || chineseSeparator || "").trim();
}

const comparisonTitle = (title: string) => normalizedTitle(title).replace(/[★☆⭐✨🌟]/gu, "");
const titlesToCompare = (name: string) => {
  const cleaned = removeRelatedTitleBadge(name);
  const season = titledSeason(cleaned);
  return { title: comparisonTitle(cleaned), base: comparisonTitle(season?.base ?? cleaned), season };
};
// This deliberately gives a broader result than verified autoplay: episode-like
// names including a bare leading 新 are useful discoveries, not identity proof.
export function relatedSeriesTitles(a: string, b: string) {
  const left = titlesToCompare(a), right = titlesToCompare(b);
  if (!left.base || !right.base) return false;
  if (left.base === right.base)
    return !!(left.season?.explicit || right.season?.explicit) && (left.season?.number ?? 1) !== (right.season?.number ?? 1);
  const prefixed = (title: string, base: string) => Array.from(base).length >= 3 && title === "新" + base;
  return prefixed(left.base, right.base) || prefixed(right.base, left.base);
}
// Normalized Unicode character edit distance. An insertion costs one edit,
// and the percentage is measured against the longer title.
export function relatedTitleSimilarity(a: string, b: string) {
  return compareChars(comparisonTitle(removeRelatedTitleBadge(a)), comparisonTitle(removeRelatedTitleBadge(b)));
}
function compareChars(a: string, b: string) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const left = Array.from(a), right = Array.from(b);
  let previous = Array.from({length: right.length + 1}, (_, i) => i);
  let current = [...previous];
  for (let i = 1; i <= left.length; i++) {
    current[0] = i;
    for (let j = 1; j <= right.length; j++) current[j] = Math.min(
      previous[j] + 1, current[j-1] + 1, previous[j-1] + (left[i-1] === right[j-1] ? 0 : 1),
    );
    [previous, current] = [current, previous];
  }
  return 1 - previous[right.length] / Math.max(left.length, right.length);
}

const MIN_CARD = 92, CARD_GAP = 12;
export function relatedRailLayout(width: number) {
  const slots = width > 0 ? Math.max(1, Math.floor((width + CARD_GAP) / (MIN_CARD + CARD_GAP))) : 0;
  return { slots, cardWidth: slots ? (width - (slots - 1) * CARD_GAP) / slots : 0 };
}

const tagKeys = (item: MediaItem) => new Set((item.tags ?? []).map(normalizedTitle).filter(Boolean));
export type RelatedWorkData = {
  /** Caller supplies only items returned by, or saved under, this provider. */
  related: readonly MediaItem[];
  named: readonly MediaItem[];
  library: readonly MediaItem[];
  fallback?: readonly MediaItem[];
};
export function recommendWorks(work: MediaItem, data: RelatedWorkData, visible: number, finished: (item:MediaItem)=>boolean = () => false) {
  const original = titlesToCompare(work.title), tags = tagKeys(work);
  const curatedIds = new Set(data.related.map(item => item.id));
  const fallbackIds = new Set(data.fallback?.map(item => item.id));
  const seen = new Set<string>();
  const rows: { item: MediaItem; tier: number; season: number; similarity: number; overlap: number; sameType: boolean }[] = [];
  for (const item of [...data.related, ...data.named, ...data.library, ...(data.fallback ?? [])]) {
    if (item.id === work.id || seen.has(item.id) || item.status === "upcoming" || item.type === "live" || isHomeArticle(item) || finished(item)) continue;
    seen.add(item.id);
    const candidate = titlesToCompare(item.title);
    const sameBase = !!original.base && original.base === candidate.base;
    const similarity = sameBase || (!!original.title && original.title === candidate.title) ? 1 : compareChars(original.base, candidate.base);
    const overlap = [...tagKeys(item)].filter(tag => tags.has(tag)).length;
    const tier = sameBase && candidate.season?.explicit ? 0 : similarity === 1 ? 1 : similarity > .75 ? 2 : similarity >= .65 ? 3 : overlap ? 4 : curatedIds.has(item.id) ? 5 : fallbackIds.has(item.id) ? 6 : 7;
    if (tier === 7) continue;
    rows.push({ item, tier, similarity, season: candidate.season?.number ?? 1, overlap, sameType: !!work.type && work.type === item.type });
  }
  rows.sort((a,b) => a.tier-b.tier || (a.tier===0 ? a.season-b.season : a.tier<=3 ? b.similarity-a.similarity : b.overlap-a.overlap || Number(b.sameType)-Number(a.sameType)));
  const named = rows.filter(row => row.tier < 3).map(row => row.item);
  const filler = rows.filter(row => row.tier >= 3).slice(0, Math.max(0, visible-named.length)).map(row => row.item);
  return { named, items: [...named,...filler] };
}
