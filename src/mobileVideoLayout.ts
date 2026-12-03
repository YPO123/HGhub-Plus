/** Automatic zoom and soft edges are exclusive to portrait clips on the Duo cover display. */
export function mobileVideoLayout(width:number,height:number,videoWidth:number,videoHeight:number,options:{duoOuter:boolean;blur:boolean;forceFill?:boolean;manual?:boolean;immersive?:boolean}) {
  const force=options.forceFill&&width<height;
  if(!options.duoOuter || (options.immersive&&!force) || [width,height,videoWidth,videoHeight].some(n=>!Number.isFinite(n)||n<=0) || videoWidth>=videoHeight)
    return {scale:1,blur:false,splitWidth:undefined};
  const aspect=videoWidth/videoHeight, target=width/height;
  const coverScale=Math.max(aspect/target,target/aspect);
  if(coverScale<=1.2+1e-8) return {scale:options.manual?1:coverScale,blur:false,splitWidth:undefined};
  if(force&&!options.manual)return {scale:coverScale,blur:false,splitWidth:undefined};
  // A narrow portrait clip stays left-aligned when there is unused space on its right.
  return {scale:1,blur:options.blur&&!options.manual,splitWidth:aspect<target ? height*aspect : undefined};
}


// Keep the logical zoom used by pinch gestures, but let the browser cover the
// viewport directly. Scaling a left-aligned contained video leaves a right strip.
export function mobileVideoFraming(layout:ReturnType<typeof mobileVideoLayout>, manualScale?:number) {
  const scale=manualScale??layout.scale;
  const cover=manualScale===undefined&&scale>1;
  return {
    scale, cover, renderScale:cover?1:scale,
    splitWidth:!cover&&scale<=1.05?layout.splitWidth:undefined,
  };
}
