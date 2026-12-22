import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {ghRead} from './collect-rest.mjs';
const REPO='ys2mm422yb-max/DungeonVeil',REPO_ID=1290214151;
const ROOT=`repos/${REPO}`;
const DIGEST=/^sha256:[a-f0-9]{64}$/,SHA=/^[a-f0-9]{40}$/;
const need=(b,msg)=>assert(b,msg);
const safeId=n=>Number.isSafeInteger(n)&&n>0;
const date=s=>{need(typeof s==='string'&&Number.isFinite(Date.parse(s)),'bad artifact timestamp');return Date.parse(s)};
const hash=b=>'sha256:'+createHash('sha256').update(b).digest('hex');
// Small receipts and JSON reports only. Build/media archives require separate
// bounded streaming treatment; increasing limits ad hoc is not an allowed path.
export const HARD_LIMITS=Object.freeze({maxCompressed:25*1024*1024,maxMembers:256,maxMemberBytes:16*1024*1024,maxTotalUncompressed:64*1024*1024,maxSelectedBytes:16*1024*1024});
function checkedLimits(limits={}){
 const out={...HARD_LIMITS,...limits};
 for(const k of Object.keys(out)){need(Object.hasOwn(HARD_LIMITS,k)&&Number.isSafeInteger(out[k])&&out[k]>0&&out[k]<=HARD_LIMITS[k],'invalid artifact limit');}
 return out;
}
function pathFor(id,download=false){need(safeId(id),'invalid artifact id');return `${ROOT}/actions/artifacts/${id}${download?'/zip':''}`;}
export function ghDownloadArtifact(id,maxCompressed){
 // The GitHub archive endpoint redirects to a signed URL. gh follows it; no
 // redirect URL, token or raw stderr ever enters logs. maxBuffer and timeout
 // terminate an oversized/slow child, even if metadata lied about size.
 const endpoint=pathFor(id,true);need(Number.isSafeInteger(maxCompressed)&&maxCompressed>0&&maxCompressed<=HARD_LIMITS.maxCompressed,'invalid download limit');
 try{return execFileSync('gh',['api','--method','GET','--header','Accept: application/vnd.github+json','--header','X-GitHub-Api-Version: 2022-11-28',endpoint],{maxBuffer:maxCompressed,timeout:60000,stdio:['ignore','pipe','pipe']});}
 catch{throw Error('GitHub artifact download failed or exceeded bound');}
}
function metadata(a,expected,source,now,limits){
 need(a?.id===expected.id&&safeId(a.id)&&a.name===expected.name&&typeof a.name==='string'&&a.name.length>0,'wrong artifact id/name');
 need(DIGEST.test(a.digest)&&a.digest===expected.digest,'wrong artifact digest');
 need(a.expired===false&&date(a.expires_at)>now,'artifact expired');
 need(Number.isSafeInteger(a.size_in_bytes)&&a.size_in_bytes>0&&a.size_in_bytes<=limits.maxCompressed&&a.size_in_bytes===expected.size_in_bytes,'artifact compressed size mismatch/limit');
 need(date(a.created_at)>=date(source.created_at)&&date(a.created_at)<=date(source.updated_at)&&date(a.created_at)<=now,'artifact time mismatch');
 const r=a.workflow_run;need(r?.id===source.id&&r.repository_id===REPO_ID&&r.head_repository_id===REPO_ID&&r.head_sha===source.head_sha&&r.head_branch===source.head_branch,'artifact not exact source run');
}
export function readZipMembers(bytes,members,limits={},exactMembers=false){
 const bound=checkedLimits(limits);need(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=bound.maxCompressed,'ZIP bytes exceed limit');
 need(Array.isArray(members)&&members.length>0&&members.length<=bound.maxMembers&&members.every(n=>typeof n==='string'&&n.length>0&&n.length<=4096),'invalid selected members');
 const helper=fileURLToPath(new URL('./safe-zip-members.py',import.meta.url));let decoded;
 try{decoded=JSON.parse(execFileSync('python3',[helper,JSON.stringify(bound),JSON.stringify(members),exactMembers===true?'1':'0'],{input:bytes,encoding:'utf8',maxBuffer:Math.ceil(bound.maxSelectedBytes*4/3)+bound.maxMembers*8192+4096,timeout:30000,stdio:['pipe','pipe','pipe']}));}
 catch{throw Error('unsafe, malformed or oversized ZIP/member');}
 assert.deepEqual(Object.keys(decoded).sort(),[...members].sort(),'ZIP member result differs');
 const selected=Object.create(null);let sum=0;for(const m of members){const b=Buffer.from(decoded[m],'base64');need(b.length<=bound.maxMemberBytes,'member exceeds limit');sum+=b.length;need(sum<=bound.maxSelectedBytes,'selected total exceeds limit');selected[m]=b;}
 return selected;
}
// Artifact ID/name/digest comes from the authenticated source-run artifact
// metadata, not a PR-body pointer. Fetch the exact artifact endpoint fresh,
// compare API identity and dates, download bytes by ID, hash before ZIP parsing.
export async function readArtifactMembers({expected,source,members,now=new Date().toISOString(),limits={},exactMembers=false,read=ghRead,download=ghDownloadArtifact}){
 const bound=checkedLimits(limits),at=date(now);
 need(safeId(expected?.id)&&DIGEST.test(expected?.digest)&&typeof expected.name==='string','invalid trusted artifact selection');
 need(safeId(source?.id)&&source.event==='pull_request'&&source.run_attempt===1&&source.status==='completed'&&source.conclusion==='success'&&SHA.test(source.head_sha)&&typeof source.head_branch==='string'&&source.repository?.id===REPO_ID&&source.repository?.full_name===REPO&&source.head_repository?.id===REPO_ID,'source not exact successful PR run');
 metadata(expected,expected,source,at,bound);
 const fresh=await read(pathFor(expected.id));metadata(fresh,expected,source,at,bound);
 const bytes=await download(expected.id,bound.maxCompressed);
 need(Buffer.isBuffer(bytes)&&bytes.length===fresh.size_in_bytes&&bytes.length<=bound.maxCompressed,'artifact ZIP size mismatch');
 need(hash(bytes)===fresh.digest,'artifact ZIP hash mismatch');
 const files=readZipMembers(bytes,members,bound,exactMembers);
 return {id:fresh.id,name:fresh.name,downloadedZipDigest:hash(bytes),bytes:bytes.length,members:files};
}

// Exact member schemas for the new proof-bearing producer artifacts. Do not
// guess or accept similarly named members in nested paths; unknown schema fails.
export function futureFgrProofMembers(name,head){
 need(SHA.test(head),'invalid proof head');
 const profiles=['iphone-webkit','android-chromium','ipad-portrait-webkit','android-tablet-chromium'];
 if(profiles.some(p=>name===`fgr-draft-reuse-lane-${head}-attempt-1-${p}`))return ['producer-receipt.json','discovery.json'];
 if(name==='dungeon-veil-fgr-chapter-first-reports-android-tablet-chromium')return ['canonical.json','01-chapter.json','02-rest.json','chapter-last-run.json','complement-last-run.json'];
 throw Error('unknown mandatory FGR producer artifact schema');
}
export async function readFutureFgrProofArtifact(opts){
 const members=futureFgrProofMembers(opts.expected?.name,opts.source?.head_sha);
 return readArtifactMembers({...opts,members,exactMembers:true});
}
