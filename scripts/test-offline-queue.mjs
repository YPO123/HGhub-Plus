import assert from "node:assert/strict";
import {build} from "esbuild";
const source=await build({entryPoints:["src/plugins/offlineQueue.ts"],format:"esm",bundle:true,write:false,plugins:[{
  name:"test-native",setup(b){b.onResolve({filter:/^\.\/client$/},()=>({namespace:"fixture",path:"client"}));b.onLoad({filter:/.*/,namespace:"fixture"},()=>({contents:`
    export const pluginCommand=(...args)=>globalThis.fixture(...args);
    export const pluginError=String;
    export const releaseMedia=id=>globalThis.releases.push(id);
  `}));}
}]});
const o=await import("data:text/javascript;base64,"+Buffer.from(source.outputFiles[0].text).toString("base64"));
const memory=new Map();globalThis.localStorage={getItem:key=>memory.get(key),setItem:(k,v)=>memory.set(k,v)};
globalThis.window=new EventTarget();window.setTimeout=setTimeout;window.clearTimeout=clearTimeout;globalThis.releases=[];
const notices=[];
window.addEventListener(o.OFFLINE_CACHE_FAILED,event=>notices.push(event.detail.reason));
const actions=[];let failBad=true;
const detail={id:"series",title:"Series",description:"synopsis",tags:["Drama"],score:8.1,cover:"fixture cover",
  playlists:[{id:"A",next:"private-cursor",episodes:[{id:"good",index:2,thumbnail:{url:"https://example.invalid/image",headers:{Authorization:"fixture-only"}}}]}],
  trailers:[{url:"https://example.invalid/fixture-trailer"}]};
globalThis.fixture=async(action,data)=>{
  actions.push([action,data]);
  if(action==="call"&&data.method==="media.getDetail")return {...detail,cover:"updated cover"};
  if(action==="media.prepare")return {sessionId:data.args.episodeId};
  if(action==="media.offline.save"&&data.sessionId==="bad"&&failBad)throw "disconnected";
};
const entry=episodeId=>({pluginId:"source",mediaId:"series",playlistId:"A",episode:{id:episodeId,index:2},title:"Series",description:"synopsis",cover:"fixture cover",detail,selection:{}});
assert(!o.cacheCurrentByDefault("source","series"));
o.rememberCacheCurrent("source","series");
assert(o.cacheCurrentByDefault("source","series"));
assert(!o.cacheCurrentByDefault("source","different"));
assert(!o.cacheCurrentByDefault("other","series"));
const bad=entry("bad"),good=entry("good"),keys=o.enqueueOfflineEpisodes([bad,good,good]);
assert.equal(keys.length,2,"duplicate episodes do not queue twice");
assert.equal(o.offlineJob(keys[1]).phase,"queued");
for(let i=0;i<20 && o.offlineJob(keys[1]).phase!=="done";i++)await new Promise(ok=>setTimeout(ok,10));
assert.deepEqual(keys.map(k=>o.offlineJob(k).phase),["error","done"],"failed items do not halt the remaining queue");
assert.deepEqual(actions.map(([a])=>a),["media.prepare","media.offline.save","media.prepare","media.offline.save"]);
assert.deepEqual(globalThis.releases,["bad","good"]);
assert.equal(actions[3][1].metadata.description,"synopsis");
assert.equal(actions[3][1].metadata.cover,"fixture cover");
const snapshot=actions[3][1].metadata.detail;
assert.equal(snapshot.score,8.1);
assert.deepEqual(snapshot.tags,["Drama"]);
assert.deepEqual(JSON.parse(JSON.stringify(snapshot.playlists)),[{id:"A",episodes:[{id:"good",index:2}]}]);
assert(!JSON.stringify(snapshot).includes("fixture"));
assert.deepEqual(notices,["网络连接中断或超时"]);
assert.equal(o.failedOfflineJobs()[0].label,"第 2 集");
const saved=JSON.parse(memory.get("hpp.offline.failures.v1"));
assert.equal(saved.length,1);
assert(!JSON.stringify(saved).includes("fixture cover"));
assert(!saved[0].work.detail,"failure storage must not keep unsanitized metadata");
assert.equal(o.offlineFailureReason({code:"UNSUPPORTED"}),"片源不支持离线缓存");
assert.equal(o.offlineFailureReason({code:"AUTH_EXPIRED"}),"片源需要有效的登录或离线权限");
const fresh=await import("data:text/javascript;base64,"+Buffer.from(source.outputFiles[0].text+"\n// restart").toString("base64"));
assert.equal(fresh.failedOfflineJobs()[0].phase,"error");
failBad=false;
fresh.retryOfflineJob(keys[0]);fresh.retryOfflineJob(keys[0]);
assert.equal(fresh.failedOfflineJobs()[0].phase,"queued");
for(let i=0;i<20 && fresh.offlineJob(keys[0]).phase!=="done";i++)await new Promise(ok=>setTimeout(ok,10));
assert.deepEqual(fresh.failedOfflineJobs(),[]);
assert.deepEqual(JSON.parse(memory.get("hpp.offline.failures.v1")),[]);
assert.deepEqual(actions.slice(4).map(([action])=>action),["call","media.prepare","media.offline.save"],"retry looks up fresh cover once before download");
assert.equal(actions.at(-1)[1].metadata.cover,"updated cover");
assert.equal(actions.at(-1)[1].metadata.detail.description,"synopsis");
assert.equal(notices.length,1,"success never reports an earlier failure");
console.log("Offline failures notify once, survive restart, retry safely, and clear after success.");
const ep=id=>({id,index:Number(id)});
const list={id:"A",episodes:[ep("1"),ep("2")],next:"more"};
const cursors=[];
assert.deepEqual((await o.readOfflineEpisodes(list,async(cursor)=>{
  cursors.push(cursor);
  return cursor==="more"?{items:[ep("2"),ep("3")],next:"last"}:{items:[ep("3"),ep("4")],next:null};
})).map(e=>e.id),["1","2","3","4"]);
assert.deepEqual(cursors,["more","last"]);
await assert.rejects(()=>o.readOfflineEpisodes(list,async()=>({items:[ep("2")],next:"more"})),/分集列表未完整返回/);
console.log("Whole-series pagination, duplicate episodes, and broken cursors passed.");

const until=async(check)=>{for(let i=0;i<100;i++){if(check())return;await new Promise(ok=>setTimeout(ok,5));}assert.fail("Timed out waiting for queue transition");};
const active=entry("pause"),waiting=entry("waiting"), key=o.offlineEpisodeKey(active);
const requests=[], pausedCalls=new Map();
globalThis.fixture=async(action,data)=>{
  requests.push([action,data]);
  if(action==="media.prepare")return {sessionId:data.args.episodeId+"-"+requests.length};
  if(action==="media.offline.save")return new Promise((ok,fail)=>pausedCalls.set(data.sessionId,{ok,fail}));
};
globalThis.releases.length=0;
const [a,b]=o.enqueueOfflineEpisodes([active,waiting]);
o.toggleOfflineJob(b);
assert.equal(o.offlineJob(b).phase,"paused");
await until(()=>pausedCalls.size===1);
const [first]=pausedCalls.keys();
o.toggleOfflineJob(a);
assert.equal(o.offlineJob(key).phase,"paused");
assert.deepEqual(globalThis.releases,[first],"pause releases only the dedicated download session");
o.toggleOfflineJob(a);
assert.equal(o.offlineJob(key).phase,"queued");
pausedCalls.get(first).fail({code:"CANCELLED"});
await until(()=>pausedCalls.size===2);
const second=[...pausedCalls.keys()][1];
assert.notEqual(second,first,"resume resolves a fresh session for the same job");
assert(!requests.some(([action,data])=>action==="media.prepare"&&data.args.episodeId==="waiting"),"paused waiting job never starts");
const removing=o.removeOfflineJob(a);
assert.equal(o.offlineJob(a).phase,"removing");
assert(!requests.some(([action])=>action==="media.offline.drop_partial"),"delete waits for the active save to settle");
pausedCalls.get(second).fail({code:"CANCELLED"});
await removing;
assert.equal(o.offlineJob(a),undefined);
assert.deepEqual(requests.at(-1),["media.offline.drop_partial",{pluginId:"source",mediaId:"series",playlistId:"A",episodeId:"pause"}]);
assert.equal(o.offlineJob(b).phase,"paused");
await o.removeOfflineJob(b);
assert.equal(o.offlineJob(b),undefined);
assert.equal(notices.length,1,"intentional pause/delete never show a cache failure");
console.log("Active and queued pause, fresh-session resume, cancellation race, and isolated task removal passed.");

const cacheModel=await build({entryPoints:["src/plugins/mediaCache.ts"],format:"esm",bundle:true,write:false});
const {cachedSeries}=await import("data:text/javascript;base64,"+Buffer.from(cacheModel.outputFiles[0].text).toString("base64"));
const groups=cachedSeries([
  {id:"e10",pluginId:"a",mediaId:"x",title:"show",episodeLabel:"第 10 集"},
  {id:"e2",pluginId:"a",mediaId:"x",title:"show",episodeLabel:"第 2 集",posterUrl:"local-cover"},
  {id:"other",pluginId:"b",mediaId:"x",title:"show",episodeLabel:"第 1 集"},
]);
assert.equal(groups.length,2,"never merge distinct sources by title or local ID");
assert.deepEqual(groups[0].episodes.map(e=>e.id),["e2","e10"]);
assert.equal(groups[0].artwork.id,"e2","use a downloaded cover from a sibling episode");
console.log("Completed downloads group by series and provider, choose available artwork and sort episodes.");

const mergeModel=await build({entryPoints:["src/plugins/cachedEpisodeRows.ts"],format:"esm",bundle:true,write:false});
const {matchCachedEpisode,isLastWatched}=await import("data:text/javascript;base64,"+Buffer.from(mergeModel.outputFiles[0].text).toString("base64"));
const split=[{id:"primary",episodes:[{id:"e1"},{id:"e2"}]},{id:"dub",episodes:[{id:"e1"}]}];
const downloads=[{id:"archive",playlistId:"primary",episodeId:"e1"},{id:"legacy",episodeId:"e2"}];
assert.equal(matchCachedEpisode(downloads,"primary","e1",split)?.id,"archive");
assert.equal(matchCachedEpisode(downloads,"dub","e1",split),undefined,"same ID on another playlist is not the same downloaded episode");
assert.equal(matchCachedEpisode(downloads,"primary","e2",split)?.playlistId,"primary");
assert.equal(matchCachedEpisode(downloads,"primary","e2",[{...split[0],next:"more"},split[1]]),undefined,"do not assume an unexplored playlist is unique");
assert.equal(isLastWatched({playlistId:"primary",episodeId:"e1"},"primary","e1"),true);
assert.equal(isLastWatched({playlistId:"primary",episodeId:"e1"},"dub","e1"),false);
console.log("Local/online episode matching uses stable playlist and episode identities, including history.");

const {seriesEpisodeRows,episodeNeighbor,continueSeriesEpisode}=await import("data:text/javascript;base64,"+Buffer.from(mergeModel.outputFiles[0].text).toString("base64"));
const routeDownloads=[{id:"local1",playlistId:"main",episodeId:"a",episodeNumber:1},{id:"local3",playlistId:"main",episodeId:"c",episodeNumber:3}];
const onlineLists=[{id:"main",episodes:[{id:"a",index:1},{id:"b",index:2},{id:"c",index:3},{id:"d",index:4,locked:true}]}];
const routeRows=seriesEpisodeRows(routeDownloads,onlineLists,"main",true);
assert.equal(episodeNeighbor(routeRows,routeRows[0],1)?.episodeId,"b");
assert.equal(episodeNeighbor(routeRows,routeRows[1],1)?.archive?.id,"local3");
assert.equal(episodeNeighbor(routeRows,routeRows[1],-1)?.archive?.id,"local1");
assert.equal(episodeNeighbor(routeRows,routeRows[2],1),undefined,"locked, unarchived episodes are never dispatched");
assert.equal(continueSeriesEpisode(routeRows,{episodeId:"b",playlistId:"main"},true)?.episodeId,"b");
const offlineRows=seriesEpisodeRows(routeDownloads,onlineLists,"main",false);
assert.equal(episodeNeighbor(offlineRows,offlineRows[0],1)?.archive?.id,"local3");
assert.equal(continueSeriesEpisode(offlineRows,{episodeId:"b",playlistId:"main"},false)?.archive?.id,"local1");
console.log("Series playback can switch local→online→local, and keeps downloaded episodes available offline.");
