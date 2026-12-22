import {createHash} from 'node:crypto';
import {makeDiscoveryManifest} from './make-discovery-manifest.mjs';
import {verifyReport} from './report-reuse.mjs';
const repo='ys2mm422yb-max/DungeonVeil',target='fix/mobile-telegraphs-room-21-50-balance',workflowId=313456184;
const sha1=s=>typeof s==='string'&&/^[a-f0-9]{40}$/.test(s);
const sha256=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const id=n=>Number.isSafeInteger(n)&&n>0;
const digest=b=>createHash('sha256').update(b).digest('hex');
const prefixed=s=>typeof s==='string'&&/^sha256:[a-f0-9]{64}$/.test(s);
const canonical=o=>Array.isArray(o)?o.map(canonical):o&&typeof o==='object'?Object.fromEntries(Object.keys(o).sort().map(k=>[k,canonical(o[k])])):o;
const objectHash=o=>digest(Buffer.from(JSON.stringify(canonical(o))));
const need=(v,message)=>{if(!v)throw Error(message)};
const projectBrowser={'android-chromium':'chromium','android-tablet-chromium':'chromium','iphone-webkit':'webkit','ipad-portrait-webkit':'webkit'};
export function createLaneReceipt({source,build,runner,discoveryBytes,reportBytes,artifactUploads}){
 need(source.repo===repo&&source.target===target&&source.workflowId===workflowId&&source.event==='pull_request'&&source.draft===true&&source.attempt===1&&id(source.runId)&&id(source.pr),'not an eligible draft producer');
 need(['head','base','checkout','tree','workflowBlob'].every(k=>sha1(source[k]))&&Array.isArray(source.parents)&&source.parents.length===2&&source.parents[0]===source.base&&source.parents[1]===source.head,'exact checkout identity');
 need(['planDigest','testsDigest','lockfileDigest','environmentPolicyDigest'].every(k=>sha256(source[k])),'missing source inputs');
 need(source.mode==='full'&&source.project!=='android-tablet-chromium'&&Object.hasOwn(projectBrowser,source.project),'unknown selected lane');
 need(sha256(build.expectedDigest)&&build.expectedDigest===build.actualDigest&&id(build.artifactId)&&prefixed(build.artifactDigest)&&sha256(build.indexSha256)&&build.servedIndexSha256===build.indexSha256,'unverified production build/served index');
 need(runner.browser===projectBrowser[source.project]&&runner.playwright==='1.55.0'&&typeof runner.imageOS==='string'&&runner.imageOS.length>0&&typeof runner.imageVersion==='string'&&runner.imageVersion.length>0&&
  /^v22\.\d+\.\d+$/.test(runner.node)&&/^10\.\d+\.\d+$/.test(runner.pnpm)&&sha256(runner.browserExecutableDigest)&&sha256(runner.runtimeInputsDigest),'unexpected or missing runner identity');
 const manifest=makeDiscoveryManifest(discoveryBytes,[source.project]),cases=manifest.profiles[source.project];
 const reportSha256=digest(reportBytes);
 const verified=verifyReport(reportBytes,{checkout:source.checkout,base:source.base,prUrl:'https://github.com/'+repo+'/pull/'+source.pr,runUrl:'https://github.com/'+repo+'/actions/runs/'+source.runId,project:source.project,playwrightVersion:runner.playwright,configDigest:manifest.configDigest,reportSha256,cases:Object.fromEntries(cases.map(({id,...c})=>[id,c]))});
 need(verified.ok,'report rejected: '+verified.reason);
 const required=['full-game-regression-results-'+source.project];
 if(source.project.startsWith('android'))for(const k of ['proof','video'])required.push('player-death-success-'+k+'-'+source.head+'-'+source.project);
 need(Array.isArray(artifactUploads)&&artifactUploads.length===required.length&&new Set(artifactUploads.map(a=>a.id)).size===required.length&&new Set(artifactUploads.map(a=>a.name)).size===required.length,'missing or duplicate original upload');
 for(const name of required){const item=artifactUploads.find(a=>a.name===name);need(item&&id(item.id)&&prefixed(item.digest),'unverified original upload '+name)}
 return {schema:1,kind:'draft-lane-producer-receipt',source:{...source},build:{...build},runner:{...runner},caseManifest:manifest,caseManifestDigest:objectHash(manifest),reportSha256,counts:{passed:verified.passed,skipped:verified.skipped,retries:0,flaky:0,errors:0},artifacts:[...artifactUploads].sort((a,b)=>a.name.localeCompare(b.name))};
}
