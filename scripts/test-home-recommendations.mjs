import assert from 'node:assert/strict';
import { build } from 'esbuild';

const bundle = await build({entryPoints:['src/plugins/homeRecommendations.ts'],bundle:true,write:false,format:'esm'});
const {homeLikesBySource,rankHomeRecommendations}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const like = (pluginId, r) => ({pluginId,mediaId:'show',episodeId:String(r)});
const likes = homeLikesBySource([...Array.from({length:30},(_,r)=>like('a',r)),like('a',0),like('b',0)]);
assert.equal(likes.get('a'),30);
assert.equal(likes.get('b'),1);
assert.equal(homeLikesBySource([like('a',0)]).get('b'),undefined);
const sources=['a','b','c'];
const items=sources.flatMap(id=>Array.from({length:20},(_,i)=>({id,episode:id+i})));
let state=86;
const random=()=>((state=(Math.imul(state,1664525)+1013904223)>>>0)/4294967296);
const rank=(pool=items,counts=likes,recent=[])=>rankHomeRecommendations(pool,i=>i.id,counts,recent,random);
const first={a:0,b:0,c:0}, neutral={a:0,b:0,c:0};
for(let i=0;i<3500;i++){
  first[rank()[0].id]++;
  neutral[rank(items,new Map())[0].id]++;
}
assert(first.a>first.b && first.b>first.c && first.c>350,`favorite and exploration blend: ${JSON.stringify(first)}`);
assert(Object.values(neutral).every(n=>n>1040&&n<1280),`no likes: ${JSON.stringify(neutral)}`);
assert.equal(new Set(rank().map(i=>i.episode)).size,items.length,'no candidates lost or repeated');
assert.notEqual(rank(items,likes,['a','a'])[0].id,'a','avoid streaks when other sources are available');
assert(rank(items.filter(i=>i.id==='a')).every(i=>i.id==='a'),'single-source preference remains respected');
assert.deepEqual(rank([]),[]);
console.log('Recommendation tests passed:',first,'and equal cold-start weights:',neutral);

const { homeLikesByTag, normalizeHomeTags }=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
assert.deepEqual(normalizeHomeTags(['#都市',' 都市 ',' ＡＤ ','ad','']),['都市','ad']);
const tagged=[
  {id:'a',label:'a drama',tags:['DRAMA']},{id:'a',label:'a comedy',tags:['comedy']},{id:'a',label:'a untagged'},
  {id:'b',label:'b drama',tags:['drama']},{id:'b',label:'b comedy',tags:['comedy']},{id:'b',label:'b untagged'},
];
const tagLikes=homeLikesByTag(Array.from({length:15},(_,r)=>({...like('a',r),tags:['Drama']})));
assert(tagLikes.get('a').has('drama') && !tagLikes.has('b'));
const tagModel={of:x=>x.tags, likes:tagLikes, dwell:new Map()};
const filtered=new Map(tagged.map(x=>[x.label,0])), watched={a:0,b:0};
for(let i=0;i<4000;i++){
  const start=state;
  const plain=rankHomeRecommendations(tagged,x=>x.id,new Map(),[],random)[0];
  state=start;
  const chosen=rankHomeRecommendations(tagged,x=>x.id,new Map(),[],random,new Map(),tagModel)[0];
  assert.equal(plain.id,chosen.id,'tags do not affect stage-one plugin choice for the same draw');
  filtered.set(chosen.label,filtered.get(chosen.label)+1);
  const withDwell=rankHomeRecommendations(tagged,x=>x.id,new Map(),[],random,new Map([['a',720]]))[0];
  watched[withDwell.id]++;
}
assert(filtered.get('a drama')>2*filtered.get('a comedy'));
assert(filtered.get('a untagged')>150,'no-tag titles remain eligible');
assert(Math.abs(filtered.get('b drama')-filtered.get('b comedy'))<140,'no cross-plugin boost for identical tags');
assert(watched.a>watched.b && watched.b>1000,'watch time boosts, but does not dominate');
console.log('Two-stage recommendation ranking passed:',Object.fromEntries(filtered),watched);

const feedbackBundle=await build({entryPoints:['src/plugins/homeFeedback.ts'],bundle:true,write:false,format:'esm'});
const feedback=await import('data:text/javascript;base64,'+Buffer.from(feedbackBundle.outputFiles[0].text).toString('base64'));
const votes=new Map();
globalThis.localStorage={getItem:k=>votes.get(k)??null,setItem:(k,v)=>votes.set(k,v)};
assert.deepEqual(feedback.homeTypeTags({type:'movie'}),['@type/movie']);
assert.deepEqual(feedback.homeTypeTags({type:'other'}),[]);
assert.equal(feedback.setHomeFeedback('a','movie','type',['DRAMA'],true),true);
feedback.setHomeFeedback('a','movie','type',['drama'],true);
let negative=feedback.homeDislikes();
assert.equal(negative.tags.get('a').get('drama'),1,'repeat voting on a work is idempotent');
assert.equal(negative.tags.has('b'),false);
assert.equal(negative.source.size,0,'disliking a type does not penalize the plugin');
feedback.setHomeFeedback('a','movie','source',[],true);
assert.equal(feedback.homeDislikes().source.get('a'),1,'source vote is independent of tag');
feedback.setHomeFeedback('a','movie','source',[],false);
assert.deepEqual(feedback.homeWorkFeedback('a','movie'),{source:false,type:true});
assert.equal(feedback.setHomeFeedback('a','movie','type',[],true),false);
const afterVote=[0,0,0], bySource=[0,0];
const labelsOnly={of:x=>x.tags,likes:new Map(),dwell:new Map()};
for(let i=0;i<4000;i++){
  const choice=rankHomeRecommendations(tagged.filter(x=>x.id==='a'),x=>x.id,new Map(),[],random,new Map(),labelsOnly,negative)[0];
  afterVote[tagged.indexOf(choice)]++;
  const source=rankHomeRecommendations(tagged,x=>x.id,new Map(),[],random,new Map(),labelsOnly,{source:new Map([['a',1]])})[0].id;
  bySource[source==='a'?0:1]++;
}
assert(afterVote[0]<afterVote[1] && afterVote[0]>300,'lower type frequency, but never block it');
assert(bySource[0]<bySource[1] && bySource[0]>500,'lower source frequency, but never block it');
for(const id of ['a','b']) for(let i=0;i<4;i++)feedback.recordHomeSourceExposure(id,id+i);
feedback.recordHomeSourceExposure('new','new-first');
feedback.recordHomeSourceExposure('new','new-first');
const exposures=feedback.homeSourceExposures();
assert.deepEqual([...exposures],[['a',3],['b',3],['new',1]]);
const pool=[...items,...Array.from({length:10},(_,i)=>({id:'new',episode:'new'+i}))];
const trial=rankHomeRecommendations(pool,i=>i.id,likes,[],()=>.1,new Map(),undefined,{trial:new Map([...exposures,['c',3]]),trialTarget:3,offset:1});
assert(trial.slice(0,3).some(x=>x.id==='new'),'cold eligible plugin gets a reserved early slot even against lots of likes');
assert(trial.slice(0,6).filter(x=>x.id==='new').length>=2);
const disapproved=rankHomeRecommendations(pool,i=>i.id,likes,[],()=>.3,new Map(),undefined,{trial:new Map([...exposures,['c',3]]),trialTarget:3,offset:0,source:new Map([['new',1]])});
assert(disapproved[0].id!=='new','disliked new plugin does not get a forced trial slot');
console.log('Dislike reduction, undo, and exposure-based cold-start fairness passed:',afterVote,bySource);

const modeBundle=await build({entryPoints:['src/plugins/homeSourceMode.ts'],bundle:true,write:false,format:'esm'});
const {selectHomeSources}=await import('data:text/javascript;base64,'+Buffer.from(modeBundle.outputFiles[0].text).toString('base64'));
const sourcePool=[{meta:{id:'regular'}},{meta:{id:'mature',mature:true}}];
const saved={homeAdultOnly:false,homeMode:'single',homeIds:['regular']};
assert.deepEqual(selectHomeSources(sourcePool,saved),[sourcePool[0]]);
assert.deepEqual(selectHomeSources(sourcePool,{...saved,homeAdultOnly:true}),[sourcePool[1]]);
assert.deepEqual(selectHomeSources([sourcePool[0]],{...saved,homeAdultOnly:true}),[],'adult-only home never falls back to an unmarked source');
assert.deepEqual(sourcePool.map(p=>p.meta.id),['regular','mature'],'home filtering does not alter shared search sources');
assert.deepEqual(selectHomeSources(sourcePool,saved),[sourcePool[0]],'ordinary home selection survives the temporary mode');
console.log('Home-only source mode leaves search sources and saved home preferences unchanged.');

const popItems=[
  {id:'a',title:'high',plays:2000},{id:'a',title:'low',plays:20},{id:'a',title:'unknown'},
  {id:'b',title:'chart',chartRank:1},{id:'b',title:'normal',hot:9999999},
];
const popCounts={high:0,low:0,unknown:0,chart:0,normal:0};
for(let i=0;i<8000;i++){
  const start=state;
  const plain=rankHomeRecommendations(popItems,x=>x.id,new Map(),[],random)[0];
  state=start;
  const pick=rankHomeRecommendations(popItems,x=>x.id,new Map(),[],random,new Map(),undefined,{popularityOf:x=>x})[0];
  assert.equal(pick.id,plain.id,'popularity does not alter plugin choice');
  popCounts[pick.title]++;
}
assert(popCounts.high>1.2*popCounts.low&&popCounts.high<1.65*popCounts.low,JSON.stringify(popCounts));
assert(popCounts.unknown>0.8*popCounts.low,'missing counts do not penalize the card');
assert(popCounts.chart>1.25*popCounts.normal && popCounts.normal>1000,'charts get a bounded boost; unranked videos still appear');
const allMissing=popItems.filter(x=>x.id==='a').map(({id,title})=>({id,title}));
const start=state;
const neutralDraw=rankHomeRecommendations(allMissing,x=>x.id,new Map(),[],random);
state=start;
assert.deepEqual(rankHomeRecommendations(allMissing,x=>x.id,new Map(),[],random,new Map(),undefined,{popularityOf:()=>({})}),neutralDraw,'a source without popularity fields behaves exactly as before');
console.log('Popularity: source-local counts, chart bias, exploration and missing data passed.',popCounts);

const skipNow=1_000_000_000;
feedback.recordHomeQuickSkip('s','w',false,skipNow);
feedback.recordHomeQuickSkip('s','w',false,skipNow);
const skim=feedback.homeQuickSkips(false,skipNow);
assert.equal(skim.works.get(JSON.stringify(['s','w'])),.12);
assert.equal(skim.source.get('s'),.015,'repeat rapid skips of one title do not stack');
assert.equal(feedback.homeQuickSkips(true,skipNow).source.size,0,'mode history is independent');
assert.equal(feedback.homeQuickSkips(false,skipNow+2*86_400_000).source.size,0,'quick skips expire');
for(let i=0;i<12;i++)feedback.recordHomeQuickSkip('s','other'+i,false,skipNow);
assert.equal(feedback.homeQuickSkips(false,skipNow).source.get('s'),.08,'source effect remains mild');
const similar=[{id:'s',episode:'w'},{id:'s',episode:'untouched'}];
let skippedFirst=0;
for(let i=0;i<12000;i++)if(rankHomeRecommendations(similar,x=>x.id,new Map(),[],random,new Map(),undefined,{quickSkipWorkOf:x=>x.episode==='w'?.12:0})[0].episode==='w')skippedFirst++;
assert(skippedFirst>5200 && skippedFirst<5950,`slightly demote but do not suppress: ${skippedFirst}`);
