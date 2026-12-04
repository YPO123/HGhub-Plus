import { relatedSeriesTitles } from "./relatedWorkRanking";
import type { MediaItem } from "./protocol";
import { homeMediaKey } from "./homeWatchState";

type WorkSavedState = {
  pluginId: string;
  mediaId: string;
  favorite: boolean;
  tracking: boolean;
};

export function homeSavedWorkKeys(library: readonly WorkSavedState[]) {
  return new Set(library.filter(entry => entry.favorite || entry.tracking)
    .map(entry => homeMediaKey(entry.pluginId, entry.mediaId)));
}

/** A saved sibling is still eligible, but only next to a genuine same-source viewing anchor. */
export function isHomeSavedWorkExcluded(saved: ReadonlySet<string>, pluginId: string, item: MediaItem,
    anchor?: { pluginId: string; item: MediaItem } | null) {
  return saved.has(homeMediaKey(pluginId, item.id)) &&
    !(anchor?.pluginId === pluginId && anchor.item.id !== item.id && relatedSeriesTitles(anchor.item.title, item.title));
}
