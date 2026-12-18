import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
// Match the actions/upload-artifact@v4 default admission (no hidden files).
const root=path.resolve(process.argv[2]);
assert(fs.lstatSync(root).isDirectory()&&fs.realpathSync(root)===root);
assert(fs.lstatSync(path.join(root,'index.html')).isFile());
const hash=createHash('sha256'), chunk=Buffer.allocUnsafe(1024*1024);
function walk(dir){
 for(const name of fs.readdirSync(path.join(root,dir)).sort()){
  if(name.startsWith('.'))continue;
  const rel=path.join(dir,name), abs=path.join(root,rel), st=fs.lstatSync(abs);
  if(st.isDirectory())walk(rel);else{
   assert(st.isFile());
   const h=createHash('sha256'), fd=fs.openSync(abs,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
   try{
    const opened=fs.fstatSync(fd);assert(opened.isFile()&&opened.size===st.size);
    let n,total=0;while((n=fs.readSync(fd,chunk))!==0){total+=n;assert(total<=st.size);h.update(chunk.subarray(0,n));}
    assert.equal(total,st.size);
   }finally{fs.closeSync(fd);}
   hash.update(JSON.stringify([rel,st.size,h.digest('hex')])+'\n');
  }
 }
}
walk('');console.log(hash.digest('hex'));
