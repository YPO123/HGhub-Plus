import assert from "node:assert/strict";
import { build } from "esbuild";
const { outputFiles }=await build({entryPoints:["src/components/landscapeDock.ts"],format:"esm",bundle:true,write:false});
const { landscapeDock, LANDSCAPE_PILL_HEIGHT }=await import("data:text/javascript;base64,"+Buffer.from(outputFiles[0].text).toString("base64"));
for(const [w,h,title] of [[352,512,400],[393,852,665],[420,570,380],[478,678,500],[480,520,310]]){
  for(const [sw,sh] of [[1920,1080],[1440,1080],[1920,800]])for(const cover of [false,true]){
    const d=landscapeDock(w,h,sw,sh,title,cover);
    assert(d.pictureHeight>0&&d.pictureTop>=0);
    assert(d.controlsTop>=d.pictureTop+d.pictureHeight+8);
    assert(d.controlsTop+LANDSCAPE_PILL_HEIGHT<=title-8);
    if(!cover)assert(d.pictureHeight<=w*sh/sw);
    else assert.equal(d.pictureTop,0);
  }
}
const example=landscapeDock(352,512,1920,1080,400,false);
assert.equal(example.pictureTop,157);
assert.equal(example.pictureHeight,198);
assert.equal(example.controlsTop,363);
console.log("Landscape video dock keeps controls between frame and title across Duo/phone sizes and framing modes.");
