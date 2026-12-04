import {useRef} from "react";

/** Extra turns while the next card has no stable identity. Never render a count. */
export function useQueuedSwipes(){
  const count=useRef(0);
  const consume=(n:number)=>{count.current=Math.max(0,count.current-n);};
  return {
    count,
    handoff:{read:()=>count.current,consume},
    add:()=>{count.current++;},
    take:()=>{if(count.current===0)return false;consume(1);return true;},
    reset:()=>{count.current=0;},
  };
}
