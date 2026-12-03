type Haptic = "tap" | "hold" | "stop";

export function playerHaptic(haptic: Haptic) {
  const webkit = (window as Window & { webkit?: { messageHandlers?: { hghubNativeGlass?: { postMessage: (body: unknown) => void } } } }).webkit;
  const native = webkit?.messageHandlers?.hghubNativeGlass;
  if (native) native.postMessage({ haptic });
  else navigator.vibrate?.(haptic === "hold" ? 440 : haptic === "tap" ? 12 : 0);
}
