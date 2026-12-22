import {createHash} from 'node:crypto';
import {createLaneReceipt} from './create-lane-receipt.mjs';
import {makeDiscoveryManifest} from './make-discovery-manifest.mjs';
const canonical=o=>Array.isArray(o)?o.map(canonical):o&&typeof o==='object'?Object.fromEntries(Object.keys(o).sort().map(k=>[k,canonical(o[k])])):o;
const canonicalHash=o=>createHash('sha256').update(JSON.stringify(canonical(o))).digest('hex');
const bytesHash=b=>createHash('sha256').update(b).digest('hex');
const same=(a,b)=>canonicalHash(a)===canonicalHash(b);
const reusableProfiles=['android-chromium','ipad-portrait-webkit','iphone-webkit'];
const no=reason=>({accepted:false,reason});
// Local composed core. apiAdmission must be the result of validate.mjs from
// trusted REST + original ZIP bytes, independentReview from a verified reviewer
// record. This module cannot establish those external facts on its own.
export function verifyLaneReuse({producerReceiptBytes,sourceInputs,apiAdmission,current,independentReview}){
 try{
  if(apiAdmission?.sourceFreshness?.schema!==1||apiAdmission?.version!==2||JSON.stringify(apiAdmission.reusableProfiles)!==JSON.stringify(reusableProfiles)||!reusableProfiles.includes(current?.source?.project)||apiAdmission?.kind!=='metadata-eligible-only'||apiAdmission.sourceRun>=apiAdmission.currentRun)return no('source API admission missing');
  const sourceReceipt=JSON.parse(producerReceiptBytes);
  const recomputed=createLaneReceipt(sourceInputs);
  if(!same(sourceReceipt,recomputed))return no('producer receipt cannot be reproduced from verified originals');
  const s=recomputed.source,c=current.source;
  if(s.runId!==apiAdmission.sourceRun||c.runId!==apiAdmission.currentRun||s.pr!==apiAdmission.pr||s.head!==apiAdmission.head||s.base!==apiAdmission.base||s.checkout!==apiAdmission.checkout||s.tree!==apiAdmission.tree||
   c.draft!==false||c.attempt!==1||c.runId<=s.runId)return no('current or historical source identity drift');
  const invariant=['repo','target','workflowId','event','pr','head','base','checkout','tree','workflowBlob','planDigest','testsDigest','lockfileDigest','environmentPolicyDigest','mode','project','parents'];
  if(invariant.some(k=>!same(s[k],c[k])))return no('current source or scope fingerprint changed');
  if(current.build.actualDigest!==recomputed.build.actualDigest||current.build.expectedDigest!==current.build.actualDigest||current.build.indexSha256!==recomputed.build.indexSha256||!same(current.runner,recomputed.runner))return no('build or runner differs');
  const currentManifest=makeDiscoveryManifest(current.discoveryBytes,[s.project]);
  // Discovery byte output may include different local paths/timestamps; compare
  // independently normalized execution config and exact case identities.
  if(currentManifest.configDigest!==recomputed.caseManifest.configDigest||!same(currentManifest.profiles,recomputed.caseManifest.profiles))return no('current case manifest differs');
  if(!same(apiAdmission.sourceFreshness.artifacts.map(({id,name,digest})=>({id,name,digest})).sort((a,b)=>a.id-b.id),apiAdmission.artifacts.slice().sort((a,b)=>a.id-b.id)))return no('freshness inventory drift');
  const required=recomputed.artifacts;
  if(required.some(a=>!apiAdmission.artifacts?.some(b=>b.id===a.id&&b.name===a.name&&b.digest===a.digest)))return no('API artifact identities do not bind original lane');
  const receiptSha=bytesHash(producerReceiptBytes),review=independentReview;
  if(review?.decision!=='accepted'||review?.independent!==true||review.sourceRun!==s.runId||review.sourceAttempt!==s.attempt||review.checkout!==s.checkout||review.planDigest!==s.planDigest||review.project!==s.project||review.producerReceiptSha256!==receiptSha||
   !same(review.originals,required))return no('independently accepted exact original evidence unavailable');
  return {accepted:true,schema:2,reusableProfiles,sourceFreshness:apiAdmission.sourceFreshness,kind:'fresh-ready-lane-assurance',currentRun:c.runId,sourceRun:s.runId,sourceAttempt:s.attempt,checkout:s.checkout,tree:s.tree,project:s.project,producerReceiptSha256:receiptSha,sourceArtifactIds:required.map(a=>a.id),caseManifestDigest:recomputed.caseManifestDigest,buildDigest:recomputed.build.actualDigest,counts:recomputed.counts};
 }catch(e){return no('verification failed')}
}
