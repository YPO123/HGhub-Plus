export const BROWSE_DEADLINE_MS = 10_000;

/** End the waiting state even if the native bridge has not returned a response. */
export function withRequestDeadline<T>(work: Promise<T>, ms: number, onTimeout?: () => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject({ code: "TIMEOUT", message: "加载超时，请重试" });
      onTimeout?.();
    }, ms);
    void work.then(value => { clearTimeout(timer); resolve(value); }, error => { clearTimeout(timer); reject(error); });
  });
}
