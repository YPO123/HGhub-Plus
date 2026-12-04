import assert from 'node:assert/strict';
import { build } from 'esbuild';

const bundle = await build({entryPoints:['src/plugins/seasonContinuation.ts'],bundle:true,write:false,format:'esm'});
const {relatedVideos,crossesExplicitSeasons,nextVerifiedSeason,resumeVerifiedSeason} =
  await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const ep = (id,index,season,episodeNumber, more = {}) => ({id,index,season,episodeNumber,...more});
const finale = ep('s1-e2',2,1,2);
const s2Start = ep('s2-e1',1,2,1);
const s2Later = ep('s2-e2',2,2,2,{durationSec:25});
const current = {id:'first',episodes:[ep('s1-e1',1,1,1),finale]};
const season2 = {id:'second',episodes:[s2Start,s2Later]};
const work = {id:'opaque-work',title:'Fixture',type:'series',status:'finished',playlists:[current,season2]};
const choose = (d = work, currentList = current, finalId = finale.id, next) => nextVerifiedSeason(d,currentList,finalId,next);

assert.deepEqual(choose(),{list:season2,episode:s2Start},'same opaque work and explicit adjacent season');
assert.equal(choose(work,current,'s1-e1'),undefined,'an episode that is not the finale never jumps playlists');
assert.equal(choose(work,current,'unrelated-clip'),undefined,'no title or position guessing');
assert.equal(choose(work,{...current,next:'unloaded'}),undefined,'unresolved current page precludes finale');
assert.equal(choose({...work,status:'ongoing'}),undefined,'the available edge is not a known season boundary');
assert.equal(choose({...work,playlists:[current,{...season2,kind:'extra'}]}),undefined,'ignore special and extra lists');
assert.equal(choose({...work,playlists:[current,{...season2,episodes:[{...s2Start,season:3}]}]}),undefined,'no skipped seasons');
assert.equal(choose({...work,playlists:[current,{...season2,episodes:[{...s2Start,locked:true},s2Later]}]}),undefined,'no skips past a locked premiere');
assert.equal(choose({...work,playlists:[current,{...season2,episodes:[{...s2Start,episodeNumber:undefined}]}]}),undefined,'list index is not season or episode identity');
assert.equal(choose({...work,playlists:[current,season2,{id:'second-alternative',episodes:[ep('same-s2-e1',1,2,1)]}]}),undefined,'ambiguous alternates stay manual');
assert.equal(choose({...work,playlists:[current,season2,{id:'second-alternative',episodes:[],next:'cursor'}]}),undefined,'page could introduce a conflicting candidate');
assert.equal(choose({...work,playlists:[current],related:[{id:'different-work',title:'Fixture S2',type:'series'}]}),undefined,'related titles cannot establish a cross-work season');
const same = {...current,episodes:[...current.episodes,{...s2Start,index:3},{...s2Later,index:4}]};
assert(crossesExplicitSeasons(finale,s2Start)); assert(!crossesExplicitSeasons(current.episodes[0],finale));
assert.deepEqual(choose({...work,playlists:[same]},same,finale.id,same.episodes[2]),{list:same,episode:same.episodes[2]});
assert.equal(choose({...work,playlists:[same]},same,finale.id,same.episodes[3]),undefined,'the verified following episode cannot be substituted');
assert.equal(choose({...work,playlists:[same]},same,finale.id,{...s2Start,season:0}),undefined,'Specials cannot be the next season');
const target = choose();
const saved = {playlistId:season2.id,episodeId:s2Later.id,positionSec:12};
assert.equal(resumeVerifiedSeason(target,saved),s2Later,'preserve a legal unfinished episode in the verified season');
for (const progress of [{...saved,playlistId:'another'}, {...saved,episodeId:'wrong'}, {...saved,completed:true},
  {...saved,positionSec:0}, {...saved,positionSec:26}]) assert.equal(resumeVerifiedSeason(target,progress),s2Start);
const first = {id:'related-a',title:'Related A'};
const second = {id:'related-b',title:'Related B'};
assert.deepEqual(relatedVideos({...work,related:[work,first,{...first,title:'duplicate'},{id:'text',title:'Article',badge:'图文爆料'},
  {id:'live',title:'Live',type:'live'},{id:'coming',title:'Coming',status:'upcoming'},second]}),[first,second]);
console.log('Detail recommendations and verified season continuation: dedupe, final episode, exact identity, look-ahead, unavailable and resume cases passed.');

const {crossWorkSeasonOf,matchingNextSeasonWorks,firstVerifiedWorkEpisode} =
  await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const firstWork = {...work,id:"one",title:"春天故事",year:2025,playlists:[current],episodeCount:2};
const expected = crossWorkSeasonOf(firstWork,current,finale.id);
assert.equal(expected.query,"春天故事第二季");
const relatedS2 = {id:"two",title:"春天故事第二季",year:2026,type:"series"};
assert.deepEqual(matchingNextSeasonWorks([
  {...relatedS2,id:"one"}, {id:"skip",title:"春天故事第三季"},{id:"similar",title:"另一个春天故事第二季"},
  {id:"special",title:"春天故事第二季：特别篇"}, {...relatedS2,type:"movie"}, relatedS2,relatedS2,
],expected),[relatedS2]);
assert.equal(matchingNextSeasonWorks([relatedS2,{id:"dup",title:"春天故事（第２季）"}],expected).length,2);
assert.equal(matchingNextSeasonWorks([{id:"reverse",title:"春天故事第一季"}],expected).length,0);
assert.equal(crossWorkSeasonOf(firstWork,current,"s1-e1"),undefined);
assert.equal(crossWorkSeasonOf({...firstWork,totalEpisodes:3},current,finale.id),undefined);
assert.equal(crossWorkSeasonOf(firstWork,{...current,next:"more"},finale.id),undefined);
assert.equal(crossWorkSeasonOf({...firstWork,status:"ongoing"},current,finale.id),undefined);
assert.equal(crossWorkSeasonOf({...firstWork,title:"春天故事特别篇"},current,finale.id).base,"春天故事特别篇");
const canonical = {...relatedS2,playlists:[{id:"target",episodes:[{id:"ep-start",index:1},{id:"ep-next",index:2}]}]};
assert.equal(firstVerifiedWorkEpisode(canonical,expected).episode.id,"ep-start");
assert.equal(firstVerifiedWorkEpisode({...canonical,status:"upcoming"},expected),undefined);
assert.equal(firstVerifiedWorkEpisode({...canonical,title:"另一个春天故事第二季"},expected),undefined);
assert.equal(firstVerifiedWorkEpisode({...canonical,playlists:[{id:"main",episodes:[{id:"start",index:1,season:3}]}]},expected),undefined);
assert.equal(firstVerifiedWorkEpisode({...canonical,playlists:[{id:"main",episodes:[{id:"start",index:1,locked:true}]}]},expected),undefined);
const fromTwo = {id:"two",title:"  Spring Story  (Season 2) ",type:"series",playlists:[season2]};
const three = crossWorkSeasonOf(fromTwo,season2,s2Later.id);
assert.equal(three.number,3);
assert.deepEqual(matchingNextSeasonWorks([{id:"three",title:"SPRING STORY S3"},{id:"wrong",title:"Spring-Story Season 3"}],three),[{id:"three",title:"SPRING STORY S3"}]);
console.log('Cross-work season: unnumbered first, Chinese and English adjacent suffixes, alternate IDs, ambiguity, finale and authoritative detail passed.');

const handoffBundle = await build({entryPoints:['src/plugins/seasonHandoff.ts'],bundle:true,write:false,format:'esm',
  plugins:[{name:'fake-release',setup(build){
    build.onResolve({filter:/^\.\/client$/},()=>({path:'client',namespace:'fake'}));
    build.onLoad({filter:/.*/,namespace:'fake'},()=>({contents:'export const releaseMedia=id=>globalThis.seasonReleased.push(id);'}));
  }}]});
const {offerSeasonHandoff,hasSeasonHandoff,takeSeasonHandoff}=await import('data:text/javascript;base64,'+Buffer.from(handoffBundle.outputFiles[0].text).toString('base64'));
const timers=new Map();let timerId=0;
globalThis.seasonReleased=[];
globalThis.window={setTimeout(fn){timers.set(++timerId,fn);return timerId}};
const clear=globalThis.clearTimeout;globalThis.clearTimeout=id=>timers.delete(id);
const transfer={pluginId:'provider',mediaId:'two',episodeId:'starter',playlistId:'main',media:{sessionId:'season-next',playback:{}},selection:{}};
const route=offerSeasonHandoff(transfer);
assert(hasSeasonHandoff(route));
assert.equal(takeSeasonHandoff(route,'other','two','starter','main'),undefined);
assert.equal(takeSeasonHandoff(route,'provider','one','starter','main'),undefined);
assert.equal(takeSeasonHandoff(route,'provider','two','different','main'),undefined);
assert.equal(takeSeasonHandoff(route,'provider','two','starter','another'),undefined);
assert.equal(takeSeasonHandoff(route,'provider','two','starter','main').media,transfer.media);
assert(!hasSeasonHandoff(route));
assert.equal(takeSeasonHandoff(route,'provider','two','starter','main'),undefined);
assert.equal(timers.size,0);
const stale=offerSeasonHandoff({...transfer,media:{sessionId:'superseded',playback:{}}});
const expiry=offerSeasonHandoff({...transfer,media:{sessionId:'not-mounted',playback:{}}});
assert(!hasSeasonHandoff(stale));assert(hasSeasonHandoff(expiry));
timers.get(timerId)();
assert(!hasSeasonHandoff(expiry));
const expiredAlready=offerSeasonHandoff({...transfer,media:{sessionId:'expired',playback:{expiresAt:Date.now()}}});
assert.equal(takeSeasonHandoff(expiredAlready,'provider','two','starter','main'),undefined);
assert.deepEqual(globalThis.seasonReleased,['superseded','not-mounted','expired']);
globalThis.clearTimeout=clear;
delete globalThis.window;
delete globalThis.seasonReleased;
console.log('Season route transfer: identity-bound, one-shot and abandoned or expired sessions released.');
