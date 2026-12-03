import assert from "node:assert/strict";
import { build } from "esbuild";
async function module(path) {
  const compiled=await build({entryPoints:[path],bundle:true,write:false,format:"esm"});
  return import("data:text/javascript;base64,"+Buffer.from(compiled.outputFiles[0].text).toString("base64"));
}
const m=await module("src/plugins/migrationCodec.ts"),d=await module("src/plugins/migrationData.ts");
const code=m.migrationKey(),now=Date.now();
const raw={
  version:1,preferences:{homeAutoPlay:false,mature:false,strictSecurity:false,arbitrary:"ignored"},appearance:{theme:"light",playbackRate:1.25},
  likes:Array.from({length:140},(_,i)=>({pluginId:"local.fixture",mediaId:"title"+i,episodeId:"ep1",likedAt:now,title:"Episode "+crypto.randomUUID()})),
  library:[{pluginId:"local.fixture",favorite:true,item:{id:"f1",title:"Saved",cover:{url:"https://example.net/x",headers:{Authorization:"secret fixture"}}},lastProgress:{episodeId:"e1",positionSec:36,at:now}}],
  subscriptions:[{location:"https://example.net/list.json"},{location:"https://example.net/list.json?token=test"}],
  plugins:[{id:"local.fixture",name:"Fixture",hash:"a".repeat(64),enabled:true,url:"https://example.net/fixture.js"},{id:"local.two",hash:"b".repeat(64),enabled:false,url:"https://example.net/a.js?token=omit"}],
  accounts:[{pluginId:"local.fixture",hash:"a".repeat(64),fields:{username:"fixture",password:"fake-test-password",token:"unapproved"}}]
};
const data=d.migrationData(raw);
assert.equal(data.preferences.homeAutoPlay,false);
assert.equal(data.preferences.strictSecurity,undefined);
assert.equal(data.library[0].item.cover,undefined);
assert.equal(data.library[0].lastProgress?.positionSec,36);
assert.equal(data.subscriptions.length,1);
assert.equal(data.accounts[0].fields.token,undefined);
assert.equal(data.plugins[0].url,"https://example.net/fixture.js");
assert.equal(data.plugins[1].url,undefined);
const frames=await m.packMigration(data,code,now);
assert(frames.length>1,"large bundles use multiple QR frames");
assert(!frames.join("").includes("fake-test-password")&&!frames.join("").includes(code));
const grouped=[...frames].reverse().reduce((out,text)=>m.mergeMigrationFrame(out,m.readMigrationFrame(text)),[]);
assert.equal(m.mergeMigrationFrame(grouped,m.readMigrationFrame(frames[0])).length,frames.length,"duplicate QR harmless");
assert.deepEqual(d.migrationData(await m.unpackMigration(grouped,code,now)),data);
await assert.rejects(()=>m.unpackMigration(grouped,m.migrationKey(),now),/不对|损坏/);
await assert.rejects(()=>m.unpackMigration(grouped,code,now+21*60000),/已过期/);
const quick=(await m.packQuickMigration(raw)).map(m.readMigrationFrame).reverse();
assert(quick.length>1);
assert.equal(quick[0].prefix,"HGPLUS2");
assert.deepEqual(await m.unpackQuickMigration(quick),{...data,accounts:[]});
assert.equal(m.mergeMigrationFrame(quick,grouped[0]).length,quick.length);
const newer={...raw,appearance:{...raw.appearance,playbackRate:1.5}};
const updated=(await m.packQuickMigration(newer)).map(m.readMigrationFrame);
assert.notEqual(updated[0].id,quick[0].id);
assert.equal((await m.unpackQuickMigration(updated)).appearance.playbackRate,1.5);
assert.equal((await m.unpackQuickMigration(quick)).appearance.playbackRate,1.25);
assert.equal((await m.unpackQuickMigration(updated)).accounts.length,0);
const broken=quick.map((f,i)=>i?f:{...f,data:f.data.slice(0,10)+(f.data[10]==="a"?"b":"a")+f.data.slice(11)});
await assert.rejects(()=>m.unpackQuickMigration(broken),/损坏/);
await assert.rejects(()=>m.unpackQuickMigration(grouped));
const altered=grouped.map((f,i)=>i?f:{...f,data:f.data.slice(0,10)+(f.data[10]==="a"?"b":"a")+f.data.slice(11)});
await assert.rejects(()=>m.unpackMigration(altered,code,now));
assert.equal(m.readMigrationFrame("https://example.net"),undefined);
console.log("Encrypted multi-QR transfer, ordering, duplicates, keyless permanent transfer, legacy expiry, refresh, tamper rejection and portable allowlists passed.");

const {isIosBackSwipe}=await module("src/iosBackGesture.ts");
assert.equal(isIosBackSwipe(12,200,120,210,390),true);
assert.equal(isIosBackSwipe(120,200,245,210,390),false);
assert.equal(isIosBackSwipe(12,200,130,370,390),false);
assert.equal(isIosBackSwipe(24,200,7,203,390),false);

const snapshot=await m.packQuickMigration({version:1,appearance:{playbackRate:1.25},subscriptions:raw.subscriptions},true);
assert.equal(snapshot.length,1);
assert.equal((await m.unpackQuickMigration(snapshot.map(m.readMigrationFrame))).appearance.playbackRate,1.25);
await assert.rejects(()=>m.packQuickMigration(raw,true),/单张/);

const settings={order:["fixture.b","fixture.a"],sectionOrder:{"fixture.a":["latest","all"]},
  categorySorts:{[JSON.stringify(["fixture.a","all"])]: "newest"}};
const complete={version:1,preferences:settings,subscriptions:raw.subscriptions,plugins:raw.plugins};
const single=(await m.packQuickMigration(complete,true))[0];
const one=await m.readMigrationBackup(single);
assert.deepEqual(one.preferences,settings);
assert.deepEqual(one.plugins,data.plugins);
const long=(await m.packQuickMigration({...raw,preferences:settings})).join("\n");
assert.deepEqual((await m.readMigrationBackup(long,true)).preferences,settings);
await assert.rejects(async()=>m.readMigrationBackup(long),/容量|备份/);
assert.equal(isIosBackSwipe(120,200,245,210,390,false),true,"playback rightward swipe from the middle returns home");
assert.equal(isIosBackSwipe(220,200,95,210,390,false),false,"the reverse swipe does not go home");
const {formatPlayCount}=await module("src/format.ts");
assert.equal(formatPlayCount(undefined),undefined);
assert.equal(formatPlayCount(9999),"9999");
assert.equal(formatPlayCount(10000),"10K");
assert.equal(formatPlayCount(12500),"12.5K");
assert.equal(formatPlayCount(1_200_000),"1.2M");

const {cacheScrubChoice}=await module("src/components/cacheScrub.ts");
const rows=[{choice:"current",top:103,bottom:150},{choice:"all",top:150,bottom:197},{choice:"close",top:205,bottom:252}];
assert.equal(cacheScrubChoice(151,151,rows),undefined);
assert.equal(cacheScrubChoice(143,151,rows),undefined);
assert.equal(cacheScrubChoice(133,151,rows),"current");
assert.equal(cacheScrubChoice(160,151,rows),undefined);
assert.equal(cacheScrubChoice(177,151,rows),"all");
assert.equal(cacheScrubChoice(200,151,rows),undefined);
assert.equal(cacheScrubChoice(219,151,rows),"close");
assert.equal(cacheScrubChoice(260,151,rows),undefined);
const singleRows=[rows[0],{choice:"close",top:158,bottom:205}];
assert.equal(cacheScrubChoice(180,151,singleRows),"close");
assert.equal(cacheScrubChoice(153,151,singleRows),undefined);
const compactPlugins=Array.from({length:28},(_,i)=>({
  id:"fixture.source"+i,enabled:i%2===0,
  hash:Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex"),
  url:`https://example.net/plugins/source-${i}.js`,
}));
const compact=await m.packSingleMigration({...complete,plugins:compactPlugins});
assert(compact.startsWith("HGPLUS3."));
assert.deepEqual((await m.readMigrationBackup(compact)).plugins.map(({id,enabled,hash,url})=>({id,enabled,hash,url})),compactPlugins);
await assert.rejects(async()=>m.readMigrationBackup(compact.slice(0,100)+(compact[100]==="!"?"#":"!")+compact.slice(101)));
