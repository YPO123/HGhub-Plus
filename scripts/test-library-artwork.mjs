import assert from "node:assert/strict";
import {build} from "esbuild";
async function load(path){
  const output=await build({entryPoints:[path],bundle:true,write:false,format:"esm"});
  return import("data:text/javascript;base64,"+Buffer.from(output.outputFiles[0].text).toString("base64"));
}
const {orderedLibraryPosters}=await load("src/plugins/libraryPoster.ts");
const row=(mediaId,asset)=>({pluginId:"fixture",mediaId,asset});
assert.deepEqual(orderedLibraryPosters([[row("new"),row("older"),row("liked")],[row("liked","fixture-cover")]]),[
  {...row("new"),rank:0},
  {...row("liked","fixture-cover"),rank:0},
  {...row("older"),rank:1}
]);
const {articleImageRef}=await load("src/plugins/articleImages.ts");
const cover={url:"https://fixture.invalid/art/cover.jpg",transform:{type:"aes-cbc",key:"fixture",iv:"fixture"}};
const image="https://fixture.invalid/art/page.jpg";
assert.deepEqual(articleImageRef("huangguo.source",image,cover),{url:image,transform:cover.transform});
assert.equal(articleImageRef("different",image,cover),image);
assert.equal(articleImageRef("huangguo.source","https://elsewhere.invalid/cover.jpg",cover),"https://elsewhere.invalid/cover.jpg");
console.log("Poster order keeps the best position across lists; article image rules reuse only same-origin source processing.");

const {assetIdentity,planAssetUrls}=await load("src/plugins/assetUrlPlan.ts");
const first=[{url:"https://fixture.invalid/first.webp"},"https://fixture.invalid/second.jpg"];
const have=new Map(first.map(url=>[assetIdentity(url),true]));
const third="https://fixture.invalid/next.png";
assert.deepEqual(planAssetUrls([first[1],first[0],third,third],have),[[assetIdentity(third),third]]);
console.log("Pagination and reorder reuse existing asset registrations; duplicate new URLs are submitted once.");

const artworkRetry=await build({entryPoints:["src/plugins/libraryPoster.ts"],bundle:true,write:false,format:"esm",plugins:[{
  name:"artwork-fixture",
  setup(b){
    b.onResolve({filter:/^\.\/client$/},()=>({path:"client",namespace:"poster-test"}));
    b.onLoad({filter:/.*/,namespace:"poster-test"},()=>({contents:"export const pluginCommand = (...args) => globalThis.posterFixture(...args);"}));
  },
}]});
const artwork=await import("data:text/javascript;base64,"+Buffer.from(artworkRetry.outputFiles[0].text).toString("base64"));
const source={meta:{id:"fixture.retry"},revision:"1",methods:["media.getDetail"],endpoint:null};
const oldArt="https://fixture.invalid/stale.png", newArt="https://fixture.invalid/refreshed.png";
let reads=0, details=0;
globalThis.posterFixture=async (action,params)=>{
  if(action==="assets.libraryPoster"){
    reads++;
    return params.asset===newArt?"data:image/png;base64,fixture":null;
  }
  if(action==="call"&&params.method==="media.getDetail"){
    return {cover:++details===1?oldArt:newArt};
  }
  throw new Error("Unexpected poster fixture action "+action);
};
assert.equal(await artwork.resolveLibraryPoster(source.meta.id,"video",oldArt,source),null,"missing official art may show a first-frame or title fallback");
assert.equal(await artwork.resolveLibraryPoster(source.meta.id,"video",oldArt,source),"data:image/png;base64,fixture","revisit retries artwork and refreshes a rotated URL");
assert.equal(details,2);
assert.equal(reads,3,"the replaced original URL loads and is retained");
assert.equal(await artwork.resolveLibraryPoster(source.meta.id,"video",oldArt,source),"data:image/png;base64,fixture");
assert.equal(reads,3,"valid artwork is reused instead of querying the video again");
await artwork.resolveLibraryPoster(source.meta.id,"left-screen",oldArt,source,()=>false);
assert.equal(details,2,"an exited card does not trigger detail lookup");
delete globalThis.posterFixture;
console.log("Visible artwork retry refreshes missing URLs, remembers successful art, and skips abandoned metadata work.");
