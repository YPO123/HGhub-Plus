import type { PreparedMedia } from "./client";
import type { PlaybackSelection } from "./playbackSelection";

export interface QualityStep { key: string; update: Partial<PlaybackSelection> }
type Choices = PreparedMedia["choices"];

function height(stream?: Choices["source"]["streams"][number]) {
  if (stream?.height && stream.height > 0) return stream.height;
  const explicit = stream?.label?.match(/(?:^|[^0-9])(2160|1440|1080|900|720|576|540|480|432|360|270|240|144)\s*[pP](?![a-z0-9])/i);
  return explicit ? Number(explicit[1]) : undefined;
}

/** Alternate streams stay on the same selected provider, resolver and server. */
export function lowerPlaybackQuality(choices: Choices, attempted: ReadonlySet<string>): QualityStep | undefined {
  const { resolver, source } = choices;
  const selected = resolver || source;
  const current = height(selected.streams.find(stream => stream.index === selected.streamIndex));
  if (!current) return;
  const key = (index: number) => JSON.stringify([resolver?"resolver":"source", selected.pluginId,selected.serverId,index]);
  const lower = selected.streams.flatMap(stream => {
    const h = height(stream);
    return h && h < current && !attempted.has(key(stream.index)) ? [{ stream, h }] : [];
  }).sort((a,b)=>b.h-a.h)[0];
  if (!lower) return;
  const index = lower.stream.index;
  return { key:key(index), update:resolver ? { resolverStreamIndex:index } : { streamIndex:index, resolverStreamIndex:0 } };
}
