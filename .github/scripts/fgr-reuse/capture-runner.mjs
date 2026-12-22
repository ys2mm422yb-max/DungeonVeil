import fs from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import path from 'node:path';
import os from 'node:os';
import {execFileSync} from 'node:child_process';
const hashText=t=>createHash('sha256').update(t).digest('hex');
async function fileDigest(p){const h=createHash('sha256');for await(const chunk of createReadStream(p))h.update(chunk);return h.digest('hex')}
const workspace=process.argv[2],browser=process.argv[3];
if(!workspace||!['chromium','webkit'].includes(browser))throw Error('usage: capture-runner.mjs app-dir chromium|webkit');
const require=createRequire(path.join(path.resolve(workspace),'package.json'));
const testRequire=createRequire(require.resolve('@playwright/test/package.json'));
const playwrightRequire=createRequire(testRequire.resolve('playwright/package.json'));
const core=playwrightRequire('playwright-core'),packageInfo=playwrightRequire('playwright-core/package.json');
if(testRequire('@playwright/test/package.json').version!==packageInfo.version)throw Error('Playwright package version mismatch');
const coreRoot=path.dirname(playwrightRequire.resolve('playwright-core/package.json'));
const browsersJson=await fs.readFile(path.join(coreRoot,'browsers.json'),'utf8');
const packageBrowsers=JSON.parse(browsersJson).browsers;
const primary=core[browser].executablePath(),binaries=[primary];let installationRoots=[];
// Chromium defaults to the headless-shell binary. Bind it as well as the
// normal executable, and fail closed if either selected binary is unavailable.
if(browser==='chromium'){
 const shell=packageBrowsers.find(b=>b.name==='chromium-headless-shell');
 if(!shell)throw Error('missing headless shell revision');
 const registry=path.dirname(path.dirname(path.dirname(primary)));
 const shellDir=path.join(registry,'chromium_headless_shell-'+shell.revision);
 const candidates=[path.join(shellDir,'chrome-linux','headless_shell'),path.join(shellDir,'chrome-headless-shell-linux64','chrome-headless-shell')];
 let found='';
 for(const c of candidates)try{if((await fs.stat(c)).isFile()){found=c;break}}catch{}
 if(!found)throw Error('missing installed headless shell');binaries.push(found);
 installationRoots=[path.dirname(path.dirname(primary)),shellDir];
}else{
 const root=path.dirname(primary);
 // Linux WebKit launcher selects GTK or WPE binaries and corresponding libraries.
 // Fingerprint complete installation, not merely pw_run.sh.
 installationRoots=[root];
 for(const p of ['minibrowser-gtk/bin/MiniBrowser','minibrowser-gtk/bin/WebKitWebProcess','minibrowser-wpe/bin/MiniBrowser'])try{if((await fs.stat(path.join(root,p))).isFile())binaries.push(path.join(root,p))}catch{}
 if(binaries.length===1)throw Error('missing actual WebKit browser binary');
}
async function fingerprintInstallation(root){
 const rootReal=await fs.realpath(root),entries=[];
 async function visit(abs,rel=''){
  for(const name of (await fs.readdir(abs)).sort()){
   const p=path.join(abs,name),key=rel?rel+'/'+name:name,stat=await fs.lstat(p);
   if(stat.isDirectory())await visit(p,key);
   else if(stat.isFile())entries.push({path:key,size:stat.size,sha256:await fileDigest(p)});
   else if(stat.isSymbolicLink()){
    const raw=await fs.readlink(p),real=await fs.realpath(p);
    if(!real.startsWith(rootReal+'/'))throw Error('external browser symlink');
    entries.push({path:key,target:path.relative(rootReal,real),link:raw});
   }else throw Error('unsupported browser installation entry');
  }
 }
 await visit(root);return {name:path.basename(root),files:entries.length,digest:hashText(JSON.stringify(entries))};
}
const installations=[];for(const root of installationRoots)installations.push(await fingerprintInstallation(root));
const fsHashes=[];for(const p of binaries){const s=await fs.stat(p);if(!s.isFile())throw Error('missing actual browser binary');fsHashes.push({name:path.basename(p),size:s.size,sha256:await fileDigest(p)})}
const osRelease=await fs.readFile('/etc/os-release','utf8');
const browserExecutableDigest=hashText(JSON.stringify({fsHashes,installations}));
const runtimeInputsDigest=hashText(JSON.stringify({osRelease,platform:os.platform(),arch:os.arch(),kernel:os.release(),browsersJson,flags:{CI:process.env.CI??'',BASE_PATH:process.env.BASE_PATH??'',DUNGEON_VEIL_URL:process.env.DUNGEON_VEIL_URL??''}}));
const data={browser,playwright:packageInfo.version,imageOS:process.env.ImageOS??'',imageVersion:process.env.ImageVersion??'',node:process.version,pnpm:execFileSync('pnpm',['--version'],{encoding:'utf8'}).trim(),browserExecutableDigest,runtimeInputsDigest,binaries:fsHashes,installations};
console.log(JSON.stringify(data,null,2))
