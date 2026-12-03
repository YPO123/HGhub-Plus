import type { Episode, MediaDetail, Page } from "./protocol";
import type { InstalledPlugin } from "./client";
import { readMetadata } from "./metadataCache";

export function episodeInDetail(detail: MediaDetail | null | undefined, episodeId: string, playlistId?: string) {
  const matches = detail?.playlists.filter(p=>!playlistId || p.id===playlistId)
    .flatMap(list=>list.episodes.filter(ep=>ep.id===episodeId));
  if (!matches?.length) return;
  const first = matches[0];
  return matches.every(ep=>(ep.episodeNumber ?? ep.index)===(first.episodeNumber ?? first.index) && ep.season===first.season) ? first : undefined;
}

export async function readEpisodeMetadata(plugin: InstalledPlugin, mediaId: string, episodeId: string, playlistId: string | undefined, live:()=>boolean) {
  if (!plugin.methods.includes('media.getDetail')) return;
  const detail = await readMetadata<MediaDetail>(plugin,'media.getDetail',{id:mediaId},false,false);
  if (!live()) return;
  const count = detail.episodeCount ?? detail.totalEpisodes ??
    (detail.playlists.length && detail.playlists.every(list=>!list.next) ? Math.max(...detail.playlists.map(list=>list.episodes.length)) : undefined);
  let match = episodeInDetail(detail,episodeId,playlistId);
  if (!match && plugin.methods.includes('media.listEpisodes')) {
    // Old history can lack a playlist ID. Only accept exact and non-conflicting matches.
    const matches: Episode[] = [];
    let budget = 5;
    for (const list of detail.playlists.filter(list=>!playlistId || list.id===playlistId)) {
      const found = list.episodes.find(ep=>ep.id===episodeId);
      if (found) { matches.push(found); continue; }
      let cursor = list.next;
      const seen = new Set<string>();
      while (live() && cursor && budget>0 && !seen.has(cursor)) {
        budget--; seen.add(cursor);
        const page: Page<Episode> = await readMetadata(plugin,'media.listEpisodes',{mediaId,playlistId:list.id,cursor,limit:100},false,false);
        const hit = page.items.find(ep=>ep.id===episodeId);
        if (hit) { matches.push(hit); break; }
        cursor=page.next;
      }
    }
    if (matches.length && matches.every(ep=>(ep.episodeNumber ?? ep.index)===(matches[0].episodeNumber ?? matches[0].index) && ep.season===matches[0].season)) match=matches[0];
  }
  return {match,count,singleDuration:count===1?detail.durationSec:undefined};
}
