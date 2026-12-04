import { isHomeArticle } from "./homeWatchState";
import type { Episode, MediaDetail, MediaItem, Playlist } from "./protocol";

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

/** Only true adjacent seasons inside the same opaque HPP work ID. */
export function nextVerifiedSeason(
  detail: MediaDetail, current: Playlist, episodeId: string, following?: Episode,
): { list: Playlist; episode: Episode } | undefined {
  if (detail.status === "upcoming" || !regular(current) || current.next) return;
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
  if (after.length || detail.status === "ongoing") return;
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

export function resumeVerifiedSeason(
  target: { list: Playlist; episode: Episode },
  progress: { playlistId?: string; episodeId: string; positionSec: number; completed?: boolean } | undefined,
): Episode {
  if (progress?.playlistId !== target.list.id || progress.completed ||
      !Number.isFinite(progress.positionSec) || progress.positionSec <= 0) return target.episode;
  const matched = target.list.episodes.find(ep => ep.id === progress.episodeId &&
    ep.season === target.episode.season && !ep.locked &&
    (!ep.durationSec || progress.positionSec < ep.durationSec));
  return matched ?? target.episode;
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
  const suffix = /(\(\s*)?第\s*([\d零一二三四五六七八九十两兩]+)\s*季\s*(\))?$/.exec(normalized) ??
    /(?:(\(\s*)|\s+)(?:season\s*|s)(\d{1,2})\s*(\))?$/.exec(normalized);
  if (!suffix) return { base: normalized, number: 1, explicit: false };
  const number = seasonNumber(suffix[2]), base = normalized.slice(0, suffix.index).trim();
  if (!!suffix[1] !== !!suffix[3] || !base || !number) return undefined;
  return { base, number, explicit: true };
}

export function crossWorkSeasonOf(detail: MediaDetail, current: Playlist, episodeId: string) {
  if (!regular(current) || current.next || detail.status === "ongoing" || detail.status === "upcoming" ||
    detail.type === "movie" || detail.type === "live" || isHomeArticle(detail)) return;
  if (current.episodes.at(-1)?.id !== episodeId || current.episodes.filter(ep => ep.id === episodeId).length !== 1) return;
  const declared = Math.max(detail.episodeCount ?? 0, detail.totalEpisodes ?? 0);
  if (declared > current.episodes.length) return;
  const title = titledSeason(detail.title);
  if (!title?.base || title.number >= 99 || current.episodes.some(ep => ep.season !== undefined && ep.season !== title.number)) return;
  const number = title.number + 1, digits = "零一二三四五六七八九";
  const chineseNumber = number < 10 ? digits[number] :
    (number < 20 ? "" : digits[Math.floor(number/10)]) + "十" + (number%10 ? digits[number%10] : "");
  const query = /\p{Script=Han}/u.test(title.base) ? `${title.base}第${chineseNumber}季` : `${title.base} Season ${number}`;
  return { id: detail.id, base: title.base, number, type: detail.type, query };
}
type WorkSeason = NonNullable<ReturnType<typeof crossWorkSeasonOf>>;
export function matchingNextSeasonWorks(works: readonly MediaItem[], expected: WorkSeason) {
  const matches = new Map<string, MediaItem>();
  for (const item of works) {
    if (item.id === expected.id || item.type === "movie" || item.type === "live" || isHomeArticle(item) ||
      (expected.type && expected.type !== "other" && item.type && item.type !== "other" && item.type !== expected.type)) continue;
    const season = titledSeason(item.title);
    if (season?.explicit && season.base === expected.base && season.number === expected.number) matches.set(item.id, item);
  }
  return [...matches.values()];
}

/** Title supplies the season only for a distinct work; canonical detail confirms it. */
export function firstVerifiedWorkEpisode(detail: MediaDetail, expected: WorkSeason) {
  if (detail.status === "upcoming" || !matchingNextSeasonWorks([detail], expected).length) return;
  const list = detail.playlists.find(list => !list.kind || list.kind === "main");
  const episode = list?.episodes[0];
  if (!list || !episode || episode.locked || episode.index !== 1 ||
    (episode.episodeNumber !== undefined && episode.episodeNumber !== 1) ||
    list.episodes.some(ep => ep.season !== undefined && ep.season !== expected.number) ||
    list.episodes.filter(ep => ep.id === episode.id || ep.episodeNumber === 1).length !== 1) return;
  return { list, episode };
}
