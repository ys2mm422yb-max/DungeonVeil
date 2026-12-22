const OWNER_ID=300157794;
const ISSUE_URL='https://api.github.com/repos/ys2mm422yb-max/DungeonVeil/issues/481';
const MARKER='<!-- dungeon-veil-reuse-acceptance:v1 -->';
const sha=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const prefixed=s=>typeof s==='string'&&/^sha256:[a-f0-9]{64}$/.test(s);
const time=x=>typeof x==='string'?Date.parse(x):NaN;
const sid=x=>Number.isSafeInteger(x)&&x>0;
const canonical=o=>Array.isArray(o)?o.map(canonical):o&&typeof o==='object'?Object.fromEntries(Object.keys(o).sort().map(k=>[k,canonical(o[k])])):o;
const eq=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
export function readExactReview(comments,{sourceRun,sourceAttempt,checkout,planDigest,project,producerReceiptSha256,originals,sourceCompletedAt,readyCreatedAt}){
 // Only use fully fetched immutable API issue comments authored by the verified
 // repository owner / established coordinator. Never trust a PR body or Bot
 // comment. Actual authorship of the independent check is established by the
 // existing independent verifier before this owner-authenticated ledger record.
 if(!Array.isArray(comments)||!sid(sourceRun)||sourceAttempt!==1||!sha(planDigest)||!sha(producerReceiptSha256)||!Number.isFinite(time(sourceCompletedAt))||!Number.isFinite(time(readyCreatedAt)))return null;
 const matches=[];
 for(const c of comments){
  if(c?.issue_url!==ISSUE_URL||c.user?.id!==OWNER_ID||c.author_association!=='OWNER'||c.user?.type!=='User'||!sid(c.id))continue;
  const body=c.body;
  if(typeof body!=='string'||!body.startsWith(MARKER+'\n'))continue;
  // Strict single-line JSON after marker, no prose/ambiguous duplicates.
  let record;try{record=JSON.parse(body.slice(MARKER.length+1))}catch{continue}
  if(record?.sourceRun!==sourceRun||record.project!==project)continue;
  if(c.created_at!==c.updated_at||!Number.isFinite(time(c.created_at))||!(time(sourceCompletedAt)<time(c.created_at)&&time(c.created_at)<time(readyCreatedAt)))return null;
  if(record.schema!==1||record.kind!=='independent-original-reuse-review'||record.worker!=='verifier'||record.sourceAttempt!==sourceAttempt||record.checkout!==checkout||record.planDigest!==planDigest||
   record.producerReceiptSha256!==producerReceiptSha256||!sha(record.reviewNoteDigest))return null;
  if(!Array.isArray(record.originals)||record.originals.some(a=>!sid(a.id)||typeof a.name!=='string'||!prefixed(a.digest))||!eq(record.originals,originals))return null;
  if(record.decision!=='accepted'&&record.decision!=='rejected')return null;
  matches.push({...record,commentId:c.id});
 }
 // Conflicting or duplicate matching records are not automatic permission.
 if(matches.length!==1||matches[0].decision!=='accepted')return null;
 return {...matches[0],independent:true};
}
