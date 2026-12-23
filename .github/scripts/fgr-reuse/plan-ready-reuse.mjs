import fs from 'node:fs';
import {collectReadyReuse} from './provenance-adapter/collect-rest.mjs';
import {pathToFileURL} from 'node:url';
const portraits=['android-chromium','ipad-portrait-webkit','iphone-webkit'];
const deny=()=>({candidate:false,sourceRunId:null});
const wanted=(source,project)=>'fgr-draft-reuse-lane-'+source.expected.head+'-attempt-1-'+project;
// This is routing eligibility only, never acceptance or a status override.
// It is used before the canonical stock-vs-shard job names are selected.
// A consumer still verifies original bytes, independent review, case/build/runner
// fingerprints in each active stock lane, or executes that original full lane.
export async function planReadyReuse({plan,event,runId,checkout,collect=collectReadyReuse}){
 try{
  const p=event?.pull_request;
  if(!p||p.draft!==false||plan?.event_name!=='pull_request'||plan.draft!==false||plan.resolved_mode!=='full'||plan.requested_mode!=='full'||plan.head_sha!==p.head?.sha||plan.base_sha!==p.base?.sha||
   plan.adaptive_plan?.status!=='valid'||!['low','medium','high'].includes(plan.adaptive_plan?.risk)||plan.binding_history?.status!=='clear'||
   !Array.isArray(plan.binding_history?.conclusions)||plan.binding_history.conclusions.some(x=>x!=='success')||
   !Array.isArray(plan.changed_files)||!plan.changed_files.length||plan.changed_files.some(f=>/^\.github\/|^docs\/ADAPTIVE_TEST_POLICY\.md$|^scripts\/validate-adaptive-test-plan\.mjs$/.test(f)))
     return deny();
  const result=await collect({prNumber:p.number,currentRunId:runId,checkoutSha:checkout});
  if(result?.kind!=='raw-metadata-candidate-not-admission'||result.expected?.head!==plan.head_sha||result.expected?.base!==plan.base_sha||result.expected?.checkout!==checkout||
   result.expected?.currentRun!==Number(runId)||!Number.isSafeInteger(result.expected?.sourceRun)||result.expected.sourceRun>=Number(runId))return deny();
  const all=result.sourceArtifactPages?.flatMap(p=>p.artifacts??[])??[];
  for(const project of portraits){
   const items=all.filter(a=>a.name===wanted(result,project));
   if(items.length!==1||items[0].expired!==false||!/^sha256:[a-f0-9]{64}$/.test(items[0].digest??'')||!Number.isSafeInteger(items[0].id)||items[0].workflow_run?.id!==result.expected.sourceRun)return deny();
  }
  return {candidate:true,sourceRunId:result.expected.sourceRun,reusableProfiles:portraits};
 }catch{return deny()}
}
export function routeFullMatrix(originalPilots,routing,bundle){
 // Only an eligible candidate plus an actually deployed consumer permits stock
 // ownership. The stock job always runs either verified reuse or its full browser path.
 if(routing?.candidate===true&&JSON.stringify(routing.reusableProfiles)===JSON.stringify(portraits)&&JSON.stringify(bundle?.reusableProfiles)===JSON.stringify(portraits)&&bundle?.prepareOutcome==='success'&&bundle?.uploadOutcome==='success'&&Number.isSafeInteger(bundle.artifactId)&&bundle.artifactId>0&&/^[a-f0-9]{64}$/.test(bundle.manifestDigest??''))return {tablet:originalPilots.tablet,ipad:false,phone:false,iphone:false,stockReuseCandidate:true};
 return {...originalPilots,stockReuseCandidate:false};
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const plan=JSON.parse(fs.readFileSync(process.argv[2],'utf8')),event=JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH,'utf8'));
 console.log(JSON.stringify(await planReadyReuse({plan,event,runId:process.env.GITHUB_RUN_ID,checkout:process.env.GITHUB_SHA})));
}
