import {useEffect,useId,useRef,useState} from "react";
import {useStore} from "../store";
import {pluginCommand,pluginError} from "./client";
import {readPreferences,useHost} from "./HostContext";
import {MIGRATION_FILE_LIMIT,packMigrationFile,planMigrationQR,readMigrationBackup,type MigrationLoss} from "./migrationCodec";
import type {MigrationProgress,PortableLibraryEntry,PortablePlugin} from "./migrationData";
import {homeDwellSignals} from "./homeDwell";
import {homeDislikes} from "./homeFeedback";
import {mergeImportedHomeWeights,snapshotMigrationWeights} from "./migrationWeights";
import {IChevronDown, IClose, IDownload, IPhone} from "../icons";
import "./device-migration.css";

function bridge() {
  return (window as unknown as {webkit?:{messageHandlers?:{hghubMigration?:{postMessage:(message:unknown)=>void}}}}).webkit?.messageHandlers?.hghubMigration;
}
function local<T>(key:string,fallback:T):T {
  const saved=localStorage.getItem(key);
  return saved===null?fallback:JSON.parse(saved) as T;
}
type Preview={code:string;losses:MigrationLoss[]};

export default function DeviceMigration({close}:{close:()=>void}) {
  const app=useStore(),host=useHost(),dialog=useRef<HTMLDialogElement>(null);
  const [mode,setMode]=useState<"home"|"export"|"import">("home");
  const importId=useId(),exportId=useId();
  const [image,setImage]=useState(""),[busy,setBusy]=useState(false),[notice,setNotice]=useState(""),[error,setError]=useState("");
  const [preview,setPreview]=useState<Preview>(),[qrUnavailable,setQrUnavailable]=useState(false);
  const filePicker=useRef<HTMLInputElement>(null),busyNow=useRef(false),attended=useRef(false);
  const clear=()=>{setImage("");setPreview(undefined);setQrUnavailable(false);setError("");setNotice("");};
  const snapshot=async()=>{
    const [plugins,library]=await Promise.all([
      pluginCommand<PortablePlugin[]>("migration.plugins.export"),
      pluginCommand<{library:PortableLibraryEntry[];history:MigrationProgress[]}>("library.migration.export"),
    ]);
    return {version:1,preferences:readPreferences(),appearance:app,subscriptions:host.updates.subscriptions,plugins,...library,
      likes:local("hpp.liked-episodes",[]),searchHistory:local("hpp.searchHistory",[]),updates:host.updates.policy,
      weights:snapshotMigrationWeights(homeDwellSignals(),homeDislikes())};
  };
  const withBusy=async(action:()=>Promise<void>)=>{
    if(busyNow.current)return;
    busyNow.current=true;setBusy(true);setError("");
    try{await action();}catch(e){setError(pluginError(e));}
    finally{busyNow.current=false;setBusy(false);}
  };
  const showQr=async(code:string)=>{
    const {default:QRCode}=await import("qrcode");
    setImage(await QRCode.toDataURL([{data:new TextEncoder().encode(code),mode:"byte"}],{errorCorrectionLevel:"L",scale:8,margin:6}));
    setPreview(undefined);
  };
  const generateQr=()=>void withBusy(async()=>{
    clear();
    const plan=await planMigrationQR(await snapshot());
    if(!plan.code){setQrUnavailable(true);return;}
    if(plan.losses.length){setPreview({code:plan.code,losses:plan.losses});return;}
    await showQr(plan.code);
  });
  const exportFile=()=>void withBusy(async()=>{
    clear();
    const native=bridge();
    if(!native)throw new Error("此设备无法导出备份文件");
    native.postMessage({action:"backup",text:await packMigrationFile(await snapshot())});
  });
  const restore=async(text:string,fromFile=false)=>{
    if(busyNow.current||(!fromFile&&!attended.current))return;
    attended.current=false;bridge()?.postMessage({action:"stop"});
    await withBusy(async()=>{
      const data=await readMigrationBackup(text,fromFile);
      await pluginCommand("library.migration.import",{items:data.library,history:data.history});
      const count=await pluginCommand<number>("migration.subscriptions.import",{subscriptions:data.subscriptions});
      host.mergeMigrationLikes(data.likes);
      if(data.searchHistory.length)localStorage.setItem("hpp.searchHistory",JSON.stringify([...new Set([...data.searchHistory,...local<string[]>("hpp.searchHistory",[])])].slice(0,20)));
      if(data.weights.length)mergeImportedHomeWeights(data.weights);
      host.setPrefs(data.preferences);
      const a=data.appearance;
      if(a.theme)app.setTheme(a.theme);
      if(a.startPage)app.setStartPage(a.startPage);
      if(a.cardColumns!==undefined)app.setCardColumns(a.cardColumns);
      if(a.muteOnStartup!==undefined)app.setMuteOnStartup(a.muteOnStartup);
      if(a.volume!==undefined)app.setVolume(a.volume);
      if(a.playbackRate!==undefined)app.setPlaybackRate(a.playbackRate);
      if(data.updates)await pluginCommand("updates.policy.set",data.updates);
      type PluginResult={id:string;status:"restored"|"different"|"local"|"review"|"failed";message?:string};
      const plugins=data.plugins.length?await pluginCommand<PluginResult[]>("migration.plugins.restore",{plugins:data.plugins,download:true}):[];
      await Promise.all([host.refreshUpdates(),host.refreshLibrary()]);
      const ok=plugins.filter(p=>p.status==="restored").length;
      const skipped=plugins.filter(p=>p.status!=="restored");
      setNotice(["已恢复设置",...(count?[count+" 项订阅"]:[]),...(ok?[ok+" 个插件"]:[]),...(data.likes.length?[data.likes.length+" 集点赞"]:[])].join("、")+"。");
      if(skipped.length)setError("未恢复："+skipped.map(p=>(data.plugins.find(v=>v.id===p.id)?.name||p.id)+"（"+(p.status==="local"?"需要原插件文件":p.status==="different"?"本机版本不同，未覆盖":p.message||"无法下载")+"）").join("、"));
      setMode("home");
    });
  };
  const restoreRef=useRef(restore);restoreRef.current=restore;
  useEffect(()=>{
    const el=dialog.current!;el.showModal();
    const onFrame=(event:Event)=>{
      const d=(event as CustomEvent).detail;
      if(typeof d?.error==="string"){attended.current=false;setError(d.error);}
      if(typeof d?.text==="string")void restoreRef.current(d.text);
    };
    const onSave=(event:Event)=>{
      const d=(event as CustomEvent).detail;
      if(d?.ok===true)setNotice("二维码已存入相册。");
      else if(typeof d?.error==="string")setError(d.error);
    };
    window.addEventListener("hghub-migration-frame",onFrame);
    window.addEventListener("hghub-migration-save",onSave);
    return ()=>{el.close();bridge()?.postMessage({action:"stop"});window.removeEventListener("hghub-migration-frame",onFrame);window.removeEventListener("hghub-migration-save",onSave);};
  },[]);
  const toggle=(next:"import"|"export")=>{
    attended.current=false;bridge()?.postMessage({action:"stop"});clear();setMode(mode===next?"home":next);
  };
  const chooseImage=(action:"scan"|"photo")=>{
    const native=bridge();
    if(!native){setError("此设备无法打开相机或图库，请从文件导入");return;}
    setError("");setNotice("");attended.current=true;native.postMessage({action});
  };
  const saveImage=()=>{
    const native=bridge();
    if(!native){setError("此设备无法访问相册，可以截图保存");return;}
    setError("");setNotice("");native.postMessage({action:"save-qr",png:image});
  };
  return <dialog ref={dialog} className="hg-migration" aria-label="设备迁移" onCancel={e=>{e.preventDefault();if(!busy)close();}}>
    <header><div><h2>设备迁移</h2><p>备份设置、插件、追更、点赞和播放记录。</p></div><button className="hg-migration-close" type="button" aria-label="关闭迁移" disabled={busy} onClick={close}><IClose size={19}/></button></header>
    <div className="hg-migration-actions">
      <button className="hg-migration-row" type="button" disabled={busy} aria-expanded={mode==="import"} aria-controls={importId} onClick={()=>toggle("import")}>
        <IDownload size={20}/><span>导入</span><IChevronDown size={17}/>
      </button>
      <div className="hg-migration-options" id={importId} hidden={mode!=="import"}>
        <button type="button" disabled={busy} onClick={()=>chooseImage("scan")}><IPhone size={18}/>用相机扫描</button>
        <button type="button" disabled={busy} onClick={()=>chooseImage("photo")}>从图库选择</button>
        <button type="button" disabled={busy} onClick={()=>filePicker.current?.click()}>从文件导入</button>
        <input ref={filePicker} hidden type="file" onChange={e=>{
          const file=e.currentTarget.files?.[0];e.currentTarget.value="";
          if(!file)return;
          if(file.size>MIGRATION_FILE_LIMIT){setError("备份文件超过容量上限");return;}
          void file.text().then(text=>restore(text,true)).catch(()=>setError("无法读取备份文件"));
        }}/>
      </div>
      <button className="hg-migration-row hg-migration-export" type="button" disabled={busy} aria-expanded={mode==="export"} aria-controls={exportId} onClick={()=>toggle("export")}>
        <IDownload size={20}/><span>导出</span><IChevronDown size={17}/>
      </button>
      <div id={exportId} hidden={mode!=="export"}>
        <div className="hg-migration-options hg-migration-export-options">
          <button type="button" disabled={busy} onClick={generateQr}>导出二维码</button>
          <button type="button" disabled={busy} onClick={exportFile}>导出备份文件</button>
        </div>
        {qrUnavailable&&<p className="hg-migration-capacity" role="status">一张二维码装不下全部设置、插件、追更和点赞。请导出完整备份文件。</p>}
        {preview&&<div className="hg-migration-capacity">
          <p>单张二维码无法保存以下全部内容。设置、插件、全部追更和点赞仍会保留。</p>
          <ul>{preview.losses.map(row=><li key={row.label}>{row.label}：{row.kept?"丢失部分":"全部丢失"}（保留 {row.kept}/{row.total}）</li>)}</ul>
          <div className="hg-migration-options hg-migration-export-options">
            <button type="button" disabled={busy} onClick={()=>setPreview(undefined)}>取消</button>
            <button type="button" disabled={busy} onClick={()=>void withBusy(()=>showQr(preview.code))}>仍生成二维码</button>
          </div>
        </div>}
        {image&&<div className="hg-migration-qr">
          <img src={image} alt="HGhub+ 设置备份二维码"/>
          <p>一张图即可。备份不包含密码或下载，请勿公开分享。</p>
          <button className="hg-migration-refresh" type="button" onClick={saveImage}><IDownload size={16}/>保存到相册</button>
        </div>}
      </div>
    </div>
    {busy&&<p className="hg-migration-message" role="status">正在处理备份…</p>}
    {notice&&<p className="hg-migration-message" role="status">{notice}</p>}{error&&<p className="hg-migration-message" role="alert">{error}</p>}
  </dialog>;
}
