import { pluginCommand, pluginError, type InstalledPlugin } from "./client";
import type { LibraryEntry } from "./HostContext";
import type { MediaDetail } from "./protocol";

type Update = { mediaId: string; latestLabel?: string; episodeCount?: number; updatedAt?: number };
const DAY_KEY = "hpp.tracking.last-completed-day";
export function trackingDay(date = new Date()) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].join("-");
}

export function isNewEpisodeUpdate(item: LibraryEntry["item"], update: Update) {
  return (update.episodeCount ?? 0) > (item.episodeCount ?? 0) ||
    (update.updatedAt ?? 0) > (item.updatedAt ?? 0);
}

export function trackingCheckedToday() {
  return localStorage.getItem(DAY_KEY) === trackingDay();
}

export async function checkTrackedTitles(sources: InstalledPlugin[], entries: LibraryEntry[]) {
  let checked = 0, changed = 0;
  const errors: string[] = [];
  const save = async (entry: LibraryEntry, update: Update) => {
    if (!isNewEpisodeUpdate(entry.item, update) && !(update.latestLabel && update.latestLabel !== entry.latestLabel)) return;
    await pluginCommand("library.put", { pluginId: entry.pluginId, item: {
      ...entry.item, episodeCount: update.episodeCount === undefined ? entry.item.episodeCount : Math.max(entry.item.episodeCount ?? 0, update.episodeCount),
      updatedAt: update.updatedAt === undefined ? entry.item.updatedAt : Math.max(entry.item.updatedAt ?? 0, update.updatedAt),
    }, latestLabel: update.latestLabel || "有更新" });
    changed++;
  };
  for (const source of sources) {
    const tracked = entries.filter(e => e.tracking && e.pluginId === source.meta.id);
    if (source.methods.includes("updates.check")) {
      for (let i = 0; i < tracked.length; i += 50) {
        const batch = tracked.slice(i, i + 50);
        try {
          const updates = await pluginCommand<Update[]>("call", { id: source.meta.id, method: "updates.check",
            args: { items: batch.map(e => ({mediaId:e.mediaId,episodeCount:e.item.episodeCount,updatedAt:e.item.updatedAt})) } }, { notifyAuth: false });
          for (const update of updates) {
            const entry = batch.find(e => e.mediaId === update.mediaId);
            if (entry) await save(entry, update);
          }
          checked += batch.length;
        } catch (e) { errors.push(`${source.meta.name}：${pluginError(e)}`); }
      }
    } else if (source.methods.includes("media.getDetail")) {
      for (const entry of tracked) {
        try {
          const detail = await pluginCommand<MediaDetail>("call", { id: source.meta.id, method: "media.getDetail", args: { id: entry.mediaId } }, { notifyAuth: false });
          await save(entry, { mediaId: entry.mediaId, episodeCount: detail.episodeCount, updatedAt: detail.updatedAt });
          checked++;
        } catch (e) { errors.push(`${source.meta.name}：${pluginError(e)}`); }
      }
    }
  }
  if (checked > 0 && !errors.length) localStorage.setItem(DAY_KEY, trackingDay());
  return { checked, changed, errors };
}
