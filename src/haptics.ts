type Haptic = "tap" | "keyTick" | "sharp" | "hold" | "stop";

export function playerHaptic(haptic: Haptic) {
  const webkit = (window as Window & { webkit?: { messageHandlers?: { hghubNativeGlass?: { postMessage: (body: unknown) => void } } } }).webkit;
  const native = webkit?.messageHandlers?.hghubNativeGlass;
  if (native) native.postMessage({ haptic });
  else navigator.vibrate?.(haptic === "hold" ? [7,93,7,79,8,63,9,52,10] : haptic === "tap" ? 12 : haptic === "sharp" ? 8 : haptic === "keyTick" ? 5 : 0);
}
