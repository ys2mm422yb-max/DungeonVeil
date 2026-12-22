import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
const MAX=180*1024*1024;
const REPO='ys2mm422yb-max/DungeonVeil',REPO_ID=1290214151;
const need=(v,m)=>{if(!v)throw Error(m)};
export function validateBuildArtifact(artifact,expected,now=Date.now()){
 need(artifact?.id===expected.id&&Number.isSafeInteger(artifact.id)&&artifact.id>0&&artifact.name===expected.name&&artifact.name==='dungeon-veil-pages-build-'+expected.checkout,'wrong build artifact');
 need(artifact.expired===false&&Date.parse(artifact.expires_at)>now&&Number.isSafeInteger(artifact.size_in_bytes)&&artifact.size_in_bytes>0&&artifact.size_in_bytes<=MAX&&/^sha256:[a-f0-9]{64}$/.test(artifact.digest??'')&&artifact.digest===expected.digest,'invalid build metadata');
 const w=artifact.workflow_run;need(w?.id===expected.sourceRun&&w.repository_id===REPO_ID&&w.head_repository_id===REPO_ID&&w.head_sha===expected.head,'foreign build run');
}
export async function verifyBuildStream(stream,artifact,expected){
 validateBuildArtifact(artifact,expected);
 let size=0;const h=createHash('sha256');
 for await(const b of stream){size+=b.length;need(size<=MAX&&size<=artifact.size_in_bytes,'build archive too large');h.update(b)}
 const digest='sha256:'+h.digest('hex');need(size===artifact.size_in_bytes&&digest===artifact.digest,'source build archive digest/size differ');return {id:artifact.id,digest,size};
}
// Only called in future Ready static job once, not once per browser lane.
// No archive content is extracted or executed; bound bytes to 180 MiB.
export async function downloadAndVerifyBuild(artifact,expected){
 validateBuildArtifact(artifact,expected);
 const proc=spawn('gh',['api','--method','GET','repos/'+REPO+'/actions/artifacts/'+artifact.id+'/zip'],{stdio:['ignore','pipe','ignore']});
 const exit=new Promise((resolve,reject)=>{proc.once('error',()=>reject(Error('build read unavailable')));proc.once('close',code=>resolve(code))});exit.catch(()=>{});
 const timer=setTimeout(()=>proc.kill('SIGKILL'),90_000);
 try{const result=await verifyBuildStream(proc.stdout,artifact,expected);need(await exit===0,'build API read failed');return result;}finally{clearTimeout(timer);if(proc.exitCode===null)proc.kill()}
}
