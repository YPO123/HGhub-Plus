import {migrationData} from "./migrationData";

// Offline, authenticated optical transfer. The random pairing key is never part of the QR.
export const MIGRATION_PREFIX="HGPLUS1";
const QUICK_PREFIX="HGPLUS2";
const COMPACT_PREFIX="HGPLUS3.";
const FILE_PREFIX="HGPLUS-BACKUP1.";
export const MIGRATION_FILE_LIMIT=4*1024*1024;
const FILE_BYTES=Math.floor((MIGRATION_FILE_LIMIT-FILE_PREFIX.length)*3/4)-41;
const FILE_RAW_LIMIT=24*1024*1024;
const QR_TOO_LARGE="备份超过单张二维码容量，请保存为一个备份文件";
const QR_LIMIT=2920;
const SINGLE_CHUNK=1900;
const INFO=new TextEncoder().encode("HGhub+ migration v1");
const MAX_PAYLOAD=800_000, MAX_BYTES=60_000, CHUNK=760, MAX_FRAMES=110;
const ALPHABET="ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const enc=new TextEncoder(), dec=new TextDecoder("utf-8",{fatal:true});

export function migrationKey() {
  return [...crypto.getRandomValues(new Uint8Array(12))].map(n=>ALPHABET[n&31]).join("").match(/.{4}/g)!.join("-");
}
const normalizeKey=(code:string)=>code.toUpperCase().replace(/[\s-]/g,"");
function base64(bytes:Uint8Array) {
  let str="";
  for(let i=0;i<bytes.length;i+=4096)str+=String.fromCharCode(...bytes.subarray(i,i+4096));
  return btoa(str).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
}
function unbase64(str:string) {
  return Uint8Array.from(atob(str.replace(/-/g,"+").replace(/_/g,"/")),s=>s.charCodeAt(0));
}
async function derive(code:string,salt:Uint8Array<ArrayBuffer>) {
  const clean=normalizeKey(code);
  if(clean.length!==12 || [...clean].some(c=>!ALPHABET.includes(c)))throw new Error("请输入旧设备上显示的配对码");
  const secret=await crypto.subtle.importKey("raw",enc.encode(clean),"PBKDF2",false,["deriveKey"]);
  return crypto.subtle.deriveKey({name:"PBKDF2",hash:"SHA-256",salt,iterations:210000},secret,{name:"AES-GCM",length:256},false,["encrypt","decrypt"]);
}
async function bounded(stream:ReadableStream<Uint8Array>,limit:number) {
  const reader=stream.getReader(), chunks:Uint8Array[]=[];
  let size=0;
  try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>limit){await reader.cancel();throw new Error("迁移数据超过容量上限");}chunks.push(value);}}
  finally{reader.releaseLock();}
  const result=new Uint8Array(size);let at=0;
  for(const chunk of chunks){result.set(chunk,at);at+=chunk.length;}
  return result;
}
export async function packMigration(payload:unknown,code:string,now=Date.now()) {
  const raw=enc.encode(JSON.stringify({created:now,data:payload}));
  if(raw.length>MAX_PAYLOAD)throw new Error("选中的资料过多，不能用二维码传输");
  const compressed=typeof CompressionStream!=="undefined"
    ? await bounded(new Blob([raw]).stream().pipeThrough(new CompressionStream("deflate")),MAX_BYTES):raw;
  const flag=compressed!==raw?1:0;
  if(compressed.length>MAX_BYTES)throw new Error("选中的资料过多，不能用二维码传输");
  const salt=crypto.getRandomValues(new Uint8Array(16)), iv=crypto.getRandomValues(new Uint8Array(12));
  const key=await derive(code,salt);
  const data=new Uint8Array(1+compressed.length);data[0]=flag;data.set(compressed,1);
  const ciphertext=new Uint8Array(await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:INFO},key,data));
  const bytes=new Uint8Array(28+ciphertext.length);bytes.set(salt);bytes.set(iv,16);bytes.set(ciphertext,28);
  const packet=base64(bytes), id=base64(salt.slice(0,7)), total=Math.ceil(packet.length/CHUNK);
  return Array.from({length:total},(_,i)=>[MIGRATION_PREFIX,id,i+1,total,packet.slice(i*CHUNK,(i+1)*CHUNK)].join("."));
}
export function readMigrationFrame(text:string) {
  if(text.length>SINGLE_CHUNK+40)return;
  const m=/^(HGPLUS[12])\.([\w-]{10})\.([1-9]\d{0,2})\.([1-9]\d{0,2})\.([\w-]{1,1900})$/.exec(text);
  if(!m)return;
  const [,prefix,id,index,total,data]=m;
  if(+index>+total||+total>MAX_FRAMES||(data.length>CHUNK&&(prefix!==QUICK_PREFIX||+total!==1)))return;
  return {prefix,id,index:+index,total:+total,data};
}
type Frame=NonNullable<ReturnType<typeof readMigrationFrame>>;
export function mergeMigrationFrame(frames:readonly Frame[],next:Frame) {
  if(frames.length&&(frames[0].prefix!==next.prefix||frames[0].id!==next.id||frames[0].total!==next.total))return [...frames];
  return frames.some(f=>f.index===next.index) ? [...frames] : [...frames,next];
}
export async function unpackMigration(frames:readonly Frame[],code:string,now=Date.now()):Promise<unknown> {
  if(!frames.length||frames.length!==frames[0].total||frames.some(f=>f.prefix!==MIGRATION_PREFIX||f.id!==frames[0].id||f.total!==frames[0].total)||new Set(frames.map(f=>f.index)).size!==frames.length)
    throw new Error("还没扫完所有分段");
  const bytes=unbase64([...frames].sort((a,b)=>a.index-b.index).map(f=>f.data).join(""));
  if(bytes.length<45||bytes.length>MAX_BYTES+50||base64(bytes.slice(0,7))!==frames[0].id)throw new Error("迁移码无效");
  const key=await derive(code,bytes.slice(0,16));
  let plain:Uint8Array<ArrayBuffer>;
  try{plain=new Uint8Array(await crypto.subtle.decrypt({name:"AES-GCM",iv:bytes.slice(16,28),additionalData:INFO},key,bytes.slice(28)));}
  catch{throw new Error("配对码不对，或二维码已损坏");}
  const raw=plain[0]===1 ? await bounded(new Blob([plain.slice(1)]).stream().pipeThrough(new DecompressionStream("deflate")),MAX_PAYLOAD) :
    plain[0]===0 ? plain.slice(1) : null;
  if(!raw)throw new Error("不支持此迁移码版本");
  const {created,data}=JSON.parse(dec.decode(raw));
  if(!Number.isFinite(created) || now-created>20*60_000 || created-now>5*60_000)throw new Error("迁移码已过期，请让旧设备重新生成");
  return data;
}

// The QR itself grants access to ordinary preferences. It carries no credentials and
// the digest detects corrupt frames, not authorship. Keep the old encrypted reader.
async function quickBytes(snapshot:unknown,maxRaw=MAX_PAYLOAD,maxBytes=MAX_BYTES) {
  const raw=enc.encode(JSON.stringify(snapshot));
  if(raw.length>maxRaw)throw new Error("迁移数据超过容量上限");
  const zipped=typeof CompressionStream!=="undefined"
    ? await bounded(new Blob([raw]).stream().pipeThrough(new CompressionStream("deflate")),maxBytes):raw;
  if(zipped.length>maxBytes)throw new Error("迁移数据超过容量上限");
  const body=new Uint8Array(9+zipped.length);
  body.set(crypto.getRandomValues(new Uint8Array(8)));body[8]=zipped!==raw?1:0;body.set(zipped,9);
  const digest=new Uint8Array(await crypto.subtle.digest("SHA-256",body));
  const bytes=new Uint8Array(32+body.length);bytes.set(digest);bytes.set(body,32);
  return {bytes,digest};
}
export async function packQuickMigration(input:unknown,single=false) {
  const {accounts: _accounts, ...snapshot}=migrationData(input);
  const {bytes,digest}=await quickBytes(snapshot);
  const packet=base64(bytes),id=base64(digest.slice(0,7));
  if(single&&packet.length>SINGLE_CHUNK)throw new Error("备份超过单张二维码容量，请保存为一个备份文件");
  const chunk=single?SINGLE_CHUNK:CHUNK,total=Math.ceil(packet.length/chunk);
  return Array.from({length:total},(_,i)=>[QUICK_PREFIX,id,i+1,total,packet.slice(i*chunk,(i+1)*chunk)].join("."));
}
export async function unpackQuickMigration(frames:readonly Frame[]) {
  if(!frames.length||frames.length!==frames[0].total||frames.some(f=>f.prefix!==QUICK_PREFIX||f.id!==frames[0].id||f.total!==frames[0].total)||new Set(frames.map(f=>f.index)).size!==frames.length)
    throw new Error("还没扫完所有分段");
  const bytes=unbase64([...frames].sort((a,b)=>a.index-b.index).map(f=>f.data).join(""));
  return readQuickBytes(bytes,frames[0].id);
}
async function readQuickBytes(bytes:Uint8Array, id?:string,kind:"compact"|"legacy"|"file"=id===undefined?"compact":"legacy") {
  const rawLimit=kind==="file"?FILE_RAW_LIMIT:MAX_PAYLOAD;
  if(bytes.length<42||bytes.length>(kind==="file"?FILE_BYTES:MAX_BYTES)+41)throw new Error("迁移码无效");
  const body=bytes.slice(32),digest=new Uint8Array(await crypto.subtle.digest("SHA-256",body));
  if((id!==undefined&&base64(digest.slice(0,7))!==id)||!digest.every((n,i)=>n===bytes[i]))throw new Error("迁移码已损坏");
  const raw=body[8]===1 ? await bounded(new Blob([body.slice(9)]).stream().pipeThrough(new DecompressionStream("deflate")),rawLimit)
    : body[8]===0 ? body.slice(9) : null;
  if(!raw)throw new Error("不支持此迁移码版本");
  if(raw.length>rawLimit)throw new Error("迁移数据超过容量上限");
  const decoded=JSON.parse(dec.decode(raw));
  if(kind==="compact"){
    if(decoded?.version!==1||!Array.isArray(decoded.plugins))throw new Error("备份清单无效");
    decoded.plugins=decoded.plugins.map((row:unknown)=>{
      if(!Array.isArray(row)||typeof row[1]!=="string"||!/^[\w-]{43}$/.test(row[1]))throw new Error("备份清单无效");
      const hash=Array.from(unbase64(row[1]),n=>n.toString(16).padStart(2,"0")).join("");
      return {id:row[0],hash,enabled:row[2]===1,url:row[3],name:row[4]};
    });
  }
  const data=migrationData(decoded);
  return {...data,accounts:[]};
}

// Base85 fits more bytes than base64 in the symbolic QR's byte mode.
function qrEncode(bytes:Uint8Array) {
  let output="";
  for(let i=0;i<bytes.length;i+=4){
    let n=0;
    for(let j=0;j<4;j++)n=n*256+(bytes[i+j]??0);
    const digits=Array<string>(5);
    for(let j=4;j>=0;j--){digits[j]=String.fromCharCode(33+n%85);n=Math.floor(n/85);}
    output+=digits.slice(0,Math.min(5,bytes.length-i+1)).join("");
  }
  return output;
}
function qrDecode(text:string) {
  if(text.length%5===1)throw new Error("迁移码无效");
  const result=new Uint8Array(Math.floor(text.length*4/5));
  for(let i=0,j=0;i<text.length;i+=5){
    let n=0;
    const len=Math.min(5,text.length-i);
    for(let k=0;k<5;k++){
      const digit=k<len?text.charCodeAt(i+k)-33:84;
      if(digit<0||digit>84)throw new Error("迁移码无效");
      n=n*85+digit;
    }
    if(n>0xffff_ffff)throw new Error("迁移码无效");
    for(let k=0;k<len-1;k++)result[j++]=(n>>>(24-8*k))&255;
  }
  return result;
}
type Snapshot=ReturnType<typeof migrationData>;
type PackedSnapshot=Omit<Snapshot,"accounts">;
async function encodeSingle(snapshot:PackedSnapshot) {
  const {plugins,...settings}=snapshot;
  // v3 holds binary hashes and the complete name (legacy v3 rows omitted the latter).
  const packed=plugins.map(p=>[p.id,base64(Uint8Array.from(p.hash.match(/../g)!,s=>Number.parseInt(s,16))),p.enabled?1:0,p.url??null,p.name!==p.id?p.name:undefined]);
  try {
    const {bytes}=await quickBytes({...settings,plugins:packed},MAX_PAYLOAD,Math.floor((QR_LIMIT-COMPACT_PREFIX.length-1)*4/5));
    const result=COMPACT_PREFIX+qrEncode(bytes)+".";
    return result.length<=QR_LIMIT?result:undefined;
  } catch(e) {
    if(e instanceof Error && e.message==="迁移数据超过容量上限")return undefined;
    throw e;
  }
}

function sanitized(input:unknown):PackedSnapshot {
  const {accounts: _accounts, ...snapshot}=migrationData(input);
  return snapshot;
}

export async function packSingleMigration(input:unknown) {
  const code=await encodeSingle(sanitized(input));
  if(!code)throw new Error(QR_TOO_LARGE);
  return code;
}

export async function packMigrationFile(input:unknown) {
  const {bytes}=await quickBytes(sanitized(input),FILE_RAW_LIMIT,FILE_BYTES);
  return FILE_PREFIX+base64(bytes);
}

export type MigrationLoss={label:string;kept:number;total:number};
export async function planMigrationQR(input:unknown):Promise<{code?:string;losses:MigrationLoss[]}> {
  const snapshot=sanitized(input);
  const {history,library,weights,searchHistory,...required}=snapshot;
  const key=(r:{pluginId:string;mediaId:string})=>JSON.stringify([r.pluginId,r.mediaId]);
  const starred=new Set([...library.filter(r=>r.favorite||r.tracking).map(r=>key({pluginId:r.pluginId,mediaId:r.item.id})),...required.likes.map(key)]);
  // Old inputs can contain only lastProgress. Full snapshots include every playlist/episode row.
  const identity=(r:Snapshot["history"][number])=>JSON.stringify([r.pluginId,r.mediaId,r.playlistId??null,r.episodeId]);
  const allProgress=new Map(history.map(r=>[identity(r),r]));
  for(const item of library)if(item.lastProgress){
    const p=item.lastProgress,k=identity(p),old=allProgress.get(k);
    if(!old||p.at>old.at)allProgress.set(k,p);
  }
  const recent=[...allProgress.values()].sort((a,b)=>b.at-a.at);
  const saved=recent.filter(p=>starred.has(key(p))), rest=recent.filter(p=>!starred.has(key(p)));
  const source=weights.filter(row=>!row[1]), tags=weights.filter(row=>row[1]);
  const libraryById=new Map(library.map(r=>[key({pluginId:r.pluginId,mediaId:r.item.id}),r]));
  const minimal=library.filter(r=>r.tracking||r.favorite).map(({lastProgress:_,...r})=>r);
  const mandatory=new Set(minimal.map(r=>key({pluginId:r.pluginId,mediaId:r.item.id})));
  const assemble=(s:number,r:number,t:number,p:number,q:number):PackedSnapshot=>{
    const selected=[...saved.slice(0,s),...rest.slice(0,r)];
    const referenced=new Set(selected.map(key));
    const meta=[...referenced].flatMap(k=>{
      if(mandatory.has(k))return [];
      const item=libraryById.get(k);
      if(!item)return [];
      const {lastProgress:_,...row}=item;
      return [{...row,keep:true as const}];
    });
    // Episode positions are stored once; the native importer rebuilds lastProgress.
    return {...required,library:[...minimal,...meta],history:selected,weights:[...source.slice(0,p),...tags.slice(0,t)],searchHistory:searchHistory.slice(0,q)};
  };
  let code=await encodeSingle(assemble(0,0,0,0,0));
  if(!code)return {losses:[]};
  const counts=[saved.length,rest.length,tags.length,source.length,searchHistory.length] as const;
  let [s,r,t,p,q]=counts as readonly number[];
  const attempt=()=>encodeSingle(assemble(s,r,t,p,q));
  const all=await attempt();
  if(all)return {code:all,losses:[]};
  // Fast oversize probes use empty tiers. Binary search the first tier that frees enough
  // space, keeping most recent viewing progress ahead of older installments.
  const tiers=[1,4,2,0,3] as const;
  let sizes=[s,r,t,p,q];
  for(const tier of tiers){
    const n=sizes[tier];
    if(!n)continue;
    const tryAt=async(value:number)=>{sizes[tier]=value;[s,r,t,p,q]=sizes;return attempt();};
    const empty=await tryAt(0);
    if(!empty)continue;
    code=empty;
    let lo=0,hi=n;
    while(lo+1<hi){const mid=(lo+hi)>>>1,probe=await tryAt(mid);if(probe){lo=mid;code=probe;}else hi=mid;}
    sizes[tier]=lo;
    break;
  }
  return {code,losses:[
    {label:"播放记录",kept:sizes[0]+sizes[1],total:saved.length+rest.length},
    {label:"搜索记录",kept:sizes[4],total:searchHistory.length},
    {label:"标签权重",kept:sizes[2],total:tags.length},
    {label:"插件权重",kept:sizes[3],total:source.length},
  ].filter(x=>x.kept<x.total)};
}
export function readMigrationBackup(text:string, file=false) {
  if(text.length>(file?MIGRATION_FILE_LIMIT:QR_LIMIT))throw new Error("备份文件超过容量上限");
  const source=text.trim();
  if(file&&source.startsWith(FILE_PREFIX))
    return readQuickBytes(unbase64(source.slice(FILE_PREFIX.length)),undefined,"file");
  if(source.length>90_000)throw new Error("这不是有效的 HGhub+ 备份");
  if(source.startsWith(COMPACT_PREFIX)&&source.endsWith("."))
    return readQuickBytes(qrDecode(source.slice(COMPACT_PREFIX.length,-1)));
  const frames=source.split(/\r?\n/).map(readMigrationFrame);
  if(!frames.length || frames.length>MAX_FRAMES || (!file && frames.length!==1) ||
      frames.some(f=>!f || f.prefix!==QUICK_PREFIX || f.total!==frames.length))throw new Error("这不是有效的 HGhub+ 备份");
  return unpackQuickMigration(frames as Frame[]);
}
