import subprocess
import hashlib, json, os, re, shutil, stat, tempfile
from pathlib import Path
from urllib.parse import urlparse
SHA=re.compile(r'[0-9a-f]{40}\Z')
SHA256=re.compile(r'[0-9a-f]{64}\Z')
BRANCH='fix/mobile-telegraphs-room-21-50-balance'
REPO='ys2mm422yb-max/DungeonVeil'
def check(ok,why):
 if not ok: raise ValueError(why)
def prove_provenance(auth, receipt, report):
 # auth only from coordinator's checked event + checked-out Git tree/parents +
 # hash of the single upstream build manifest, never from untrusted shard files.
 common=('event','checkout','tree','build','run','repo','ref','project')
 check(auth['repo']==REPO and all(receipt.get(k)==auth[k] for k in common),'identity')
 check(SHA.fullmatch(auth['checkout']) and SHA.fullmatch(auth['tree']) and SHA256.fullmatch(auth['build']),'git or build digest')
 md=report['config']['metadata']; ci=md.get('ci',{}); git=md.get('gitCommit',{})
 expected=f'https://github.com/{REPO}/actions/runs/{auth["run"]}'
 check(ci.get('buildHref')==expected and ci.get('commitHash')==git.get('hash')==auth['checkout'],'report CI identity')
 if auth['event']=='pull_request':
  number=auth['number']; base=auth['base']; source=auth['source']
  check(type(number) is int and number>0 and SHA.fullmatch(base) and SHA.fullmatch(source),'PR input')
  check(auth['ref']==f'refs/pull/{number}/merge' and auth['baseRef']==BRANCH and auth['parents']==[base,source],'checked-out PR parents')
  check(all(receipt.get(k)==auth[k] for k in ('number','base','source','baseRef','parents')),'shard PR parents')
  check(ci.get('prBaseHash')==base and ci.get('prHref')==f'https://github.com/{REPO}/pull/{number}' and git.get('subject')==f'Merge {source} into {base}','report PR identity')
 elif auth['event']=='push':
  check(auth['ref']==f'refs/heads/{BRANCH}' and auth['checkout']==auth['source'],'target push identity')
  check(receipt.get('source')==auth['source'],'shard push source')
  check(not any(k in receipt for k in ('number','base','baseRef')) and not any(k in ci for k in ('prBaseHash','prHref')),'unexpected PR fields on push')
 else: raise ValueError('unsupported event')
def stream_entry(root,rel,size,sha,dest):
 q=Path(rel)
 check(root.is_absolute() and root.resolve()==root and not q.is_absolute() and q.parts and '..' not in q.parts and q.as_posix()==rel,'unsafe path')
 check(type(size) is int and size>=0 and SHA256.fullmatch(sha),'invalid receipt')
 # Open anchored components no-follow; even a swapped directory cannot redirect
 # later lookup through an untrusted symlink. Input roots are coordinator-owned.
 fd=os.open(root,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
 try:
  for name in q.parts[:-1]:
   new=os.open(name,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW,dir_fd=fd)
   os.close(fd); fd=new
  f=os.open(q.name,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK,dir_fd=fd)
  with os.fdopen(f,'rb') as src:
   info=os.fstat(src.fileno())
   check(stat.S_ISREG(info.st_mode) and info.st_size==size,'nonregular or wrong length')
   dest.parent.mkdir(parents=True,exist_ok=True)
   h=hashlib.sha256(); n=0
   with dest.open('xb') as out:
    while chunk:=src.read(1024*1024):
     n+=len(chunk); check(n<=size,'source grew'); h.update(chunk); out.write(chunk)
   check(n==size and h.hexdigest()==sha,'source size or digest changed')
 finally: os.close(fd)
def publish_join(final, entries, report, attachment_paths):
 # entries from already-validated complete shard inventories; attachment paths
 # are tuples (report_attachment, canonical_relative_path), not arbitrary URLs.
 check(final.is_absolute() and final.parent.resolve()==final.parent and not final.exists() and not final.is_symlink(),'fresh final root')
 stage=Path(tempfile.mkdtemp(prefix='.product-join-',dir=final.parent))
 try:
  seen=set()
  for root,rel,size,sha in entries:
   check(rel not in seen and rel not in {'.last-run.json','complete-runtime-results.json','shard.json'},'duplicate or reserved path')
   seen.add(rel); stream_entry(root,rel,size,sha,stage/rel)
  for a,rel in attachment_paths:
   check(rel in seen,'attachment not admitted')
   a['path']=str(final/rel)
  with (stage/'complete-runtime-results.json').open('x') as out: json.dump(report,out)
  # One writer owns final root under the aggregate run. Same filesystem rename;
  # CI collector still runs separately against the published raw results.
  os.rename(stage,final)
 except BaseException:
  shutil.rmtree(stage,ignore_errors=True)
  raise

require=check
def cases(suites):
 for suite in suites:
  for spec in suite.get('specs',[]):
   for t in spec['tests']:
    yield (spec['id'],Path(spec['file']).name,spec['title'],t['projectName']),t
  yield from cases(suite.get('suites',[]))
def digest_file(p):
 with p.open('rb') as f:return hashlib.file_digest(f,'sha256').hexdigest()
def build_fingerprint(build):
 h=hashlib.sha256()
 for p in sorted(build.rglob('*')):
  require(not p.is_symlink(),'symlink in immutable build')
  if p.is_file():h.update(json.dumps([p.relative_to(build).as_posix(),p.stat().st_size,digest_file(p)],separators=(',',':')).encode()+b'\n')
 return h.hexdigest()
def git(repo,*args):
 return subprocess.check_output(['git',*args],cwd=repo,text=True).strip()
def authority_for_checkout(repo,build):
 env=os.environ; event=env['GITHUB_EVENT_NAME']; data=json.loads(Path(env['GITHUB_EVENT_PATH']).read_text())
 checkout,*parents=git(repo,'rev-list','--parents','-n','1','HEAD').split()
 a=dict(event=event,checkout=checkout,tree=git(repo,'rev-parse','HEAD^{tree}'),build=build,run=int(env['GITHUB_RUN_ID']),repo=env['GITHUB_REPOSITORY'],ref=env['GITHUB_REF'],project=TABLET)
 require(checkout==env['GITHUB_SHA'],'checkout mismatch')
 if event=='pull_request':
  pr=data['pull_request']; a.update(number=pr['number'],base=pr['base']['sha'],source=pr['head']['sha'],baseRef=pr['base']['ref'],parents=parents)
 else:
  require(event=='push' and checkout==data['after'],'push event mismatch');a['source']=data['after']
 return a

import sys, time
TABLET='android-tablet-chromium'
FILES="""complete-runtime-evidence complete-runtime-room-titles renderer-recovery-hidden-hud
post-clear-player-hazards atomic-room-readiness worldboss-block1 full-game-smoke enemy-registry-codex
enemy-roster-visual-evidence""".split()
A_FILES={'enemy-registry-codex','enemy-roster-visual-evidence','post-clear-player-hazards','renderer-recovery-hidden-hud','worldboss-block1'}
B_FILES=set(FILES)-A_FILES-{'complete-runtime-evidence'}
A_RUNTIME={'solo one renderer survives uninterrupted rooms 1-100'}
B_RUNTIME={'duo one renderer survives uninterrupted rooms 1-100','room hazards stop before the final enemy death animation finishes','lost WebGL context recovers without leaving a black active fight'}
SKIPS={'abandoned Solo entry recovery cannot overwrite HP on Continue','Solo Pause stays actionable after a renderer recovery deadline','Solo renderer allocation failure preserves the pending room gift through lifecycle and retry'}
REPORT='complete-runtime-results.json'
MAX_SHARD_BYTES=350*1024*1024
def require_shard_budget(entries):
 sizes=[entry['bytes'] for entry in entries]
 require(all(type(n) is int and n>=0 for n in sizes) and sum(sizes)<=MAX_SHARD_BYTES, 'intermediate tablet shard exceeds 350 MiB')
def cohort(k):
 name=Path(k[1]).name.removesuffix('.spec.mjs'); title=k[2]
 require(name in FILES and k[3]==TABLET,'unexpected file or project in catalog')
 if name in A_FILES or title in A_RUNTIME:return 'A'
 if name in B_FILES or title in B_RUNTIME:return 'B'
 raise ValueError(f'unknown runtime test: {k}')
def read_rows(report):
 rows=list(cases(report['suites']))
 keys={k for k,_ in rows}
 require(len(keys)==len(rows),'duplicated case identity')
 return rows
def restrict(catalog,group):
 require(len(catalog)==len(set(catalog)) and len({k[2] for k in catalog})==len(catalog),'duplicate catalog title or ID')
 require({k[2] for k in catalog if k[1]=='complete-runtime-evidence.spec.mjs'}==A_RUNTIME|B_RUNTIME,'both journeys and runtime cases must stay intact')
 subset={k for k in catalog if cohort(k)==group};require(subset,'empty shard')
 return subset
def path_files(root):
 for p in sorted(root.rglob('*')):
  require(not p.is_symlink() and (p.is_dir() or p.is_file()),'unexpected file type')
  if p.is_file():yield p.relative_to(root).as_posix(),p
def validate_stock_scope(repo):
 workflow=(repo/'.github/workflows/complete-runtime-evidence-qa.yml').read_text()
 start='      - name: Validate Solo and Duo rooms 1-100 with compact four-device evidence'
 require(workflow.count(start)==1,'missing or duplicate stock Runtime selector')
 block=workflow.split(start,1)[1].split('      - name:',1)[0]
 selected=re.findall(r'tests/([A-Za-z0-9-]+)\.spec\.mjs',block)
 require(selected==FILES,'sharding no longer matches the original Runtime spec list')
DRAFT_MARKER='<!-- dungeon-veil-complete-runtime-tablet-cohorts-pilot:v1 -->'
def validate_draft_opt_in():
 if os.environ.get('GITHUB_EVENT_NAME')!='pull_request':return
 event=json.loads(Path(os.environ['GITHUB_EVENT_PATH']).read_text()); pr=event['pull_request']
 if not pr['draft']:return
 markers=[line for line in (pr.get('body') or '').splitlines() if 'dungeon-veil-complete-runtime-tablet-cohorts-pilot' in line]
 require(markers==[DRAFT_MARKER] and pr['head']['ref']=='fix/ci-android-tablet-runtime-cohorts'
         and pr['base']['ref']==BRANCH and pr['base']['repo']['full_name']==REPO==pr['head']['repo']['full_name'],
         'Draft tablet pilot requires exact branch, repo, target and literal marker')
def main():
 cmd=sys.argv[1]
 game=Path('artifacts/dungeon-rpg').resolve(); raw=game/'test-results'; repo=Path(git(game,'rev-parse','--show-toplevel'))
 validate_stock_scope(repo)
 validate_draft_opt_in()
 if cmd=='build-digest':
  print(build_fingerprint(game/'dist/public'));return
 expected=os.environ['EXPECTED_BUILD']
 builder=int(os.environ['BUILDER_ATTEMPT']); attempt=int(os.environ['GITHUB_RUN_ATTEMPT'])
 require(1<=builder<=attempt,'invalid builder attempt')
 if cmd=='run':
  group=sys.argv[2]; dest=Path(sys.argv[3]).resolve()
  a=authority_for_checkout(repo,build_fingerprint(game/'dist/public'))
  require(a['build']==expected and not raw.exists() and not dest.exists(),'stale root or build')
  specs=[f'tests/{x}.spec.mjs' for x in FILES]
  cli=(game/'node_modules/@playwright/test/cli.js').resolve(strict=True)
  full=['node',str(cli),'test','--config=playwright.complete-runtime.config.mjs','--project='+TABLET,*specs]
  subprocess.run([*full,'--list'],cwd=game,check=True)
  discovery=json.loads((raw/REPORT).read_text()); catalog=[k for k,_ in read_rows(discovery)]
  selected=restrict(catalog,group)
  # Playwright matches full title; the preceding space separates hierarchy.
  grep='(?:'+'|'.join(re.escape(k[2]).replace('\\ ',' ') for k in sorted(selected))+')$'
  require({k for k in catalog if re.search(grep,' '+k[2])}==selected,'grep selection is ambiguous')
  shutil.rmtree(raw)
  status=subprocess.run(['timeout','--signal=TERM','--kill-after=30s','55m',*full,'--grep',grep],cwd=game).returncode
  require(build_fingerprint(game/'dist/public')==a['build'],'build changed')
  preview=Path('/tmp/dungeon-veil-complete-runtime-preview.log')
  if status and preview.is_file():shutil.copyfile(preview,raw/f'runtime-tablet-{group}-preview.log')
  dest.mkdir()
  inventory=[]; raw_bytes=0
  for rel,p in path_files(raw):
   if rel=='.last-run.json':continue
   if status==0 and Path(rel).suffix.lower() not in {'.png','.webm','.json'}:
    require(not rel.endswith(('trace.zip','error-context.md')), 'raw diagnostic in successful shard')
    continue
   size=p.stat().st_size; raw_bytes+=size
   require(raw_bytes<=MAX_SHARD_BYTES,'intermediate tablet shard exceeds 350 MiB')
   sha=digest_file(p)
   stream_entry(raw,rel,size,sha,dest/rel)
   inventory.append(dict(path=rel,bytes=size,sha256=sha))
  (dest/'receipt.json').write_text(json.dumps(dict(authority=a,shard=group,builderAttempt=builder,attempt=attempt,catalog=catalog,originalRoot=str(raw),exit=status,files=inventory)))
  sys.exit(status if status in range(256) else 1)
 if cmd=='aggregate':
  shard_dir=Path(sys.argv[2]).resolve()
  # Final needs both runners and runtime-contracts. Pin event/git plus the
  # trusted builder's expected digest, without downloading the binary build.
  a=authority_for_checkout(repo,expected)
  merged=None; files=[]; seen=set(); attachments=[]; all_catalog=None; fail=False
  for group in ('A','B'):
   root=shard_dir/f'complete-runtime-tablet-shard-{group}'
   r=json.loads((root/'receipt.json').read_text())
   require(r['shard']==group and r['builderAttempt']==builder and type(r['attempt']) is int and builder<=r['attempt']<=attempt,'wrong shard attempt or label')
   inventory={f['path']:f for f in r['files']}
   require_shard_budget(r['files'])
   require(len(inventory)==len(r['files']) and set(inventory)=={x for x,_ in path_files(root)}-{'receipt.json'},'incomplete/extra inventory')
   h=inventory.pop(REPORT); reportfile=root/REPORT
   require(not reportfile.is_symlink() and reportfile.is_file(),'unsafe report file')
   require(reportfile.stat().st_size==h['bytes'] and digest_file(reportfile)==h['sha256'],'report integrity')
   report=json.loads(reportfile.read_text())
   prove_provenance(a,r['authority'],report)
   config=[p for p in report['config']['projects'] if p['name']==TABLET]
   require(len(config)==1 and config[0]['retries']==0 and config[0]['repeatEach']==1,'report retry policy')
   current={tuple(k) for k in r['catalog']}
   require(len(current)==len(r['catalog']) and (all_catalog is None or all_catalog==current),'mismatching discovery catalog')
   all_catalog=current
   target=restrict(list(current),group); rows=read_rows(report); keys={k for k,_ in rows}
   require(keys==target and not keys&seen,'different or overlapping case set')
   seen|=keys
   failed=bool(r['exit'] or report['errors'])
   for key,t in rows:
    attempts=t['results']
    if key[2] in SKIPS:
     require(t['status']=='skipped' and len(attempts)==1 and attempts[0]['status']=='skipped' and attempts[0]['retry']==0,'device skip changed')
    else:
     require(t['status']!='skipped' and len(attempts)==1 and attempts[0]['retry']==0,'missing attempt or changed skip')
     require(t['expectedStatus']=='passed','unexpected declared test status')
     failed|=t['status']!='expected' or attempts[0]['status']!='passed'
    for m in attempts[0]['attachments']:
     if 'path' in m:
      absolute=Path(m['path']); source=Path(r['originalRoot'])
      require(absolute.is_absolute() and absolute.is_relative_to(source),'attachment escapes original root')
      rel=absolute.relative_to(source).as_posix()
      require(rel in inventory,'missing raw attachment')
      attachments.append((m,rel))
     else:require('body' in m,'empty attachment')
   fail|=failed
   for rel,f in inventory.items():files.append((root,rel,f['bytes'],f['sha256']))
   if merged is None:merged=report
   else:
    merged['suites']+=report['suites']; merged['errors']+=report['errors']
    for k in ('expected','skipped','unexpected','flaky'):merged['stats'][k]+=report['stats'][k]
    merged['stats']['duration']=max(merged['stats']['duration'],report['stats']['duration'])
  require(seen==all_catalog,'full plan not covered')
  merged['config']['metadata']['completeRuntimeTabletCohorts']=dict(a,caseCount=len(seen))
  publish_join(raw,files,merged,attachments)
  sys.exit(1 if fail or merged['stats']['unexpected'] or merged['stats']['flaky'] else 0)
 raise ValueError('unsupported mode')
if __name__=='__main__': main()

