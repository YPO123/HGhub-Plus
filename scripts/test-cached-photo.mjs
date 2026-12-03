import assert from "node:assert/strict";
import {build} from "esbuild";
const result=await build({
  entryPoints:["src/plugins/cachedPhotoExport.ts"],format:"esm",bundle:true,write:false,
  plugins:[{name:"mock-client",setup(builder){
    builder.onResolve({filter:/^\.\/client$/},()=>({namespace:"fixture",path:"client"}));
    builder.onLoad({filter:/.*/,namespace:"fixture"},()=>({contents:`
      export const pluginCommand=(...args)=>globalThis.fixtureMedia.command(...args);
      export const releaseMedia=(...args)=>globalThis.fixtureMedia.release(...args);
    `}));
  }}],
});
const {cachedPhotoProblem,saveCachedPhoto,saveCachedPhotos}=await import("data:application/javascript;base64,"+Buffer.from(result.outputFiles[0].contents).toString("base64"));
const events=new EventTarget(), opens=[], releases=[], posted=[];
events.setTimeout=setTimeout;events.clearTimeout=clearTimeout;
globalThis.window=events;
const hls={id:"hls",format:"hls"}, mp4={id:"known",format:"progressive"};
assert.equal(cachedPhotoProblem(hls),undefined);
const unsupported={id:"other",format:"other"};
assert.match(cachedPhotoProblem(unsupported),/格式/);
await assert.rejects(()=>saveCachedPhoto(mp4),/iPhone/);
const sessionId="c2bbcac3-cb22-40f7-8f79-de0aed76fefa";
const url=`http://127.0.0.1:3333/hpp/${sessionId}/0?v=0`;
let resultOk=true;
globalThis.fixtureMedia={
  command:async(action,params)=>{
    opens.push([action,params]);
    if(action==="media.offline.export_hls")return {manifest:"/tmp/HGhubHLS/sample/0.m3u8",ticket:"sample"};
    if(action==="media.offline.export_cleanup")return null;
    return {format:"progressive",sessionId,url};
  },
  release:id=>{releases.push(id);},
};
events.webkit={messageHandlers:{hghubCachedPhoto:{postMessage(payload){
  posted.push(payload);
  events.dispatchEvent(new CustomEvent("hghub-cached-photo-result",{detail:{requestId:"another",ok:true}}));
  events.dispatchEvent(new CustomEvent("hghub-cached-photo-result",{detail:{requestId:payload.requestId,ok:resultOk,message:resultOk?"已存到相册。":"相册权限未允许"}}));
}}}};
assert.equal(await saveCachedPhoto(mp4),"已存到相册。");
resultOk=false;
await assert.rejects(()=>saveCachedPhoto(mp4),/相册权限未允许/);
assert.deepEqual(opens,[["media.offline.open",{id:"known"}],["media.offline.open",{id:"known"}]]);
assert.deepEqual(releases,[sessionId,sessionId]);
assert.notEqual(posted[0].requestId,posted[1].requestId);
assert.deepEqual(posted.map(({sessionId,url})=>({sessionId,url})),[{sessionId,url},{sessionId,url}]);
console.log("Cached Photos export rejects unsupported inputs, handles native results, and always releases local media.");

resultOk=true;
assert.equal(await saveCachedPhoto(hls),"已存到相册。");
assert.deepEqual(opens.slice(-2),[["media.offline.export_hls",{id:"hls"}],["media.offline.export_cleanup",{ticket:"sample"}]]);
assert.match(posted.at(-1).manifest,/0\.m3u8$/);
assert.equal(posted.at(-1).url,undefined,"HLS export uses only normalized cached files");
const second={id:"second",format:"progressive"};
const progress=[];
const batch=await saveCachedPhotos([hls,mp4,second,unsupported],(entry,i,total)=>{
  progress.push([entry.id,i,total,releases.length]);
  resultOk=i!==3;
});
assert.deepEqual(batch,{saved:2,failed:1,skipped:1,firstError:"相册权限未允许"});
assert.deepEqual(progress,[["hls",1,3,2],["known",2,3,2],["second",3,3,3]]);
assert.equal(releases.length,4);
console.log("Batch Photos export converts HLS, processes serially, and reports partial results.");
