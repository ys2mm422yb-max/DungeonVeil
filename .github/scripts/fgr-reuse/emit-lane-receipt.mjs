import fs from 'node:fs/promises';
import path from 'node:path';
import {createLaneReceipt} from './create-lane-receipt.mjs';
const [out,reportPath]=process.argv.slice(2);
const canonicalDigest=s=>/^[a-f0-9]{64}$/.test(s??'')?'sha256:'+s:s;
try{
 const prepared=JSON.parse(await fs.readFile(path.join(out,'inputs.json'),'utf8'));
 const source=prepared.source;
 if(source.project==='android-tablet-chromium')throw Error('tablet source reuse unavailable');
 const artifactUploads=[{name:'full-game-regression-results-'+source.project,id:Number(process.env.REPORT_ARTIFACT_ID),digest:canonicalDigest(process.env.REPORT_ARTIFACT_DIGEST)}];
 if(source.project.startsWith('android'))for(const k of ['proof','video'])artifactUploads.push({name:'player-death-success-'+k+'-'+source.head+'-'+source.project,id:Number(process.env['DEATH_'+k.toUpperCase()+'_ARTIFACT_ID']),digest:canonicalDigest(process.env['DEATH_'+k.toUpperCase()+'_ARTIFACT_DIGEST'])});
 // This file exists only after the actual test step compared the served index
 // byte-for-byte against the downloaded build. No source receipt on mismatch.
 prepared.build.servedIndexSha256=(await fs.readFile(path.join(out,'served-index.sha256'),'utf8')).trim();
 const receipt=createLaneReceipt({...prepared,artifactUploads,discoveryBytes:await fs.readFile(path.join(out,'discovery.json')),reportBytes:await fs.readFile(reportPath)});
 await fs.writeFile(path.join(out,'producer-receipt.json'),JSON.stringify(receipt,null,2));
 console.log('Exact source lane receipt prepared.');
}catch{console.error('Reuse producer evidence incomplete; ordinary future coverage required.');process.exitCode=1;}
