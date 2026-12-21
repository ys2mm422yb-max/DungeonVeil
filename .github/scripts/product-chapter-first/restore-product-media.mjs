import fs from 'node:fs';
import path from 'node:path';
const [,,from,to]=process.argv;
function entryAt(p){
 try{return fs.lstatSync(p);}catch(e){if(e.code==='ENOENT')return null;throw e;}
}
const operations=[];
function plan(a,b){
 const previous=entryAt(b);
 if(previous&&!previous.isDirectory())throw Error('Evidence directory collides: '+b);
 if(!previous)operations.push(()=>fs.mkdirSync(b,{recursive:true}));
 for(const entry of fs.readdirSync(a,{withFileTypes:true})){
  const src=path.join(a,entry.name),dst=path.join(b,entry.name);
  if(entry.isDirectory())plan(src,dst);
  else if(entry.isFile()){
   if(entryAt(dst))throw Error('Evidence file collides: '+dst);
   operations.push(()=>fs.copyFileSync(src,dst,fs.constants.COPYFILE_EXCL));
  }else throw Error('Unsupported evidence type: '+entry.name);
 }
}
plan(from,to);
for(const apply of operations)apply();
