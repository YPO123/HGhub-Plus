import { releaseMedia, type PreparedMedia } from "./client";
import type { PlaybackSelection } from "./playbackSelection";

// One verified player session handed to the replacement route. Never persist a URL or session.
let pending: { token: string; pluginId: string; mediaId: string; episodeId: string; playlistId: string; media: PreparedMedia; selection: PlaybackSelection; timer: number } | undefined;
export function offerSeasonHandoff(input: Omit<NonNullable<typeof pending>, "token" | "timer">) {
  if (pending) { clearTimeout(pending.timer); releaseMedia(pending.media.sessionId); }
  const token = crypto.randomUUID();
  pending = { ...input, token, timer: window.setTimeout(() => {
    if (pending?.token !== token) return;
    releaseMedia(pending.media.sessionId);
    pending = undefined;
  }, 5000) };
  return token;
}
export function hasSeasonHandoff(token: string | undefined) {
  return !!token && pending?.token === token;
}
export function takeSeasonHandoff(token: string | undefined, pluginId: string, mediaId: string, episodeId: string, playlistId: string) {
  const item = pending;
  if (!item || item.token !== token || item.pluginId !== pluginId || item.mediaId !== mediaId ||
    item.episodeId !== episodeId || item.playlistId !== playlistId) return;
  clearTimeout(item.timer);
  pending = undefined;
  if (item.media.playback.expiresAt !== undefined && item.media.playback.expiresAt <= Date.now() + 2000) {
    releaseMedia(item.media.sessionId);
    return;
  }
  return item;
}
