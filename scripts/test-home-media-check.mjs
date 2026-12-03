import assert from 'node:assert/strict';
import { build } from 'esbuild';
const module=await build({entryPoints:["src/plugins/homeMediaCheck.ts"],bundle:true,format:"esm",write:false});
const {checkHomeMediaUrl}=await import("data:text/javascript;base64,"+Buffer.from(module.outputFiles[0].text).toString("base64"));
const controller=new AbortController();
const url="http://127.0.0.1:9222/media/fixture";
let calls=[], reply, canceled=0;
const original=globalThis.fetch;
globalThis.fetch=async (uri,opts)=>{calls.push({uri,opts});return reply();};
try {
  reply=()=>new Response('#EXTM3U\r\n#EXT-X-STREAM-INF:BANDWIDTH=300000\r\nvariant.m3u8');
  assert(await checkHomeMediaUrl({url,format:"hls"},controller.signal));
  assert.equal(calls[0].opts.headers,undefined);
  assert.equal(calls[0].opts.signal,controller.signal);
  reply=()=>new Response('#EXTM3U\n#EXT-X-ENDLIST');
  assert.equal(await checkHomeMediaUrl({url,format:"hls"},controller.signal),false);
  reply=()=>new Response('<html>Expired</html>',{headers:{"Content-Type":"text/html"}});
  assert.equal(await checkHomeMediaUrl({url,format:"progressive"},controller.signal),false);
  reply=()=>new Response(null,{status:403});
  assert.equal(await checkHomeMediaUrl({url,format:"hls"},controller.signal),false);
  reply=()=>new Response(null,{status:503});
  await assert.rejects(checkHomeMediaUrl({url,format:"hls"},controller.signal),/Temporary media response/);
  reply=()=>new Response(new ReadableStream({cancel(){canceled++;}}),{status:206,headers:{"Content-Type":"video/mp4"}});
  assert(await checkHomeMediaUrl({url,format:"progressive"},controller.signal));
  assert.equal(calls.at(-1).opts.headers.Range,"bytes=0-1");
  assert.equal(canceled,1,"do not consume or wait for a frame/body");
} finally {globalThis.fetch=original;}
console.log("Home check: valid HLS and ranged MP4 pass before decoding, malformed/blocked responses do not.");
