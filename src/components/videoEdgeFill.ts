export function containedVideoRect(width:number,height:number,sourceWidth:number,sourceHeight:number,splitWidth?:number) {
  const boxWidth=splitWidth ?? width;
  const scale=Math.min(boxWidth/sourceWidth,height/sourceHeight);
  const w=sourceWidth*scale,h=sourceHeight*scale;
  return {x:splitWidth===undefined?(width-w)/2:0,y:splitWidth===undefined?(height-h)/2:height-h,w,h};
}
