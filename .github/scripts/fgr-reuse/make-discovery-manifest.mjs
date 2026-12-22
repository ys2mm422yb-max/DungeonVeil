import {createHash} from 'node:crypto';
import {configDigest} from './report-reuse.mjs';
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
const portraits=['android-chromium','android-tablet-chromium','ipad-portrait-webkit','iphone-webkit'];
const idPattern=/^[a-f0-9]{20}-[a-f0-9]{20}$/;
function expected(sp,t){
 const p=t.projectName,f=sp.file,title=sp.title;
 if(f==='block-20-main-menu.spec.mjs'&&title==='Block 20 installed iPhone menu preserves portrait and touch through lifecycle'&&p!=='iphone-webkit')
  return {status:'skipped',skipReason:'iPhone WebKit installed-mode contract (not a native compositor test)'};
 if(f==='visual-room-chunks.spec.mjs'&&title==='critical room visual evidence covers iOS and Android tablets'&&['iphone-webkit','android-chromium'].includes(p))
  return {status:'skipped',skipReason:'Critical boundary evidence is required on iPad and Android tablet.'};
 return {status:'passed'};
}
export function makeDiscoveryManifest(listBytes,selected=portraits){
 const r=JSON.parse(listBytes);
 if(!Array.isArray(selected)||!selected.length||selected.some(p=>!portraits.includes(p))||new Set(selected).size!==selected.length||
  !Array.isArray(r.errors)||r.errors.length||r.stats.expected!==0||r.stats.unexpected!==0||r.stats.flaky!==0||r.config.workers!==1||r.config.shard!==null)
   throw Error('not a canonical list-only diagnostic');
 const profiles=Object.fromEntries(selected.map(p=>[p,[]])),seen=new Set();
 function visit(suites){
  for(const s of suites??[]){
   for(const sp of s.specs??[]){
    for(const t of sp.tests??[]){
     const p=t.projectName,key=p+':'+sp.id;
     if(!profiles[p]||t.projectId!==p||!idPattern.test(sp.id)||typeof sp.file!=='string'||!sp.file.endsWith('.spec.mjs')||
       typeof sp.title!=='string'||!sp.title||seen.has(key)||t.status!=='skipped'||!Array.isArray(t.results)||t.results.length!==0)
        throw Error('unexpected or duplicate discovery case: '+key);
     seen.add(key);profiles[p].push({id:sp.id,file:sp.file,title:sp.title,project:p,...expected(sp,t)});
    }
   }
   visit(s.suites);
  }
 }
 visit(r.suites);
 if(r.stats.skipped!==seen.size||Object.values(profiles).some(a=>!a.length))throw Error('missing discovery coverage');
 for(const a of Object.values(profiles))a.sort((x,y)=>x.id.localeCompare(y.id));
 const config=configDigest(r.config),listSha256=createHash('sha256').update(listBytes).digest('hex');
 return {schema:1,kind:'source-list-only',configDigest:config,listSha256,profiles};
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const b=fs.readFileSync(process.argv[2]),profiles=process.argv.slice(3);
 console.log(JSON.stringify(makeDiscoveryManifest(b,profiles.length?profiles:undefined),null,2));
}
