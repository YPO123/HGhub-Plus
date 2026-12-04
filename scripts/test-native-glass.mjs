import assert from "node:assert/strict";
import { build } from "esbuild";

const { outputFiles } = await build({
  entryPoints: ["src/iosGlassBridge.ts"], bundle: true, write: false, format: "esm",
});
const frame = { x: 110, y: 310, width: 66, height: 66, top: 310, bottom: 376 };
let taps = 0, menuOpen = false, onChange;
class Button {
  innerText = "";
  dataset = {};
  getBoundingClientRect() { return frame; }
  getAttribute(name) { return name === "aria-label" ? "播放" : null; }
  hasAttribute() { return false; }
  click() { taps++; }
}
globalThis.HTMLButtonElement = Button;
const resume = new Button(), menu = new Button(), payloads = [], frames = [];
globalThis.innerWidth = 393;
globalThis.innerHeight = 852;
globalThis.getComputedStyle = () => ({display: "block", visibility: "visible", opacity: "1"});
globalThis.requestAnimationFrame = fn => frames.push(fn);
globalThis.MutationObserver = class {
  constructor(callback) { onChange = callback; }
  observe() {}
};
globalThis.document = {
  documentElement: {dataset: {}, classList: { contains: () => false }},
  querySelector: () => null,
  querySelectorAll: selector => selector === ".hg-resume-glass" ? [resume] : selector === ".hg-cache-scope" && menuOpen ? [menu] : [],
  addEventListener() {},
};
globalThis.window = {
  innerHeight: 852, addEventListener() {},
  webkit: { messageHandlers: { hghubNativeGlass: { postMessage: payload => payloads.push(payload) } } },
};
await import("data:text/javascript;base64," + Buffer.from(outputFiles[0].text).toString("base64"));
const runFrame = () => { while (frames.length) frames.shift()(); };
runFrame();
window.hgGlassTap("resume", 0); runFrame();
assert.equal(taps, 1);
menuOpen = true;
onChange();
window.hgGlassTap("resume", 0);
assert.equal(taps, 1, "stale UIKit button cannot dismiss or play through the menu");
runFrame();
menuOpen = false;
onChange(); runFrame();
window.hgGlassTap("resume", 0); runFrame();
assert.equal(taps, 2);
assert.deepEqual(payloads.map(({items}) => items.map(({id}) => id)), [["resume"], [], ["resume"]]);
console.log("Native pause overlay and stale taps are suppressed only while the cache menu is open.");
