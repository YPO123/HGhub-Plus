export const PRIVACY_LOCK="hghub-privacy-lock";
type Flags={mature:boolean;homeAdultOnly:boolean;privacyTriplet:boolean};

export const privacyEnabled=(p:Flags)=>p.privacyTriplet&&p.mature&&p.homeAdultOnly;
export function visibleContentPreferences<T extends Flags>(p:T,unlocked:boolean):T {
  return privacyEnabled(p)&&!unlocked ? {...p,mature:false,homeAdultOnly:false} : p;
}

export function homeTripleTap(windowMs=700) {
  let first=0,count=0;
  return {
    reset:()=>{count=0;},
    tap:(time:number)=>{
      if(!count||time<first||time-first>windowMs){first=time;count=1;return false;}
      if(++count!==3)return false;
      count=0;return true;
    }
  };
}

type PictureInPictureVideo=HTMLVideoElement & {
  webkitPresentationMode?: "inline" | "fullscreen" | "picture-in-picture";
  webkitSupportsPresentationMode?: (mode:"picture-in-picture")=>boolean;
  webkitSetPresentationMode?: (mode:"inline" | "picture-in-picture")=>void;
};

export function videoInPictureInPicture(video:HTMLVideoElement|null|undefined):boolean {
  return !!video&&(document.pictureInPictureElement===video ||
    (video as PictureInPictureVideo).webkitPresentationMode==="picture-in-picture");
}

export type PrivacyDeparture={phase?:"background"|"foreground"|"close";preserve?:boolean;hold?:boolean;generation?:number};
export function preservesPrivacyMode(decision:PrivacyDeparture|undefined,activePiP:()=>boolean):boolean {
  if(decision?.phase==="background")return activePiP();
  return decision?.phase==="foreground"&&decision.preserve===true;
}

export const pictureInPictureEvents=["enterpictureinpicture","leavepictureinpicture","webkitpresentationmodechanged"] as const;

export async function toggleVideoPictureInPicture(video:HTMLVideoElement|null|undefined):Promise<boolean> {
  if(!video)return false;
  if(document.pictureInPictureElement){await document.exitPictureInPicture();return true;}
  if(document.pictureInPictureEnabled&&video.requestPictureInPicture){await video.requestPictureInPicture();return true;}
  const apple=video as PictureInPictureVideo;
  if(!apple.webkitSupportsPresentationMode?.("picture-in-picture")||!apple.webkitSetPresentationMode)return false;
  apple.webkitSetPresentationMode(videoInPictureInPicture(video)?"inline":"picture-in-picture");
  return true;
}

function nativePrivacyHandler() {
  const browser=window as Window & {webkit?:{messageHandlers?:Record<string,{postMessage:(value:unknown)=>void}>}};
  const handlers=browser.webkit?.messageHandlers;
  return handlers?.hghubPrivacy??handlers?.hghubNativeGlass;
}

export const hasNativePrivacy=()=>!!nativePrivacyHandler();
export const syncNativePrivacy=(enabled:boolean)=>nativePrivacyHandler()?.postMessage({privacyShield:enabled});
export const syncNativePictureInPicture=(active:boolean)=>nativePrivacyHandler()?.postMessage({privacyPictureInPicture:active});
