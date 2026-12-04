import assert from 'node:assert/strict';
import {build} from 'esbuild';
const source=await build({entryPoints:['src/privacyMode.ts'],bundle:true,write:false,format:'esm'});
const {privacyEnabled,visibleContentPreferences,homeTripleTap,syncNativePrivacy,syncNativePictureInPicture,videoInPictureInPicture,toggleVideoPictureInPicture,preservesPrivacyMode}=await import('data:text/javascript;base64,'+Buffer.from(source.outputFiles[0].text).toString('base64'));
const prefs={mature:true,homeAdultOnly:true,privacyTriplet:true,homeMode:'multiple'};
assert(privacyEnabled(prefs));
assert.deepEqual(visibleContentPreferences(prefs,false),{...prefs,mature:false,homeAdultOnly:false});
assert.equal(visibleContentPreferences(prefs,true),prefs);
assert.equal(visibleContentPreferences({...prefs,homeAdultOnly:false},false).mature,true);
assert.equal(prefs.mature,true,'green mode must not erase persisted preferences');
const tap=homeTripleTap();
assert(!tap.tap(0));assert(!tap.tap(250));assert(tap.tap(550));
assert(!tap.tap(650));assert(!tap.tap(950));assert(!tap.tap(1400));assert(!tap.tap(1550));
tap.reset();assert(!tap.tap(1610));assert(!tap.tap(1640));assert(tap.tap(1700));
const messages=[];
globalThis.window={webkit:{messageHandlers:{hghubNativeGlass:{postMessage:message=>messages.push(message)}}}};
syncNativePrivacy(true);syncNativePrivacy(false);
assert.deepEqual(messages,[{privacyShield:true},{privacyShield:false}]);
console.log('Green mode defaults off for adult content; rapid triple tap, flag restore, and native arming passed.');

const other={};
let displayed="inline",changes=0;
const webkitVideo={
  get webkitPresentationMode(){return displayed;},
  webkitSupportsPresentationMode:(mode)=>mode==="picture-in-picture",
  webkitSetPresentationMode:(mode)=>{changes++;displayed=mode;},
};
globalThis.document={pictureInPictureEnabled:false,pictureInPictureElement:null};
assert(!videoInPictureInPicture(webkitVideo));
assert(!preservesPrivacyMode({phase:"background"},()=>videoInPictureInPicture(webkitVideo)),
  "request/failure without active system PiP must not retain private mode");
assert(await toggleVideoPictureInPicture(webkitVideo));assert.equal(changes,1);
assert(videoInPictureInPicture(webkitVideo));
assert(!videoInPictureInPicture(other),"only the PiP owner may play while hidden");
assert(preservesPrivacyMode({phase:"background"},()=>videoInPictureInPicture(webkitVideo)));
assert(await toggleVideoPictureInPicture(webkitVideo));assert.equal(changes,2);
assert(!videoInPictureInPicture(webkitVideo));
assert(!preservesPrivacyMode({phase:"close"},()=>true),"manual background close resets current mode");
assert(preservesPrivacyMode({phase:"foreground",preserve:true},()=>false),
  "the native return may auto-collapse PiP before the foreground acknowledgement");
assert(!preservesPrivacyMode({phase:"foreground",preserve:false},()=>true),
  "an earlier manual close cannot be undone by a stale active PiP event");
assert(!preservesPrivacyMode(undefined,()=>true),"unload/cold-launch never carries the exception");
let requests=0,exits=0;
const standard={requestPictureInPicture:async()=>{requests++;}};
globalThis.document={
  pictureInPictureEnabled:true,pictureInPictureElement:null,
  exitPictureInPicture:async()=>{exits++;globalThis.document.pictureInPictureElement=null;},
};
assert(await toggleVideoPictureInPicture(standard));assert.equal(requests,1);
assert(!videoInPictureInPicture(standard),"completion of a request alone is not evidence of actual PiP");
globalThis.document.pictureInPictureElement=standard;
assert(videoInPictureInPicture(standard));assert(await toggleVideoPictureInPicture(standard));assert.equal(exits,1);
syncNativePictureInPicture(true);syncNativePictureInPicture(false);
assert.deepEqual(messages.slice(-2),[{privacyPictureInPicture:true},{privacyPictureInPicture:false}]);
console.log('PiP owner detection, WebKit and standard controls, close vs restore, and cold reset passed.');
