//! Host-owned library, independent of plugin storage and installation lifetime.
use crate::{
    model,
    store::{atomic_write, now},
    PluginError, Result,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, BTreeSet},
    path::PathBuf,
    sync::Mutex,
};

#[derive(Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct Data {
    entries: BTreeMap<String, Value>,
    progress: BTreeMap<String, Value>,
    #[serde(default)]
    associations: BTreeMap<String, BTreeSet<String>>,
}
pub struct Library {
    path: PathBuf,
    data: Mutex<Data>,
}
fn key(parts: &[&str]) -> String {
    serde_json::to_string(parts).unwrap()
}
fn ident<'a>(v: &'a Value, k: &str) -> Result<&'a str> {
    v[k].as_str()
        .filter(|s| !s.is_empty() && s.len() <= 256)
        .ok_or_else(|| PluginError::invalid(format!("{k} 标识无效")))
}
fn flag(v: &Value, k: &str) -> Result<Option<bool>> {
    v.get(k)
        .map(|v| {
            v.as_bool()
                .ok_or_else(|| PluginError::invalid(format!("{k} 必须为布尔值")))
        })
        .transpose()
}
fn watched(row: &Value) -> bool {
    row["watched"] == true || row["completed"] == true
}
fn opened(row: &Value) -> bool {
    row["played"] == true || watched(row) || row["positionSec"].as_f64().is_some_and(|n| n > 0.0)
}
fn progress_key(p: &Value) -> Result<String> {
    let playlist = if p.get("playlistId").is_some() {
        Some(ident(p, "playlistId")?)
    } else {
        None
    };
    Ok(serde_json::to_string(&json!([
        ident(p, "pluginId")?,
        ident(p, "mediaId")?,
        playlist,
        ident(p, "episodeId")?
    ]))
    .unwrap())
}
impl Library {
    pub fn open(path: PathBuf) -> Result<Self> {
        let data = if path.exists() {
            serde_json::from_slice(&std::fs::read(&path)?)
                .map_err(|_| PluginError::internal("本地片库损坏，原文件已保留"))?
        } else {
            Data::default()
        };
        Ok(Self {
            path,
            data: Mutex::new(data),
        })
    }
    pub fn operation(&self, action: &str, p: &Value) -> Result<Value> {
        let mut lock = self
            .data
            .lock()
            .map_err(|_| PluginError::internal("片库锁不可用"))?;
        if matches!(action, "progress.watched" | "progress.opened") {
            let plugin = ident(p, "pluginId")?;
            let media = ident(p, "mediaId")?;
            return Ok(Value::Array(lock.progress.values().filter(|row|
                row["pluginId"] == plugin && row["mediaId"] == media && if action == "progress.opened" { opened(row) } else { watched(row) }
            ).map(|row| json!({"playlistId":row["playlistId"],"episodeId":row["episodeId"]})).collect()));
        }
        let mut data = lock.clone();
        let out = match action {
            "list" => json!(data.entries.values().collect::<Vec<_>>()),
            "get" => data
                .entries
                .get(&key(&[ident(p, "pluginId")?, ident(p, "mediaId")?]))
                .cloned()
                .unwrap_or(Value::Null),
            "sources.get" => {
                let k = key(&[ident(p, "pluginId")?, ident(p, "mediaId")?]);
                json!(data
                    .associations
                    .get(&k)
                    .into_iter()
                    .flatten()
                    .filter(|other| **other != k)
                    .filter_map(|other| data.entries.get(other))
                    .collect::<Vec<_>>())
            }
            "sources.link" => {
                // Validate the entire pair before changing either entry or its associations.
                let pair = ["from", "to"].map(|side| -> Result<(String, &str, Value)> {
                    let plugin = ident(&p[side], "pluginId")?;
                    let item = model::media_item(p[side]["item"].clone(), true)
                        .map_err(|_| PluginError::invalid(format!("{side} 片库条目无效")))?;
                    let k = key(&[plugin, ident(&item, "id")?]);
                    Ok((k, plugin, item))
                });
                let [from, to] = pair;
                let from = from?;
                let to = to?;
                if from.0 == to.0 {
                    return Err(PluginError::invalid("不能关联同一个来源条目"));
                }
                let mut group = BTreeSet::from([from.0.clone(), to.0.clone()]);
                for k in [&from.0, &to.0] {
                    if let Some(existing) = data.associations.get(k) {
                        group.extend(existing.iter().cloned());
                    }
                }
                for (k, plugin, item) in [from, to] {
                    let entry = data.entries.entry(k).or_insert_with(|| json!({
                        "pluginId":plugin,"mediaId":item["id"],"favorite":false,"tracking":false,"updatedAt":now()
                    }));
                    entry["item"] = item;
                }
                for k in &group {
                    data.associations.insert(k.clone(), group.clone());
                }
                Value::Null
            }
            "migration.export" => json!({
                "library": data.entries.values().collect::<Vec<_>>(),
                "history": data.progress.values().collect::<Vec<_>>()
            }),
            "migration.import" => {
                let items=p["items"].as_array().filter(|v|v.len()<=100_000)
                    .ok_or_else(||PluginError::invalid("片库迁移清单格式无效"))?;
                let history=p.get("history").map(|rows|rows.as_array().filter(|v|v.len()<=100_000)
                    .ok_or_else(||PluginError::invalid("播放记录迁移清单格式无效"))).transpose()?;
                let clean_progress=|row:&Value,plugin:&str,id:&str|->Result<Value>{
                    let seconds=|k:&str|row[k].as_f64().filter(|n|n.is_finite()&&*n>=0.0);
                    let episode=ident(row,"episodeId")?;
                    let pos=seconds("positionSec").ok_or_else(||PluginError::invalid("播放位置无效"))?;
                    let at=row["at"].as_u64().ok_or_else(||PluginError::invalid("播放时间无效"))?;
                    let mut progress=json!({"pluginId":plugin,"mediaId":id,"episodeId":episode,"positionSec":pos,"at":at});
                    if row.get("playlistId").is_some(){progress["playlistId"]=json!(ident(row,"playlistId")?);}
                    if let Some(d)=seconds("durationSec"){progress["durationSec"]=json!(d);}
                    if let Some(n)=seconds("episodeNumber"){progress["episodeNumber"]=json!(n);}
                    if let Some(done)=flag(row,"completed")?{progress["completed"]=json!(done);}
                    if flag(row,"watched")?==Some(true)||progress["completed"]==true{progress["watched"]=json!(true);}
                    if flag(row,"played")?==Some(true){progress["played"]=json!(true);}
                    Ok(progress)
                };
                let mut imported=0;
                let mut progress_rows=Vec::new();
                let mut incoming_entries=BTreeSet::new();
                for row in items {
                    let plugin=ident(row,"pluginId")?;
                    let item=model::media_item(row["item"].clone(),true)?;
                    let id=ident(&item,"id")?.to_owned();
                    let favorite=flag(row,"favorite")?.unwrap_or(false);
                    let tracking=flag(row,"tracking")?.unwrap_or(false);
                    let k=key(&[plugin,&id]);
                    if !data.entries.contains_key(&k){incoming_entries.insert(k.clone());}
                    let entry=data.entries.entry(k).or_insert_with(||json!({"pluginId":plugin,"mediaId":id,"item":item,"favorite":false,"tracking":false,"updatedAt":now()}));
                    if favorite {entry["favorite"]=json!(true);}
                    if tracking {entry["tracking"]=json!(true);}
                    if entry["latestLabel"].is_null(){
                        if let Some(label)=row["latestLabel"].as_str(){entry["latestLabel"]=json!(label.chars().take(200).collect::<String>());}
                    }
                    if let Some(progress)=row.get("lastProgress"){progress_rows.push(clean_progress(progress,plugin,&id)?);}
                    imported+=1;
                }
                for row in history.into_iter().flatten(){
                    progress_rows.push(clean_progress(row,ident(row,"pluginId")?,ident(row,"mediaId")?)?);
                }
                for mut progress in progress_rows{
                    let k=key(&[ident(&progress,"pluginId")?,ident(&progress,"mediaId")?]);
                    let Some(entry)=data.entries.get_mut(&k) else {return Err(PluginError::invalid("播放记录缺少作品资料"));};
                    let at=progress["at"].as_u64().expect("validated above");
                    let pkey=progress_key(&progress)?;
                    let local=data.progress.get(&pkey);
                    let incoming_watched=watched(&progress);
                    let incoming_opened=opened(&progress);
                    if local.is_some_and(watched){progress["watched"]=json!(true);}
                    if local.is_some_and(|old| old["played"]==true || (opened(old)&&!opened(&progress))){progress["played"]=json!(true);}
                    if local.and_then(|v|v["at"].as_u64()).is_none_or(|current|at>current){
                        data.progress.insert(pkey,progress.clone());
                    }else{
                        let existing=data.progress.get_mut(&pkey).expect("present");
                        if incoming_watched{existing["watched"]=json!(true);}
                        if incoming_opened&&!opened(existing){existing["played"]=json!(true);}
                    }
                    if entry["lastProgress"]["at"].as_u64().is_none_or(|current| at>current){
                        entry["updatedAt"]=json!(at);
                        entry["lastProgress"]=progress;
                    }
                }
                // Library metadata travelling only to identify an episode must not create
                // a new item if the data contained no saved status or valid progress.
                data.entries.retain(|k,entry|!incoming_entries.contains(k)||
                    entry["tracking"]==true||entry["favorite"]==true||!entry["lastProgress"].is_null());
                json!(imported)
            }
            "put" => {
                let plugin = ident(p, "pluginId")?;
                let item = model::media_item(p["item"].clone(), true)
                    .map_err(|_| PluginError::invalid("片库条目无效"))?;
                let id = ident(&item, "id")?;
                let k = key(&[plugin, id]);
                let mut entry=data.entries.get(&k).cloned().unwrap_or_else(||json!({"pluginId":plugin,"mediaId":id,"favorite":false,"tracking":false,"updatedAt":now()}));
                entry["item"] = item;
                entry["updatedAt"] = json!(now());
                for f in ["favorite", "tracking"] {
                    if let Some(value) = flag(p, f)? {
                        entry[f] = json!(value);
                    }
                }
                if let Some(v) = p.get("latestLabel") {
                    entry["latestLabel"] = json!(v
                        .as_str()
                        .ok_or_else(|| PluginError::invalid("latestLabel 必须为文本"))?
                        .chars()
                        .take(200)
                        .collect::<String>());
                }
                data.entries.insert(k, entry.clone());
                entry
            }
            "progress.set" => {
                let plugin = ident(p, "pluginId")?;
                let media = ident(p, "mediaId")?;
                let playlist = if p.get("playlistId").is_some() {
                    Some(ident(p, "playlistId")?)
                } else {
                    None
                };
                let episode = ident(p, "episodeId")?;
                for field in ["positionSec", "durationSec"] {
                    if (field == "positionSec" || p.get(field).is_some())
                        && !p[field].as_f64().is_some_and(|n| n.is_finite() && n >= 0.0)
                    {
                        return Err(PluginError::invalid(format!("{field} 必须为非负秒数")));
                    }
                }
                let k = key(&[plugin, media]);
                let mut progress = json!({"pluginId":plugin,"mediaId":media,"episodeId":episode,"positionSec":p["positionSec"],"at":now()});
                if let Some(playlist) = playlist {
                    progress["playlistId"] = json!(playlist);
                }
                if let Some(v) = p.get("durationSec") {
                    progress["durationSec"] = v.clone();
                }
                if let Some(done) = flag(p, "completed")? {
                    progress["completed"] = json!(done);
                }
                let episode_key = progress_key(p)?;
                if flag(p, "played")? == Some(true) || data.progress.get(&episode_key).is_some_and(opened) {
                    progress["played"] = json!(true);
                }
                if watched(&progress) || data.progress.get(&episode_key).is_some_and(watched) {
                    progress["watched"] = json!(true);
                }
                if let Some(v) = p.get("episodeNumber") {
                    if !v.as_f64().is_some_and(|n| n.is_finite() && n >= 0.0) {
                        return Err(PluginError::invalid("episodeNumber 必须为非负数字"));
                    }
                    progress["episodeNumber"] = v.clone();
                }
                if let Some(e) = data.entries.get_mut(&k) {
                    e["lastProgress"] = progress.clone();
                    e["updatedAt"] = json!(now());
                } else {
                    return Err(PluginError::invalid("请先保存片库条目"));
                }
                data.progress.insert(episode_key, progress.clone());
                progress
            }
            "progress.get" => data
                .progress
                .get(&progress_key(p)?)
                .cloned()
                .unwrap_or(Value::Null),
            "history.clear" => {
                data.progress.clear();
                for e in data.entries.values_mut() {
                    e.as_object_mut().unwrap().remove("lastProgress");
                }
                Value::Null
            }
            "history.remove" => {
                let items = p["items"].as_array()
                    .ok_or_else(|| PluginError::invalid("items 必须为作品数组"))?;
                if items.is_empty() || items.len() > 500 {
                    return Err(PluginError::invalid("一次选择 1–500 部作品"));
                }
                let selected = items.iter().map(|item| {
                    Ok(key(&[ident(item, "pluginId")?, ident(item, "mediaId")?]))
                }).collect::<Result<BTreeSet<_>>>()?;
                data.progress.retain(|_, progress| {
                    !selected.contains(&key(&[progress["pluginId"].as_str().unwrap(), progress["mediaId"].as_str().unwrap()]))
                });
                for k in selected {
                    if let Some(entry) = data.entries.get_mut(&k) {
                        entry.as_object_mut().unwrap().remove("lastProgress");
                    }
                }
                Value::Null
            }
            _ => return Err(PluginError::new("UNSUPPORTED", "未知片库操作")),
        };
        if !matches!(action, "list" | "get" | "progress.get" | "progress.watched" | "sources.get" | "migration.export") {
            atomic_write(&self.path, &serde_json::to_vec(&data).unwrap())?;
            *lock = data;
        }
        Ok(out)
    }
}
