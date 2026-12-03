//! Completed local downloads, separate from the evictable poster cache. Archive files never contain upstream URLs or credentials.
use super::*;
use axum::http::HeaderValue;
use sha2::{Digest, Sha256};
use base64::engine::general_purpose::STANDARD;
use std::path::{Path as DiskPath, PathBuf};
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt};

const PART_LIMIT: usize = 1800;
const OFFLINE_DETAIL_LIMIT: usize = 96 * 1024;
const COVER_LIMIT: usize = 4 * 1024 * 1024;
const KEY_PART: &str = "application/x-hghub-offline-key";

#[derive(Clone, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Stored {
    id: String, plugin_id: String, media_id: String, episode_id: String,
    #[serde(default)] mature: bool,
    #[serde(default)] playlist_id: Option<String>,
    title: String, episode_label: String, format: String, bytes: u64, at: u64,
    parts: HashMap<usize,String>,
    #[serde(default)] description: String,
    #[serde(default)] episode_number: Option<u64>,
    #[serde(default)] duration_sec: Option<f64>,
    #[serde(default)] year: Option<u64>,
    #[serde(default)] cover_type: Option<String>,
    #[serde(default,skip_serializing_if="Option::is_none")] detail: Option<Value>,
}


// Store synopsis, tags and display-only episode metadata, not resources, auth, cursors or playback URLs.
fn offline_detail(value:&Value, media_id:&str)->Option<Value>{
    fn copy(value:&Value, allowed:&[&str])->Value {
        Value::Object(allowed.iter().filter_map(|k|value.get(k).filter(|v|v.is_string()||v.is_number()||v.is_boolean()).map(|v|((*k).to_string(),v.clone()))).collect())
    }
    if value["id"].as_str()!=Some(media_id){return None;}
    let mut result=copy(value,&["id","title","type","description","year","score","episodeCount","status","totalEpisodes","entryEpisodeId"]);
    if let Some(tags)=value["tags"].as_array(){
        result["tags"]=json!(tags.iter().take(32).filter_map(Value::as_str).map(|tag|tag.chars().take(60).collect::<String>()).collect::<Vec<_>>());
    }
    if let Some(seasons)=value["seasons"].as_array(){
        result["seasons"]=json!(seasons.iter().take(30).map(|season|copy(season,&["number","label"])).collect::<Vec<_>>());
    }
    let lists=value["playlists"].as_array()?;
    result["playlists"]=json!(lists.iter().take(12).map(|list|{
        let mut row=copy(list,&["id","label","kind"]);
        row["episodes"]=json!(list["episodes"].as_array().into_iter().flatten().take(250).map(|ep|
            copy(ep,&["id","index","label","title","episodeNumber","season","durationSec","locked"])).collect::<Vec<_>>());
        row
    }).collect::<Vec<_>>());
    let mut validated=crate::model::validate_result("media.getDetail",result,false).ok()?;
    while serde_json::to_vec(&validated).ok()?.len()>OFFLINE_DETAIL_LIMIT {
        let lists=validated["playlists"].as_array_mut()?;
        let episodes=lists.iter_mut().filter_map(|list|list["episodes"].as_array_mut()).max_by_key(|eps|eps.len())?;
        if episodes.is_empty(){return None;}
        episodes.truncate(episodes.len()/2);
    }
    Some(validated)
}

fn cache_id(plugin: &str, media: &str, list: Option<&str>, episode: &str) -> String {
    format!("{:x}", Sha256::digest(json!([plugin,media,list,episode]).to_string()))
}
fn valid_id(id: &str) -> bool { id.len()==64 && id.bytes().all(|b| b.is_ascii_hexdigit()) }
fn unsupported(message: &str) -> PluginError { PluginError::new("UNSUPPORTED",message) }
fn key_attributes(line: &str) -> Option<(bool, &str)> {
    let line=line.trim();
    line.strip_prefix("#EXT-X-KEY:").map(|v|(false,v))
        .or_else(||line.strip_prefix("#EXT-X-SESSION-KEY:").map(|v|(true,v)))
}
fn can_archive_keys(playlist:&str) -> bool {
    static ATTR: once_cell::sync::Lazy<regex::Regex> = once_cell::sync::Lazy::new(||
        regex::Regex::new(r#"(?:^|,)\s*([A-Z0-9-]+)\s*=\s*("[^"]*"|[^,"]*)"#).unwrap());
    playlist.lines().filter_map(key_attributes).all(|(session,attrs)| {
        let mut fields=HashMap::new();
        for capture in ATTR.captures_iter(attrs) {
            if fields.insert(capture.get(1).unwrap().as_str(),capture.get(2).unwrap().as_str().trim()).is_some(){return false;}
        }
        match fields.get("METHOD").copied() {
            Some("NONE") => !session && fields.len()==1,
            Some("AES-128") => fields.get("KEYFORMAT").is_none_or(|v|*v=="\"identity\"") &&
                fields.get("KEYFORMATVERSIONS").is_none_or(|v|*v=="\"1\"") &&
                fields.get("URI").is_some_and(|v|v.starts_with('"')&&v.ends_with('"')&&v.len()>2),
            _ => false,
        }
    })
}
pub(super) fn uncachable(headers:&HeaderMap) -> bool {
    headers.get_all("cache-control").iter().any(|value| value.to_str().ok().is_some_and(|text|
        text.to_ascii_lowercase().split(',').any(|x| x.split('=').next().is_some_and(|directive|directive.trim()=="no-store"))))
}
fn parse_cached_range(headers:&HeaderMap,total:u64) -> Option<(u64,u64)> {
    if total==0 {return None;}
    let Some(raw)=headers.get("range") else {return Some((0,total-1));};
    let (start,end)=raw.to_str().ok()?.strip_prefix("bytes=")?.split_once('-')?;
    if start.is_empty() {
        let n=end.parse::<u64>().ok()?;
        return (n>0).then_some((total.saturating_sub(n),total-1));
    }
    let start=start.parse::<u64>().ok()?;
    let end=if end.is_empty(){total-1}else{end.parse::<u64>().ok()?.min(total-1)};
    (start<=end && start<total).then_some((start,end))
}
#[derive(Clone, Copy, Serialize)]
#[serde(rename_all="camelCase")]
pub(super) struct Progress {
    phase: &'static str, bytes: u64, total_bytes: Option<u64>, parts: usize, total_parts: Option<usize>,
}
struct Job<'a> { sessions:&'a MediaSessions, id:&'a str }
impl Drop for Job<'_> {
    fn drop(&mut self) { self.sessions.offline_progress.lock().unwrap().remove(self.id); }
}
impl Job<'_> {
    fn update(&self, change:impl FnOnce(&mut Progress)) {
        if let Some(progress)=self.sessions.offline_progress.lock().unwrap().get_mut(self.id) {change(progress);}
    }
}
#[derive(Default, Serialize, serde::Deserialize)]
struct Checkpoint {
    progressive: Option<RangeCheckpoint>, segments: HashMap<usize, PartCheckpoint>,
}
#[derive(Clone, Serialize, serde::Deserialize)]
struct RangeCheckpoint { fingerprint:String, etag:String, length:u64, mime:String }
#[derive(Serialize, serde::Deserialize)]
struct PartCheckpoint { fingerprint:String, bytes:u64, mime:String }

fn fingerprint(resource:&Resource) -> String {
    format!("{:x}", Sha256::digest(json!([resource.provider,resource.url,resource.headers,resource.kind]).to_string()))
}
fn etag(headers:&HeaderMap)->Option<&str> {
    headers.get("etag")?.to_str().ok().filter(|tag|tag.starts_with('"') && tag.ends_with('"') && tag.len()<=256)
}
fn checked_partial(headers:&HeaderMap, offset:u64, state:&RangeCheckpoint)->bool {
    let range=format!("bytes {offset}-{}/{}",state.length-1,state.length);
    headers.get("content-range").is_some_and(|v|v.as_bytes()==range.as_bytes()) &&
        etag(headers)==Some(state.etag.as_str()) &&
        headers.get("content-length").is_none_or(|n|n.to_str().ok().and_then(|s|s.parse().ok())==Some(state.length-offset))
}
async fn write_archive_meta(path:&DiskPath,entry:&Stored)->Result<()> {
    let tmp=path.join("meta.tmp");
    let bytes=serde_json::to_vec(entry).map_err(|_|PluginError::internal("下载详情写入失败"))?;
    tokio::fs::write(&tmp,bytes).await?;
    tokio::fs::rename(tmp,path.join("meta.json")).await?;
    Ok(())
}
async fn checkpoint(path:&DiskPath, state:&Checkpoint)->Result<()> {
    let temporary=path.join("resume.tmp");
    let bytes=serde_json::to_vec(state).map_err(|_|PluginError::internal("缓存进度写入失败"))?;
    tokio::fs::write(&temporary,bytes).await?;
    tokio::fs::rename(temporary,path.join("resume.json")).await?;
    Ok(())
}
fn temporary_error(e:&PluginError)->bool {matches!(e.code.as_str(),"NETWORK"|"TIMEOUT"|"CANCELLED")}

impl PluginManager {
    fn offline_root(&self) -> PathBuf { self.root.join("completed-media-cache") }
    async fn cached_meta(&self,id:&str) -> Option<Stored> {
        if !valid_id(id) {return None;}
        let path=self.offline_root().join(id);
        let bytes=tokio::fs::read(path.join("meta.json")).await.ok()?;
        let entry:Stored=serde_json::from_slice(&bytes).ok()?;
        if entry.id!=id || !entry.parts.contains_key(&0) || !path.join("0").is_file() {return None;}
        Some(entry)
    }
    fn offline_poster_ticket(&self,id:&str)->String {
        let secret=self.sessions.offline_poster_secret.get_or_init(uuid::Uuid::new_v4);
        let mut digest=Sha256::new();
        digest.update(secret.as_bytes());
        digest.update(id.as_bytes());
        format!("{:x}",digest.finalize())
    }
    pub(crate) async fn list_media_cache(self:&Arc<Self>) -> Result<Value> {
        let mut items=Vec::new();
        let Ok(mut files)=tokio::fs::read_dir(self.offline_root()).await else {return Ok(json!([]));};
        while let Some(item)=files.next_entry().await? {
            if let Some(name)=item.file_name().to_str() {
                if let Some(entry)=self.cached_meta(name).await {
                    let pinned=tokio::fs::metadata(item.path().join("poster")).await
                        .is_ok_and(|m|m.is_file()&&m.len()>0&&m.len()<=(COVER_LIMIT+32) as u64);
                    items.push((entry,pinned));
                }
            }
        }
        items.sort_by_key(|(item,_)| std::cmp::Reverse(item.at));
        let base=if items.iter().any(|(_,pinned)|*pinned){MediaSessions::start(self).await.ok()}else{None};
        let mut work_snapshots=std::collections::HashSet::new();
        Ok(json!(items.into_iter().map(|(mut entry,pinned)|{
            // One snapshot per series in the IPC response keeps large download libraries fast.
            if entry.detail.is_some()&&!work_snapshots.insert((entry.plugin_id.clone(),entry.media_id.clone())){entry.detail=None;}
            let mut row=json!(entry);
            if let Some(base)=base.as_deref().filter(|_|pinned) {
                row["posterUrl"]=json!(format!("{base}/hpp-poster/{}/{}",self.offline_poster_ticket(&entry.id),entry.id));
            }
            row
        }).collect::<Vec<_>>()))
    }
    pub(crate) async fn update_media_cache_detail(&self,id:&str,value:&Value) -> Result<Value> {
        let _gate=self.sessions.offline_gate.lock().await;
        let Some(mut entry)=self.cached_meta(id).await else {return Ok(Value::Null);};
        if let Some(detail)=offline_detail(value,&entry.media_id){
            if entry.detail.as_ref()!=Some(&detail){
                entry.detail=Some(detail);
                write_archive_meta(&self.offline_root().join(id),&entry).await?;
            }
        }
        Ok(Value::Null)
    }
    pub(crate) async fn remove_media_cache(&self,id:&str) -> Result<Value> {
        if !valid_id(id){return Err(PluginError::invalid("缓存 ID 无效"));}
        let _gate=self.sessions.offline_gate.lock().await;
        match tokio::fs::remove_dir_all(self.offline_root().join(id)).await {
            Ok(())=>Ok(Value::Null),
            Err(e) if e.kind()==std::io::ErrorKind::NotFound=>Ok(Value::Null),
            Err(e)=>Err(e.into()),
        }
    }
    pub(crate) async fn stage_offline_hls(&self,id:&str)->Result<Value> {
        let entry=self.cached_meta(id).await.ok_or_else(||PluginError::new("NOT_FOUND","本机缓存已删除"))?;
        if entry.format!="hls" {return Err(unsupported("这个缓存不需要转换"));}
        let _gate=self.sessions.offline_gate.lock().await;
        let root=std::env::temp_dir().join("HGhubHLS");
        tokio::fs::create_dir_all(&root).await?;
        // Recover scratch folders left behind if iOS killed the app during an export.
        let mut previous=tokio::fs::read_dir(&root).await?;
        while let Some(entry)=previous.next_entry().await? {
            if entry.file_type().await.is_ok_and(|t|t.is_dir()) && entry.metadata().await.ok()
                .and_then(|m|m.modified().ok()).and_then(|t|t.elapsed().ok()).is_some_and(|age|age>Duration::from_secs(3600)){
                let _=tokio::fs::remove_dir_all(entry.path()).await;
            }
        }
        let ticket=uuid::Uuid::new_v4().to_string();
        let dir=root.join(&ticket);
        tokio::fs::create_dir(&dir).await?;
        let result=self.stage_cached_parts(&entry,&dir).await;
        if let Err(e)=result {let _=tokio::fs::remove_dir_all(&dir).await;return Err(e);}
        Ok(json!({"ticket":ticket,"manifest":dir.join("0.m3u8")}))
    }
    pub(crate) async fn clean_offline_export(&self,ticket:&str)->Result<Value> {
        let id=uuid::Uuid::parse_str(ticket).map_err(|_|PluginError::invalid("无效的临时导出编号"))?;
        let dir=std::env::temp_dir().join("HGhubHLS").join(id.to_string());
        match tokio::fs::remove_dir_all(dir).await {
            Ok(())=>Ok(Value::Null),
            Err(e) if e.kind()==std::io::ErrorKind::NotFound=>Ok(Value::Null),
            Err(e)=>Err(e.into())
        }
    }
    async fn stage_cached_parts(&self,entry:&Stored,dir:&DiskPath)->Result<()> {
        let cache=self.offline_root().join(&entry.id);
        let mut names=HashMap::new();
        if entry.parts.len()>PART_LIMIT || !entry.parts.get(&0).is_some_and(|t|t=="application/vnd.apple.mpegurl") {return Err(unsupported("不完整的 HLS 缓存"));}
        for (&index,kind) in &entry.parts {
            let ext=match kind.as_str(){
                "application/vnd.apple.mpegurl"=>"m3u8","video/mp4"|"application/mp4"|"audio/mp4"=>"mp4",
                "audio/aac"|"audio/aacp"=>"aac","text/vtt"=>"vtt",KEY_PART=>"key",_=>{
                    let mut file=tokio::fs::File::open(cache.join(index.to_string())).await?;
                    let mut header=[0u8;12];let n=file.read(&mut header).await?;
                    if n>=8 && matches!(&header[4..8],b"ftyp"|b"moof"|b"styp"|b"sidx") {"mp4"}
                    else if n>=7 && &header[..6]==b"WEBVTT" {"vtt"}
                    else if n>=2 && header[0]==0xff && (header[1]&0xf6)==0xf0 {"aac"}
                    else {"ts"}
                }
            };
            names.insert(index,format!("{index}.{ext}"));
        }
        for (&index,name) in &names {
            let input=cache.join(index.to_string());let output=dir.join(name);
            if name.ends_with(".m3u8") {
                if tokio::fs::metadata(&input).await?.len()>MAX_RESOURCE as u64 {return Err(unsupported("缓存清单太大"));}
                let text=tokio::fs::read_to_string(input).await?;
                if !can_archive_keys(&text)||text.lines().any(|line|line.trim_start().starts_with("#EXT-X-CONTENT-STEERING")) {return Err(unsupported("此播放清单不能转换"));}
                let rewritten=rewrite_hls(&text,|value,_|{
                    let part=value.strip_prefix("./").and_then(|raw|raw.strip_suffix("?v=0"))
                        .filter(|v|!v.is_empty()&&v.bytes().all(|b|b.is_ascii_digit())).and_then(|i|i.parse::<usize>().ok())
                        .and_then(|i|names.get(&i)).ok_or_else(||unsupported("缓存清单包含非本机链接"))?;
                    Ok(part.clone())
                })?;
                tokio::fs::write(output,rewritten).await?;
            } else if tokio::fs::hard_link(&input,&output).await.is_err() {
                tokio::fs::copy(input,output).await?;
            }
        }
        Ok(())
    }
    pub(crate) fn media_cache_progress(&self,id:&str)->Value {
        json!(self.sessions.offline_progress.lock().unwrap().get(id))
    }
    async fn write_download_art(&self,dir:&DiskPath,name:&str,kind:&str,bytes:&[u8])->Result<()> {
        let _lock=self.sessions.poster_gate.lock().await;
        let tmp=dir.join(format!("{name}.tmp"));
        let mut data=kind.as_bytes().to_vec();
        data.push(b'\n');
        data.extend_from_slice(bytes);
        tokio::fs::write(&tmp,&data).await?;
        tokio::fs::rename(tmp,dir.join(name)).await?;
        Ok(())
    }
    async fn read_download_poster(&self,dir:&DiskPath)->Option<Value> {
        let (kind,bytes)=download_poster_bytes(dir).await?;
        Some(json!(format!("data:{kind};base64,{}",STANDARD.encode(bytes))))
    }
    async fn pin_download_poster(self:&Arc<Self>,dir:&DiskPath,plugin_id:&str,media_id:&str,asset:&Value)->Result<Value>{
        if let Some(cover)=self.read_download_poster(dir).await{return Ok(cover);}
        let shared=self.library_poster(plugin_id,media_id,asset,false).await?;
        let Some((prefix,encoded))=shared.as_str().and_then(|s|s.split_once(',')) else {return Ok(Value::Null);};
        if !prefix.ends_with(";base64")||encoded.len()>COVER_LIMIT.div_ceil(3)*4{return Ok(Value::Null);}
        let bytes=STANDARD.decode(encoded).map_err(|_|PluginError::invalid("无效海报"))?;
        let Some(kind)=super::posters::poster_kind(&bytes) else {return Ok(Value::Null);};
        if bytes.len()>COVER_LIMIT{return Ok(Value::Null);}
        self.write_download_art(dir,"poster",kind,&bytes).await?;
        Ok(shared)
    }
    pub(crate) async fn save_media_cache_still(&self,id:&str,jpeg:&str)->Result<Value>{
        let Some(_)=self.cached_meta(id).await else {return Ok(Value::Null);};
        let dir=self.offline_root().join(id);
        if let Some(cover)=self.read_download_poster(&dir).await{return Ok(cover);}
        if jpeg.len()>250_000{return Err(PluginError::invalid("视频海报太大"));}
        let bytes=STANDARD.decode(jpeg).map_err(|_|PluginError::invalid("无效视频海报"))?;
        if super::posters::poster_kind(&bytes)!=Some("image/jpeg"){return Err(PluginError::invalid("不支持的视频海报"));}
        self.write_download_art(&dir,"still","image/jpeg",&bytes).await?;
        Ok(json!(format!("data:image/jpeg;base64,{jpeg}")))
    }
    pub(crate) async fn media_cache_still(&self,id:&str)->Value {
        let Some(_)=self.cached_meta(id).await else {return Value::Null;};
        let file=self.offline_root().join(id).join("still");
        let Some((kind,bytes))=download_art_bytes(&file).await else {return Value::Null;};
        json!(format!("data:{kind};base64,{}",STANDARD.encode(bytes)))
    }
    pub(crate) async fn media_cache_cover(self:&Arc<Self>,id:&str,asset:&Value)->Result<Value> {
        let Some(entry)=self.cached_meta(id).await else {return Ok(Value::Null);};
        let dir=self.offline_root().join(id);
        if let Some(cover)=self.read_download_poster(&dir).await{return Ok(cover);}
        // Older archives used a raw cover plus a MIME field. Retain those without needing the source.
        if let Some(kind)=entry.cover_type {
            let path=dir.join("cover");
            if tokio::fs::metadata(&path).await.is_ok_and(|m|m.is_file() && m.len()<=COVER_LIMIT as u64) {
                let data=tokio::fs::read(&path).await?;
                if super::posters::poster_kind(&data)==Some(kind.as_str()) {
                    return Ok(json!(format!("data:{kind};base64,{}",STANDARD.encode(data))));
                }
            }
        }
        self.pin_download_poster(&dir,&entry.plugin_id,&entry.media_id,asset).await
    }
    pub(crate) async fn drop_partial_media(&self,plugin:&str,media:&str,list:Option<&str>,episode:&str)->Result<Value> {
        let _gate=self.sessions.offline_gate.lock().await;
        let path=self.offline_root().join(format!(".partial-{}",cache_id(plugin,media,list,episode)));
        match tokio::fs::remove_dir_all(path).await {
            Ok(())=>Ok(Value::Null),
            Err(e) if e.kind()==std::io::ErrorKind::NotFound=>Ok(Value::Null),
            Err(e)=>Err(e.into()),
        }
    }
    pub(crate) async fn save_media_cache(self:&Arc<Self>,session_id:&str,title:&str,label:&str,metadata:&Value) -> Result<Value> {
        let source=self.sessions.sessions.lock().unwrap().get(session_id).cloned()
            .ok_or_else(||PluginError::new("NOT_FOUND","当前集尚未开始播放"))?;
        {
            let mut jobs=self.sessions.offline_progress.lock().unwrap();
            if jobs.contains_key(session_id) {return Err(PluginError::new("RATE_LIMITED","这集正在缓存"));}
            if jobs.len()>=12 {return Err(PluginError::new("RATE_LIMITED","缓存队列已满"));}
            jobs.insert(session_id.into(),Progress{phase:"queued",bytes:0,total_bytes:None,parts:0,total_parts:None});
        }
        let job=Job{sessions:&self.sessions,id:session_id};
        let _gate=tokio::select! {
            biased;
            _=source.cancel.cancelled()=>return Err(PluginError::cancelled()),
            gate=self.sessions.offline_gate.lock()=>gate,
        };
        let input=source.refresh_input.as_ref().filter(|v|v.method=="media.resolvePlayback")
            .ok_or_else(||unsupported("这个视频无法缓存"))?;
        let plugin_id=input.plugin_id.clone();
        let media_id=input.params["mediaId"].as_str().ok_or_else(||PluginError::invalid("缺少作品 ID"))?.to_string();
        let episode_id=input.params["episodeId"].as_str().ok_or_else(||PluginError::invalid("缺少分集 ID"))?.to_string();
        let id=cache_id(&plugin_id,&media_id,input.params["playlistId"].as_str(),&episode_id);
        if let Some(entry)=self.cached_meta(&id).await {
            let _=self.media_cache_cover(&id,&metadata["cover"]).await;
            let mut entry=entry;
            if let Some(detail)=offline_detail(&metadata["detail"],&entry.media_id){
                if entry.detail.as_ref()!=Some(&detail){
                    entry.detail=Some(detail);
                    write_archive_meta(&self.offline_root().join(&id),&entry).await?;
                }
            }
            return Ok(json!(entry));
        }
        let primary=source.resources.lock().unwrap().first().cloned().ok_or_else(PluginError::cancelled)?;
        let archive=self.offline_root();
        let path=archive.join(format!(".partial-{id}"));
        tokio::fs::create_dir_all(&archive).await?;
        let mut stale=tokio::fs::read_dir(&archive).await?;
        while let Some(item)=stale.next_entry().await? {
            if !item.file_name().to_string_lossy().starts_with(".partial-") {continue;}
            let info=item.metadata().await?;
            if info.modified().ok().and_then(|t|t.elapsed().ok()).is_some_and(|age|age>Duration::from_secs(24*3600)){
                let _=tokio::fs::remove_dir_all(item.path()).await;
            }
        }
        tokio::fs::create_dir_all(&path).await?;
        // Persist permitted artwork before opening any video body. A missing poster must not prevent a download.
        job.update(|p|p.phase="poster");
        let cover_type=self.pin_download_poster(&path,&plugin_id,&media_id,&metadata["cover"]).await
            .ok().filter(|v|v.is_string()).map(|_|"download".to_owned());
        let mature=self.meta(&plugin_id).await?.mature;
        let mut entry=Stored{id:id.clone(),mature,plugin_id,media_id,episode_id,playlist_id:input.params["playlistId"].as_str().map(str::to_owned),title:title.chars().take(240).collect(),
            episode_label:label.chars().take(120).collect(),format:if primary.kind=="playlist"{"hls"}else{"progressive"}.into(),
            bytes:0,at:now(),parts:HashMap::new(),description:metadata["description"].as_str().unwrap_or("").chars().take(1600).collect(),
            episode_number:metadata["episodeNumber"].as_u64(),duration_sec:metadata["durationSec"].as_f64().filter(|n|*n>0.0),
            year:metadata["year"].as_u64(),cover_type,detail:offline_detail(&metadata["detail"],input.params["mediaId"].as_str().unwrap_or(""))};
        // An incomplete directory is not listed as playable, but its details survive an interrupted transfer.
        write_archive_meta(&path,&entry).await?;
        let _permit=tokio::select! {
            biased;
            _=source.cancel.cancelled()=>return Err(PluginError::cancelled()),
            permit=MEDIA_TRANSFERS.clone().acquire_owned()=>permit.map_err(|_|PluginError::cancelled())?,
        };
        let mut attempt=0;
        let (total, parts)=loop {
            job.update(|p|p.phase=if attempt==0 {"preparing"} else {"retrying"});
            match self.archive_media_parts(&source,&primary,&job,&path).await {
                Ok(value)=>break value,
                Err(e) if matches!(e.code.as_str(),"NETWORK"|"TIMEOUT") && attempt<2 => {
                    attempt+=1;
                    job.update(|p|p.phase="retrying");
                    tokio::select! {
                        _=source.cancel.cancelled()=>return Err(PluginError::cancelled()),
                        _=tokio::time::sleep(Duration::from_millis(700*attempt))=>{},
                    }
                }
                Err(e)=>{
                    if source.cancel.is_cancelled() {return Err(PluginError::cancelled());}
                    if !temporary_error(&e) {let _=tokio::fs::remove_dir_all(&path).await;}
                    return Err(e);
                }
            }
        };
        if source.cancel.is_cancelled() {return Err(PluginError::cancelled());}
        job.update(|p|p.phase="finishing");
        entry.bytes=total;
        entry.parts=parts;
        entry.at=now();
        write_archive_meta(&path,&entry).await?;
        tokio::fs::rename(&path,archive.join(&id)).await?;
        let _=tokio::fs::remove_file(archive.join(&id).join("resume.json")).await;
        Ok(json!(entry))
    }
    async fn archive_media_parts(self:&Arc<Self>,source:&Arc<Session>,primary:&Resource,job:&Job<'_>,path:&DiskPath)->Result<(u64,HashMap<usize,String>)> {
        let mut state=tokio::fs::read(path.join("resume.json")).await.ok()
            .and_then(|bytes|serde_json::from_slice::<Checkpoint>(&bytes).ok()).unwrap_or_default();
        let is_hls=primary.kind=="playlist";
        let session=Arc::new(Session {
            version:0,refresh_input:None,prepared:Mutex::new(None),playback:AtomicBool::new(false),
            providers:source.providers.clone(), cancel:source.cancel.child_token(),
            resources:Mutex::new(vec![primary.clone()]),expires_at:source.expires_at,
            cache:Default::default(),offline:None,
        });
        let base=MediaSessions::start(self).await?;
        let ticket=uuid::Uuid::new_v4().to_string();
        let prefix=format!("{base}/hpp/{ticket}/");
        let mut index=0; let mut total=0; let mut parts=HashMap::new(); let mut chain=String::new();
        let mut total_parts=None;
        loop {
            if session.cancel.is_cancelled() {return Err(PluginError::cancelled());}
            let resource=session.resources.lock().unwrap().get(index).cloned();
            let Some(resource)=resource else {break;};
            if index>=PART_LIMIT {return Err(unsupported("分片过多，无法完整缓存"));}
            if session.expires_at.is_some_and(|t|t<=now()) {return Err(PluginError::new("AUTH_EXPIRED","播放地址已过期"));}
            for (owner,(_,revision)) in &session.providers {
                if self.revision(owner).await?!=*revision {return Err(PluginError::cancelled());}
            }
            let key_part=resource.kind=="key";
            if resource.transforms.as_object().is_some_and(|x|!x.is_empty()) {
                return Err(unsupported("此线路使用了当前不支持离线保存的播放变换"));
            }
            if network::headers(&resource.headers)?.keys().any(|k|matches!(k.as_str(),"authorization"|"cookie")) {
                return Err(unsupported("此线路需要登录凭据，当前不支持离线保存"));
            }
            let playlist=resource.kind=="playlist";
            let file=path.join(index.to_string());
            let resource_key=fingerprint(&resource);
            let key=format!("{:x}",Sha256::digest(format!("{chain}:{resource_key}")));
            if is_hls && !playlist && !key_part {
                if let Some(saved)=state.segments.get(&index).filter(|s|s.fingerprint==key) {
                    if tokio::fs::metadata(&file).await.is_ok_and(|m|m.is_file()&&m.len()==saved.bytes) {
                        total+=saved.bytes;
                        parts.insert(index,saved.mime.clone());
                        index+=1;
                        job.update(|p|{p.phase="saving";p.bytes=total;p.parts=index;p.total_parts=total_parts;});
                        continue;
                    }
                }
            }
            let mut offset=0;
            let mut incoming=HeaderMap::new();
            if !is_hls {
                if let Some(saved)=state.progressive.as_ref().filter(|s|s.fingerprint==resource_key) {
                    offset=tokio::fs::metadata(&file).await.map(|m|m.len()).unwrap_or(0);
                    if offset>=saved.length {offset=0;}
                    if offset>0 {
                        incoming.insert("range",format!("bytes={offset}-").parse().unwrap());
                        if let Ok(etag)=saved.etag.parse::<HeaderValue>(){incoming.insert("if-range",etag);}else{offset=0;incoming.clear();}
                    }
                }
            }
            let mut result=proxy_upstream(self,&session,&ticket,resource.clone(),Method::GET,incoming,MAX_RESOURCE,false).await?;
            if uncachable(result.headers()){return Err(unsupported("这个片源不允许保存"));}
            if offset>0 && !(result.status()==StatusCode::PARTIAL_CONTENT && state.progressive.as_ref().is_some_and(|s|checked_partial(result.headers(),offset,s))) {
                offset=0;
                if result.status()!=StatusCode::OK {
                    result=proxy_upstream(self,&session,&ticket,resource,Method::GET,HeaderMap::new(),MAX_RESOURCE,false).await?;
                }
            }
            if result.status().is_server_error(){return Err(PluginError::new("NETWORK","片源暂时无法读取"));}
            if (offset==0 && result.status()!=StatusCode::OK) || uncachable(result.headers()) {
                return Err(unsupported("这个片源不允许保存，或未返回完整视频"));
            }
            let mime=result.headers().get("content-type").and_then(|v|v.to_str().ok())
                .unwrap_or("application/octet-stream").split(';').next().unwrap_or("application/octet-stream").to_string();
            if matches!(mime.as_str(),"text/html"|"application/json"){return Err(unsupported("片源没有返回视频文件"));}
            let expected=result.headers().get("content-length").and_then(|v|v.to_str().ok()).and_then(|v|v.parse::<u64>().ok());
            if playlist {
                let bytes=axum::body::to_bytes(result.into_body(),MAX_RESOURCE).await.map_err(|_|unsupported("无法完整读取播放清单"))?;
                let text=std::str::from_utf8(&bytes).map_err(|_|unsupported("无效播放清单"))?;
                if !can_archive_keys(text) {
                    return Err(unsupported("此 HLS 使用受保护或不支持的加密，需要片源提供离线授权"));
                }
                if text.lines().any(|line|line.trim_start().starts_with("#EXT-X-CONTENT-STEERING")) {
                    return Err(unsupported("这个 HLS 依赖在线线路切换，暂不支持离线保存"));
                }
                if !text.contains("#EXT-X-ENDLIST") && !text.contains("#EXT-X-STREAM-INF") {
                    return Err(unsupported("直播或未结束的 HLS 暂不能缓存"));
                }
                let rewritten=rewrite_hls(text,|url,_|{
                    let number=url.strip_prefix(&prefix).and_then(|s|s.split('?').next()).and_then(|s|s.parse::<usize>().ok())
                        .ok_or_else(||unsupported("清单含有无法离线播放的链接"))?;
                    Ok(format!("./{number}?v=0"))
                })?;
                chain=format!("{:x}",Sha256::digest(format!("{key}:{rewritten}")));
                if index==0 && !text.contains("#EXT-X-STREAM-INF") {total_parts=Some(session.resources.lock().unwrap().len());}
                let n=rewritten.len() as u64;
                tokio::fs::write(file,rewritten).await?;
                total+=n;
                parts.insert(index,"application/vnd.apple.mpegurl".into());
            } else if key_part {
                let key=axum::body::to_bytes(result.into_body(),16).await
                    .map_err(|_|unsupported("此 AES-128 片源没有返回可离线播放的标准密钥"))?;
                if key.len()!=16 {return Err(unsupported("此 AES-128 片源没有返回可离线播放的标准密钥"));}
                let digest=Sha256::digest(&key);
                chain=format!("{:x}",Sha256::digest(format!("{chain}:{digest:x}")));
                tokio::fs::write(file,key).await?;
                total+=16;
                parts.insert(index,KEY_PART.into());
            } else {
                let mime=if offset>0 {state.progressive.as_ref().unwrap().mime.clone()} else if index==0 && mime=="application/octet-stream" {"video/mp4".into()} else {mime};
                if offset==0 {
                    if is_hls {state.segments.remove(&index);} else {state.progressive=None;}
                }
                let length=if offset>0 {state.progressive.as_ref().map(|s|s.length)} else {expected};
                let mut file_handle=tokio::fs::OpenOptions::new().create(true).write(true).append(offset>0).truncate(offset==0).open(&file).await?;
                if !is_hls && offset==0 {
                    state.progressive=etag(result.headers()).zip(expected).filter(|(_,n)|*n>0)
                        .map(|(etag,length)|RangeCheckpoint{fingerprint:resource_key,etag:etag.into(),length,mime:mime.clone()});
                }
                checkpoint(path,&state).await?;
                job.update(|p|{p.phase="saving";p.bytes=total+offset;p.total_bytes=if is_hls{None}else{length};p.parts=index;p.total_parts=total_parts;});
                let mut body=result.into_body().into_data_stream();
                let mut count=offset;
                loop {
                    let next=tokio::select! {
                        biased;
                        _=session.cancel.cancelled()=>{
                            file_handle.flush().await?;
                            return Err(PluginError::cancelled());
                        }
                        next=tokio::time::timeout(Duration::from_secs(20),body.next())=>next.map_err(|_|PluginError::timeout())?,
                    };
                    let Some(chunk)=next else {break;};
                    let chunk=chunk.map_err(|_|PluginError::new("NETWORK","缓存传输中断"))?;
                    count+=chunk.len() as u64;
                    file_handle.write_all(&chunk).await?;
                    job.update(|p|p.bytes=total+count);
                }
                if count==0 || length.is_some_and(|n|n!=count){return Err(PluginError::new("NETWORK","视频没有完整下载"));}
                file_handle.flush().await?;
                if is_hls {
                    state.segments.insert(index,PartCheckpoint{fingerprint:key,bytes:count,mime:mime.clone()});
                    checkpoint(path,&state).await?;
                }
                total+=count;
                parts.insert(index,mime);
            }
            index+=1;
            job.update(|p|{p.phase="saving";p.bytes=total;p.parts=index;p.total_parts=total_parts;});
        }
        // Previous playlist variants may leave indexed parts after the current end.
        let mut existing=tokio::fs::read_dir(path).await?;
        while let Some(entry)=existing.next_entry().await? {
            if entry.file_name().to_str().and_then(|s|s.parse::<usize>().ok()).is_some_and(|i|i>=index) {
                tokio::fs::remove_file(entry.path()).await?;
            }
        }
        Ok((total,parts))
    }
    pub(crate) async fn open_media_cache(self:&Arc<Self>,id:&str) -> Result<PreparedMedia> {
        let cached=self.cached_meta(id).await.ok_or_else(||PluginError::new("NOT_FOUND","这个视频已不在本机缓存"))?;
        let base=MediaSessions::start(self).await?;
        let ticket=uuid::Uuid::new_v4().to_string();
        let prepared=PreparedMedia {version:0,session_id:ticket.clone(),url:format!("{base}/hpp/{ticket}/0?v=0"),
            format:cached.format.clone(),provider_id:cached.plugin_id.clone(),
            playback:json!({}),choices:json!({"source":{"pluginId":cached.plugin_id,"servers":[],"streamIndex":0,"streams":[]}})};
        let local=Arc::new(Session {version:0,refresh_input:None,prepared:Mutex::new(Some(prepared.clone())),playback:AtomicBool::new(true),
            providers:Default::default(),cancel:CancellationToken::new(),resources:Mutex::new(vec![]),expires_at:None,
            offline:Some(cached),cache:Default::default()});
        let mut sessions=self.sessions.sessions.lock().unwrap();
        if sessions.len()>=64 {return Err(PluginError::new("RATE_LIMITED","播放会话数量超限"));}
        sessions.insert(ticket,local);
        Ok(prepared)
    }
}
async fn download_poster_bytes(dir:&DiskPath)->Option<(&'static str,Vec<u8>)> {
    download_art_bytes(&dir.join("poster")).await
}
async fn download_art_bytes(path:&DiskPath)->Option<(&'static str,Vec<u8>)> {
    let file=tokio::fs::File::open(path).await.ok()?;
    let limit=(COVER_LIMIT+32) as u64;
    let meta=file.metadata().await.ok()?;
    if !meta.is_file()||meta.len()>limit{return None;}
    let mut data=Vec::with_capacity(meta.len() as usize);
    file.take(limit+1).read_to_end(&mut data).await.ok()?;
    if data.len()>limit as usize{return None;}
    let i=data.iter().position(|b|*b==b'\n')?;
    let bytes=data.split_off(i+1);
    let kind=super::posters::poster_kind(&bytes)?;
    if &data[..i]!=kind.as_bytes(){return None;}
    Some((kind,bytes))
}
pub(super) async fn serve_poster(State(weak):State<Weak<PluginManager>>,Path((ticket,id)):Path<(String,String)>,method:Method)->Response<Body> {
    let result=async {
        let manager=weak.upgrade()?;
        if !valid_id(&id)||ticket!=manager.offline_poster_ticket(&id){return None;}
        let (kind,bytes)=download_poster_bytes(&manager.offline_root().join(id)).await?;
        Some(Response::builder().header("content-type",kind).header("x-content-type-options","nosniff")
            .header("cache-control","private, max-age=300").header("content-length",bytes.len())
            .body(if method==Method::HEAD{Body::empty()}else{Body::from(bytes)}).unwrap())
    }.await;
    result.unwrap_or_else(||Response::builder().status(404).body(Body::empty()).unwrap())
}
pub(super) async fn serve(root:&DiskPath,entry:&Stored,index:usize,method:Method,headers:&HeaderMap) -> Result<Response<Body>> {
    let content_type=entry.parts.get(&index).ok_or_else(||PluginError::new("NOT_FOUND","缓存分片不存在"))?;
    let mut file=tokio::fs::File::open(root.join(&entry.id).join(index.to_string())).await?;
    let size=file.metadata().await?.len();
    let mut response=Response::builder().header("content-type",if content_type==KEY_PART{"application/octet-stream"}else{content_type}).header("accept-ranges","bytes");
    if content_type==KEY_PART {response=response.header("cache-control","no-store");}
    let Some((start,end))=parse_cached_range(headers,size) else {
        return Ok(response.status(416).header("content-range",format!("bytes */{size}")).body(Body::empty()).unwrap());
    };
    if headers.contains_key("range") {response=response.status(206).header("content-range",format!("bytes {start}-{end}/{size}"));}
    let count=end-start+1;
    response=response.header("content-length",count);
    if method==Method::HEAD {return Ok(response.body(Body::empty()).unwrap());}
    file.seek(std::io::SeekFrom::Start(start)).await?;
    let stream=futures_util::stream::try_unfold(file.take(count),|mut reader|async move {
        let mut data=vec![0u8;64*1024];
        let n=reader.read(&mut data).await?;
        if n==0 {return Ok::<_,std::io::Error>(None);}
        data.truncate(n);
        Ok(Some((data,reader)))
    });
    Ok(response.body(Body::from_stream(stream)).unwrap())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn supports_seek_and_rejects_multi_ranges(){
        let mut h=HeaderMap::new();
        for (range,want) in [("bytes=3-4",Some((3,4))),("bytes=-2",Some((8,9))),("bytes=5-",Some((5,9))),("bytes=20-",None),("bytes=0-3,5-7",None)] {
            h.insert("range",range.parse().unwrap());assert_eq!(parse_cached_range(&h,10),want);
        }
    }
    #[test] fn does_not_cache_protected_playlists(){
        assert!(can_archive_keys("#EXTM3U\n#EXT-X-KEY:URI=\"a,b\",METHOD=AES-128\n#EXT-X-KEY:METHOD=NONE"));
        assert!(!can_archive_keys("#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES,KEYFORMAT=\"com.apple.streamingkeydelivery\",URI=\"a\""));
        assert!(!can_archive_keys("#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,KEYFORMAT=\"not-identity\",URI=\"a\""));
        let mut h=HeaderMap::new();h.insert("cache-control","public, NO-STORE".parse().unwrap());assert!(uncachable(&h));
        assert_ne!(cache_id("a","x",None,"1"),cache_id("b","x",None,"1"));
    }
}
