import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {verifyLaneReuse} from './verify-lane-reuse.mjs';
import {pathToFileURL} from 'node:url';
const sha=b=>createHash('sha256').update(b).digest('hex');
const profiles=['android-chromium','ipad-portrait-webkit','iphone-webkit'];
const members=['producer-receipt.json','discovery.json','report.json','source-inputs.json','api-admission.json','independent-review.json'];
const need=(v,m)=>{if(!v)throw Error(m)};
async function safeRead(root,rel,max=16*1024*1024){
 const p=path.join(root,rel),s=await fs.lstat(p),actual=await fs.realpath(p),base=await fs.realpath(root);
 need(s.isFile()&&!s.isSymbolicLink()&&actual.startsWith(base+'/')&&s.size>0&&s.size<=max,'unsafe bundle file');
 return fs.readFile(p);
}
export async function consumeReadyBundle({bundleRoot,current,project,expectedManifestDigest}){
 try{
  need(profiles.includes(project)&&current.source.project===project&&/^[a-f0-9]{64}$/.test(expectedManifestDigest),'unsupported current lane');
  const topBytes=await safeRead(bundleRoot,'bundle.json',1024*1024);
  need(sha(topBytes)===expectedManifestDigest,'bundle manifest digest differs from current trusted static job');
  const top=JSON.parse(topBytes);
  need(top.schema===2&&JSON.stringify(top.reusableProfiles)===JSON.stringify(profiles)&&top.kind==='exact-ready-reuse-bundle'&&top.currentRun===current.source.runId&&top.checkout===current.source.checkout&&top.tree===current.source.tree&&Number.isSafeInteger(top.sourceRun)&&top.sourceRun<top.currentRun,'bundle identity');
  const paths=profiles.flatMap(p=>members.map(f=>p+'/'+f)).sort();
  need(Array.isArray(top.files)&&top.files.length===paths.length&&top.files.every(f=>typeof f.path==='string'&&/^[a-f0-9]{64}$/.test(f.sha256)&&Number.isSafeInteger(f.size)&&f.size>0),'bundle manifest malformed');
  need(JSON.stringify(top.files.map(f=>f.path).sort())===JSON.stringify(paths),'missing/extra/duplicate lane bundle path');
  const lane={};for(const file of members){const rel=project+'/'+file,entry=top.files.find(f=>f.path===rel),b=await safeRead(bundleRoot,rel);need(b.length===entry.size&&sha(b)===entry.sha256,'bundle member hash mismatch');lane[file]=b;}
  const sourceInputs={...JSON.parse(lane['source-inputs.json']),discoveryBytes:lane['discovery.json'],reportBytes:lane['report.json']};
  const apiAdmission=JSON.parse(lane['api-admission.json']),independentReview=JSON.parse(lane['independent-review.json']);
  need(apiAdmission.version===2&&JSON.stringify(apiAdmission.reusableProfiles)===JSON.stringify(profiles)&&apiAdmission.currentRun===top.currentRun&&apiAdmission.sourceRun===top.sourceRun&&apiAdmission.checkout===top.checkout&&apiAdmission.tree===top.tree,'bundle source admission mismatch');
  const result=verifyLaneReuse({producerReceiptBytes:lane['producer-receipt.json'],sourceInputs,apiAdmission,current,independentReview});
  if(!result.accepted)return result;
  return {...result,bundleManifestSha256:expectedManifestDigest};
 }catch{return {accepted:false,reason:'bundle unavailable or invalid'}}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const [bundleRoot,inputs,project,out]=process.argv.slice(2);
 try{
  const current={...JSON.parse(await fs.readFile(path.join(inputs,'inputs.json'),'utf8')),discoveryBytes:await fs.readFile(path.join(inputs,'discovery.json'))};
  const result=await consumeReadyBundle({bundleRoot,current,project,expectedManifestDigest:process.env.EXPECTED_BUNDLE_MANIFEST_DIGEST});
  if(!result.accepted)throw Error('reuse unavailable');
  await fs.mkdir(path.dirname(out),{recursive:true});await fs.writeFile(out,JSON.stringify(result,null,2),{flag:'wx'});
  console.log('Exact prior lane verified; fresh assurance receipt prepared.');
 }catch{console.error('Reuse not verified; ordinary browser test required.');process.exitCode=1;}
}
