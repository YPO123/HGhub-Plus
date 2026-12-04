// UIKit is the only play/pause renderer when the native bridge is available.
const regions = {
  resume: ".hg-resume-glass",
  toggle: ".hg-play-toggle",
  fullscreen: ".hg-fullscreen-top-actions",
} as const;
type Region = keyof typeof regions;
type GlassWindow = Window & {
  webkit?: { messageHandlers?: { hghubNativeGlass?: { postMessage: (value: unknown) => void } } };
  hgGlassTap?: (id: Region, index: number) => void;
  hgGlassShow?: (ids: Region[]) => void;
};
const symbols: Record<string, string> = {
  播放: "play.fill", 暂停: "pause.fill", 设置: "gearshape", 导入插件: "plus",
  锁定播放控制: "lock", 选集: "list.bullet.rectangle", 更多: "ellipsis", 退出全屏: "arrow.down.right.and.arrow.up.left",
};
function visible(node: HTMLElement) {
  const rect = node.getBoundingClientRect();
  if (rect.width < 1 || rect.height < 1 || rect.bottom <= 0 || rect.top >= window.innerHeight) return false;
  for (let el: HTMLElement | null = node; el; el = el.parentElement) {
    const style = getComputedStyle(el);
    if (el.hidden || el.inert || style.display === "none" || style.visibility === "hidden" || Number(style.opacity) < .2) return false;
  }
  return true;
}
function modalOpen() {
  return !!document.querySelector('dialog[open], [aria-modal="true"]');
}
function cacheMenuOpen() {
  return Array.from(document.querySelectorAll<HTMLElement>(".hg-cache-scope")).some(visible);
}
function buttons(node: HTMLElement) {
  return node instanceof HTMLButtonElement ? [node] : Array.from(node.querySelectorAll("button"));
}
function find(id: Region) {
  return Array.from(document.querySelectorAll<HTMLElement>(regions[id])).find(visible);
}
const native = window as GlassWindow;
let started = false, waiting = false, last = "";
function start() {
  const handler = native.webkit?.messageHandlers?.hghubNativeGlass;
  if (!handler || started) return;
  started = true;
  document.documentElement.dataset.hgNativeGlass = "true";
  let statusLayoutReady=true;
  native.hgGlassTap = (id, index) => {
    // UIKit can deliver a tap from the previous frame while the menu is mounting.
    if (modalOpen() || cacheMenuOpen()) return;
    const node = find(id);
    if (node) buttons(node)[index]?.click();
    schedule();
  };
  native.hgGlassShow = (ids) => {
    for (const id of Object.keys(regions) as Region[]) {
      const showing = ids.includes(id) ? find(id) : undefined;
      for (const el of document.querySelectorAll<HTMLElement>(regions[id])) {
        if (el === showing) el.dataset.nativeGlassBacked = "true";
        else delete el.dataset.nativeGlassBacked;
      }
    }
  };
  function schedule() {
    if (waiting) return;
    waiting = true;
    requestAnimationFrame(() => {
      waiting = false;
      const modal = modalOpen();
      const items = modal || cacheMenuOpen() ? [] : (Object.keys(regions) as Region[]).flatMap(id => {
        const node = find(id);
        if (!node) return [];
        const view = node.getBoundingClientRect();
        return [{ id, frame: [view.x, view.y, view.width, view.height].map(v => Math.round(v * 10) / 10),
          buttons: buttons(node).map((button) => {
            const text = button.innerText.trim(), name = button.getAttribute("aria-label") || text;
            const selected = button.hasAttribute("aria-current") || button.getAttribute("aria-pressed") === "true";
            const symbol = symbols[text] || symbols[name] || "ellipsis";
            return { label: name, title: "", symbol, selected, disabled: button.disabled };
          }) }];
      });
      const payload = { items, width: innerWidth, height: innerHeight,
        hideStatus: !modal && !!document.querySelector('[data-hg-hide-status="true"]'),
        light: document.documentElement.classList.contains("theme-light") && !document.querySelector('.hg-tabbar[data-tone="dark"], .hg-preview-heading') };
      const serial = JSON.stringify(payload);
      if (serial === last) return;
      last = serial;
      handler!.postMessage(statusLayoutReady?{...payload,statusLayoutReady:true}:payload);
      statusLayoutReady=false;
    });
  }
  new MutationObserver(schedule).observe(document.documentElement, {
    subtree: true, childList: true, characterData: true, attributes: true,
    attributeFilter: ["class", "style", "aria-current", "aria-pressed", "aria-label", "hidden", "inert", "disabled", "open", "data-hg-hide-status", "data-hghub-horizontal"],
  });
  window.addEventListener("resize", schedule);
  window.visualViewport?.addEventListener("resize", schedule);
  document.addEventListener("transitionend", schedule);
  schedule();
}
window.addEventListener("hghub-native-glass-ready", start);
start();
