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

const fixtureHash=(n)=>Buffer.from(Array.from({length:32},(_,i)=>(n*(i+3)+i*i+17)%256)).toString("hex");
const pluginRows=Array.from({length:14},(_,i)=>({id:`fixture.p${i}`,name:`Plugin ${i}`,hash:fixtureHash(i),enabled:i%3!==0,url:`https://example.net/fixture/${i}.js`}));
const libraryRows=Array.from({length:3_000},(_,i)=>({pluginId:`fixture.p${i%14}`,item:{id:`work-${i}`,title:`Synthetic title ${i}`},tracking:i<500,favorite:i<500,lastProgress:{episodeId:"1",positionSec:i,at:now-i}}));
const likes=Array.from({length:5_000},(_,i)=>({pluginId:`fixture.p${i%14}`,mediaId:`work-${i%3_000}`,episodeId:`like-${i}`,title:`Synthetic title ${i%3_000}`,likedAt:now-i}));
const history=Array.from({length:44_000},(_,i)=>({pluginId:libraryRows[i%3000].pluginId,mediaId:libraryRows[i%3000].item.id,playlistId:i%2?"a":"b",episodeId:`ep-${i}`,positionSec:i+.25,durationSec:i+100,at:now-i,watched:i%5===0,completed:i%10===0}));
const weights=Array.from({length:14},(_,i)=>[[`fixture.p${i}`,"",i*11,i],...Array.from({length:30},(_,j)=>[`fixture.p${i}`,`label-${j}`,j+(i/10),i+j])]).flat();
const years={version:1,preferences:{privacyTriplet:true,mature:true,homeAdultOnly:true,order:pluginRows.map(p=>p.id).reverse()},appearance:{playbackRate:3},plugins:pluginRows,likes,library:libraryRows,history,weights,updates:{checkOnStartup:false,autoInstall:false}};
const full=await m.packMigrationFile(years);
assert(full.length>90_000);
const decoded=await m.readMigrationBackup(full,true);
assert.equal(decoded.library.length,3_000);
assert.equal(decoded.library.filter(x=>x.tracking).length,500);
assert.equal(decoded.likes.length,5_000);
assert.equal(decoded.history.length,44_000);
assert.equal(decoded.history[5].watched,true);
assert.equal(decoded.history[5].completed,false);
assert.deepEqual(decoded.weights,weights);
assert.deepEqual(decoded.plugins,pluginRows);
assert.deepEqual(decoded.preferences,years.preferences);
assert.equal(decoded.appearance.playbackRate,3);
assert.deepEqual(decoded.updates,years.updates);
assert(!("download" in decoded));
assert.equal((await m.planMigrationQR(years)).code,undefined,"all mandatory data remain required: no QR with 5,000 likes");
const simple=await m.planMigrationQR({version:1,plugins:pluginRows,preferences:settings,likes:likes.slice(0,3),library:libraryRows.slice(0,1),history:history.slice(0,1)});
assert(simple.code);
assert.deepEqual(simple.losses,[]);
assert.equal((await m.readMigrationBackup(simple.code)).likes.length,3);
const heavy=await m.planMigrationQR({version:1,plugins:pluginRows,preferences:settings,likes:likes.slice(0,3),library:libraryRows.slice(0,38),history:history.filter(x=>Number(x.mediaId.slice(5))<38).slice(0,800),weights});
assert(heavy.code);
assert(heavy.losses.some(l=>l.label==="播放记录" && l.kept>0 && l.kept<l.total));
assert(heavy.losses.some(l=>l.label==="标签权重" && l.kept===0));
const reduced=await m.readMigrationBackup(heavy.code);
assert.equal(reduced.likes.length,3);
assert.deepEqual(reduced.plugins,pluginRows);
assert.deepEqual(reduced.preferences,settings);
assert.equal(reduced.library.filter(r=>r.tracking).length,38);
assert(!heavy.losses.some(l=>l.label==="搜索记录"),"already-empty category is not lost");
assert.throws(()=>m.readMigrationBackup("x".repeat(m.MIGRATION_FILE_LIMIT+1),true),/容量/);
await assert.rejects(()=>m.readMigrationBackup(full.slice(0,100)+(full[100]==="A"?"B":"A")+full.slice(101),true),/损坏/);
const attackBody=Buffer.concat([Buffer.alloc(8),Buffer.from([1]),(await import("node:zlib")).deflateSync(Buffer.alloc(25*1024*1024))]);
const compressedBomb=Buffer.concat([(await import("node:crypto")).createHash("sha256").update(attackBody).digest(),attackBody]);
await assert.rejects(()=>m.readMigrationBackup("HGPLUS-BACKUP1."+compressedBomb.toString("base64url"),true),/容量/);
console.log(JSON.stringify({fullRawBytes:Buffer.byteLength(JSON.stringify(years)),fullFileBytes:full.length,singleQRBytes:heavy.code.length,losses:heavy.losses}));
