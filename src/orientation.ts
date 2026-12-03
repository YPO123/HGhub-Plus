import { invoke, isTauri } from "@tauri-apps/api/core";
import { platform } from "./environment";

type NativeWindow = Window & {
  webkit?: { messageHandlers?: { hghubNativeGlass?: { postMessage(request: unknown): void } } };
  hgOrientationResult?: (id: string, ok: boolean) => void;
};

const native = window as NativeWindow;
const pending = new Map<string,(ok: boolean) => void>();
native.hgOrientationResult = (id, ok) => pending.get(id)?.(ok);

/** Only an explicit playback action requests a fixed landscape orientation. */
export async function setMobileOrientation(landscape: boolean): Promise<void> {
  if (platform === "ios") {
    const bridge = native.webkit?.messageHandlers?.hghubNativeGlass;
    if (bridge) return new Promise<void>((resolve,reject)=>{
      const requestId = crypto.randomUUID();
      const timeout = window.setTimeout(()=>pending.get(requestId)?.(false), 1800);
      pending.set(requestId, ok=>{
        pending.delete(requestId);
        window.clearTimeout(timeout);
        if (ok) resolve();
        else reject(new Error("无法切换屏幕方向"));
      });
      try { bridge.postMessage({ requestId, requestOrientation:landscape }); }
      catch { pending.get(requestId)?.(false); }
    });
  }
  if (platform === "android" && isTauri()) {
    await invoke("set_orientation", { landscape });
    return;
  }
  const orientation = screen.orientation as ScreenOrientation & { lock?: (value: string) => Promise<void> };
  if (landscape) {
    if (!orientation?.lock) throw new Error("当前环境不支持切换屏幕方向");
    await orientation.lock("landscape");
  } else {
    orientation?.unlock?.();
  }
}
