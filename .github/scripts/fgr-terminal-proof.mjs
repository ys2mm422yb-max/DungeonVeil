import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const CAP=25*1024*1024;
const PROJECT='android-tablet-chromium';
const TITLE='solo death uses an explicit visual death state before the final overlay';
const PREFIX='player-death-solo-'+PROJECT;
const GROUPS={evidence:{[PREFIX+'.png']:'screenshot',[PREFIX+'.trace.json']:'trace'}, video:{[PREFIX+'.webm']:'video'}};
const hash=b=>createHash('sha256').update(b).digest('hex');
function directory(root,names){
 assert(fs.lstatSync(root).isDirectory() && path.resolve(root)===fs.realpathSync(root));
 const expected=[...Object.keys(names),'manifest.json','SHA256SUMS'].sort();
 assert.deepEqual(fs.readdirSync(root).sort(),expected);
 const out={};let total=0;
 for(const n of expected){
  const fd=fs.openSync(path.join(root,n),fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
  try{
   const info=fs.fstatSync(fd); assert(info.isFile()&&info.size>0&&info.size<=CAP-total);
   const b=Buffer.alloc(info.size);let pos=0;while(pos<b.length){const count=fs.readSync(fd,b,pos,b.length-pos,null);assert(count>0);pos+=count;} assert.equal(fs.fstatSync(fd).size,info.size);out[n]=b;total+=info.size;
  }finally{fs.closeSync(fd);}
 }
 const meta=JSON.parse(out['manifest.json']);
 const entries=meta.artifactFiles;
 assert.equal(entries.length,Object.keys(names).length);
 assert.deepEqual(entries.map(x=>x.stagedName).sort(),Object.keys(names).sort());
 for(const e of entries){assert.equal(e.category,names[e.stagedName]);assert.equal(out[e.stagedName].length,e.bytes);assert.equal(hash(out[e.stagedName]),e.sha256);}
 const lines=out.SHA256SUMS.toString('utf8').trimEnd().split('\n');
 assert.deepEqual(lines.slice().sort(),entries.map(e=>e.sha256+'  '+e.stagedName).sort());
 return {out,total,meta};
}
export function verifyTerminal({evidence,video,authority}){
 const e=directory(evidence,GROUPS.evidence),v=directory(video,GROUPS.video);
 assert(e.total+v.total<=CAP);
 for(const m of [e.meta,v.meta]){
  assert.equal(m.version,1);assert.equal(m.headSha,authority.parents[1]);assert.equal(m.checkoutSha,authority.checkout);
  assert.equal(m.runId,Number(authority.run));assert.equal(m.runAttempt,Number(authority.attempt));
  assert.equal(m.project,PROJECT);assert.equal(m.specFile,'player-death-state.spec.mjs');assert.equal(m.testTitle,TITLE);
  assert.equal(m.files.length,3);assert.deepEqual(m.files,m.files.filter(x=>[...e.meta.artifactFiles,...v.meta.artifactFiles].some(y=>JSON.stringify(x)===JSON.stringify(y))));
 }
 assert.deepEqual(e.meta.files,v.meta.files); assert.deepEqual(e.meta.traceAcceptance,v.meta.traceAcceptance);
 const t=JSON.parse(e.out[PREFIX+'.trace.json']), a=e.meta.traceAcceptance;
 assert.equal(t.project,PROJECT);assert(t.before.hp>0 && t.before.status==='playing');
 assert(t.after.hp===0&&t.after.status==='gameover'&&t.after.playerLastAttackTime===0);
 assert.deepEqual(t.deathSequenceStates,['settling','settled']);assert.equal(t.deathSequence,'settled');
 assert.equal(t.terminalRenderMode,'frozen-final-pose');assert.equal(t.terminalRenderFrames,1);
 assert(t.postDeathAttackBlocked===true&&Number.isFinite(t.postDeathAttackObservedMs)&&t.postDeathAttackObservedMs>0);
 for(const k of Object.keys(a))assert.deepEqual(a[k],t[k]);
 return {total:e.total+v.total,files:[...e.meta.artifactFiles,...v.meta.artifactFiles]};
}

if(process.argv[1]===new URL(import.meta.url).pathname){
 const [evidence,video,receipt]=process.argv.slice(2);
 const authority=JSON.parse(fs.readFileSync(receipt,'utf8'));
 assert.equal(authority.group,'B');console.log(JSON.stringify(verifyTerminal({evidence,video,authority})));
}
