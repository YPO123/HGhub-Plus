export const LANDSCAPE_PILL_HEIGHT = 28;
const GAP = 8;

/** Reserve a separate row below the picture and above the bottom title block. */
export function landscapeDock(width: number, height: number, videoWidth: number, videoHeight: number, titleTop: number, cover: boolean) {
  const maxBottom = Math.max(0, Math.min(height, titleTop) - LANDSCAPE_PILL_HEIGHT - GAP * 2);
  const natural = Math.min(height, width * videoHeight / videoWidth);
  const pictureHeight = cover ? maxBottom : Math.min(natural, maxBottom);
  const pictureTop = cover ? 0 : Math.min((height - pictureHeight) / 2, maxBottom - pictureHeight);
  return { pictureTop, pictureHeight, controlsTop: pictureTop + pictureHeight + GAP };
}
