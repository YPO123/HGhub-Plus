import DeviceMigration from "./DeviceMigration";
import iphoneIcon from "../../DuoSimulator/Assets.xcassets/AppIcon.appiconset/AppIcon.png";
import ProxySettings from "./ProxySettings";
import { playbackSources, SourcePicker } from "./ImmersiveHome";
import { IBack, IChevR, IGrid, IMoon, ISun, IVolMute, IPlayF, IRefresh, ILockF, IHeart, IInfo } from "../icons";
import type { ReactNode } from "react";
import { Toggle } from "../components/ui";
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { checkAppUpdate, type AppRelease } from "../appUpdates";
import { useStore, type Tab } from "../store";
import { APP_VERSION, isMobile } from "../environment";
import { useHost } from "./HostContext";
import { BrowseFrame, Notice } from "./BrowsePages";
import { pluginError } from "./client";
import { clearTemporaryCache, readTemporaryCacheBytes } from "./libraryPoster";
import { usePluginRequests } from "./usePluginRequests";
import type { UpdatePolicy } from "./updateClient";
// The private build is distributed separately from upstream releases.
const showUpstreamAppUpdates = false;
function cacheSizeLabel(bytes: number) {
  if (bytes < 1000) return `${bytes} B`;
  const [value, unit] = bytes < 1_000_000 ? [bytes / 1000, "KB"] : [bytes / 1_000_000, "MB"];
  return `${value.toLocaleString("zh-CN", {maximumFractionDigits:1})} ${unit}`;
}


export default function ApplicationSettings({ onBack }: { onBack: () => void }) {
  const app = useStore(), host = useHost(), [error, setError] = useState("");
  const [picker, setPicker] = useState(false);
  const [clearingCache, setClearingCache] = useState(false), [cacheNotice, setCacheNotice] = useState("");
  const [cacheBytes, setCacheBytes] = useState<number | null>(null), [cacheSizeFailed, setCacheSizeFailed] = useState(false);
  useEffect(() => {
    if (clearingCache) return;
    let live = true;
    setCacheSizeFailed(false);
    void readTemporaryCacheBytes().then(bytes => { if (live) setCacheBytes(bytes); })
      .catch(() => { if (live) setCacheSizeFailed(true); });
    return () => { live = false; };
  }, [clearingCache]);
  const clearCache = async () => {
    setClearingCache(true); setCacheNotice("");
    try { await clearTemporaryCache(); setCacheBytes(0); setCacheNotice("已清理临时缓存，下载内容未改动。"); }
    catch { setCacheNotice("清理失败，请重试。"); }
    finally { setClearingCache(false); }
  };
  const [migration,setMigration]=useState(false);
  const [duo,setDuo]=useState(()=>document.documentElement.hasAttribute("data-hghub-horizontal"));
  useEffect(()=>{
    if(app.platform!=="ios")return;
    const root=document.documentElement, sync=()=>setDuo(root.hasAttribute("data-hghub-horizontal"));
    const observer=new MutationObserver(sync);
    observer.observe(root,{attributes:true,attributeFilter:["data-hghub-horizontal"]});
    sync();return()=>observer.disconnect();
  },[app.platform]);
  const available = playbackSources(host.sources), selected = available.filter(p => host.prefs.homeIds.includes(p.meta.id));
  const request = usePluginRequests(), [resolverPrefs, setResolverPrefs] = useState<Record<string, string>>({}), [clearing, setClearing] = useState(false);
  useEffect(() => { let live = true; void request<Record<string, string>>("resolver.preferences.get").then(p => { if (live) setResolverPrefs(p); }).catch(e => { if (live) setError(pluginError(e)); }); return () => { live = false; }; }, [request]);
  const clearResolver = async (site?: string) => {
    setClearing(true); setError("");
    try {
      await request(site ? "resolver.preferences.set" : "resolver.preferences.clear", site ? { host: site, pluginId: null } : {});
      setResolverPrefs(await request<Record<string, string>>("resolver.preferences.get"));
    } catch (error) { setError(pluginError(error)); } finally { setClearing(false); }
  };
  const updatePolicy = async (changes: Partial<UpdatePolicy>) => {
    setClearing(true); setError("");
    try { await request("updates.policy.set", { ...host.updates.policy, ...changes }); await host.refreshUpdates(); }
    catch (e) { setError(pluginError(e)); } finally { setClearing(false); }
  };
  return <div className={"absolute inset-0 bg-bg flex flex-col legacy-settings refined-page"+(isMobile?" refined-mobile":"")}>
    <div className="settings-compact-header">
      <button onClick={onBack} aria-label="返回" className="settings-back pressable"><IBack size={21}/></button>
      <h1>设置</h1>
    </div>
    <div className="settings-scroll flex-1 min-h-0 scroll-y"><div className="refined-settings-grid"><Notice error={error||app.error}/><div className="refined-settings-column">
      <Section title="外观"><Setting icon={app.theme==="dark"?<IMoon size={16}/>:<ISun size={16}/>} title="深色外观" description="切换应用的深色与浅色外观"><Toggle label="深色外观" on={app.theme==="dark"} onChange={on=>app.setTheme(on?"dark":"light")}/></Setting>
        <Setting icon={<IGrid size={16}/>} title="每行卡片数"><select className="settings-select" aria-label="每行卡片数" value={app.cardColumns} onChange={e=>app.setCardColumns(Number(e.target.value))}><option value={0}>自动</option>{[4,5,6,7,8].map(n=><option value={n} key={n}>{n}</option>)}</select></Setting>
        <Setting icon={<IGrid size={16}/>} title="启动后打开"><select className="settings-select" aria-label="启动后打开" value={app.startPage} onChange={e=>app.setStartPage(e.target.value as Tab)}><option value="home">首页</option><option value="search">搜索</option><option value="category">分类</option><option value="profile">我的</option></select></Setting>
      </Section>
      <Section title="播放">
        <Setting icon={<IPlayF size={16}/>} title="首页自动播放"><Toggle label="首页自动播放" on={host.prefs.homeAutoPlay} onChange={homeAutoPlay=>host.setPrefs({homeAutoPlay})}/></Setting>
        <button className="w-full text-left" onClick={()=>setPicker(true)} aria-haspopup="dialog"><Setting icon={<IGrid size={16}/>} title="首页播放片源" description={host.prefs.homeMode==="all"?`全部片源 · ${available.length} 个`:host.prefs.homeMode==="single"?selected[0]?.meta.name||"尚未选择片源":`已选择 ${selected.length} 个片源`}><IChevR size={15}/></Setting></button>
        <Setting icon={<IVolMute size={16}/>} title="启动时静音" description="默认开启；修改后下次启动生效"><Toggle label="启动时静音" on={app.muteOnStartup} onChange={app.setMuteOnStartup}/></Setting>
        <Setting icon={<IPlayF size={16}/>} title="自动播放下一条" description="播完后继续下一集或下一部作品"><Toggle label="自动播放下一条" on={host.prefs.autoNext} onChange={autoNext=>host.setPrefs({autoNext})}/></Setting>
        <Setting icon={<IRefresh size={16}/>} title="播放失败后尝试其他播放流" description="尝试当前来源可用的其他播放流"><Toggle label="播放失败后尝试其他播放流" on={host.prefs.playbackFallback} onChange={playbackFallback=>host.setPrefs({playbackFallback})}/></Setting>
        {app.platform==="ios"&&duo&&
          <Setting icon={<IGrid size={16}/>} title="外屏画面" description={host.prefs.duoOuterForceFill?"以屏幕中心等比铺满，可能裁边。双指缩小可恢复原画幅。":host.prefs.duoOuterBlur?"没有铺满时正片靠左，右边用高斯模糊补边。":"没有铺满时留黑边，不加模糊。"}>
            <select className="settings-select" aria-label="外屏画面"
              value={host.prefs.duoOuterForceFill?"fill":host.prefs.duoOuterBlur?"blur":"black"}
              onChange={e=>{const mode=e.currentTarget.value;host.setPrefs({duoOuterForceFill:mode==="fill",duoOuterBlur:mode==="blur"});}}>
              <option value="fill">居中铺满</option>
              <option value="blur">高斯模糊</option>
              <option value="black">黑边</option>
            </select>
          </Setting>}
      </Section>
      <Section title="插件与内容">
        <Setting icon={<IHeart size={16}/>} title="点赞后自动缓存" description="点赞新视频后保存到本机；长按爱心始终可以手动缓存"><Toggle label="点赞后自动缓存" on={host.prefs.autoCacheLiked} onChange={autoCacheLiked=>host.setPrefs({autoCacheLiked})}/></Setting>
        <Setting icon={<IRefresh size={16}/>} title="启动时自动检查插件更新" description="同一地址的自动检查至少间隔 24 小时"><Toggle label="启动时自动检查插件更新" on={host.updates.policy.checkOnStartup} disabled={clearing} onChange={checkOnStartup=>void updatePolicy({checkOnStartup})}/></Setting>
        <Setting icon={<IGrid size={16}/>} title="自动安装插件更新" description="在当前播放结束后安装更高版本"><Toggle label="自动安装插件更新" on={host.updates.policy.autoInstall} disabled={clearing} onChange={autoInstall=>void updatePolicy({autoInstall})}/></Setting>
        {!host.privacyGreen&&<>
          <Setting icon={<ILockF size={16}/>} title="显示成人内容" description="允许使用标记为成人的片源"><Toggle label="显示成人内容" on={host.prefs.mature} onChange={mature=>host.setPrefs({mature})}/></Setting>
          <Setting icon={<ILockF size={16}/>} title="首页只显示成人内容" description="仅改变首页推荐，其他页面不受影响"><Toggle label="首页只显示成人内容" on={host.prefs.homeAdultOnly} onChange={homeAdultOnly=>host.setPrefs({homeAdultOnly})}/></Setting>
          {app.platform==="ios"&&host.prefs.mature&&host.prefs.homeAdultOnly&&<Setting icon={<ILockF size={16}/>} title="三连点首页按钮切换绿色／成人模式" description="每次离开 App 自动回到绿色模式，任务切换器中隐藏画面。此功能不是密码锁。"><Toggle label="三连点首页按钮切换模式" on={host.privacyGuard} onChange={host.setPrivacyOption}/></Setting>}
        </>}
      </Section>
      </div><div className="refined-settings-column"><Section title="本地数据"><Setting icon={<IHeart size={16}/>} title="我的片库" description={`${host.library.filter(e=>e.tracking).length} 部追更 · ${host.likedEpisodes.length} 集点赞 · ${host.library.filter(e=>e.lastProgress).length} 条观看记录`}/>
        <details className="px-3.5 py-3 hpp-resolver-preferences" aria-label="解析器站点偏好"><summary className="text-[12.5px] cursor-pointer">解析器站点偏好</summary><div className="mt-3 text-xs text-mut">
          {Object.entries(resolverPrefs).map(([site,id])=><div className="flex gap-2 py-2" key={site}><span className="flex-1 break-all">{site} · {host.plugins.find(p=>p.meta.id===id)?.meta.name||id}</span><button aria-label={`忘记 ${site} 的解析器`} disabled={clearing} onClick={()=>void clearResolver(site)}>忘记</button></div>)}
          {!Object.keys(resolverPrefs).length&&<p>暂无记住的站点。</p>}<button className="mt-3 text-primary" disabled={clearing||!Object.keys(resolverPrefs).length} onClick={()=>void clearResolver()}>清空解析器偏好</button>
        </div></details>
      </Section>
      <Section title="缓存">
        <Setting icon={<IRefresh size={16}/>} title="清理缓存" description={<><span>当前缓存：{cacheSizeFailed ? "暂无法读取" : cacheBytes === null ? "正在计算…" : cacheSizeLabel(cacheBytes)}。不包含已下载的视频和海报。</span>{cacheNotice&&<span className="block mt-1" role="status">{cacheNotice}</span>}</>}>
          <button type="button" className="pressable text-[12px] text-primary disabled:opacity-50 px-2 min-h-[44px]" aria-label="清理缓存" disabled={clearingCache} onClick={()=>void clearCache()}>{clearingCache?"清理中…":"清理"}</button>
        </Setting>
      </Section>
      <Section title="网络"><ProxySettings/><Setting icon={<ILockF size={16}/>} title="严格安全模式" description="用于插件与媒体请求。自建服务需要访问局域网时可关闭。"><Toggle label="严格安全模式" on={app.strictSecurity} disabled={!app.strictSecurityReady||app.securityPending} onChange={on=>void app.setStrictSecurity(on).catch(e=>setError(pluginError(e)))}/></Setting></Section>
      <Section title="迁移"><button className="w-full text-left" onClick={()=>setMigration(true)} aria-haspopup="dialog"><Setting icon={<IGrid size={16}/>} title="设备迁移" description="导入或导出设置和订阅"><IChevR size={15}/></Setting></button></Section>
      <Section title="关于"><Setting icon={<img src={iphoneIcon} className="hg-settings-app-icon" alt=""/>} title={`HGhub+ v${APP_VERSION}`} description="Powered by HGhub v0.1.0"/>{showUpstreamAppUpdates && <AppUpdateSetting/>}</Section>
    </div></div></div>
    {migration&&<DeviceMigration close={()=>setMigration(false)}/>}
    {picker&&<SourcePicker plugins={available} close={()=>setPicker(false)} manage={()=>app.push({kind:"plugins"})}/>}
  </div>;
}

function AppUpdateSetting() {
  const [checking, setChecking] = useState(false), [opening, setOpening] = useState(false);
  const [message, setMessage] = useState("手动检查 GitHub 正式 Release"), [error, setError] = useState("");
  const [release, setRelease] = useState<AppRelease | null>(null);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => { active.current?.abort(); active.current = null; }, []);
  const check = async () => {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setChecking(true); setError(""); setRelease(null); setMessage("正在检查更新…");
    const timeout = window.setTimeout(() => controller.abort(), 15_000);
    try {
      const result = await checkAppUpdate(APP_VERSION, controller.signal);
      if (active.current !== controller) return;
      setRelease(result);
      setMessage(result ? result.available ? `发现新版本 ${result.tag}` : `暂无更新 · 最新发布 ${result.tag}` : "暂无正式发布版本");
    } catch (e) {
      if (active.current !== controller) return;
      setMessage("检查未完成");
      setError(controller.signal.aborted ? "检查超时，请重试" : e instanceof Error ? e.message : "检查更新失败，请重试");
    } finally {
      window.clearTimeout(timeout);
      if (active.current === controller) { active.current = null; setChecking(false); }
    }
  };
  const open = async () => {
    if (!release || opening) return;
    setOpening(true); setError("");
    try { await invoke<void>("open_url", { url: release.url }); }
    catch { setError("无法打开浏览器，请重试"); }
    finally { setOpening(false); }
  };
  return <div>
    <Setting icon={<IRefresh size={16}/>} title="检查更新" description={<span role="status">{message}</span>}>
      <div className="flex flex-col items-end gap-2 text-[12px] text-primary">
        {release?.available && <button className="pressable disabled:opacity-50" disabled={opening || checking} onClick={() => void open()}>{opening ? "正在打开…" : "前往 Release"}</button>}
        <button className="pressable disabled:opacity-50" disabled={checking || opening} onClick={() => void check()}>{checking ? "检查中…" : release ? "重新检查" : "检查更新"}</button>
      </div>
    </Setting>
    {error && <div className="px-3.5 pb-3"><Notice error={error}/></div>}
  </div>;
}

// Reused Settings row/section structure from 5f88442.
function Section({title,children}:{title:string;children:ReactNode}) {return <div className="refined-settings-group"><h2 className="text-[10.5px] font-semibold text-dim tracking-wide px-1 mt-4 mb-1.5">{title}</h2><section className="rounded-(--r-md) bg-s2 divide-y divide-s3">{children}</section></div>;}
function Setting({icon,title,description,children}:{icon:ReactNode;title:string;description?:ReactNode;children?:ReactNode}) {return <div className="flex items-center gap-3 px-3.5 py-3"><span className="shrink-0 w-8 h-8 rounded-full bg-s3 flex items-center justify-center text-primary">{icon}</span><div className="flex-1 min-w-0"><div className="text-[12.5px] text-on">{title}</div>{description&&<div className="text-[10.5px] text-mut">{description}</div>}</div><div className="shrink-0 flex">{children}</div></div>;}
