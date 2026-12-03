import {useEffect,useRef,type MouseEvent,type PointerEvent} from "react";

export function usePosterHold(action:(element:HTMLButtonElement)=>void,enabled=true){
  const latest=useRef(action);latest.current=action;
  const hold=useRef<{x:number;y:number;id:number;timer:number;fired:boolean}|null>(null),ignoreUntil=useRef(0);
  const end=()=>{const h=hold.current;if(h){clearTimeout(h.timer);if(h.fired)ignoreUntil.current=performance.now()+500;hold.current=null;}};
  useEffect(()=>end,[]);
  return {
    onPointerDown:(e:PointerEvent<HTMLButtonElement>)=>{
      if(!enabled||!e.isPrimary||e.button!==0||!(e.target instanceof Element)||!e.target.closest(".hpp-cached-poster"))return;
      end();ignoreUntil.current=0;
      const element=e.currentTarget;
      const timer=window.setTimeout(()=>{if(hold.current){hold.current.fired=true;latest.current(element);}},460);
      hold.current={x:e.clientX,y:e.clientY,id:e.pointerId,timer,fired:false};
    },
    onPointerMove:(e:PointerEvent<HTMLButtonElement>)=>{const h=hold.current;if(h?.id===e.pointerId&&!h.fired&&Math.hypot(e.clientX-h.x,e.clientY-h.y)>11)end();},
    onPointerUp:end,onPointerCancel:end,onPointerLeave:end,
    onContextMenu:(e:MouseEvent<HTMLButtonElement>)=>{if(enabled){e.preventDefault();if(e.button===2)latest.current(e.currentTarget);}},
    onClickCapture:(e:MouseEvent<HTMLButtonElement>)=>{if(hold.current?.fired||performance.now()<ignoreUntil.current){e.preventDefault();e.stopPropagation();}},
  };
}
