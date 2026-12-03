import {useEffect,useRef,useState} from "react";

export function useActionBurst(){
  const [burst,setBurst]=useState(0);
  const serial=useRef(0), timer=useRef<number|undefined>(undefined);
  useEffect(()=>()=>window.clearTimeout(timer.current),[]);
  const pop=()=>{
    if(matchMedia("(prefers-reduced-motion: reduce)").matches)return;
    window.clearTimeout(timer.current);
    setBurst(++serial.current);
    timer.current=window.setTimeout(()=>setBurst(0),490);
  };
  return {burst,pop};
}
export default function ActionBurst({pulse}:{pulse:number}){
  return pulse ? <span key={pulse} className="hg-action-burst" aria-hidden="true">
    {[0,1,2,3,4,5].map(n=><i key={n} style={{"--hg-spark-angle":`${n*60-15}deg`,"--hg-spark-delay":`${n%2*17}ms`} as React.CSSProperties}/>)}
  </span> : null;
}
