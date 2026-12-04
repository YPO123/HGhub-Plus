import { useEffect, useState } from "react";
import { pluginCommand } from "./client";
import type { Playlist } from "./protocol";

const eventName = "hpp.library.episode-played";
const episodeKey = (playlistId: string | null | undefined, episodeId: string) => JSON.stringify([playlistId ?? null, episodeId]);
type PlayedEpisode = { playlistId?: string | null; episodeId: string };
type PlayEvent = PlayedEpisode & {pluginId: string; mediaId: string};

export function notifyEpisodePlayed(pluginId: string, mediaId: string, playlistId: string | undefined, episodeId: string) {
  window.dispatchEvent(new CustomEvent<PlayEvent>(eventName, {detail: {pluginId, mediaId, playlistId, episodeId}}));
}

// A Home item can have a real episode ID without a playlist. Only resolve it
// to a named list if the detail uniquely locates the episode.
export function uniqueEpisodeLists(playlists: readonly Playlist[] | undefined) {
  const found = new Map<string, string | undefined>();
  if (playlists && !playlists.some(list => !!list.next)) for (const list of playlists) {
    for (const episode of list.episodes) {
      if (!found.has(episode.id)) found.set(episode.id, list.id);
      else if (found.get(episode.id) !== list.id) found.set(episode.id, undefined);
    }
  }
  return found;
}
export function usePlayedEpisodes(pluginId: string, mediaId: string, active = true) {
  const work = JSON.stringify([pluginId, mediaId]);
  const [saved, setSaved] = useState<{work: string; episodes: Set<string>}>();
  useEffect(() => {
    if (!active) return;
    let live = true;
    const played = new Set<string>();
    void pluginCommand<PlayedEpisode[]>("library.progress.opened", { pluginId, mediaId }, { notifyAuth: false }).then(rows => {
      if (live) setSaved({work, episodes: new Set([...played, ...rows.map(row => episodeKey(row.playlistId, row.episodeId))])});
    }).catch(() => {});
    const onPlayed = (event: Event) => {
      const row = (event as CustomEvent<PlayEvent>).detail;
      if (row.pluginId !== pluginId || row.mediaId !== mediaId) return;
      const key = episodeKey(row.playlistId, row.episodeId);
      played.add(key);
      setSaved(old => old?.work === work && old.episodes.has(key) ? old :
        {work, episodes: new Set([...(old?.work === work ? old.episodes : []), key])});
    };
    window.addEventListener(eventName, onPlayed);
    return () => { live = false; window.removeEventListener(eventName, onPlayed); };
  }, [pluginId, mediaId, work, active]);
  return (playlistId: string | undefined, episodeId: string, canonicalList?: string) =>
    saved?.work === work && (saved.episodes.has(episodeKey(playlistId, episodeId)) ||
    (!!playlistId && playlistId === canonicalList && saved.episodes.has(episodeKey(undefined, episodeId))));
}
