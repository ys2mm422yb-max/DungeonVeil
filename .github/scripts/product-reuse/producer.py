"""Optional Product Draft producer; never authorizes reuse. All errors leave no receipt."""
import os,sys,subprocess,re,json,hashlib,shutil,urllib.request
from datetime import datetime,timezone
from pathlib import Path
from product_proof import *
from source_seal import source_pack
TARGET='fix/mobile-telegraphs-room-21-50-balance'
BROWSERS={'android-chromium':'chromium','android-tablet-chromium':'chromium','iphone-webkit':'webkit','ipad-portrait-webkit':'webkit'}
APP='artifacts/dungeon-rpg'
WORKFLOW='.github/workflows/product-autopilot-qa.yml'
SELECTOR='.github/scripts/select-product-autopilot-specs.mjs'
ORDERED='autopilot-product-journeys run-gift-authority autopilot-outside-guild guild-mail-equipment-visual mobile-resource-upgrade companion-runtime companion-free-movement-evidence spectator-performance spectator-death-state player-death-state upgrade-prestige-visual upgrade-prestige-mobile-hotfix visible-upgrade-prestige kaykit-chapter-evidence guild-raid-lobby-mobile guild-raid-language-portals armor-cloud-restore-render solo-equipment-resume solo-equipment-legacy menu-turn-sentinel'.split()
REGISTRY=['tests/'+s+'.spec.mjs' for s in ORDERED]
def bounded_file(p,cap):
    p=Path(p); require(p.is_file() and not p.is_symlink() and 0<p.stat().st_size<=cap,'file bound: '+p.name)
    with p.open('rb') as f:b=f.read(cap+1)
    require(len(b)<=cap,'file length');return b
def read(p,cap=8*MIB):return strict_json(bounded_file(p,cap))
def write(p,x):
    p=Path(p);p.parent.mkdir(parents=True,exist_ok=True);p.write_text(json.dumps(x,sort_keys=True,separators=(',',':'),ensure_ascii=False)+'\n')
def hash_file(p,limit=100*MIB):
    p=Path(p);require(p.is_file() and not p.is_symlink() and 0<p.stat().st_size<=limit,'file bound')
    h=hashlib.sha256();n=0
    with p.open('rb') as f:
        while chunk:=f.read(MIB): n+=len(chunk);require(n<=limit,'file bound');h.update(chunk)
    require(n==p.stat().st_size,'file size drift');return {'bytes':n,'sha256':h.hexdigest()}
def run(cmd,root,*,env=None,timeout=30):
    r=subprocess.run(cmd,cwd=root,env=env,stdout=subprocess.PIPE,stderr=subprocess.PIPE,check=True,timeout=timeout)
    require(len(r.stdout)<=16*MIB,'command output bound');return r.stdout
def git(root,*args):return run(['git',*args],root,timeout=10).decode()
def full_source(root,env,*,check_clean=False):
    ev=read(env['GITHUB_EVENT_PATH']);p=ev['pull_request'];base=p['base'];head=p['head']
    require(env.get('GITHUB_REPOSITORY')==REPO and env.get('GITHUB_EVENT_NAME')=='pull_request' and env.get('GITHUB_WORKFLOW')=='Product Autopilot QA' and env.get('GITHUB_RUN_ATTEMPT')=='1' and type(p.get('draft')) is bool and p['draft'] and base['repo']['full_name']==head['repo']['full_name']==REPO and base['ref']==TARGET,'not ordinary Draft source')
    checkout=git(root,'rev-parse','HEAD').strip();tree=git(root,'rev-parse','HEAD^{tree}').strip()
    parents=[x[7:] for x in git(root,'cat-file','-p','HEAD').split('\n\n',1)[0].splitlines() if x.startswith('parent ')]
    require(checkout==env['GITHUB_SHA'] and all(gitsha(x) for x in [checkout,tree,base['sha'],head['sha']]) and parents==[base['sha'],head['sha']],'wrong source checkout parents')
    body=p.get('body') or '';start='<!-- adaptive-test-plan:start -->';end='<!-- adaptive-test-plan:end -->'
    require(body.count(start)==body.count(end)==1 and body.index(start)<body.index(end),'missing exact adaptive block')
    block=body.split(start)[1].split(end)[0];risks=re.findall(r'(?mi)^### Risk Level\s*\n\s*`(low|medium|high)`\s*$',block)
    # Independent plan/history remains a consumer obligation; this merely excludes critical/unknown source data.
    require(len(risks)==1 and len(re.findall(r'(?mi)^### Risk Level\s*$',block))==1,'critical or ambiguous source risk')
    require(type(p['number']) is int and p['number']>0 and env['GITHUB_RUN_ID'].isdigit() and int(env['GITHUB_RUN_ID'])>0,'wrong PR/run')
    if check_clean:
        require(all(f=='artifacts/dungeon-rpg/package.json' for f in git(root,'diff','--name-only','HEAD','--').splitlines()),'unexpected tracked worktree changes')
    workflow=git(root,'rev-parse','HEAD:'+WORKFLOW).strip(); selector=git(root,'rev-parse','HEAD:'+SELECTOR).strip()
    require(gitsha(workflow) and gitsha(selector),'source policy blob missing')
    return {'repo':REPO,'target':TARGET,'workflowId':WORKFLOW_ID,'run':int(env['GITHUB_RUN_ID']),'attempt':1,'pr':p['number'],'draft':True,'head':head['sha'],'base':base['sha'],'checkout':checkout,'tree':tree,'parents':parents,'workflowBlob':workflow,'selectorBlob':selector,'risk':risks[0].lower(),'adaptivePlanSha256':sha((start+block+end).encode('utf-8'))}
def selector_inputs(root,source,specs):
    require(specs==REGISTRY,'not complete exact ordered Product registry')
    names=git(root,'diff','--name-only','-z',source['base'],source['head']).split('\0');require(names and names[-1]=='','changed path delimiters')
    names=names[:-1];require(names and len(set(names))==len(names),'changed path identity')
    for f in names:
        safe_path(f);require(not f.startswith(('.github/','docs/','supabase/migrations/')) and f not in ('package.json','pnpm-lock.yaml','pnpm-workspace.yaml'),'policy/shared critical source excluded')
    tests=git(root,'ls-tree','-r','HEAD','--',APP+'/tests',APP+'/playwright.regression.config.mjs',APP+'/scripts','.github/scripts',WORKFLOW)
    lock=git(root,'ls-tree','-r','HEAD','--','pnpm-lock.yaml','pnpm-workspace.yaml','package.json',APP+'/package.json','.npmrc')
    require(tests and 'pnpm-lock.yaml' in lock,'exact source inputs absent')
    changed=sorted(names);return {'orderedSpecs':specs,'changedFiles':changed,'changedFilesDigest':object_digest(changed),'selectorDigest':object_digest({'blob':source['selectorBlob'],'orderedSpecs':specs,'changedFiles':changed}),'testsDigest':sha(tests.encode()),'lockfileDigest':sha(lock.encode())}
def build_fingerprint(root):
    # Shared mature FGR fingerprint helper; no copy or second cache/runner family.
    r=strict_json(run(['node','.github/scripts/fgr-reuse/fingerprint-tree.mjs',APP+'/dist/public'],root,timeout=45))
    require(r['schema']==1 and digest(r.get('digest')) and r.get('files'),'missing build fingerprint')
    return r['digest'],hash_file(root/APP/'dist/public/index.html',8*MIB)['sha256']
def stage_names(project):
    names=['product-before','product-after']
    if project=='android-tablet-chromium':names+=['tablet-chapter-before','tablet-chapter-after','tablet-complement-before','tablet-complement-after']
    if project in PHONES:names+=['negative-before','negative-after']
    return names
def build_checkpoint(root,out,stage,env):
    a=read(out/'inputs.json');project=a['project']
    equal(project,env['BROWSER_PROJECT'],'checkpoint project mismatch')
    require(stage in stage_names(project),'unexpected stage')
    equal(full_source(root,env,check_clean=True),a['source'],'checkpoint source mismatch')
    value=build_fingerprint(root)
    equal(value,(a['buildDigest'],a['indexSha256']),'checkpoint build bytes differ')
    receipt={'stage':stage,'source':a['source'],'project':project,'buildDigest':value[0],'indexSha256':value[1]}
    write(out/('build-'+stage+'.json'),receipt)
    return receipt
def verify_checkpoints(root,out,a,env):
    verified={}
    for stage in stage_names(a['project']):
        r=read(out/('build-'+stage+'.json'))
        equal(r,{'stage':stage,'source':a['source'],'project':a['project'],'buildDigest':a['buildDigest'],'indexSha256':a['indexSha256']},'checkpoint missing or differs')
        verified[stage]=r
    equal(build_fingerprint(root),(a['buildDigest'],a['indexSha256']),'emit build bytes differ')
    return verified
def build_prepare(root,out,env):
    source=full_source(root,env,check_clean=True);specs=Path(env['RUNNER_TEMP'],'product-autopilot-selected-specs.txt').read_text().split()
    ids=selector_inputs(root,source,specs);build,index=build_fingerprint(root)
    write(out/'contract.json',{'source':source,'inputs':ids,'buildDigest':build,'indexSha256':index})
    with open(env['GITHUB_OUTPUT'],'a') as f:
        f.write('adaptive_plan_sha256='+source['adaptivePlanSha256']+'\n'+'build_digest='+build+'\nindex_digest='+index+'\nchanged_digest='+ids['changedFilesDigest']+'\nselector_digest='+ids['selectorDigest']+'\ntests_digest='+ids['testsDigest']+'\nlock_digest='+ids['lockfileDigest']+'\n')
def prepare(root,out,env):
    source=full_source(root,env,check_clean=True);project=env['BROWSER_PROJECT'];require(project in PROFILES,'profile')
    specs=env['SELECTED_PRODUCT_SPECS'].split();require(specs==REGISTRY,'partial scope')
    equal(source['adaptivePlanSha256'],env.get('PRODUCT_ADAPTIVE_PLAN_SHA256'),'source adaptive block differs from contracts')
    require(all(digest(env.get(k)) for k in ('PRODUCT_BUILD_DIGEST','PRODUCT_INDEX_DIGEST','PRODUCT_CHANGED_DIGEST','PRODUCT_SELECTOR_DIGEST','PRODUCT_TESTS_DIGEST','PRODUCT_LOCK_DIGEST')),'missing contract binding')
    build,index=build_fingerprint(root);equal((build,index),(env['PRODUCT_BUILD_DIGEST'],env['PRODUCT_INDEX_DIGEST']),'downloaded build differs')
    runner=strict_json(run(['node','.github/scripts/fgr-reuse/capture-runner.mjs',APP,BROWSERS[project]],root,timeout=45))
    require(runner.get('browser')==BROWSERS[project] and runner.get('playwright')=='1.55.0' and re.fullmatch(r'v22\.\d+\.\d+',runner.get('node','')) and re.fullmatch(r'10\.\d+\.\d+',runner.get('pnpm','')) and runner.get('imageOS') and runner.get('imageVersion') and digest(runner.get('browserExecutableDigest')) and digest(runner.get('runtimeInputsDigest')),'wrong runner identity')
    # Product-specific evidence tooling, in addition to shared browser ABI/executables.
    tools={}
    for name in ('ffmpeg','ffprobe','python3'):
        executable=shutil.which(name);require(executable,'missing Product media tool')
        p=Path(executable).resolve();tools[name]={'file':hash_file(p,200*MIB),'version':run([name,'-version' if name!='python3' else '--version'],root,timeout=10).decode().strip()}
    runner['productTools']=tools
    out.mkdir(parents=True,exist_ok=True)
    disc=out/'discovery.json';require(not disc.exists(),'unexpected prior discovery')
    args=['pnpm','--dir',APP,'exec','playwright','test',*specs,'--config=playwright.regression.config.mjs','--project='+project,'--list','--reporter=json']
    run(args,root,env={**env,'PLAYWRIGHT_JSON_OUTPUT_FILE':str(disc)},timeout=30)
    catalog=read(disc);discovered=cases(catalog,project,catalog=True);check_tablet_topology(project,discovered);require(set(x[1] for x in discovered)<=set(y[6:] for y in specs),'case scope mismatch')
    write(out/'inputs.json',{'source':source,'project':project,'orderedSpecs':specs,'runner':runner,'buildDigest':build,'indexSha256':index,'configDigest':object_digest(config_shape(catalog['config'])),'caseDigest':object_digest(sorted(discovered)),'discoverySha256':hash_file(disc,8*MIB)['sha256'],'changedFilesDigest':env['PRODUCT_CHANGED_DIGEST'],'selectorDigest':env['PRODUCT_SELECTOR_DIGEST'],'testsDigest':env['PRODUCT_TESTS_DIGEST'],'lockfileDigest':env['PRODUCT_LOCK_DIGEST']})
def api(env,path):
    require(path.startswith('/repos/'+REPO+'/actions/') and env.get('GH_TOKEN'),'no trusted read token')
    req=urllib.request.Request('https://api.github.com'+path,headers={'Accept':'application/vnd.github+json','Authorization':'Bearer '+env['GH_TOKEN'],'X-GitHub-Api-Version':'2022-11-28','User-Agent':'dv-product-producer'})
    with urllib.request.urlopen(req,timeout=8) as r:b=r.read(8*MIB+1)
    require(len(b)<=8*MIB,'API metadata bound');return strict_json(b)
def collect_artifact(env,source,project,kind):
    stem=kind.upper();n=env.get(stem+'_ARTIFACT_ID','');d=env.get(stem+'_ARTIFACT_DIGEST','').removeprefix('sha256:')
    require(n.isdigit() and int(n)>0 and digest(d),'missing authentic artifact output')
    a=api(env,'/repos/'+REPO+'/actions/artifacts/'+n);require(a['id']==int(n),'artifact ID mismatch')
    if kind=='build':
        require(a['name']=='dungeon-veil-product-build-'+source['checkout'] and a.get('expired') is False and a['workflow_run']['id']==source['run'] and a['workflow_run']['head_sha']==source['head'] and a['workflow_run']['repository_id']==a['workflow_run']['head_repository_id']==1290214151 and a['digest']=='sha256:'+d and exact_int(a.get('size_in_bytes')) and a['size_in_bytes']>0,'wrong build artifact')
        return {'id':int(n),'name':a['name'],'sha256':d,'bytes':a['size_in_bytes'],'run':source['run'],'head':source['head']}
    receipt=metadata_receipt(a,run=source['run'],head=source['head'],project=project,kind=kind);equal(receipt['sha256'],d,'upload artifact digest disagreement');return receipt
def identify_job(env,source,project):
    root='/repos/'+REPO+'/actions/runs/'+str(source['run'])
    r=api(env,root);require(r['id']==source['run'] and r['workflow_id']==WORKFLOW_ID and r['run_attempt']==1 and r['event']=='pull_request' and r['head_sha']==source['head'] and r['repository']['id']==1290214151 and r['head_repository']['id']==1290214151 and r['status']=='in_progress','wrong active source run')
    jobs=api(env,root+'/attempts/1/jobs?per_page=100');require(jobs['total_count']==len(jobs['jobs']) and jobs['total_count']<=100,'ambiguous source jobs')
    name=f'automatic-product-journeys ({project}, {BROWSERS[project]})'
    found=[j for j in jobs['jobs'] if j['name']==name];require(len(found)==1,'ambiguous source job');job=found[0]
    require(job.get('run_id')==source['run'] and job.get('head_sha')==source['head'] and job.get('status')=='in_progress' and exact_int(job.get('id')) and job['id']>0,'wrong active source job')
    require(exact_int(job.get('run_attempt'),1),'wrong source job attempt')
    elapsed=(datetime.now(timezone.utc)-datetime.fromisoformat(job['started_at'].replace('Z','+00:00'))).total_seconds()
    require(0<=elapsed<58*60,'stock lane nearing timeout; no optional receipt')
    def require_success_steps(j,names):
        for name in names:
            ss=[x for x in j.get('steps',[]) if x.get('name')==name]
            require(len(ss)==1 and ss[0].get('status')=='completed' and ss[0].get('conclusion')=='success','missing authentic prior step success')
    must=['Prepare optional exact Product source lane inputs','Download shared production output','Run portrait-mobile product journeys','Prove every selected Product spec executed','Upload compact product result manifest','Generate deterministic evidence file manifest','Enforce successful product evidence budget','Prove product evidence composition manifests exist','Upload product evidence composition manifests','Upload successful portrait screenshots and review video']
    if project in PHONES:must+=['Prove post-rearm runtime monitor fails closed','Package post-rearm runtime monitor evidence','Upload post-rearm runtime monitor evidence']
    elif project=='android-tablet-chromium':must+=['Preserve tablet partition report originals']
    require_success_steps(job,must)
    contracts=[j for j in jobs['jobs'] if j['name']=='product-contracts']
    require(len(contracts)==1 and contracts[0]['head_sha']==source['head'] and contracts[0]['run_id']==source['run'] and exact_int(contracts[0]['run_attempt'],1) and contracts[0]['status']=='completed' and contracts[0]['conclusion']=='success','source contracts not completed')
    require_success_steps(contracts[0],['Validate adaptive Product selection before expensive work','Build GitHub Pages output once','Prepare optional exact Product contracts producer inputs','Upload shared production output'])
    # The source job cannot be marked successful until it finishes. Ready consumer must query completion separately.
    return job['id']
def negative_descriptor(project):
    require(project in PHONES,'wrong negative project')
    return {'env':{'DUNGEON_VEIL_RUNTIME_MONITOR_NEGATIVE_PROBE':'1'},'argv':['timeout','--signal=TERM','--kill-after=30s','12m','pnpm','--dir',APP,'exec','playwright','test','tests/'+NEG_SPEC,'--config=playwright.regression.config.mjs','--project='+project,'--grep',NEG_TITLE,'--reporter=line']}
def negative_capture(out,exit_status,env):
    require(int(exit_status)==1 and env['BROWSER_PROJECT'] in PHONES,'wrong observed probe exit')
    project=env['BROWSER_PROJECT'];cmd=negative_descriptor(project)
    inputs=read(out/'inputs.json');served=(out/'negative-served-index.sha256').read_text().strip();equal(served,inputs['indexSha256'],'negative served index mismatch')
    write(out/'negative-control.json',{'project':project,'exit':1,'command':cmd,'commandDigest':object_digest(cmd),'servedIndexSha256':served})
def emit(root,out,env):
    a=read(out/'inputs.json');source=a['source'];project=a['project']
    equal(source,full_source(root,env,check_clean=True),'source moved during actual test')
    equal(project,env['BROWSER_PROJECT'],'project moved')
    equal((out/'served-index.sha256').read_text().strip(),a['indexSha256'],'actual served index not bound')
    equal(env.get('PRODUCT_TEST_OUTCOME'),'success','actual journey failure')
    job=identify_job(env,source,project) # fail optional early before hashing/metadata if no time headroom
    checkpoints=verify_checkpoints(root,out,a,env)
    reportpath=root/APP/'test-results/full-game-results.json'; report=read(reportpath,16*MIB)
    catalog=read(out/'discovery.json');equal(hash_file(out/'discovery.json',8*MIB)['sha256'],a['discoverySha256'],'catalog moved')
    expected=set(cases(catalog,project,catalog=True));check_tablet_topology(project,expected)
    equal(object_digest(sorted(expected)),a['caseDigest'],'catalog identity changed')
    equal(object_digest(config_shape(catalog['config'])),a['configDigest'],'catalog config changed')
    url='https://github.com/'+REPO
    identity={'checkout':source['checkout'],'base':source['base'],'prUrl':url+'/pull/'+str(source['pr']),'runUrl':url+'/actions/runs/'+str(source['run'])}
    actual=verify_report(report,project,expected,a['configDigest'],identity)
    partition=None; negative=None; partition_hashes={}; negative_hashes={}
    if project=='android-tablet-chromium':
        d=Path(env['RUNNER_TEMP'],'product-partition-proof-'+project)
        names=['canonical.json','01-chapter.json','02-rest.json','chapter-last-run.json','complement-last-run.json']
        x=[read(d/n,16*MIB) for n in names];partition=verify_partition(*x[:3],report,*x[3:],project,expected,a['configDigest'],identity)
        partition_hashes={n:hash_file(d/n,16*MIB) for n in names}
    testroot=root/APP/'test-results'
    if project in PHONES:
        require(env.get('NEGATIVE_OUTCOME')=='success','actual negative step failed')
        negative=read(out/'negative-control.json');equal(negative,{'project':project,'exit':1,'command':negative_descriptor(project),'commandDigest':object_digest(negative_descriptor(project)),'servedIndexSha256':a['indexSha256']},'negative exit/command/served index mismatch')
        d=testroot/('runtime-monitor-negative-probe-'+project);manifest=d/('runtime-monitor-negative-probe-manifest-'+project+'.json')
        rows=manifest_rows(bounded_file(manifest,128*1024));stem='runtime-monitor-negative-probe-'+project
        equal(set(rows),{stem+'.log',stem+'.trace.zip',stem+'.webm'},'negative proof shape')
        verify_negative_log(bounded_file(d/(stem+'.log'),MIB).decode(),project)
        for n,r in rows.items():
            value=hash_file(d/n);equal(value,{'bytes':r['bytes'],'sha256':r['sha256']},'negative local source bytes mismatch');negative_hashes[n]=value
        negative_hashes[manifest.name]=hash_file(manifest,128*1024)
    manifest=testroot/f'product-evidence-file-manifest-{project}.json';budget=testroot/f'product-artifact-budget-manifest-{project}.json'
    rows=manifest_rows(bounded_file(manifest,2*MIB));require_tablet_originals(project,rows)
    if project==TABLET:
        for name in TABLET_MEDIA:
            real=testroot/name;require(real.is_file() and not real.is_symlink() and real.stat().st_size==rows[name]['bytes'],'missing/mismatched tablet chapter local original')
            with real.open('rb') as f:header=f.read(29)
            require(len(header)==29 and header[:16]==b'\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR' and struct.unpack('>II',header[16:24])==(TABLET_PNG_WIDTH,TABLET_PNG_HEIGHT),'tablet chapter local PNG dimensions differ')
    mhash=hash_file(manifest,2*MIB);bhash=hash_file(budget,2*MIB);bb=read(budget,2*MIB)
    total=sum(r['bytes'] for r in rows.values())+mhash['bytes'];equal(bb.get('totalBytes'),total,'local original budget mismatch');require(0<total<=100*MIB,'local original budget exceeded')
    kinds=['report','composition','original']+(['negative'] if project in PHONES else ['partition'] if partition else [])
    kinds+=['build'];artifact={k:collect_artifact(env,source,project,k) for k in kinds}; buildartifact=artifact.pop('build')
    receipt={'schema':PRODUCT_RECEIPT_SCHEMA,'topology':PRODUCT_TOPOLOGY,'kind':'product-stock-success','workflowId':WORKFLOW_ID,'project':project,'head':source['head'],'base':source['base'],'checkout':source['checkout'],'tree':source['tree'],'sourceRun':source['run'],'sourceJob':job,'sourceAttempt':1,'sourceDraft':True,'mode':'full','orderedSpecs':a['orderedSpecs'],'changedFilesDigest':a['changedFilesDigest'],'selectorDigest':a['selectorDigest'],'caseManifestDigest':a['caseDigest'],'configDigest':a['configDigest'],'runnerDigest':object_digest(a['runner']),'buildDigest':a['buildDigest'],'artifacts':artifact,'proof':{'passed':len(actual),'skipped':0,'retries':0,'flaky':0,'errors':0,'negativeExit':1 if negative else None,'partitionChapter':partition['chapter'] if partition else None,'partitionRest':partition['rest'] if partition else None,'originalBytes':total,'originalMediaCount':len(rows)}}
    verify_product_lane_receipt(receipt,receipt) # structural producer-side only, never admission
    event_sha,serving=source_pack(root,out,env,a)
    # Consumer must independently open exact source artifacts and compare actual upload digest, source review, run completion.
    descriptor={'schema':PRODUCT_RECEIPT_SCHEMA,'kind':'product-draft-producer-descriptor','receipt':receipt,'inputs':a,'servedIndexSha256':a['indexSha256'],'buildArtifact':buildartifact,'reportBytes':hash_file(reportpath,16*MIB),'manifestBytes':mhash,'budgetBytes':bhash,'partitionOriginalFiles':partition_hashes,'negativeOriginalFiles':negative_hashes,'negativeControl':negative,'buildCheckpoints':checkpoints,'sourceEventSha256':event_sha,'servingProofs':serving}
    write(out/'producer-receipt.json',descriptor)
def main():
    mode,root,*rest=sys.argv[1:];root=Path(root).resolve();out=Path(rest[0]).resolve();env=os.environ
    try:
        if mode=='build':build_prepare(root,out,env)
        elif mode=='prepare':prepare(root,out,env)
        elif mode=='checkpoint':build_checkpoint(root,out,rest[1],env)
        elif mode=='negative':negative_capture(out,rest[1],env)
        elif mode=='emit':emit(root,out,env)
        else:raise ValueError('unknown mode')
        print('Optional Product source evidence prepared without changing test gates.')
    except Exception:
        if mode=='emit':(out/'producer-receipt.json').unlink(missing_ok=True)
        if mode=='negative':(out/'negative-control.json').unlink(missing_ok=True)
        if mode=='checkpoint' and len(rest)==2 and re.fullmatch(r'[a-z-]+',rest[1]):(out/('build-'+rest[1]+'.json')).unlink(missing_ok=True)
        print('Optional Product provenance unavailable; future ordinary coverage required.',file=sys.stderr);sys.exit(1)
if __name__=='__main__':main()
