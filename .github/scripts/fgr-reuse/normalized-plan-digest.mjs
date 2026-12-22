import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import fs from 'node:fs';
function exactBlock(body,name){
 const a='<!-- '+name+':start -->',b='<!-- '+name+':end -->';
 const start=body.indexOf(a),end=body.indexOf(b);
 if(start<0||end<=start||start!==body.lastIndexOf(a)||end!==body.lastIndexOf(b))throw Error('ambiguous plan block '+name);
 return body.slice(start+a.length,end).split('\n').map(l=>l.trimEnd()).join('\n').trim();
}
export function normalizedPlanDigest(body){
 if(typeof body!=='string')throw Error('missing plan');
 body=body.replace(/\r\n/g,'\n');
 const adaptive=exactBlock(body,'adaptive-test-plan'),decision='\n### Verifier decision\n';
 const i=adaptive.indexOf(decision);
 if(i<0||i!==adaptive.lastIndexOf(decision)||/\n### /.test(adaptive.slice(i+decision.length)))throw Error('ambiguous verifier section');
 const verifier=adaptive.slice(i+decision.length).trim();
 if(!/^`(?:pending|accepted|expanded)`(?:\n|$)/.test(verifier))throw Error('invalid verifier decision');
 const criteria=adaptive.slice(0,i).trim();
 const fgr=exactBlock(body,'full-game-regression-selection');
 const canonical=JSON.stringify({adaptiveCriteria:criteria,fgr});
 return {digest:createHash('sha256').update(canonical).digest('hex'),verifierDecision:verifier.split('\n')[0].replaceAll('`','')};
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)console.log(JSON.stringify(normalizedPlanDigest(fs.readFileSync(process.argv[2],'utf8'))))
