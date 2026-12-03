import assert from 'node:assert/strict';
import { build } from 'esbuild';

const bundle = await build({
  entryPoints:['src/plugins/metadataCache.ts'], bundle:true, write:false, format:'esm',
  plugins:[{name:'fake-ipc',setup(build){
    build.onResolve({filter:/^\.\/client$/},()=>({path:'client',namespace:'test'}));
    build.onLoad({filter:/.*/,namespace:'test'},()=>({contents:'export const pluginCommand = (...args) => globalThis.fixtureIPC(...args);'}));
  }}]
});
const { browseMetadata, readMetadata, clearMetadataCache } = await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
let now=200_000, calls=0, complete, fail;
const realNow=Date.now;
Date.now=()=>now;
globalThis.fixtureIPC=(action)=>{
  if(action==='cancel')return Promise.resolve();
  calls++;
  return new Promise((resolve,reject)=>{complete=resolve;fail=reject;});
};
const plugin={meta:{id:'fixture.catalog'},revision:'r1',endpoint:{url:'https://catalog.example'}};
const list={categoryId:'all',limit:40}, method='catalog.list', first={items:[{id:'first'}],next:'opaque'};
try {
  assert.deepEqual(browseMetadata(plugin,method,list),{value:undefined,refresh:false});
  const pending=readMetadata(plugin,method,list);
  assert.equal(calls,1);
  const duplicate=readMetadata(plugin,method,list);
  complete(first);
  assert.equal(await pending,first);
  assert.equal(await duplicate,first);
  assert.equal(calls,1);
  assert.deepEqual(browseMetadata(plugin,method,list),{value:first,refresh:false});
  now+=60_000;
  assert.deepEqual(browseMetadata(plugin,method,list),{value:first,refresh:true});
  const background=readMetadata(plugin,method,list,true);
  const follower=readMetadata(plugin,method,list,true);
  assert.equal(calls,2);
  assert.equal(browseMetadata(plugin,method,list).value,first);
  fail(new Error('fixture offline'));
  await assert.rejects(background,/fixture offline/);
  await assert.rejects(follower,/fixture offline/);
  assert.equal(browseMetadata(plugin,method,list).value,first);
  const refresh=readMetadata(plugin,method,list,true);
  const fresh={items:[{id:'new'}],next:null};
  complete(fresh);
  await refresh;
  assert.deepEqual(browseMetadata(plugin,method,list),{value:fresh,refresh:false});
  for(const args of [{...list,sort:'fast'},{...list,filters:{year:['2026']}},{...list,cursor:'opaque'},{...list,limit:8}])
    assert.equal(browseMetadata(plugin,method,args).value,undefined);
  assert.equal(browseMetadata({...plugin,revision:'r2'},method,list).value,undefined);
  assert.equal(browseMetadata({...plugin,endpoint:{url:'https://other.example'}},method,list).value,undefined);
  const articles=readMetadata(plugin,'articles.list',{limit:40});
  complete(first);
  await articles;
  assert.equal(browseMetadata(plugin,'articles.list',{limit:40}).value,first);
  now+=300_000;
  assert.equal(browseMetadata(plugin,method,list).value,undefined);
  const late=readMetadata(plugin,method,list);
  clearMetadataCache();
  complete(first);
  await late;
  assert.equal(browseMetadata(plugin,method,list).value,undefined);
} finally {
  Date.now=realNow;
  clearMetadataCache();
  delete globalThis.fixtureIPC;
}
const { withRequestDeadline } = await import('data:text/javascript;base64,'+Buffer.from((await build({entryPoints:['src/plugins/requestDeadline.ts'],bundle:true,write:false,format:'esm'})).outputFiles[0].text).toString('base64'));
let cancels=0;
assert.equal(await withRequestDeadline(Promise.resolve('fast'),25,()=>cancels++),'fast');
let delayed;
const hanging = withRequestDeadline(new Promise(resolve=>{delayed=resolve;}),10,()=>cancels++);
await assert.rejects(hanging,error=>error.code==='TIMEOUT');
delayed('stale response');
assert.equal(cancels,1);
assert.equal(await withRequestDeadline(Promise.resolve('retry'),25,()=>cancels++),'retry');
console.log('Browse cache: warm reads, background deduplication, failed refresh fallback, articles, isolation, expiry and invalidation passed.');
