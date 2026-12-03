use futures_util::StreamExt;
use axum::{body::{Body,Bytes}, http::{HeaderMap,Response}, routing::get, Router};
use hghub_hpp::PluginManager;
use serde_json::{json, Value};
use std::{sync::{Arc,atomic::{AtomicUsize,Ordering}},time::Duration};

async fn ipc(manager:&Arc<PluginManager>,name:&str,params:Value)->hghub_hpp::Result<Value>{
    hghub_hpp::ipc::dispatch(manager,name.into(),params).await
}
#[tokio::test]
async fn completed_cache_plays_after_origin_shutdown_and_survives_reopen() {
    let listener=tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base=format!("http://{}",listener.local_addr().unwrap());
    let resumed=Arc::new(AtomicUsize::new(0));
    let resumes=resumed.clone();
    let vod_parts=Arc::new(AtomicUsize::new(0));
    let part_calls=vod_parts.clone();
    let vod_retry=Arc::new(AtomicUsize::new(0));
    let retried=vod_retry.clone();
    let preview_count=Arc::new(AtomicUsize::new(0));
    let counted=preview_count.clone();
    let private_count=Arc::new(AtomicUsize::new(0));
    let private_hits=private_count.clone();
    let cover_hits=Arc::new(AtomicUsize::new(0));
    let cover_requests=cover_hits.clone();
    let video_hits=Arc::new(AtomicUsize::new(0));
    let video_requests=video_hits.clone();
    let first_cover=cover_hits.clone();
    let app=Router::new()
        .route("/probe",get(move ||{let count=counted.clone();async move{
            count.fetch_add(1,Ordering::SeqCst);
            Response::builder().header("content-type","video/mp4").body(Body::from("preview-packet")).unwrap()
        }}))
        .route("/probe-no-store",get(move ||{let count=private_hits.clone();async move{
            count.fetch_add(1,Ordering::SeqCst);
            Response::builder().header("content-type","video/mp4").header("cache-control","no-store").body(Body::from("preview-packet")).unwrap()
        }}))
        .route("/resume",get(move |headers:HeaderMap|{let resumes=resumes.clone();async move{
            if let Some(range)=headers.get("range").and_then(|v|v.to_str().ok()) {
                assert_eq!(headers.get("if-range").unwrap(),"\"stable\"");
                let start=range.strip_prefix("bytes=").unwrap().trim_end_matches('-').parse::<usize>().unwrap();
                assert!(start>0 && start<18);
                resumes.fetch_add(1,Ordering::SeqCst);
                return Response::builder().status(206).header("etag","\"stable\"")
                    .header("content-type","video/mp4").header("content-range",format!("bytes {start}-17/18"))
                    .body(Body::from(&b"0000ftyp0123456789"[start..])).unwrap();
            }
            let stream=futures_util::stream::unfold(0,|step|async move{
                if step==0 {Some((Ok(Bytes::from_static(b"0000ftyp")),1))}
                else if step==1 {tokio::time::sleep(Duration::from_millis(90)).await;Some((Err(std::io::Error::new(std::io::ErrorKind::ConnectionReset,"fixture disconnect")),2))}
                else {None}
            });
            Response::builder().header("etag","\"stable\"").header("content-length","18")
                .header("content-type","video/mp4").body(Body::from_stream(stream)).unwrap()
        }}))
        .route("/cover",get(move ||{let hits=cover_requests.clone();async move{hits.fetch_add(1,Ordering::SeqCst);Response::builder().header("content-type","image/gif").body(Body::from(&b"GIF89a\x01\x00\x01\x00\x80\x00\x00\x00\x00\x00\xff\xff\xff!\xf9\x04\x01\x00\x00\x00\x00,\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02D\x01\x00;"[..])).unwrap()}}))
        .route("/vod-retry",get(||async{"#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\n/part-one\n#EXTINF:4,\n/part-two\n#EXT-X-ENDLIST\n"}))
        .route("/part-one",get(move ||{let calls=part_calls.clone();async move{calls.fetch_add(1,Ordering::SeqCst);"one"}}))
        .route("/part-two",get(move ||{let calls=retried.clone();async move{let status=if calls.fetch_add(1,Ordering::SeqCst)==0 {503}else{200};Response::builder().status(status).body(Body::from("two")).unwrap()}}))
        .route("/clip",get(move ||{let (covers,videos)=(first_cover.clone(),video_requests.clone());async move{
            assert!(covers.load(Ordering::SeqCst)>0,"download artwork must be fetched before its video body");
            videos.fetch_add(1,Ordering::SeqCst);
            Response::builder().header("content-type","video/mp4").header("cache-control","private, max-age=120").body(Body::from("0000ftyp0123456789")).unwrap()}}))
        .route("/vod",get(||async{"#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\n/segment\n#EXT-X-ENDLIST\n"}))
        .route("/segment",get(||async{"segment-payload"}))
        .route("/blocked",get(||async{Response::builder().header("cache-control","private").header("cache-control","no-store").body(Body::from("blocked")).unwrap()}))
        .route("/encrypted",get(||async{"#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES,KEYFORMAT=\"com.apple.streamingkeydelivery\",URI=\"/segment\"\n#EXTINF:4,\n/segment\n#EXT-X-ENDLIST\n"}))
        .route("/aes",get(||async{"#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXT-X-KEY:METHOD=AES-128,URI=\"/key\"\n#EXTINF:4,\n/segment\n#EXT-X-ENDLIST\n"}))
        .route("/key",get(||async{Response::builder().header("content-type","application/octet-stream").body(Body::from(&b"0123456789abcdef"[..])).unwrap()}))
        .route("/aes-blocked",get(||async{"#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXT-X-KEY:METHOD=AES-128,URI=\"/blocked\"\n#EXTINF:4,\n/segment\n#EXT-X-ENDLIST\n"}));
    let server=tokio::spawn(async move{axum::serve(listener,app).await.unwrap()});
    let directory=tempfile::tempdir().unwrap();
    let root=directory.path().to_path_buf();
    let m=Arc::new(PluginManager::with_mode(root.clone(),Some(false)).unwrap());
    m.import_code(format!(r#"
       export const meta={{id:'fixture.offline',name:'Offline',version:'1.0.0',protocol:1,allowInsecureHttp:true}};
       export default()=>({{media:{{getDetail(){{return {{id:'title',title:'Fixture',playlists:[]}};}},resolvePlayback(input){{
       return {{streams:[{{url:'{base}/'+input.episodeId,format:['vod','encrypted','vod-retry','aes','aes-blocked'].includes(input.episodeId)?'hls':'progressive'}}]}};
       }}}}}});
    "#),None,false).await.unwrap();
    for (episode,counter,expected) in [("probe",preview_count,1),("probe-no-store",private_count,2)] {
        let p=m.prepare_media("fixture.offline",json!({"mediaId":"probe","episodeId":episode,"reason":"preload","codecs":[]}),0,None,format!("preview-{episode}")).await.unwrap();
        let client=reqwest::Client::new();
        for attempt in 0..2 {
            if attempt==1 {ipc(&m,"media.activity",json!({"sessionId":p.session_id,"version":0,"playing":true})).await.unwrap();}
            assert_eq!(client.get(&p.url).send().await.unwrap().bytes().await.unwrap(), "preview-packet");
        }
        assert_eq!(counter.load(Ordering::SeqCst),expected,"repeat requests follow the preview cache policy");
        ipc(&m,"media.release",json!({"sessionId":p.session_id})).await.unwrap();
    }
    let mut keys=Vec::new();
    for ep in ["clip","vod","blocked","encrypted","resume","vod-retry","aes","aes-blocked"] {
        let prepared=m.prepare_media("fixture.offline",json!({"mediaId":"title","playlistId":"main","episodeId":ep,"reason":"play","codecs":[]}),0,None,format!("test-{ep}")).await.unwrap();
        let managing=m.clone();
        let sid=prepared.session_id.clone();
        let cover=format!("{base}/cover");
        let detail=json!({"id":"title","title":"Fixture","description":"Local synopsis","tags":["Drama"],"score":9.2,"episodeCount":8,
            "cover":{"url":"https://example.invalid/private-cover","headers":{"Authorization":"fixture-only"}},
            "playlists":[{"id":"main","next":"fixture-private-cursor","episodes":[{"id":"resume","index":2,"label":"Episode two",
            "thumbnail":"https://example.invalid/private-thumb"}]}]});
        let handle=tokio::spawn(async move{ipc(&managing,"media.offline.save",json!({"sessionId":sid,"title":"Fixture","episodeLabel":ep,"metadata":{"cover":cover,"description":"Local synopsis","episodeNumber":2,"year":2026,"detail":detail}})).await});
        if ep=="resume"{
            let mut saw_progress=false;
            for _ in 0..20 {
                let p=ipc(&m,"media.offline.progress",json!({"sessionId":prepared.session_id})).await.unwrap();
                if p["bytes"].as_u64().is_some_and(|v|v>0){saw_progress=true;break;}
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
            assert!(saw_progress,"cache reports actual transferred bytes during an interrupted transfer");
            let pending=std::fs::read_dir(root.join("completed-media-cache")).unwrap().filter_map(Result::ok)
                .find(|item|item.file_name().to_string_lossy().starts_with(".partial-")).unwrap();
            let snapshot:Value=serde_json::from_slice(&std::fs::read(pending.path().join("meta.json")).unwrap()).unwrap();
            assert_eq!(snapshot["detail"]["description"],"Local synopsis");
            assert_eq!(snapshot["detail"]["playlists"][0]["episodes"][0]["label"],"Episode two");
            for private in ["fixture-only","fixture-private-cursor","private-thumb","private-cover"]{
                assert!(!snapshot["detail"].to_string().contains(private));
            }
        }
        let saved=handle.await.unwrap();
        if matches!(ep,"blocked"|"encrypted"|"aes-blocked") {
            let error=saved.unwrap_err();
            assert_eq!(error.code,"UNSUPPORTED");
            assert!(error.to_string().contains(if ep=="encrypted" {"不支持的加密"}else{"不允许保存"}));
        }
        else {keys.push(saved.unwrap()["id"].as_str().unwrap().to_string());}
        m.sessions.release(&prepared.session_id);
    }
    assert_eq!(ipc(&m,"media.offline.list",json!({})).await.unwrap().as_array().unwrap().len(),5);
    assert_eq!(resumed.load(Ordering::SeqCst),1);
    assert_eq!(vod_parts.load(Ordering::SeqCst),1,"HLS retry reuses the completed first segment");
    assert_eq!(vod_retry.load(Ordering::SeqCst),2);
    let poster=ipc(&m,"assets.libraryPoster",json!({"id":"fixture.offline","mediaId":"title","asset":format!("{base}/cover")})).await.unwrap();
    assert!(poster.as_str().unwrap().starts_with("data:image/gif;base64,"));
    let list=ipc(&m,"media.offline.list",json!({})).await.unwrap();
    let detail_rows=list.as_array().unwrap().iter().filter_map(|row|row.get("detail")).collect::<Vec<_>>();
    assert_eq!(detail_rows.len(),1,"return only one detail snapshot per downloaded series");
    assert_eq!(detail_rows[0]["tags"],json!(["Drama"]));
    let pinned=list.as_array().unwrap().iter().find(|row|row["id"]==keys[0]).unwrap()["posterUrl"].as_str().unwrap();
    let direct=reqwest::get(pinned).await.unwrap();
    assert_eq!(direct.headers()["content-type"],"image/gif");
    assert!(direct.bytes().await.unwrap().starts_with(b"GIF89a"),"WebKit gets actual image bytes, not a large IPC data URL");
    let (url,_)=pinned.rsplit_once("/hpp-poster/").unwrap();
    assert_eq!(reqwest::get(format!("{url}/hpp-poster/invalid/{}",keys[0])).await.unwrap().status(),reqwest::StatusCode::NOT_FOUND);
    let album=root.join("completed-media-cache");
    let shared=root.join("library-poster-cache");
    std::fs::remove_dir_all(&shared).unwrap();
    assert_eq!(reqwest::get(pinned).await.unwrap().status(),reqwest::StatusCode::OK);
    assert_eq!(ipc(&m,"media.offline.cover",json!({"id":keys[0]})).await.unwrap(),poster,"pinned download artwork survives the 500 MB cache eviction");
    // Simulate an older completed entry that never had a poster.
    std::fs::remove_file(album.join(&keys[0]).join("poster")).unwrap();
    assert!(ipc(&m,"media.offline.cover",json!({"id":keys[0]})).await.unwrap().is_null());
    let hits=video_hits.load(Ordering::SeqCst);
    let repaired=ipc(&m,"media.offline.cover",json!({"id":keys[0],"asset":format!("{base}/cover")})).await.unwrap();
    assert_eq!(repaired,poster);
    assert_eq!(video_hits.load(Ordering::SeqCst),hits,"old download receives artwork without touching video bytes");
    std::fs::remove_dir_all(&shared).unwrap();
    let still="/9j/AQID";
    std::fs::remove_file(album.join(&keys[2]).join("poster")).unwrap();
    assert!(ipc(&m,"media.offline.still",json!({"id":keys[2],"jpeg":still})).await.unwrap().as_str().unwrap().starts_with("data:image/jpeg;base64,"));
    assert!(ipc(&m,"media.offline.cover",json!({"id":keys[2]})).await.unwrap().is_null(),"fallback frame must not suppress later artwork repair");
    server.abort();
    drop(m);
    let m=Arc::new(PluginManager::with_mode(root,Some(false)).unwrap());
    assert_eq!(ipc(&m,"media.offline.cover",json!({"id":keys[0]})).await.unwrap(),poster);
    let cached=ipc(&m,"media.offline.list",json!({})).await.unwrap();
    assert_eq!(cached[0]["description"],"Local synopsis");
    assert_eq!(cached[0]["episodeNumber"],2);
    assert!(ipc(&m,"media.offline.still.get",json!({"id":keys[2]})).await.unwrap().as_str().unwrap().starts_with("data:image/jpeg;base64,"));
    let resumed_file=ipc(&m,"media.offline.open",json!({"id":keys[2]})).await.unwrap();
    assert_eq!(reqwest::get(resumed_file["url"].as_str().unwrap()).await.unwrap().text().await.unwrap(),"0000ftyp0123456789");
    let mp4=ipc(&m,"media.offline.open",json!({"id":keys[0]})).await.unwrap();
    let client=reqwest::Client::new();
    let partial=client.get(mp4["url"].as_str().unwrap()).header("range","bytes=4-7").send().await.unwrap();
    assert_eq!(partial.status(),reqwest::StatusCode::PARTIAL_CONTENT);
    assert_eq!(partial.text().await.unwrap(),"ftyp");
    let vod=ipc(&m,"media.offline.open",json!({"id":keys[1]})).await.unwrap();
    let url=url::Url::parse(vod["url"].as_str().unwrap()).unwrap();
    let manifest=client.get(url.clone()).send().await.unwrap().text().await.unwrap();
    assert!(!manifest.contains(&base));
    let segment=manifest.lines().find(|line|line.starts_with("./")).unwrap();
    assert_eq!(client.get(url.join(segment).unwrap()).send().await.unwrap().text().await.unwrap(),"segment-payload");
    let export=ipc(&m,"media.offline.export_hls",json!({"id":keys[1]})).await.unwrap();
    let manifest_path=std::path::PathBuf::from(export["manifest"].as_str().unwrap());
    let export_text=tokio::fs::read_to_string(&manifest_path).await.unwrap();
    assert!(!export_text.contains(&base) && !export_text.contains("?v=0"));
    assert_eq!(tokio::fs::read_to_string(manifest_path.with_file_name("1.ts")).await.unwrap(),"segment-payload");
    ipc(&m,"media.offline.export_cleanup",json!({"ticket":export["ticket"]})).await.unwrap();
    assert!(!manifest_path.exists());
    let aes=ipc(&m,"media.offline.open",json!({"id":keys[4]})).await.unwrap();
    let local=url::Url::parse(aes["url"].as_str().unwrap()).unwrap();
    let manifest=client.get(local.clone()).send().await.unwrap().text().await.unwrap();
    let line=manifest.lines().find(|line|line.starts_with("#EXT-X-KEY:")).unwrap();
    let key=line.split('"').nth(1).unwrap();
    let response=client.get(local.join(key).unwrap()).send().await.unwrap();
    assert_eq!(response.headers()["cache-control"], "no-store");
    assert_eq!(response.bytes().await.unwrap().as_ref(),b"0123456789abcdef");
    let staged=ipc(&m,"media.offline.export_hls",json!({"id":keys[4]})).await.unwrap();
    let path=std::path::PathBuf::from(staged["manifest"].as_str().unwrap());
    assert!(tokio::fs::read_to_string(&path).await.unwrap().contains("URI=\"1.key\""));
    assert_eq!(tokio::fs::read(path.with_file_name("1.key")).await.unwrap(),b"0123456789abcdef");
    ipc(&m,"media.offline.export_cleanup",json!({"ticket":staged["ticket"]})).await.unwrap();
    ipc(&m,"media.offline.remove",json!({"id":keys[0]})).await.unwrap();
    assert!(ipc(&m,"media.offline.open",json!({"id":keys[0]})).await.is_err());
}

#[tokio::test]
async fn downloads_exceed_old_episode_and_library_quotas() {
    const BLOCK: usize = 1024 * 1024;
    const BLOCKS: usize = 201;
    let listener=tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base=format!("http://{}",listener.local_addr().unwrap());
    let app=Router::new()
        .route("/small",get(||async{Response::builder().header("content-type","video/mp4")
            .body(Body::from("0000ftyp0123456789")).unwrap()}))
        .route("/large",get(||async{
            let block=Bytes::from(vec![0;BLOCK]);
            let stream=futures_util::stream::iter((0..BLOCKS).map(move |_|Ok::<_,std::io::Error>(block.clone())));
            Response::builder().header("content-type","video/mp4").header("content-length",(BLOCK*BLOCKS).to_string())
                .body(Body::from_stream(stream)).unwrap()
        }));
    let server=tokio::spawn(async move{axum::serve(listener,app).await.unwrap()});
    let directory=tempfile::tempdir().unwrap();
    let m=Arc::new(PluginManager::with_mode(directory.path().to_path_buf(),Some(false)).unwrap());
    m.import_code(format!(r#"
        export const meta={{id:'fixture.quota',name:'Quota',version:'1.0.0',protocol:1,allowInsecureHttp:true}};
        export default()=>({{media:{{getDetail(){{return {{id:'title',title:'Fixture',playlists:[]}};}},
        resolvePlayback(input){{return {{streams:[{{url:'{base}/'+input.episodeId,format:'progressive'}}]}};}}}}}});
    "#),None,false).await.unwrap();
    async fn save(m:&Arc<PluginManager>,ep:&str)->Value {
        let prepared=m.prepare_media("fixture.quota",json!({"mediaId":"title","episodeId":ep,"reason":"play","codecs":[]}),0,None,ep.to_string()).await.unwrap();
        let value=ipc(m,"media.offline.save",json!({"sessionId":prepared.session_id,"title":"Fixture","episodeLabel":ep})).await.unwrap();
        m.sessions.release(&prepared.session_id);
        value
    }
    let small=save(&m,"small").await;
    let original_id=small["id"].as_str().unwrap();
    // Model a populated library without writing a GiB of fixture data.
    let index=directory.path().join("completed-media-cache").join(original_id).join("meta.json");
    let mut saved:Value=serde_json::from_slice(&std::fs::read(&index).unwrap()).unwrap();
    saved["bytes"]=json!(1024_u64*1024*1024);
    std::fs::write(&index,serde_json::to_vec(&saved).unwrap()).unwrap();

    let large=save(&m,"large").await;
    assert_eq!(large["bytes"].as_u64(),Some((BLOCK*BLOCKS) as u64));
    assert_eq!(ipc(&m,"media.offline.list",json!({})).await.unwrap().as_array().unwrap().len(),2);
    assert!(ipc(&m,"media.offline.open",json!({"id":original_id})).await.is_ok());
    server.abort();
}

#[tokio::test]
async fn pausing_keeps_checkpoint_and_removal_never_touches_completed_media() {
    let listener=tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base=format!("http://{}",listener.local_addr().unwrap());
    let ranges=Arc::new(AtomicUsize::new(0));
    let hits=ranges.clone();
    let directory=tempfile::tempdir().unwrap();
    let archive=directory.path().join("completed-media-cache");
    let app=Router::new().route("/video",get(move |headers:HeaderMap| {
        let hits=hits.clone();
        let archive=archive.clone();
        async move {
            let has_draft=std::fs::read_dir(&archive).unwrap().filter_map(|e|e.ok()).any(|entry|{
                entry.file_name().to_string_lossy().starts_with(".partial-") &&
                std::fs::read(entry.path().join("meta.json")).ok()
                    .and_then(|bytes|serde_json::from_slice::<Value>(&bytes).ok())
                    .is_some_and(|details|details["description"]=="Already on disk" && details["bytes"]==0)
            });
            assert!(has_draft,"offline details must exist before the first media response is served");
            let response=Response::builder().header("content-type","video/mp4").header("etag","\"pause-fixture\"");
            if let Some(range)=headers.get("range") {
                assert_eq!(range,"bytes=8-");
                assert_eq!(headers.get("if-range").unwrap(),"\"pause-fixture\"");
                hits.fetch_add(1,Ordering::SeqCst);
                return response.status(206).header("content-range","bytes 8-17/18")
                    .body(Body::from("0123456789")).unwrap();
            }
            let stream=futures_util::stream::once(async {Ok::<_,std::io::Error>(Bytes::from_static(b"0000ftyp"))})
                .chain(futures_util::stream::pending());
            response.header("content-length","18").body(Body::from_stream(stream)).unwrap()
        }
    }));
    let server=tokio::spawn(async move{axum::serve(listener,app).await.unwrap()});
    let manager=Arc::new(PluginManager::with_mode(directory.path().to_path_buf(),Some(false)).unwrap());
    manager.import_code(format!(r#"
       export const meta={{id:'fixture.pause',name:'Pause',version:'1.0.0',protocol:1,allowInsecureHttp:true}};
       export default()=>({{media:{{getDetail(){{return {{id:'title',title:'Fixture',playlists:[]}};}},resolvePlayback(){{
       return {{streams:[{{url:'{base}/video',format:'progressive'}}]}};
       }}}}}});
    "#),None,false).await.unwrap();
    let begin=|ep:&str|{
        let manager=manager.clone();
        let ep=ep.to_owned();
        async move {
            let prepared=manager.prepare_media("fixture.pause",json!({"mediaId":"title","episodeId":ep,"reason":"preload","codecs":[]}),0,None,format!("pause-{ep}")).await.unwrap();
            let id=prepared.session_id.clone();
            let task=tokio::spawn(async move{
                ipc(&manager,"media.offline.save",json!({"sessionId":id,"title":"Fixture","episodeLabel":ep,"metadata":{"description":"Already on disk"}})).await
            });
            (prepared.session_id,task)
        }
    };
    let wait_for_bytes=|id:String|{
        let manager=manager.clone();
        async move {
            tokio::time::timeout(Duration::from_secs(4),async {
                loop {
                    let p=ipc(&manager,"media.offline.progress",json!({"sessionId":id})).await.unwrap();
                    if p["bytes"]==8 {break;}
                    tokio::time::sleep(Duration::from_millis(10)).await;
                }
            }).await.unwrap();
        }
    };
    let (id,first)=begin("1").await;
    wait_for_bytes(id.clone()).await;
    ipc(&manager,"media.release",json!({"sessionId":id})).await.unwrap();
    assert_eq!(tokio::time::timeout(Duration::from_secs(1),first).await.unwrap().unwrap().unwrap_err().code,"CANCELLED");
    let (_,resumed)=begin("1").await;
    let complete=tokio::time::timeout(Duration::from_secs(4),resumed).await.unwrap().unwrap().unwrap();
    assert_eq!(ranges.load(Ordering::SeqCst),1);
    let (id,partial)=begin("2").await;
    wait_for_bytes(id.clone()).await;
    manager.sessions.release(&id);
    assert_eq!(partial.await.unwrap().unwrap_err().code,"CANCELLED");
    for episode in ["1","2","2"]{
        ipc(&manager,"media.offline.drop_partial",json!({"pluginId":"fixture.pause","mediaId":"title","episodeId":episode})).await.unwrap();
    }
    assert!(std::fs::read_dir(directory.path().join("completed-media-cache")).unwrap()
        .all(|entry|!entry.unwrap().file_name().to_string_lossy().starts_with(".partial-")));
    let opened=ipc(&manager,"media.offline.open",json!({"id":complete["id"]})).await.unwrap();
    assert_eq!(reqwest::get(opened["url"].as_str().unwrap()).await.unwrap().text().await.unwrap(),"0000ftyp0123456789");
    server.abort();
}
