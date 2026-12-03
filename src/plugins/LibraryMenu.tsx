import {useEffect,useLayoutEffect,useRef,useState,type ReactNode} from "react";
import {IClose} from "../icons";
import {registerBackHandler} from "../back";
import "./library-menu.css";

export default function LibraryMenu({label,title="作品操作",children}:{
  label:string;title?:string;children:(close:()=>void)=>ReactNode;
}) {
  const root=useRef<HTMLDivElement>(null), panel=useRef<HTMLDivElement>(null), trigger=useRef<HTMLButtonElement|null>(null);
  const [open,setOpen]=useState(false), opened=useRef(false);
  const close=(restoreFocus=true)=>{opened.current=false;setOpen(false);if(restoreFocus)trigger.current?.focus({preventScroll:true});};
  const show=()=>{opened.current=true;setOpen(true);};
  useEffect(()=>{
    const button=root.current?.parentElement?.querySelector<HTMLButtonElement>(":scope > .hpp-library-cover,:scope > .hpp-cloud-cover");
    if(!button)return;
    trigger.current=button;
    button.setAttribute("aria-keyshortcuts","Shift+F10");
    button.setAttribute("aria-haspopup","dialog");
    const poster=button.querySelector<HTMLElement>(".hpp-poster,.hpp-cached-poster") ?? button;
    let press:{id:number;x:number;y:number;timer:number;fired:boolean}|undefined,suppressUntil=0;
    const cancel=()=>{if(press){window.clearTimeout(press.timer);if(press.fired)suppressUntil=performance.now()+500;press=undefined;}};
    const down=(event:PointerEvent)=>{
      if(event.button!==0||!event.isPrimary||!(event.target instanceof Node)||!poster.contains(event.target))return;
      cancel();suppressUntil=0;
      const timer=window.setTimeout(()=>{if(press){press.fired=true;show();}},460);
      press={id:event.pointerId,x:event.clientX,y:event.clientY,timer,fired:false};
    };
    const move=(event:PointerEvent)=>{if(press&&press.id===event.pointerId&&!press.fired&&Math.hypot(event.clientX-press.x,event.clientY-press.y)>11)cancel();};
    const release=(event:PointerEvent)=>{if(press?.id===event.pointerId)cancel();};
    const click=(event:MouseEvent)=>{
      if((press?.fired||performance.now()<suppressUntil)||opened.current){event.preventDefault();event.stopImmediatePropagation();if(!press?.fired&&performance.now()>=suppressUntil)close();}
    };
    const context=(event:MouseEvent)=>{if(event.target instanceof Node&&poster.contains(event.target)){event.preventDefault();if(event.button===2)show();}};
    const keys=(event:KeyboardEvent)=>{if(event.key==="ContextMenu"||(event.shiftKey&&event.key==="F10")){event.preventDefault();show();}};
    button.addEventListener("pointerdown",down);window.addEventListener("pointermove",move,{passive:true});
    window.addEventListener("pointerup",release);window.addEventListener("pointercancel",release);
    button.addEventListener("click",click,true);button.addEventListener("contextmenu",context);button.addEventListener("keydown",keys);
    return()=>{
      cancel();button.removeAttribute("aria-keyshortcuts");button.removeAttribute("aria-haspopup");
      button.removeEventListener("pointerdown",down);window.removeEventListener("pointermove",move);
      window.removeEventListener("pointerup",release);window.removeEventListener("pointercancel",release);
      button.removeEventListener("click",click,true);button.removeEventListener("contextmenu",context);button.removeEventListener("keydown",keys);
    };
  },[]);
  useLayoutEffect(()=>{
    if(!open)return;
    const frame=root.current, item=frame?.parentElement, poster=trigger.current?.querySelector<HTMLElement>(".hpp-poster,.hpp-cached-poster");
    if(!frame||!item||!poster)return;
    const place=()=>{
      const b=poster.getBoundingClientRect(),a=item.getBoundingClientRect();
      frame.style.top=`${b.top-a.top}px`;frame.style.left=`${b.left-a.left}px`;
      frame.style.width=`${b.width}px`;frame.style.height=`${b.height}px`;
    };
    place();const resize=new ResizeObserver(place);resize.observe(poster);
    return()=>resize.disconnect();
  },[open]);
  useEffect(()=>{
    if(!open)return;
    const outside=(event:PointerEvent)=>{if(event.target instanceof Node&&!root.current?.contains(event.target)&&!trigger.current?.contains(event.target))close(false);};
    const unregister=registerBackHandler(()=>{close();return true;},16);
    document.addEventListener("pointerdown",outside,true);
    panel.current?.querySelector<HTMLButtonElement>("header button")?.focus({preventScroll:true});
    return()=>{unregister();document.removeEventListener("pointerdown",outside,true);};
  },[open]);
  useEffect(()=>{trigger.current?.setAttribute("aria-expanded",String(open));},[open]);
  return <div ref={root} className="hpp-library-action-cover" hidden={!open}>
    {open&&<div className="hpp-library-action-panel" ref={panel} role="dialog" aria-label={label} onKeyDown={e=>{if(e.key==="Escape"){e.preventDefault();e.stopPropagation();close();}}}>
      <header><strong>{title}</strong><button type="button" aria-label="关闭" onClick={()=>close()}><IClose size={15}/></button></header>
      <div className="hpp-library-action-items">{children(close)}</div>
    </div>}
  </div>;
}
