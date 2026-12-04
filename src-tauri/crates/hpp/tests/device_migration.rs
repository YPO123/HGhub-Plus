use hghub_hpp::{PluginManager,ipc::dispatch};
use serde_json::{Value,json};
use std::sync::Arc;

const CODE:&str=r#"
export const meta={id:"fixture.migrate",name:"Migration",version:"1.0.0",protocol:1,
settings:[{key:"username",label:"Account",type:"text"},{key:"password",label:"Password",type:"password"},{key:"token",label:"Token",type:"password"}]};
export default()=>({media:{getDetail(){return {id:"x",title:"Synthetic"};}}});
"#;
async fn ipc(manager:&Arc<PluginManager>,action:&str,p:Value)->Value {
    dispatch(manager,action.into(),p).await.unwrap()
}
#[tokio::test]
async fn migration_can_merge_without_exporting_tokens_or_overwriting_existing_accounts() {
    let source=tempfile::tempdir().unwrap();
    let target=tempfile::tempdir().unwrap();
    let m=Arc::new(PluginManager::with_mode(source.path().into(),Some(false)).unwrap());
    let n=Arc::new(PluginManager::with_mode(target.path().into(),Some(false)).unwrap());
    for manager in [&m,&n] {manager.import_code(CODE.into(),None,false).await.unwrap();}
    for (key,value) in [("username","source-user"),("password","fake-fixture-password"),("token","nonportable-token")] {
        ipc(&m,"settings.set",json!({"id":"fixture.migrate","key":key,"value":value})).await;
    }
    ipc(&n,"settings.set",json!({"id":"fixture.migrate","key":"username","value":"existing-user"})).await;
    ipc(&n,"enable",json!({"id":"fixture.migrate","enabled":false})).await;
    let plugins=ipc(&m,"migration.plugins.export",json!({})).await;
    assert!(plugins[0].get("fields").is_none());
    let mut mismatch=plugins.clone();
    mismatch[0]["hash"]=json!("b".repeat(64));
    assert_eq!(ipc(&n,"migration.plugins.restore",json!({"plugins":mismatch})).await[0]["status"],"different");
    assert_eq!(ipc(&n,"list",json!({})).await[0]["enabled"],false);
    assert_eq!(ipc(&n,"migration.plugins.restore",json!({"plugins":plugins})).await[0]["status"],"restored");
    assert_eq!(ipc(&n,"list",json!({})).await[0]["enabled"],true);
    let mut disabled=plugins.clone();
    disabled[0]["enabled"]=json!(false);
    assert_eq!(ipc(&n,"migration.plugins.restore",json!({"plugins":disabled,"download":true})).await[0]["status"],"restored");
    assert_eq!(ipc(&n,"list",json!({})).await[0]["enabled"],false);
    let accounts=ipc(&m,"migration.accounts.export",json!({})).await;
    assert!(accounts[0]["fields"].get("token").is_none());
    let mut wrong=accounts.clone();wrong[0]["hash"]=json!("bad");
    assert_eq!(ipc(&n,"migration.accounts.import",json!({"accounts":wrong})).await["skipped"],1);
    assert_eq!(ipc(&n,"migration.accounts.import",json!({"accounts":accounts})).await["skipped"],1);
    assert!(ipc(&n,"settings.get",json!({"id":"fixture.migrate"})).await.get("password").is_none());
    ipc(&n,"settings.set",json!({"id":"fixture.migrate","key":"username","value":"source-user"})).await;
    assert_eq!(ipc(&n,"migration.accounts.import",json!({"accounts":accounts})).await["restored"],1);
    let current=ipc(&n,"settings.get",json!({"id":"fixture.migrate"})).await;
    assert_eq!(current["username"],"source-user");
    assert_eq!(current["password"],"fake-fixture-password");
    assert!(current.get("token").is_none());
    let applied=ipc(&n,"library.migration.import",json!({"items":[{"pluginId":"fixture.migrate","favorite":true,"item":{"id":"x","title":"Synthetic"}}]})).await;
    assert_eq!(applied,1);
    let restored=ipc(&n,"library.list",json!({})).await;
    assert_eq!(restored[0]["favorite"],true);
    let entry=json!({"items":[{"pluginId":"fixture.migrate","item":{"id":"history","title":"History"},
        "lastProgress":{"positionSec":35,"at":500,"episodeId":"e1","completed":true}}]});
    assert_eq!(ipc(&n,"library.migration.import",entry).await,1);
    let old=json!({"items":[{"pluginId":"fixture.migrate","item":{"id":"history","title":"History"},
        "lastProgress":{"positionSec":3,"at":100,"episodeId":"e1","completed":false}}]});
    ipc(&n,"library.migration.import",old).await;
    let progress=ipc(&n,"library.progress.get",json!({"pluginId":"fixture.migrate","mediaId":"history","episodeId":"e1"})).await;
    assert_eq!(progress["completed"],true);
    assert_eq!(progress["positionSec"].as_f64(),Some(35.0));
    assert_eq!(ipc(&n,"migration.subscriptions.import",json!({"subscriptions":[{"location":"https://example.net/feed.json"},{"location":"https://example.net/feed.json?token=ignored"}]})).await,1);
}

#[tokio::test]
async fn migration_keeps_individual_episodes_and_restores_latest_progress_in_a_fresh_library() {
    let source = tempfile::tempdir().unwrap();
    let target = tempfile::tempdir().unwrap();
    let m = Arc::new(PluginManager::with_mode(source.path().into(), Some(false)).unwrap());
    let n = Arc::new(PluginManager::with_mode(target.path().into(), Some(false)).unwrap());
    let items = vec![json!({"pluginId":"fixture.source","item":{"id":"work","title":"Work"},"favorite":true,"tracking":true,"latestLabel":"第 30 集"})];
    let rows = (0..44_000).map(|i|json!({"pluginId":"fixture.source","mediaId":"work","episodeId":format!("ep-{i}"),
        "playlistId":if i%2==0{"one"}else{"two"}, "positionSec":i,"at":10000+i,"watched":i%10==0})).collect::<Vec<_>>();
    ipc(&m,"library.migration.import",json!({"items":items,"history":rows})).await;
    let outgoing=ipc(&m,"library.migration.export",json!({})).await;
    assert_eq!(outgoing["history"].as_array().unwrap().len(),44_000);
    ipc(&n,"library.migration.import",json!({"items":outgoing["library"],"history":outgoing["history"]})).await;
    let incoming=ipc(&n,"library.migration.export",json!({})).await;
    assert_eq!(incoming,outgoing);
    let direct=ipc(&n,"library.progress.get",json!({"pluginId":"fixture.source","mediaId":"work","playlistId":"one","episodeId":"ep-10"})).await;
    assert_eq!(direct["positionSec"].as_f64(),Some(10.));
    assert_eq!(direct["watched"],true);
    assert_eq!(incoming["library"][0]["lastProgress"]["episodeId"],"ep-43999");
    assert_eq!(incoming["library"][0]["tracking"],true);
    assert_eq!(incoming["library"][0]["latestLabel"],"第 30 集");
    let malicious=json!({"items":[],"history":[{"pluginId":"fixture.source","mediaId":"missing","episodeId":"ep","positionSec":5,"at":1}]});
    assert!(dispatch(&n,"library.migration.import".into(),malicious).await.is_err());
    assert_eq!(ipc(&n,"library.migration.export",json!({})).await,incoming);
}
