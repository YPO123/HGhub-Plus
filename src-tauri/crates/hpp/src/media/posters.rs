//! Small, device-local artwork cache for the library. Never stores source URLs or credentials.
use super::*;
use base64::engine::general_purpose::STANDARD;
use sha2::{Digest, Sha256};
use std::path::Path as DiskPath;

const LIMIT: u64 = 500_000_000;
const MAX_POSTER: usize = 4 * 1024 * 1024;
const KINDS: &[&str] = &["image/jpeg", "image/png", "image/webp", "image/avif", "image/gif"];

fn data_url(kind: &str, bytes: &[u8]) -> Value {
    json!(format!("data:{kind};base64,{}", STANDARD.encode(bytes)))
}

fn poster_key(plugin_id: &str, media_id: &str) -> String {
    format!("{:x}", Sha256::digest(json!([plugin_id, media_id]).to_string()))
}
pub(super) fn poster_kind(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(&[0xff, 0xd8, 0xff]) { Some("image/jpeg") }
    else if bytes.starts_with(b"\x89PNG\r\n\x1a\n") { Some("image/png") }
    else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") { Some("image/gif") }
    else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") { Some("image/webp") }
    else if matches!(bytes.get(4..12), Some(b"ftypavif" | b"ftypavis")) { Some("image/avif") }
    else { None }
}

async fn make_room(dir: &DiskPath, key: &str, incoming: u64, limit: u64, ranks: &HashMap<String, usize>) -> Result<bool> {
    let rank = *ranks.get(key).unwrap_or(&usize::MAX);
    let mut files = tokio::fs::read_dir(dir).await?;
    let mut used = incoming;
    let mut items = Vec::new();
    while let Some(file) = files.next_entry().await? {
        if !file.file_type().await?.is_file() { continue; }
        let name=file.file_name();
        let Some(name)=name.to_str() else { continue; };
        if name == key { continue; }
        let metadata = file.metadata().await?;
        used = used.saturating_add(metadata.len());
        let row = *ranks.get(name).unwrap_or(&usize::MAX);
        if row >= rank { items.push((std::cmp::Reverse(row), metadata.modified()?, file.path(), metadata.len())); }
    }
    items.sort_unstable();
    let mut remove = Vec::new();
    for (_, _, path, len) in items {
        if used <= limit { break; }
        remove.push(path);
        used -= len;
    }
    if used > limit { return Ok(false); }
    for path in remove { tokio::fs::remove_file(path).await?; }
    Ok(true)
}

impl PluginManager {
    pub(crate) fn order_library_posters(&self, rows:&Value) -> Result<Value> {
        let list=rows.as_array().ok_or_else(||PluginError::invalid("无效海报排序"))?;
        if list.len()>20_000 { return Err(PluginError::invalid("海报排序过长")); }
        let mut ranks=HashMap::new();
        for row in list {
            let Some(id)=row[0].as_str().filter(|v|v.len()<=240) else {continue;};
            let Some(media)=row[1].as_str().filter(|v|v.len()<=240) else {continue;};
            let Some(rank)=row[2].as_u64().filter(|v|*v<20000) else {continue;};
            ranks.insert(poster_key(id,media),rank as usize);
        }
        *self.sessions.poster_ranks.lock().unwrap()=ranks;
        Ok(Value::Null)
    }

    pub(crate) async fn library_posters_size(&self) -> Result<u64> {
        let _lock = self.sessions.poster_gate.lock().await;
        let mut files = match tokio::fs::read_dir(self.root.join("library-poster-cache")).await {
            Ok(files) => files,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(0),
            Err(e) => return Err(e.into()),
        };
        let mut bytes = 0_u64;
        while let Some(file) = files.next_entry().await? {
            if file.file_type().await?.is_file() {
                bytes = bytes.saturating_add(file.metadata().await?.len());
            }
        }
        Ok(bytes)
    }

    pub(crate) async fn clear_library_posters(&self) -> Result<Value> {
        let dir = self.root.join("library-poster-cache");
        let _lock = self.sessions.poster_gate.lock().await;
        self.sessions.poster_cache_epoch.fetch_add(1, Ordering::Relaxed);
        match tokio::fs::remove_dir_all(dir).await {
            Ok(()) => Ok(Value::Null),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Value::Null),
            Err(e) => Err(e.into()),
        }
    }

    pub(crate) async fn library_poster(self: &Arc<Self>, plugin_id: &str, media_id: &str, asset: &Value, warm_only: bool) -> Result<Value> {
        let epoch = self.sessions.poster_cache_epoch.load(Ordering::Relaxed);
        let dir = self.root.join("library-poster-cache");
        let key = poster_key(plugin_id,media_id);
        let path = dir.join(&key);
        {
            let _lock = self.sessions.poster_gate.lock().await;
            if let Ok(bytes) = tokio::fs::read(&path).await {
                if let Some(i) = bytes.iter().position(|b| *b == b'\n') {
                    if let Ok(kind) = std::str::from_utf8(&bytes[..i]) {
                        if KINDS.contains(&kind) && poster_kind(&bytes[i+1..])==Some(kind) {
                            if let Ok(file) = std::fs::File::open(&path) {
                                let _ = file.set_times(std::fs::FileTimes::new().set_modified(std::time::SystemTime::now()));
                            }
                            return Ok(if warm_only {json!(true)} else {data_url(kind, &bytes[i+1..])});
                        }
                    }
                }
            }
        }
        if asset.is_null() { return Ok(Value::Null); }
        let _permit = IMAGE_TRANSFERS.acquire().await.map_err(|_| PluginError::cancelled())?;
        let meta = self.meta(plugin_id).await?;
        let asset = crate::model::resource(asset.clone(), meta.allow_insecure_http)?;
        let mut asset = match asset.as_str() { Some(url) => json!({"url":url}), None => asset };
        let headers = effective_headers(&meta, &asset["headers"])?;
        if network::headers(&headers)?.keys().any(|key| matches!(key.as_str(), "authorization" | "cookie")) {
            return Ok(Value::Null);
        }
        asset["transforms"] = json!({"image":asset["transform"]});
        let image = resource(plugin_id, &asset, headers, "image")?;
        let session = Arc::new(Session {
            version:0, refresh_input:None, prepared:Mutex::new(None), playback:AtomicBool::new(false),
            providers:BTreeMap::from([(plugin_id.into(), (self.network(plugin_id).await?, self.revision(plugin_id).await?))]),
            cancel:self.sessions.shutdown.child_token(), resources:Mutex::new(vec![]),
            expires_at:None, cache:Default::default(), offline:None,
        });
        let transfer = async {
            let r = proxy_upstream(self, &session, "library-poster", image, Method::GET, HeaderMap::new(), MAX_POSTER, false).await?;
            if r.status() != StatusCode::OK || offline::uncachable(r.headers()) {
                return Ok::<_, PluginError>(None);
            }
            let bytes = axum::body::to_bytes(r.into_body(), MAX_POSTER).await
                .map_err(|_| PluginError::invalid("封面超出缓存大小限制"))?;
            Ok(poster_kind(&bytes).map(|kind|(kind,bytes)))
        };
        let Some((kind, bytes)) = tokio::time::timeout(Duration::from_secs(6), transfer).await.map_err(|_| PluginError::timeout())?? else { return Ok(Value::Null); };
        let mut data = kind.as_bytes().to_vec();
        data.push(b'\n');
        data.extend_from_slice(&bytes);
        let _lock = self.sessions.poster_gate.lock().await;
        if epoch != self.sessions.poster_cache_epoch.load(Ordering::Relaxed) {
            return Ok(if warm_only { json!(false) } else { data_url(kind, &bytes) });
        }
        tokio::fs::create_dir_all(&dir).await?;
        let tmp = path.with_extension("tmp");
        let ranks=self.sessions.poster_ranks.lock().unwrap().clone();
        let stored=make_room(&dir, &key, data.len() as u64, LIMIT, &ranks).await?;
        if stored {
            tokio::fs::write(&tmp, &data).await?;
            tokio::fs::rename(tmp, path).await?;
        }
        Ok(if warm_only {json!(stored)} else {data_url(kind, &bytes)})
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn clears_only_temporary_library_artwork() {
        let root = tempfile::tempdir().unwrap();
        let manager = PluginManager::open(root.path().to_path_buf()).unwrap();
        let temp = root.path().join("library-poster-cache");
        let download = root.path().join("completed-media-cache").join("episode");
        tokio::fs::create_dir_all(&temp).await.unwrap();
        tokio::fs::create_dir_all(&download).await.unwrap();
        tokio::fs::write(temp.join("some-artwork"), b"temporary poster").await.unwrap();
        let protected = [download.join("0"), download.join("poster"), root.path().join("prefs-fixture")];
        for path in &protected { tokio::fs::write(path, b"keep").await.unwrap(); }

        assert_eq!(manager.library_posters_size().await.unwrap(), b"temporary poster".len() as u64);
        manager.clear_library_posters().await.unwrap();
        assert_eq!(manager.library_posters_size().await.unwrap(), 0);
        assert!(!temp.exists());
        for path in &protected { assert_eq!(tokio::fs::read(path).await.unwrap(), b"keep"); }
        manager.clear_library_posters().await.unwrap(); // Repeated taps are safe when there is nothing to clear.
    }

    #[tokio::test]
    async fn evicts_least_recently_used_poster_without_touching_downloads() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("posters");
        tokio::fs::create_dir(&dir).await.unwrap();
        let outside = root.path().join("video");
        tokio::fs::write(&outside, b"keep").await.unwrap();
        let old = dir.join("old");
        let new = dir.join("new");
        for path in [&old, &new] { tokio::fs::write(path, b"1234").await.unwrap(); }
        std::fs::File::open(&old).unwrap().set_times(std::fs::FileTimes::new().set_modified(std::time::UNIX_EPOCH)).unwrap();
        assert!(make_room(&dir, "new-incoming", 5, 10, &HashMap::new()).await.unwrap());
        assert!(!old.exists() && new.exists() && outside.exists());
    }
    #[tokio::test]
    async fn preserve_top_of_every_list_before_recent_bottom_row() {
        let root=tempfile::tempdir().unwrap();
        let dir=root.path();
        for name in ["top","bottom"] { tokio::fs::write(dir.join(name),b"1234").await.unwrap(); }
        let ranks=HashMap::from([("top".into(),0),("middle".into(),8),("bottom".into(),30),("last".into(),60)]);
        assert!(!make_room(dir,"last",4,8,&ranks).await.unwrap());
        assert!(make_room(dir,"middle",4,8,&ranks).await.unwrap());
        assert!(dir.join("top").exists() && !dir.join("bottom").exists());
        assert_eq!(poster_kind(b"GIF89a123"),Some("image/gif"));
        assert_eq!(poster_kind(b"<html>error"),None);
    }

}
