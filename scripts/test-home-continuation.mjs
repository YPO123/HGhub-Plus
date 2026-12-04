import assert from 'node:assert/strict';
import { build } from 'esbuild';

const source = await build({ entryPoints:['src/plugins/homeWatchState.ts'], bundle:true, write:false, format:'esm' });
const watch = await import('data:text/javascript;base64,' + Buffer.from(source.outputFiles[0].text).toString('base64'));
const storage = new Map();
globalThis.localStorage = { getItem: key=>storage.get(key) ?? null, setItem: (key,value)=>storage.set(key,value), removeItem: key=>storage.delete(key) };
const item = {id:'show',title:'三集测试',episodeCount:3};
const visit = {pluginId:'sample',item,episodeId:'ep-1',playlistId:'main',positionSec:12.6};
assert.equal(watch.hasHomeResumeRecord(),false);
watch.rememberHomeResume(visit);
assert.deepEqual(watch.readHomeResume(),visit,'cold launch gets the exact title, list, episode and playhead');
watch.clearHomeResume('sample','show','ep-2');
assert.deepEqual(watch.readHomeResume(),visit,'a stale completion cannot erase another episode');
watch.finishHomeEpisode('sample','show','ep-1');
watch.clearHomeResume('sample','show','ep-1');
assert.equal(watch.readHomeResume(),null);
assert.equal(watch.hasHomeResumeRecord(),true,'completed playback must not resurrect an old library position');
assert.equal(watch.homeExclusions()('sample',{...item,entryEpisodeId:'ep-1'}),true);
assert.equal(watch.homeExclusions()('sample',{...item,entryEpisodeId:'ep-2'}),false);
watch.finishHomeTitle('sample',item,3);
assert.equal(watch.homeExclusions()('sample',item),true);
assert.equal(watch.homeExclusions()('elsewhere',item),false,'providers have independent IDs');
assert.equal(watch.homeExclusions()('sample',{...item,episodeCount:4}),false,'an explicit new episode makes the title available again');
watch.clearHomeHistory([{pluginId:'sample',mediaId:item.id}]);
assert.equal(watch.homeExclusions()('sample',item),false);

const article = {id:'post', title:'某篇文章', badge:'图文爆料'};
const similarlyNamedVideo = {id:'video', title:'图文爆料', type:'movie'};
assert.equal(watch.homeExclusions()('sample',article), true,'mixed feeds cannot recommend marked articles');
assert.equal(watch.homeExclusions()('sample',similarlyNamedVideo), false,'a movie with the same name is not filtered');
assert.deepEqual(watch.homeSectionItems([
  {id:'editorial',title:'图文 · 爆料',items:[{id:'unmarked',title:'一篇图文'}]},
  {id:'film',title:'影视',items:[article,similarlyNamedVideo]},
]),[similarlyNamedVideo],'article sections and marked inline cards are skipped');
assert.deepEqual(watch.homeVideoCategories([
  {id:'articles',label:'自定义分类',children:[{id:'posts',label:'精选'}]},
  {id:'root',label:'发现',children:[{id:'a',label:'圖文爆料'},{id:'v',label:'短剧'}]},
]),['v'],'catalog fallback chooses video categories only');

const chart=watch.homeChartItems([
  {id:'rank:hot',title:'今日推荐',items:[article,similarlyNamedVideo,{id:'second',title:'另一部'}]},
  {id:'rank:hot-other',title:'热播榜',items:[similarlyNamedVideo]},
  {id:'regular',title:'随便看',items:[{id:'not-ranked',title:'未上榜'}]},
]);
assert.deepEqual(chart.map(({item,rank})=>[item.id,rank]),[['video',1],['second',3]],'preserve best rank for each eligible card, never include article cards or unranked sections');

const ranked = watch.pinHomeNeighbor(['next','later'],['fetched'],()=>true);
assert.deepEqual(ranked,{fixed:['next'],pool:['later','fetched']},'fetching or ranking cannot replace the advertised card');
assert.equal(watch.resolveHomeSwipe(['current','new','next'],'next',x=>x,()=>true),2,'commit follows the work ID, not its stale index');
assert.equal(watch.resolveHomeSwipe(['current','new','next'],'next',x=>x,x=>x!=='next'),-1,'a known-bad swipe target must not substitute a different work');

const ep = index=>({id:'ep-'+index,index});
const detail = {...item,playlists:[{id:'main',episodes:[ep(1)],next:'p2'},{id:'other',episodes:[ep(1),ep(3)]}]};
const requested = [];
const fetchPage = async (id,cursor) => {
  requested.push([id,cursor]);
  return cursor==='p2' ? {items:[ep(1)],next:'p3'} : {items:[ep(2),ep(2),ep(3)],next:null};
};
const found = await watch.findHomeContinuation(detail,'ep-1','main',fetchPage,()=>true);
assert.deepEqual(requested,[['main','p2'],['main','p3']]);
assert.equal(found.next.id,'ep-2','first matching successor in the actual playlist');
assert.equal(found.list.episodes.length,3,'duplicate pages do not introduce repeats');
const last = await watch.findHomeContinuation({...detail,playlists:[found.list]},'ep-3','main',fetchPage,()=>true);
assert.equal(last.next,undefined,'last episode does not loop');
assert.equal(await watch.findHomeContinuation(detail,'trailer','main',fetchPage,()=>true),undefined,'unmatched clips do not jump arbitrarily');
assert.equal(await watch.findHomeContinuation(detail,'ep-1','main',async()=>({items:[ep(1)],next:'p2'}),()=>true),undefined,'repeated cursor stops without claiming completion');
let active = true;
assert.equal(await watch.findHomeContinuation(detail,'ep-1','main',async()=>{active=false;return {items:[ep(2)]};},()=>active),undefined,'switching away cancels late autoplay');
console.log('Home playback: persisted resume, watched exclusions, history cleanup, exact paginated next, final episode, unmatched clip and canceled navigation passed.');

const gestureModule = await build({entryPoints:['src/components/playbackTaps.ts'],bundle:true,write:false,format:'esm'});
const {playbackTaps,landscapeTapZone,landscapeSkip}=await import('data:text/javascript;base64,'+Buffer.from(gestureModule.outputFiles[0].text).toString('base64'));
let clock=2000, id=0;
const tasks=new Map(), actions=[];
const taps=playbackTaps((fn,ms)=>{tasks.set(++id,{fn,at:clock+ms});return id;},id=>tasks.delete(id),()=>clock);
const advance=ms=>{clock+=ms;for(const [id,{fn,at}] of tasks)if(at<=clock){tasks.delete(id);fn();}};
const tap=()=>taps.tap(()=>actions.push('pause/resume'),()=>actions.push('immersive'));
tap();advance(100);tap();advance(500);
assert.deepEqual(actions,['immersive'],'double tap does not pause');
tap();advance(300);
assert.deepEqual(actions,['immersive','pause/resume'],'one tap toggles playback');
tap();taps.clear();advance(400);
assert.equal(actions.length,2,'swipes, overlays and session changes can cancel a pending tap');
const landscapeTap=zone=>taps.tap(()=>actions.push("chrome"),()=>actions.push(zone),zone);
landscapeTap("left");advance(90);landscapeTap("right");advance(400);
assert.deepEqual(actions.slice(2),["chrome"],"opposite sides only reveal controls and do not seek");
const mixedStart=actions.length;
landscapeTap("center");advance(90);landscapeTap("right");advance(400);
assert.deepEqual(actions.slice(mixedStart),["chrome"],"center then right must not pause or seek");
landscapeTap("left");advance(100);landscapeTap("left");advance(400);
assert.equal(actions.at(-1),"left");
landscapeTap("center");advance(100);landscapeTap("center");advance(400);
assert.equal(actions.at(-1),"center","middle double tap stands alone");
assert.deepEqual([20,34.99,35,85,85.01,110].map(x=>landscapeTapZone(x,10,100)),["left","left","center","center","right","right"]);
assert.deepEqual(landscapeSkip(50,100,"left"),{target:40,delta:-10});
assert.deepEqual(landscapeSkip(50,100,"right"),{target:60,delta:10});
assert.deepEqual(landscapeSkip(3,100,"left"),{target:0,delta:-3});
assert.equal(landscapeSkip(96,100,"right").target,99.85);
assert.equal(landscapeSkip(0,Infinity,"left"),undefined);
console.log("Playback taps: portrait unchanged, landscape zones isolated and jumps bounded.");

const metaModule=await build({entryPoints:['src/plugins/episodeMetadata.ts'],bundle:true,write:false,format:'esm',plugins:[{name:'mock-metadata',setup(build){build.onResolve({filter:/metadataCache$/},()=>({path:'fixture',namespace:'fixture'}));build.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const readMetadata=(...args)=>globalThis.metadataFixture(...args);'}));}}]});
const metadata=await import('data:text/javascript;base64,'+Buffer.from(metaModule.outputFiles[0].text).toString('base64'));
const metadataPlugin={methods:['media.getDetail','media.listEpisodes']};
globalThis.metadataFixture=async (_plugin,method,args)=>method==='media.getDetail'?detail:fetchPage(args.playlistId,args.cursor);
assert.equal((await metadata.readEpisodeMetadata(metadataPlugin,'show','ep-2','main',()=>true)).match.index,2);
assert.equal((await metadata.readEpisodeMetadata(metadataPlugin,'show','trailer','main',()=>true)).match,undefined,'source IDs are not guessed from titles or clips');
assert.equal(metadata.episodeInDetail({...detail,playlists:[detail.playlists[0],{id:'different',episodes:[{id:'ep-1',index:5}]}]},'ep-1'),undefined,'unknown legacy playlist cannot guess conflicting episode number');
console.log('History metadata: exact IDs, page lookup and conflicting/unmatched identities passed.');
const dismissModule=await build({entryPoints:['src/components/detailDismissGesture.ts'],bundle:true,write:false,format:'esm'});
const {detailDismissGesture}=await import('data:text/javascript;base64,'+Buffer.from(dismissModule.outputFiles[0].text).toString('base64'));
assert.equal(detailDismissGesture(7,100,300,true,true,true),'down');
assert.equal(detailDismissGesture(7,100,300,false,true,true),null,'down scroll only closes when starting at top');
assert.equal(detailDismissGesture(100,12,300,false,true,true),'right');
assert.equal(detailDismissGesture(-100,12,300,false,true,true),null,'left does not go back');
assert.equal(detailDismissGesture(100,12,300,false,false,true),null,'right must be enabled for the sheet');
assert.equal(detailDismissGesture(60,54,180,true,true,true),null,'diagonal scroll cannot dismiss accidentally');
assert.equal(detailDismissGesture(1,38,130,true,true,true),'down');
console.log('Detail dismissal: direction, scrolling and short flick thresholds passed.');
assert.equal(watch.playbackEndAction(false,{locked:false}),'stop');
assert.equal(watch.playbackEndAction(false),'stop');
assert.equal(watch.playbackEndAction(true,{locked:false}),'episode');
assert.equal(watch.playbackEndAction(true,{locked:true}),'recommendation');
assert.equal(watch.playbackEndAction(true),'recommendation');
console.log('End navigation: continue available episodes, otherwise recommend; respects Auto Next.');

const feed = ['finished elsewhere','outgoing series','unseen A','unseen B'];
const blockedTitle = title => title==='finished elsewhere' || title==='outgoing series';
const recommended = watch.nextHomeRecommendation;
assert.equal(recommended(feed,0,blockedTitle),2,'route handoff skips the outgoing series');
assert.equal(recommended(feed,2,blockedTitle),3,'finishing another series keeps the queue moving');
assert.equal(recommended(feed,3,blockedTitle),-1,'empty tail must fetch, not wrap to a watched work');
assert.equal(recommended([...feed,'fresh page'],3,blockedTitle),4,'pending handoff can continue when a later page arrives');
assert.equal(recommended(['first new recommendation'],0,blockedTitle,true),0,'cold home handoff plays the first new result without skipping it');
console.log('Continuous recommendations: route handoff, watched skips, queue replenishment and cold start passed.');

const edgeModule=await build({entryPoints:['src/components/videoEdgeFill.ts'],bundle:true,write:false,format:'esm'});
const {containedVideoRect}=await import('data:text/javascript;base64,'+Buffer.from(edgeModule.outputFiles[0].text).toString('base64'));
assert.deepEqual(containedVideoRect(400,800,400,400),{x:0,y:200,w:400,h:400});
assert.deepEqual(containedVideoRect(800,400,100,100,350),{x:0,y:50,w:350,h:350});

const layoutBundle = await build({entryPoints:['src/mobileVideoLayout.ts'],bundle:true,write:false,format:'esm'});
const {mobileVideoLayout,mobileVideoFraming} = await import('data:text/javascript;base64,'+Buffer.from(layoutBundle.outputFiles[0].text).toString('base64'));
const duo = {duoOuter:true,blur:true};
assert.equal(mobileVideoLayout(480,800,500,1000,duo).scale,1.2);
assert.equal(mobileVideoLayout(480,800,500,1000,duo).blur,false);
const narrow = mobileVideoLayout(560,800,500,1000,duo);
assert.equal(narrow.blur,true); assert.equal(narrow.splitWidth,400);
assert.equal(mobileVideoLayout(560,800,500,1000,{...duo,blur:false}).blur,false);
assert.equal(mobileVideoLayout(480,800,500,1000,{...duo,manual:true}).scale,1);
for (const options of [{...duo,immersive:true},{...duo,duoOuter:false}]){
  const result=mobileVideoLayout(560,800,500,1000,options);
  assert.deepEqual(result,{scale:1,blur:false,splitWidth:undefined});
}
assert.equal(mobileVideoLayout(560,800,1920,1080,duo).blur,false);
const force = {...duo,forceFill:true};
assert(Math.abs(mobileVideoLayout(1398,2034,1080,1920,force).scale - 1.222)<.001);
assert.equal(mobileVideoLayout(1398,2034,1080,1920,force).blur,false);
assert.equal(mobileVideoLayout(1398,2034,1080,1920,{...force,manual:true}).scale,1);
assert.equal(mobileVideoLayout(1398,2034,1080,1920,{...force,immersive:true}).blur,false);
assert.equal(mobileVideoLayout(1398,2034,1080,1920,{...force,duoOuter:false}).scale,1);
assert.equal(mobileVideoLayout(2034,1398,1080,1920,{...force,immersive:true}).scale,1);
assert.equal(mobileVideoLayout(1398,2034,1920,1080,force).scale,1);
const coverLayout=mobileVideoLayout(1398,2034,1080,1920,force);
const fill=mobileVideoFraming(coverLayout);
assert.equal(fill.cover,true);
assert.equal(fill.renderScale,1,"cover uses the full element without a transform around the old left anchor");
assert.equal(fill.splitWidth,undefined);
assert.equal(fill.scale,coverLayout.scale,"pinch starts at the true visual zoom");
const soft=mobileVideoFraming(mobileVideoLayout(1398,2034,1080,1920,duo));
assert.equal(soft.cover,false);
assert(soft.splitWidth<1398,"letterboxed video still has a separate blur area to the right");
const restored=mobileVideoFraming(mobileVideoLayout(1398,2034,1080,1920,{...force,manual:true}),1);
assert.equal(restored.cover,false,"pinching back keeps the original aspect ratio");
assert.equal(restored.renderScale,1);
console.log('Duo outer viewport: exact 1.2× limit, manual restore, blur switch and black borders on all other displays passed.');
const swipeBundle=await build({entryPoints:['src/components/verticalSwipePolicy.ts'],bundle:true,write:false,format:'esm'});
const {shouldCommitVerticalSwipe,verticalSwipeOffset,waitingSwipeNotice}=await import('data:text/javascript;base64,'+Buffer.from(swipeBundle.outputFiles[0].text).toString('base64'));
assert.equal(verticalSwipeOffset(-900,800,false,true),-400);
assert.equal(verticalSwipeOffset(-100,800,false,true),-78);
assert.equal(shouldCommitVerticalSwipe(-500,120,800,false,true),false,'no candidate still bounces back');
assert.equal(shouldCommitVerticalSwipe(-500,120,800,true,false),true,'a candidate available when the finger lifts can advance immediately');
assert.equal(waitingSwipeNotice(-18),false);
assert.equal(waitingSwipeNotice(-50),true);
console.log('Pending recommendations: half-screen limit, hint threshold, bounce and next gesture passed.');

const prefsModule=await build({entryPoints:['src/plugins/HostContext.tsx'],bundle:true,write:false,format:'esm',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'}});
const {readPreferences}=await import('data:text/javascript;base64,'+Buffer.from(prefsModule.outputFiles[0].text).toString('base64'));
for(const [stored,expected] of [
  [null,true], ['{}',true], ['{"autoNext":false}',true],
  ['invalid',true], ['{"duoOuterForceFill":false}',false],
  ['{"duoOuterForceFill":true}',true],
]) {
  if(stored===null)localStorage.removeItem('hpp.preferences');
  else localStorage.setItem('hpp.preferences',stored);
  assert.equal(readPreferences().duoOuterForceFill,expected,stored??'fresh install');
}
console.log('Duo: forced fill defaults on; saved false survives reopening.');

const a2={...visit,episodeId:'ep-2',positionSec:98.6,ended:true};
const otherProvider={...a2,pluginId:'other'};
const visits=watch.appendPlaybackVisit(watch.appendPlaybackVisit([visit],{...visit,positionSec:42}),a2);
assert.deepEqual(visits,[{...visit,positionSec:42},a2],'update adjacent duplicate only, two episodes stay distinct');
assert.equal(watch.samePlaybackVisit(a2,otherProvider),false,'providers cannot share a history identity');
const rec={...visit,item:{id:'recommended',title:'Recommendation'},episodeId:'ep-9'};
const rec2={...rec,item:{id:'recommended-2',title:'Recommendation 2'}};
const stitched=watch.splicePlaybackTrail([visit,rec,rec2],0,1,visits,watch.samePlaybackVisit);
assert.deepEqual(stitched,{queue:[...visits,rec,rec2],index:2},'forward candidates keep their identity, anchor replaced by exact route history');
assert.deepEqual(watch.splicePlaybackTrail([rec,rec2],0,0,visits,watch.samePlaybackVisit),{queue:[...visits,rec,rec2],index:2});
assert.deepEqual(watch.splicePlaybackTrail([otherProvider,rec],0,1,visits,watch.samePlaybackVisit).queue,[otherProvider,...visits,rec]);
assert.equal(watch.homeVisitPosition(99.9,100,true),99.8,'naturally ended visit uses a resumable final frame');
assert.equal(watch.homeVisitPosition(64.5,100,false),64.5,'unfinished visit keeps exact position');
watch.rememberHomeResume({...a2,cachedId:'only-in-this-session'});
assert.equal(watch.readHomeResume().cachedId,undefined);
console.log("Playback trail: exact provider/episode identity, multiple ordered visits and stable forward recommendations; local archive ID stays out of storage.");

const localTrail=watch.movePlaybackTrail([visit,a2],[],rec,-1,()=>true);
assert.equal(localTrail.visit,a2);
const localTrailBackAgain=watch.movePlaybackTrail(localTrail.back,localTrail.forward,a2,-1,()=>true);
assert.equal(localTrailBackAgain.visit,visit);
assert.deepEqual(localTrailBackAgain.forward,[a2,rec]);
const localTrailForward=watch.movePlaybackTrail(localTrailBackAgain.back,localTrailBackAgain.forward,visit,1,()=>true);
assert.equal(localTrailForward.visit,a2);
assert.deepEqual(localTrailForward.back,[visit]);
assert.deepEqual(localTrailForward.forward,[rec]);
assert.equal(watch.movePlaybackTrail([otherProvider,a2],[],rec,-1,v=>v.pluginId==="other").visit,otherProvider);
console.log("Inline forward/back cursor restores exact visits and skips an unavailable provider.");
