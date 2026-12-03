import type { PreparedMedia } from "./client";

/** Check the prepared, host-owned URL without starting a second video decoder. */
export async function checkHomeMediaUrl(media: Pick<PreparedMedia, "url" | "format">, signal: AbortSignal) {
  const isHls = media.format === "hls";
  const response = await fetch(media.url, { signal, headers: isHls ? undefined : { Range: "bytes=0-1" } });
  const mime = response.headers.get("content-type") || "";
  if (!response.ok || /text\/html|application\/json/i.test(mime)) {
    await response.body?.cancel();
    if (response.status===408 || response.status===429 || response.status>=500) throw new Error("Temporary media response");
    return false;
  }
  if (isHls) {
    const manifest=(await response.text()).trimStart();
    return /^#EXTM3U[ \t]*(?:\r?\n|$)/.test(manifest)
      && /^#(?:EXT-X-STREAM-INF|EXTINF|EXT-X-PART|EXT-X-PRELOAD-HINT):/m.test(manifest);
  }
  // Stop as soon as status and headers are known, including hosts that ignored Range.
  await response.body?.cancel();
  return true;
}
