import { useEffect, useRef, useState } from "react";
import type { Page } from "./protocol";
import { pluginError, type InstalledPlugin } from "./client";
import { browseMetadata } from "./metadataCache";
import { usePluginRequests } from "./usePluginRequests";

/** Append by opaque ID; consumed cursors belong to one query, including under StrictMode. */
export function usePagedPlugin<T extends { id: string }>({ plugin, method, args = {}, limit = 40, enabled = true }: {
  plugin: InstalledPlugin; method: string; args?: Record<string, unknown>; limit?: number; enabled?: boolean;
}) {
  const request = usePluginRequests(), epoch = useRef(0), lock = useRef(false), consumed = useRef(new Set<string>());
  const current = useRef<Page<T> | null>(null), failed = useRef<string | undefined>(undefined);
  const cachedBrowse = ['catalog.list', 'home.getSections', 'home.listSection', 'articles.list'].includes(method);
  const first = () => enabled && cachedBrowse ? browseMetadata<Page<T>>(plugin, method, { ...args, cursor: undefined, limit }) : { value: undefined, refresh: false };
  const key = JSON.stringify([plugin.meta.id, plugin.revision, plugin.endpoint?.url, method, args, limit, enabled]);
  const [resultPage, setPage] = useState<{ key: string; value: Page<T> } | null>(null), [busy, setBusy] = useState(enabled), [error, setError] = useState(""), [warning, setWarning] = useState("");
  const activeKey = useRef(key);
  const page = resultPage?.key === key ? resultPage.value : first().value ?? null;
  const load = async (cursor?: string, refresh = false) => {
    if (!enabled || lock.current || cursor !== undefined && consumed.current.has(cursor)) return;
    lock.current = true; const n = epoch.current;
    failed.current = cursor; setBusy(true); setError(""); setWarning("");
    try {
      const result = cachedBrowse
        ? await request.read<Page<T>>(plugin, method, { ...args, cursor, limit }, refresh)
        : await request<Page<T>>("call", { id: plugin.meta.id, method, args: { ...args, cursor, limit } });
      if (n !== epoch.current) return;
      if (cursor === undefined) consumed.current.clear(); else consumed.current.add(cursor);
      const oldItems = cursor === undefined ? [] : current.current?.items || [], ids = new Set(oldItems.map(i => i.id));
      const items = [...oldItems, ...result.items.filter(item => { if (ids.has(item.id)) return false; ids.add(item.id); return true; })];
      const repeated = result.next !== undefined && result.next !== null && consumed.current.has(result.next);
      if (repeated) setWarning("来源返回了重复分页游标，已停止继续加载。");
      current.current = { ...result, items, next: repeated ? null : result.next }; setPage({ key, value: current.current });
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (n === epoch.current && code !== "CANCELLED") {
        if (code === "AUTH_EXPIRED" || code === "AUTH_REQUIRED") { current.current = null; setPage(null); }
        setError(pluginError(e));
      }
    }
    finally { if (n === epoch.current) { lock.current = false; setBusy(false); } }
  };
  useEffect(() => {
    const cached = first();
    activeKey.current = key;
    epoch.current++; lock.current = false; consumed.current.clear(); current.current = cached.value ?? null;
    setPage(cached.value ? { key, value: cached.value } : null); setError(""); setWarning(""); setBusy(false);
    if (enabled && (!cached.value || cached.refresh)) void load(undefined, cached.refresh);
    return () => { epoch.current++; lock.current = false; request.cancelAll(); };
  }, [key, request]);
  return { page, busy: activeKey.current === key ? busy : enabled, error: activeKey.current === key ? error : "", warning: activeKey.current === key ? warning : "", refresh: () => load(undefined, true), retry: () => load(failed.current, true), more: () => { const next = current.current?.next; if (next != null) void load(next); } };
}

export function PageLoadMore({ next, busy, error, more, label = "加载更多", auto = true }: {
  next?: string | null; busy: boolean; error: string; more: () => void; label?: string; auto?: boolean;
}) {
  const sentinel = useRef<HTMLDivElement>(null), latest = useRef(more); latest.current = more;
  useEffect(() => {
    const node = sentinel.current;
    if (!auto || !node || !next || busy || error) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) latest.current();
    }, { root: node.closest(".hpp-scroll"), rootMargin: "0px 0px 120px 0px" });
    observer.observe(node); return () => observer.disconnect();
  }, [next, busy, error, auto]);
  return <><div ref={sentinel} className="hpp-page-sentinel" aria-hidden="true"/><button className="hpp-more" disabled={busy || !next} onClick={more}>{busy ? "正在加载…" : next ? label : "没有更多内容"}</button></>;
}
