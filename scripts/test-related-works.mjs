import assert from "node:assert/strict";
import { build } from "esbuild";
const bundle = await build({entryPoints:["src/plugins/relatedWorkRanking.ts"],bundle:true,write:false,format:"esm"});
const {recommendWorks,relatedTitleSimilarity,relatedSeriesTitles,removeRelatedTitleBadge,relatedRailLayout} =
  await import("data:text/javascript;base64,"+Buffer.from(bundle.outputFiles[0].text).toString("base64"));
const item=(id,title,extra={})=>({id,title,...extra});
const work=item("original","春天故事");
const data={related:[
  work,item("s3","春天故事第三季"),item("exact","春天故事"),item("strong","新春天故事"),
  item("s1","新！春天故事（第１季）"),item("s2","春天故事第二季"),item("at75","秋天故事"),
  item("below","春天故事特别放映"),item("finished","春天故事第五季"),
  item("article","春天故事第六季",{badge:"图文爆料"}),item("future","春天故事第七季",{status:"upcoming"}),
],named:[item("s2","春天故事第二季"),item("badge","【NEW】春天故事")],library:[]};
const ids = result => result.items.map(row=>row.id);
const base = ["s1","s2","s3","exact","badge","strong"];
const finished = row=>row.id==="finished";
assert.deepEqual(ids(recommendWorks(work,data,2,finished)),base,"all >75% results remain even when they overflow");
assert.deepEqual(ids(recommendWorks(work,data,base.length,finished)),base,"exact-width rail never shows 75% filler");
assert.deepEqual(ids(recommendWorks(work,data,base.length+1,finished)),[...base,"at75"],"75% fills only space left at the end");
assert.deepEqual(ids(recommendWorks(work,data,25,finished)),[...base,"at75","below"],"provider related is only used if the first viewport is still short");
assert.equal(relatedTitleSimilarity(work.title,"新春天故事"),.8);
assert.equal(relatedTitleSimilarity(work.title,"秋天故事"),.75);
for (const name of ["新！春天故事","【新】春天故事","new！春天故事","NEW!春天故事","春天故事【NEW】","春天故事 NEW!","★春天故事"]) assert.equal(relatedTitleSimilarity(work.title,name),1,name);
assert.equal(removeRelatedTitleBadge("New York"),"New York");
assert.equal(removeRelatedTitleBadge("Renew!"),"Renew!");
assert(relatedSeriesTitles("新春天故事","春天故事")&&relatedSeriesTitles("春天故事","新春天故事"));
assert(relatedSeriesTitles("春天故事第一季","春天故事第二季"));
assert(!relatedSeriesTitles("春天故事","秋天故事")&&!relatedSeriesTitles("新春天故事","春天故事番外"));
const long=item("long","abcdefghijklmnopqrst");
const borderline=item("65","abcdefghijklmyyyyyyy"), below=item("60","abcdefghijklyyyyyyyy");
assert.equal(relatedTitleSimilarity(long.title,borderline.title),.65);
assert.deepEqual(ids(recommendWorks(long,{related:[],named:[borderline,below],library:[]},5)),["65"]);
const longRail=Array.from({length:35},(_,i)=>item("r"+i,"春天故事"));
assert.equal(recommendWorks(work,{related:longRail,named:[],library:[]},3).items.length,35);
const tagged={...work,type:"series",tags:["都市","悬疑"]};
const fallback={related:[item("curated","山海奇闻")],named:[item("names","春山故事")],library:[
  item("tag1","青山雪", {tags:["悬疑"]}),item("tag2","迷城", {tags:["悬疑","都市"]}),item("randomSaved","夜色"),
],fallback:[item("fresh","纸飞机", {type:"series"}),item("fresh","纸飞机"),item("article","新闻", {badge:"图文爆料"}),item("done","旅行")]};
assert.deepEqual(ids(recommendWorks(tagged,fallback,5,r=>r.id==="done")),["names","tag2","tag1","curated","fresh"],"fill after name scores using tags, curated and source candidates");
assert.deepEqual(ids(recommendWorks(tagged,fallback,2)),["names","tag2"],"never add fillers after a complete first row");
for(const width of [272,375,402,632,813]) {
  const {slots,cardWidth}=relatedRailLayout(width);
  assert(slots>1);
  assert(Math.abs(slots*cardWidth+(slots-1)*12-width)<1e-8,"slots and gaps must exactly fill first viewport");
}
console.log("Related rail: season and name priority, tag/source fill capped at first viewport, filtering, and measured sizing passed.");
