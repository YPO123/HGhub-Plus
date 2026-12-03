#!/usr/bin/env node
// Reads the original Mac HGhub profile, never modifies it or uploads its data.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,mkdirSync,mkdtempSync,realpathSync} from 'node:fs';
import {homedir,tmpdir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import QRCode from 'qrcode';

const here=dirname(fileURLToPath(import.meta.url));
if (process.argv.includes('--help')) {
  console.log('node scripts/export-mac-migration.mjs [new-output-folder] [--settings-only] [--data-dir /path/to/hpp --webkit-dir /path/to/WebKit/profile]');
  process.exit(0);
}
const args=process.argv.slice(2);
const positional=[];
const config={};
while(args.length){
  const arg=args.shift();
  if(arg==='--settings-only'){config[arg]=true;}
  else if(arg==='--data-dir'||arg==='--webkit-dir'){const value=args.shift();if(!value)throw Error('Missing directory argument');config[arg]=resolve(value);}
  else if(arg.startsWith('-'))throw Error('Unknown argument');
  else positional.push(arg);
}
if(positional.length>1)throw Error('Provide at most one output folder');
const source=realpathSync(config['--data-dir']??join(homedir(),'Library','Application Support','com.hghub.player','hpp'));
const webkit=config['--webkit-dir']??join(homedir(),'Library','WebKit','com.hghub.player');
const output=positional[0]?resolve(positional[0]):mkdtempSync(join(tmpdir(),'hghub-migration-'));
if(positional[0])mkdirSync(output,{mode:0o700});
const parsed=JSON.parse(execFileSync('/usr/bin/python3',['-c',`
import json,pathlib,sqlite3,sys
root=pathlib.Path(sys.argv[1])
keys=['hpp.theme','hpp.startPage','hpp.cardColumns','hpp.startMuted','hpp.volume',
      'hpp.playbackRate','hpp.preferences','hpp.liked-episodes','hpp.home.negative-feedback.v1']
candidates=[]
for path in (root/'WebsiteData'/'Default').glob('*/*/LocalStorage/localstorage.sqlite3'):
    with sqlite3.connect(path.as_uri()+'?mode=ro',uri=True) as db:
        rows=dict(db.execute('SELECT key,value FROM ItemTable WHERE key IN ('+','.join('?'*len(keys))+')',keys))
        if 'hpp.preferences' in rows or 'hpp.theme' in rows:
            out={}
            for k,v in rows.items():
                try: out[k]=json.loads(v.decode('utf-16-le') if isinstance(v, bytes) else v)
                except (ValueError,UnicodeError): pass
            candidates.append(out)
if len(candidates)>1: raise SystemExit('Multiple HGhub local-storage profiles found; select the desired profile.')
print(json.dumps(candidates[0] if candidates else {}))
`,webkit],{encoding:'utf8',maxBuffer:4*1024*1024}));
const parse=file=>JSON.parse(readFileSync(join(source,file),'utf8'));
const updates=parse('updates.json');
if(!Array.isArray(updates.subscriptions))throw Error('This is not the original Mac HGhub subscription layout.');
const [{text}]=(await build({entryPoints:[join(here,'../src/plugins/migrationCodec.ts')],bundle:true,write:false,platform:'node',format:'esm'})).outputFiles;
const {packQuickMigration,packSingleMigration,readMigrationBackup}=await import('data:text/javascript;base64,'+Buffer.from(text).toString('base64'));
const plugins=config['--settings-only'] ? [] : parse('index.json').slice(0,160).flatMap(entry=>{
  const {id,name}=entry.meta??{};
  if(typeof id!=='string'||!/^[a-z0-9._-]+$/.test(id)||id==='.'||id==='..'||typeof entry.enabled!=='boolean')return [];
  const path=join(source,id,'plugin.js');
  let hash;
  try { if(realpathSync(path)!==path)return [];hash=createHash('sha256').update(readFileSync(path)).digest('hex'); }
  catch(error){if(error.code==='ENOENT')return [];throw error;}
  return [{id,name,enabled:entry.enabled,hash,url:entry.origin?.location}];
});
const snapshot={
  version:1,plugins,subscriptions:updates.subscriptions,preferences:parsed['hpp.preferences'],
  appearance:{theme:parsed['hpp.theme'],startPage:parsed['hpp.startPage'],cardColumns:parsed['hpp.cardColumns'],
    muteOnStartup:parsed['hpp.startMuted'],volume:parsed['hpp.volume'],playbackRate:parsed['hpp.playbackRate']}
};
let frames, single=true;
try {frames=[await packSingleMigration(snapshot)];}
catch(error){
  if(!error.message.includes('单张二维码容量'))throw error;
  single=false;frames=await packQuickMigration(snapshot);
}
const payload=frames.join('\n');
const verified=await readMigrationBackup(payload,!single);
if(verified.accounts.length)throw Error('Unexpected credential data');
const textPath=join(output,single?'HGhub-Migration.txt':'HGhub-Backup.txt');
writeFileSync(textPath,payload+'\n',{mode:0o600,flag:'wx'});
if(single){
  const qrPath=join(output,'HGhub-Migration.png');
  if(payload.startsWith('HGPLUS3.')){
    await QRCode.toFile(qrPath,[{data:payload,mode:'byte'}],{errorCorrectionLevel:'L',scale:8,margin:6});
    execFileSync('swift',[join(here,'render-migration-qr.swift'),textPath,qrPath,'--verify'],{stdio:['ignore','inherit','inherit']});
  }else execFileSync('swift',[join(here,'render-migration-qr.swift'),textPath,qrPath],{stdio:['ignore','inherit','inherit']});
}
console.log(JSON.stringify({output,format:single?'qr':'file',plugins:verified.plugins.length,subscriptions:verified.subscriptions.length,preferences:Object.keys(verified.preferences).length}));
