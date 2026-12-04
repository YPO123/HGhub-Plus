import { isHomeArticle } from "./homeWatchState";
import type { Episode, MediaDetail, MediaItem, Page, Playlist } from "./protocol";

/** Related cards are suggestions; the separate continuation check verifies identity and availability. */
export function relatedVideos(detail: MediaDetail): MediaItem[] {
  const seen = new Set([detail.id]);
  return (detail.related ?? []).filter(item => {
    if (seen.has(item.id) || item.status === "upcoming" || item.type === "live" || isHomeArticle(item)) return false;
    seen.add(item.id);
    return true;
  }).slice(0, 12);
}

const regular = (list: Playlist) => !list.kind || list.kind === "main" || list.kind === "dub";
const positiveSeason = (season: number | undefined): season is number => Number.isSafeInteger(season) && (season ?? 0) > 0;
export const crossesExplicitSeasons = (episode: Episode, following: Episode) =>
  episode.season !== undefined && following.season !== undefined && episode.season !== following.season;

/** Episode-picker jumps never redefine adjacency in the provider's list. */
export function sameSeasonNeighbor(list:Playlist|undefined,episodeId:string,direction:-1|1) {
  const episodes=list?.episodes??[],at=episodes.findIndex(ep=>ep.id===episodeId);
  if(at<0)return;
  for(let i=at+direction;i>=0&&i<episodes.length;i+=direction){
    const candidate=episodes[i];
    if(crossesExplicitSeasons(episodes[at],candidate))return;
    if(!candidate.locked)return candidate;
  }
}

/** Only true adjacent seasons inside the same opaque HPP work ID. */
export function nextVerifiedSeason(
  detail: MediaDetail, current: Playlist, episodeId: string, following?: Episode,
): { list: Playlist; episode: Episode } | undefined {
  if (detail.status === "upcoming" || !regular(current) || (!following && current.next)) return;
  const at = current.episodes.findIndex(ep => ep.id === episodeId);
  const episode = current.episodes[at];
  if (!episode || !positiveSeason(episode.season) || current.episodes.filter(ep => ep.id === episodeId).length !== 1) return;
  const season = episode.season + 1;
  const after = current.episodes.slice(at + 1);
  if (after.some(ep => ep.season === episode.season)) return;
  const starts = (list: Playlist, first: Episode | undefined) =>
    first?.season === season && first.episodeNumber === 1 &&
    list.episodes.filter(ep => ep.season === season && ep.episodeNumber === 1).length === 1;
  if (following) {
    if (following.id !== after[0]?.id || !starts(current, following) || following.locked) return;
    return { list: current, episode: following };
  }
  if (after.length) return;
  // Other lists may be alternate tracks or extras. Use only a unique, complete
  // continuation with an explicit first episode; don't guess from labels or IDs.
  const alternatives = detail.playlists.filter(list => list.id !== current.id && regular(list) &&
    (list.kind ?? "main") === (current.kind ?? "main"));
  if (alternatives.some(list => list.next && (!list.episodes.length || list.episodes[0].season === season))) return;
  const matches = alternatives.filter(list => !list.next && starts(list, list.episodes[0]) &&
    !list.episodes.some(ep => ep.season === episode.season));
  const target = matches.length === 1 ? matches[0] : undefined;
  if (!target || target.episodes[0].locked) return;
  return { list: target, episode: target.episodes[0] };
}

// Normalize typography, not words. Remakes, subtitles and partial matches stay manual.
const seasonNumber = (value: string) => {
  if (/^\d{1,2}$/.test(value)) return Number(value);
  const digits = "零一二三四五六七八九";
  const digit = (ch: string) => ch === "两" || ch === "兩" ? 2 : digits.indexOf(ch);
  if (/^[一二三四五六七八九两兩]$/.test(value)) return digit(value);
  const tens = /^([二三四五六七八九])?十([一二三四五六七八九])?$/.exec(value);
  return tens ? (tens[1] ? digit(tens[1]) : 1) * 10 + (tens[2] ? digit(tens[2]) : 0) : 0;
};
export function titledSeason(title: string) {
  const normalized = title.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
  const suffix = /(\(\s*)?第\s*([\d零一二三四五六七八九十两兩]+(?:\s+[\d零一二三四五六七八九十两兩]+)*)\s*季\s*(\))?$/.exec(normalized) ??
    /(?:(\(\s*)|\s+)(?:season\s*|s)(\d{1,2})\s*(\))?$/.exec(normalized);
  if (!suffix) return { base: normalized, number: 1, explicit: false };
  const number = seasonNumber(suffix[2].replace(/\s+/g,"")), base = normalized.slice(0, suffix.index).trim();
  if (!!suffix[1] !== !!suffix[3] || !base || !number) return undefined;
  return { base, number, explicit: true };
}

const seriesKey=(base:string)=>base.replace(/(\p{Script=Han}) +(?=\p{Script=Han})/gu,"$1");
/** Fresh feed candidates must not reintroduce a departed season under another catalog ID. */
export function isDepartedSeasonCandidate(
  from: {pluginId:string;mediaId:string;item?:MediaItem;season?:number}, pluginId:string, item:MediaItem,
) {
  if(from.pluginId!==pluginId)return false;
  const source=from.item, outgoing=source&&titledSeason(source.title), candidate=titledSeason(item.title);
  const season=from.season??outgoing?.number;
  const equalBase=!!(outgoing&&candidate&&seriesKey(outgoing.base)===seriesKey(candidate.base));
  if(item.id===from.mediaId) {
    // A combined listing can explicitly name a sibling season with the same work ID.
    return !(equalBase&&candidate?.explicit&&season!==undefined&&candidate.number!==season);
  }
  if(!source||!candidate||!equalBase||season!==candidate.number)return false;
  if(source.type==='movie'||source.type==='live'||item.type==='movie'||item.type==='live')return false;
  if(source.type&&source.type!=='other'&&item.type&&item.type!=='other'&&source.type!==item.type)return false;
  return !(source.year&&item.year&&source.year!==item.year);
}
export function crossWorkSeasonOf(detail: MediaDetail, current: Playlist, episodeId: string) {
  if (!regular(current) || current.next || detail.status === "upcoming" ||
    detail.type === "movie" || detail.type === "live" || isHomeArticle(detail)) return;
  if (current.episodes.at(-1)?.id !== episodeId || current.episodes.filter(ep => ep.id === episodeId).length !== 1) return;
  const declared = Math.max(detail.episodeCount ?? 0, detail.totalEpisodes ?? 0);
  // Some providers keep a work marked ongoing after publishing its next
  // separately listed season. A verified exact sequel is stronger evidence
  // than that flag, but never skip a known, not-yet-listed episode.
  if (declared > current.episodes.length) return;
  const title = titledSeason(detail.title);
  if (!title?.base || title.number >= 99 || current.episodes.some(ep => ep.season !== undefined && ep.season !== title.number)) return;
  const number = title.number + 1, digits = "零一二三四五六七八九";
  const chineseNumber = number < 10 ? digits[number] :
    (number < 20 ? "" : digits[Math.floor(number/10)]) + "十" + (number%10 ? digits[number%10] : "");
  const isChinese=/\p{Script=Han}/u.test(title.base);
  const separator=/\s(?:\(\s*)?第/u.test(detail.title.normalize("NFKC").slice(title.base.length))?" ":"";
  const query=isChinese?`${title.base}${separator}第${chineseNumber}季`:`${title.base} Season ${number}`;
  const compact=seriesKey(title.base);
  const alternatives=isChinese?[`${title.base}${separator?"":" "}第${chineseNumber}季`,`${compact} 第${chineseNumber}季`,title.base,compact]:[title.base];
  return { id: detail.id, base: title.base, number, type: detail.type, query, alternatives };
}
type WorkSeason = NonNullable<ReturnType<typeof crossWorkSeasonOf>>;
export function matchingNextSeasonWorks(works: readonly MediaItem[], expected: WorkSeason) {
  const matches = new Map<string, MediaItem>();
  for (const item of works) {
    if (item.id === expected.id || item.type === "movie" || item.type === "live" || isHomeArticle(item) ||
      (expected.type && expected.type !== "other" && item.type && item.type !== "other" && item.type !== expected.type)) continue;
    const season = titledSeason(item.title);
    if (season?.explicit && seriesKey(season.base) === seriesKey(expected.base) && season.number === expected.number) matches.set(item.id, item);
  }
  return [...matches.values()];
}

/** Title supplies the season only for a distinct work; canonical detail confirms it. */
export function firstVerifiedWorkEpisode(detail: MediaDetail, expected: WorkSeason) {
  if (detail.status === "upcoming" || !matchingNextSeasonWorks([detail], expected).length) return;
  const list = detail.playlists.find(list => !list.kind || list.kind === "main");
  const episode = list?.episodes[0];
  if (!list || !episode || episode.locked || (episode.episodeNumber ?? episode.index) !== 1 ||
    list.episodes.some(ep => ep.season !== undefined && ep.season !== expected.number) ||
    list.episodes.filter(ep => ep.id === episode.id || ep.episodeNumber === 1).length !== 1) return;
  return { list, episode };
}

/** Searches only the current source; ambiguous, unavailable, or unrelated results never auto-play. */
export async function findNextSeasonWork(
  from: MediaDetail, expected: WorkSeason,
  search: ((query: string, cursor?: string) => Promise<Page<MediaItem>>) | undefined,
  read: (id: string) => Promise<MediaDetail>,
  allowed: () => boolean,
) {
  if (!allowed()) return;
  let matches = matchingNextSeasonWorks(from.related ?? [], expected);
  if (!matches.length && search) {
    for(const query of new Set([expected.query,...expected.alternatives])){
      let cursor:string|undefined;
      const seen=new Set<string>(), candidates:MediaItem[]=[];
      do{
        const page=await search(query,cursor);
        if(!allowed())return;
        candidates.push(...page.items);
        cursor=page.next || undefined;
        if(cursor&&(seen.has(cursor)||seen.size>=2))return;
        if(cursor)seen.add(cursor);
      }while(cursor);
      matches=matchingNextSeasonWorks(candidates,expected);
      if(matches.length)break;
    }
  }
  if (matches.length !== 1 || matches[0].status === "upcoming" || !allowed()) return;
  const detail = await read(matches[0].id);
  if (!allowed() || detail.id !== matches[0].id) return;
  const first = firstVerifiedWorkEpisode(detail, expected);
  if (first) return { detail, ...first };
}
