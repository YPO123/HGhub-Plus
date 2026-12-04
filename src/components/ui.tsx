import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import {detailDismissGesture} from "./detailDismissGesture";
/* ——— 头像 ——— */
export function Avatar({ hue = 250, icon, name, size = 40, ring = false, className = "" }: {
  hue?: number; icon?: React.ReactNode; name?: string; size?: number; ring?: boolean; className?: string;
}) {
  const inner = (
    <div className="w-full h-full rounded-full flex items-center justify-center overflow-hidden font-semibold"
      style={{ background: `hsl(${hue} 22% 30%)`, color: `hsl(${hue} 70% 88%)` }}>
      {icon ?? <span style={{ fontSize: size * 0.42 }} className="leading-none">{(name || "H").replace(/^@/, "")[0].toUpperCase()}</span>}
    </div>
  );
  return (
    <div className={`shrink-0 ${className}`} style={{ width: size, height: size }}>
      {ring ? <div className="w-full h-full rounded-full p-[2px] bg-primary"><div className="w-full h-full rounded-full bg-bg p-[2px]">{inner}</div></div> : inner}
    </div>
  );
}

/* ——— 底部弹层 ——— */
export function Sheet({ open, onClose, children, z = "z-40", dismissByDownSwipe=false }: { open: boolean; onClose: () => void; children: React.ReactNode; z?: string; dismissByDownSwipe?:boolean }) {
  const [render, setRender] = useState(open);
  const sheet=useRef<HTMLDivElement>(null), closing=useRef(false);
  const drag=useRef<{id:number;x:number;y:number;at:number;scroll?:HTMLElement;distance:number}|null>(null);
  const content=useRef(children);
  useLayoutEffect(()=>{if(open)content.current=children;},[open,children]);
  const close=useRef(onClose);close.current=onClose;
  const reset=(smooth=false)=>{
    drag.current=null;
    const panel=sheet.current;if(!panel)return;
    panel.style.transition=smooth?"translate 180ms cubic-bezier(.2,.7,.25,1)":"";
    panel.style.removeProperty("translate");
  };
  useEffect(() => {
    if (open) {
      setRender(true);closing.current=false;reset();
      sheet.current?.style.removeProperty("--hg-sheet-close-from");
    } else {
      reset();
      const t = window.setTimeout(() => setRender(false), 230);
      return () => window.clearTimeout(t);
    }
  }, [open]);
  const start=(id:number,x:number,y:number,target:EventTarget|null)=>{
    if(!dismissByDownSwipe||!open||closing.current||!(target instanceof Element)||target.closest('button,a,input,select,textarea,summary,[role="slider"]'))return;
    const scroll=target.closest<HTMLElement>(".legacy-panel-body")??undefined;
    if((scroll?.scrollTop??0)>1)return;
    drag.current={id,x,y,at:performance.now(),scroll,distance:0};
  };
  const move=(id:number,x:number,y:number,event?:TouchEvent)=>{
    const d=drag.current,panel=sheet.current;if(!d||d.id!==id||!panel||closing.current)return;
    const dx=x-d.x,dy=y-d.y;
    if(!d.distance){
      if(Math.abs(dx)>12&&Math.abs(dx)>Math.abs(dy) || dy<-8 || (d.scroll?.scrollTop??0)>1){reset();return;}
      if(dy<8||dy<=Math.abs(dx)*1.3)return;
    }
    if(event?.cancelable)event.preventDefault();
    d.distance=Math.max(0,dy);
    panel.style.transition="none";
    panel.style.translate=`0 ${d.distance}px`;
  };
  const end=(id:number,x:number,y:number)=>{
    const d=drag.current,panel=sheet.current;if(!d||id!==d.id||!panel)return;
    if(d.distance>0&&detailDismissGesture(x-d.x,y-d.y,performance.now()-d.at,true,false,true)){
      closing.current=true;
      panel.style.setProperty("--hg-sheet-close-from",`${d.distance}px`);
      reset();close.current();
    }else reset(d.distance>0);
  };
  const moveRef=useRef(move);moveRef.current=move;
  useEffect(()=>{
    const panel=sheet.current;if(!dismissByDownSwipe||!panel||!open||!render)return;
    const listener=(event:TouchEvent)=>{
      if(event.touches.length!==1){reset();return;}
      const t=event.touches[0];moveRef.current(t.identifier,t.clientX,t.clientY,event);
    };
    panel.addEventListener("touchmove",listener,{passive:false});
    return()=>panel.removeEventListener("touchmove",listener);
  },[dismissByDownSwipe,open,render]);
  if (!render) return null;
  return (
    <div className={`absolute inset-0 ${z}`} inert={!open}>
      <div className={`absolute inset-0 ${open ? "a-fade" : "opacity-0 transition-opacity duration-200"}`}
        style={{ background: "rgba(0,0,0,.55)" }} onClick={onClose} />
      <div ref={sheet} className={`hg-sheet-panel absolute bottom-0 inset-x-0 bg-s2 elev-3 overflow-hidden ${open ? "a-sheet" : "a-sheet-out"}`}
        style={{ paddingBottom: "var(--sab, 0px)", borderTopLeftRadius: "var(--r-lg)", borderTopRightRadius: "var(--r-lg)" }}
        onPointerDown={e=>{if(e.pointerType!=="touch"&&e.isPrimary&&e.button===0)start(e.pointerId,e.clientX,e.clientY,e.target);}}
        onPointerMove={e=>{if(e.pointerType!=="touch")move(e.pointerId,e.clientX,e.clientY);}}
        onPointerUp={e=>{if(e.pointerType!=="touch")end(e.pointerId,e.clientX,e.clientY);}}
        onPointerCancel={e=>{if(e.pointerType!=="touch")reset(true);}}
        onTouchStart={e=>{if(e.touches.length===1){const t=e.touches[0];start(t.identifier,t.clientX,t.clientY,e.target);}else reset(true);}}
        onTouchEnd={e=>{const t=Array.from(e.changedTouches).find(t=>t.identifier===drag.current?.id);if(t)end(t.identifier,t.clientX,t.clientY);}}
        onTouchCancel={()=>reset(true)}>
        <div className="pt-3 pb-1 flex justify-center" style={dismissByDownSwipe?{touchAction:"none"}:undefined}><div className="w-8 h-1 rounded-full bg-dim/70" /></div>
        {open?children:content.current}
      </div>
    </div>
  );
}

/* ——— 居中弹窗 ——— */
export function Modal({ open, onClose, children, width = 340 }: { open: boolean; onClose: () => void; children: React.ReactNode; width?: number }) {
  const [render, setRender] = useState(open);
  useEffect(() => {
    if (open) setRender(true);
    else { const t = window.setTimeout(() => setRender(false), 200); return () => window.clearTimeout(t); }
  }, [open]);
  if (!render) return null;
  return (
    <div className="absolute inset-0 z-[55] flex items-center justify-center p-6">
      <div className={`absolute inset-0 bg-black/65 backdrop-blur-sm ${open ? "a-fade" : "opacity-0 transition-opacity"}`} onClick={onClose} />
      <div className={`relative bg-s3 rounded-(--r-lg) elev-3 ${open ? "a-scale-in" : "opacity-0 scale-90 transition-all"}`} style={{ width, maxWidth: "100%" }}>
        {children}
      </div>
    </div>
  );
}

/* ——— 开关 ——— */
export function Toggle({ on, onChange, label, disabled = false }: { on: boolean; onChange: (b: boolean) => void; label?: string; disabled?: boolean }) {
  return (
    <button disabled={disabled} onClick={() => onChange(!on)} aria-pressed={on} aria-label={label}
      className={`relative w-[46px] h-[26px] rounded-full transition-colors duration-200 disabled:opacity-50 disabled:cursor-wait ${on ? "bg-primary" : "bg-s4"}`}>
      <span className={`absolute top-[3px] w-5 h-5 rounded-full elev-1 transition-all duration-200 ${on ? "left-[23px] bg-on-primary" : "left-[3px] bg-mut"}`} />
    </button>
  );
}

