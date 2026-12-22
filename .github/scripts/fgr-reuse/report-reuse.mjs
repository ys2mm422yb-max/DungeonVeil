// Local prototype: validates a downloaded Playwright report against an independently
// established expected case manifest and already verified artifact digest.
// This is NOT a workflow admission function. Trusted API provenance, manifests,
// runner/build fingerprints, required originals and reviewer approval are separate.
import {createHash} from 'node:crypto';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
export function executionConfigShape(c){
 const {metadata,reporter,projects,configFile,rootDir,...global}=c;
 const rel=(p)=>{if(typeof p!=='string'||!p.includes('/artifacts/dungeon-rpg/'))throw Error('wrong config path');return p.slice(p.lastIndexOf('/artifacts/dungeon-rpg/')+1)};
 return {...global,configFile:rel(configFile),rootDir:rel(rootDir),projects:projects.map(({metadata,outputDir,testDir,...p})=>({...p,outputDir:rel(outputDir),testDir:rel(testDir)}))};
}
const canonical=o=>Array.isArray(o)?o.map(canonical):o&&typeof o==='object'?Object.fromEntries(Object.keys(o).sort().map(k=>[k,canonical(o[k])])):o;
export const configDigest=c=>hash(Buffer.from(JSON.stringify(canonical(executionConfigShape(c)))));

export function verifyReport(bytes,expected){
 const deny=reason=>({ok:false,reason});
 try{
  if(!Buffer.isBuffer(bytes)||hash(bytes)!==expected.reportSha256)return deny('report digest');
  const r=JSON.parse(bytes),ci=r.config?.metadata?.ci,git=r.config?.metadata?.gitCommit;
  if(ci?.commitHash!==expected.checkout||git?.hash!==expected.checkout||ci?.prBaseHash!==expected.base||
   ci?.prHref!==expected.prUrl||ci?.buildHref!==expected.runUrl)return deny('checkout/base/PR/run identity');
  if(configDigest(r.config)!==expected.configDigest||r.config.workers!==1||r.config.metadata.actualWorkers!==1||r.config.shard!==null||r.config.version!==expected.playwrightVersion||r.config.projects?.filter(p=>p.name===expected.project).length!==1||
   r.config.projects.find(p=>p.name===expected.project).retries!==0)return deny('runner/profile/retries');
  for(const p of r.config.projects){
   const pci=p.metadata?.ci,pgit=p.metadata?.gitCommit;
   if(p.retries!==0||p.repeatEach!==1||p.metadata?.actualWorkers!==1||pci?.commitHash!==expected.checkout||pgit?.hash!==expected.checkout||pci?.prBaseHash!==expected.base||pci?.prHref!==expected.prUrl||pci?.buildHref!==expected.runUrl)return deny('profile execution identity');
  }
  if(!Array.isArray(r.errors)||r.errors.length||r.stats?.flaky!==0||r.stats?.unexpected!==0)return deny('report errors');
  const seen=new Map();
  function walk(suites){
   for(const suite of suites??[]){
    for(const spec of suite.specs??[]){
     for(const t of spec.tests??[]){
      if(t.projectName!==expected.project||t.projectId!==expected.project||typeof spec.id!=='string'||seen.has(spec.id))throw Error('wrong/duplicate case');
      if(!Array.isArray(t.results)||t.results.length!==1||t.results[0].retry!==0||!Array.isArray(t.results[0].errors)||t.results[0].errors.length||t.results[0].error)throw Error('retry or failure');
      if(t.status==='expected'&&t.expectedStatus==='passed'&&t.results[0].status==='passed')seen.set(spec.id,{file:spec.file,title:spec.title,project:t.projectName,status:'passed'});
      else if(t.status==='skipped'&&t.expectedStatus==='skipped'&&t.results[0].status==='skipped')seen.set(spec.id,{file:spec.file,title:spec.title,project:t.projectName,status:'skipped',skipReason:t.annotations?.find(a=>a.type==='skip')?.description});
      else throw Error('unexpected status');
     }
    }
    walk(suite.suites);
   }
  }
  walk(r.suites);
  const target=new Map(Object.entries(expected.cases??{}));
  if(!target.size||target.size!==seen.size||[...target].some(([k,v])=>{const actual=seen.get(k);return !actual||['file','title','project','status','skipReason'].some(field=>v[field]!==actual[field])}))return deny('case manifest mismatch');
  const passed=[...seen.values()].filter(s=>s.status==='passed').length,skipped=seen.size-passed;
  if(r.stats.expected!==passed||r.stats.skipped!==skipped)return deny('count mismatch');
  return {ok:true,passed,skipped};
 }catch(e){return deny(String(e.message??e))}
}
