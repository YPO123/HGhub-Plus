import {useEffect,useId,useRef,useState} from "react";
import {useStore} from "../store";
import {pluginCommand,pluginError} from "./client";
import {useHost} from "./HostContext";
import {packQuickMigration,packSingleMigration,readMigrationBackup} from "./migrationCodec";
import type {PortablePlugin} from "./migrationData";
import {IChevronDown, IClose, IDownload, IPhone, IRefresh} from "../icons";
import "./device-migration.css";

function bridge() {
  return (window as unknown as {webkit?:{messageHandlers?:{hghubMigration?:{postMessage:(message:unknown)=>void}}}}).webkit?.messageHandlers?.hghubMigration;
}

export default function DeviceMigration({close}:{close:()=>void}) {
  const app=useStore(),host=useHost(),dialog=useRef<HTMLDialogElement>(null);
  const [mode,setMode]=useState<"home"|"export"|"import">("home");
  const importId=useId(),exportId=useId();
  const [image,setImage]=useState(""),[busy,setBusy]=useState(false),[notice,setNotice]=useState(""),[error,setError]=useState("");
  const [backupFile,setBackupFile]=useState("");
  const filePicker=useRef<HTMLInputElement>(null),currentQr=useRef(""), busyNow=useRef(false), attended=useRef(false);
  const generate=async()=>{
    if(busyNow.current)return;
    setMode("export");setError("");setNotice("");
    busyNow.current=true;setBusy(true);
    try{
      const plugins=await pluginCommand<PortablePlugin[]>("migration.plugins.export");
      const snapshot={version:1,preferences:host.prefs,appearance:app,subscriptions:host.updates.subscriptions,plugins};
      const native=bridge();
      if(!native)throw new Error("此设备无法导出备份");
      setBackupFile("");
      try{
        const code=await packSingleMigration(snapshot);
        if(code.startsWith("HGPLUS3.")){
          const {default: QRCode}=await import("qrcode");
          setImage(await QRCode.toDataURL([{data:new TextEncoder().encode(code),mode:"byte"}],{errorCorrectionLevel:"L",scale:7,margin:6}));
        }else{
          currentQr.current=crypto.randomUUID();
          native.postMessage({action:"qr",id:currentQr.current,text:code});
        }
      }catch(e){
        if(!(e instanceof Error)||!e.message.includes("单张二维码容量"))throw e;
        currentQr.current="";setImage("");
        setBackupFile((await packQuickMigration(snapshot)).join("\n"));
      }
    }catch(e){setError(pluginError(e));}
    finally{busyNow.current=false;setBusy(false);}
  };
  const restore=async(text:string,fromFile=false)=>{
    if(busyNow.current||(!fromFile&&!attended.current))return;
    attended.current=false;bridge()?.postMessage({action:"stop"});busyNow.current=true;setBusy(true);setError("");
    try{
      const data=await readMigrationBackup(text,fromFile);
      const count=await pluginCommand<number>("migration.subscriptions.import",{subscriptions:data.subscriptions});
      host.setPrefs(data.preferences);
      const a=data.appearance;
      if(a.theme)app.setTheme(a.theme);
      if(a.startPage)app.setStartPage(a.startPage);
      if(a.cardColumns!==undefined)app.setCardColumns(a.cardColumns);
      if(a.muteOnStartup!==undefined)app.setMuteOnStartup(a.muteOnStartup);
      if(a.volume!==undefined)app.setVolume(a.volume);
      if(a.playbackRate!==undefined)app.setPlaybackRate(a.playbackRate);
      type PluginResult = {id:string;status:"restored"|"different"|"local"|"review"|"failed";message?:string};
      const plugins=data.plugins.length ? await pluginCommand<PluginResult[]>("migration.plugins.restore",{plugins:data.plugins,download:true}) : [];
      await host.refreshUpdates();
      const ok=plugins.filter(p=>p.status==="restored").length;
      const skipped=plugins.filter(p=>p.status!=="restored");
      setNotice(["已恢复设置",...(count?[count+" 项订阅"]:[]),...(ok?[ok+" 个插件"]:[])].join("、")+"。");
      if(skipped.length)setError("未恢复："+skipped.map(p=>(data.plugins.find(v=>v.id===p.id)?.name||p.id)+"（"+(p.status==="local"?"需要原插件文件":p.status==="different"?"本机版本不同，未覆盖":p.message||"无法下载")+"）").join("、"));
      setMode("home");
    }catch(e){setError(pluginError(e));}
    finally{busyNow.current=false;setBusy(false);}
  };
  const restoreRef=useRef(restore);restoreRef.current=restore;
  useEffect(()=>{
    const el=dialog.current!;el.showModal();
    const onQr=(event:Event)=>{
      const d=(event as CustomEvent).detail;
      if(d?.id===currentQr.current && typeof d.url==="string" && d.url.startsWith("data:image/png;base64,"))setImage(d.url);
    };
    const onFrame=(event:Event)=>{
      const d=(event as CustomEvent).detail;
      if(typeof d?.error==="string"){attended.current=false;setError(d.error);}
      if(typeof d?.text==="string")void restoreRef.current(d.text);
    };
    window.addEventListener("hghub-migration-qr",onQr);window.addEventListener("hghub-migration-frame",onFrame);
    return ()=>{el.close();bridge()?.postMessage({action:"stop"});window.removeEventListener("hghub-migration-qr",onQr);window.removeEventListener("hghub-migration-frame",onFrame);};
  },[]);
  const collapse=()=>{
    attended.current=false;currentQr.current="";bridge()?.postMessage({action:"stop"});
    setMode("home");setImage("");setBackupFile("");setError("");setNotice("");
  };
  const toggleImport=()=>{
    if(mode==="import"){collapse();return;}
    currentQr.current="";setImage("");setBackupFile("");setError("");setNotice("");setMode("import");
  };
  const chooseImage=(action:"scan"|"photo")=>{
    setError("");setNotice("");attended.current=true;
    bridge()?.postMessage({action});
  };
  return <dialog ref={dialog} className="hg-migration" aria-label="设备迁移" onCancel={e=>{e.preventDefault();if(!busy)close();}}>
    <header><div><h2>设备迁移</h2><p>备份或恢复插件、订阅与排序。</p></div><button className="hg-migration-close" type="button" aria-label="关闭迁移" disabled={busy} onClick={close}><IClose size={19}/></button></header>
    <div className="hg-migration-actions">
      <button className="hg-migration-row" type="button" disabled={busy} aria-expanded={mode==="import"} aria-controls={importId} onClick={toggleImport}>
        <IDownload size={20}/><span>导入</span><IChevronDown size={17}/>
      </button>
      <div className="hg-migration-options" id={importId} hidden={mode!=="import"}>
        <button type="button" disabled={busy} onClick={()=>chooseImage("scan")}><IPhone size={18}/>用相机扫描</button>
        <button type="button" disabled={busy} onClick={()=>chooseImage("photo")}>
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m4 17 5-4 3 2 4-4 4 4"/></svg>
          从图库选择
        </button>
        <button type="button" disabled={busy} onClick={()=>filePicker.current?.click()}>从文件导入</button>
        <input ref={filePicker} hidden type="file" accept=".txt,.hghubbackup,text/plain" onChange={e=>{
          const file=e.currentTarget.files?.[0];e.currentTarget.value="";
          if(!file)return;
          if(file.size>90_000){setError("备份文件超过容量上限");return;}
          void file.text().then(text=>restore(text,true)).catch(()=>setError("无法读取备份文件"));
        }}/>
      </div>
      <button className="hg-migration-row hg-migration-export" type="button" disabled={busy} aria-expanded={mode==="export"} aria-controls={exportId}
        onClick={()=>{if(mode==="export")collapse();else void generate();}}>
        <IDownload size={20}/><span>导出</span><IChevronDown size={17}/>
      </button>
      <div className="hg-migration-qr" id={exportId} hidden={mode!=="export"}>
        {backupFile?<><p>插件清单放不进一张二维码，完整备份可存为一个文件。</p><button className="hg-migration-refresh" type="button" onClick={()=>bridge()?.postMessage({action:"backup",text:backupFile})}><IDownload size={16}/>保存备份文件</button></>:<>
          {image?<img src={image} alt="HGhub+ 设置备份二维码"/>:!error&&<p role="status">正在生成二维码…</p>}
          {image&&<p>截一张图即可。不包含密码或缓存。</p>}
          <button className="hg-migration-refresh" type="button" disabled={busy} onClick={()=>void generate()}><IRefresh size={16}/>{image?"更新二维码":"重新生成"}</button>
        </>}
      </div>
    </div>
    {notice&&<p className="hg-migration-message" role="status">{notice}</p>}{error&&<p className="hg-migration-message" role="alert">{error}</p>}
  </dialog>;
}
