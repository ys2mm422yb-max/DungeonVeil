import fs from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
const sha=()=>createHash('sha256');
export async function fingerprintTree(root){
 const rootStat=await fs.lstat(root);if(!rootStat.isDirectory()||rootStat.isSymbolicLink())throw Error('not a real directory');
 const entries=[];
 async function visit(abs,rel=''){
  for(const name of (await fs.readdir(abs)).sort()){
   if(!name||name.includes('\\')||name.includes('\0')||name==='.'||name==='..')throw Error('ambiguous path');
   const p=path.join(abs,name),key=rel?rel+'/'+name:name;const before=await fs.lstat(p);
   if(before.isSymbolicLink())throw Error('symlink not allowed: '+key);
   if(before.isDirectory())await visit(p,key);
   else if(before.isFile()){
    const h=sha();for await(const chunk of createReadStream(p))h.update(chunk);
    const after=await fs.lstat(p);if(!after.isFile()||after.ino!==before.ino||after.size!==before.size||after.mtimeMs!==before.mtimeMs||after.ctimeMs!==before.ctimeMs)throw Error('file changed during hashing: '+key);
    entries.push({path:key,size:before.size,sha256:h.digest('hex')});
   }else throw Error('unsupported path: '+key);
  }
 }
 await visit(root); entries.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
 if(!entries.length)throw Error('empty build');
 return {schema:1,files:entries,digest:sha().update(JSON.stringify(entries)).digest('hex')};
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){const result=await fingerprintTree(process.argv[2]);process.stdout.write(JSON.stringify(result,null,2)+'\n')}
