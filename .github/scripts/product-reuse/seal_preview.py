"""Private unprivileged user+mount namespace read-only tmpfs serving prototype.
No external mount, sudo, host change, browser, or workflow integration.
"""
import argparse,errno,hashlib,json,os,re,shutil,signal,stat,subprocess,sys,tempfile,time,urllib.request,uuid
from pathlib import Path
MIB=1024**2
MAX_BYTES=512*MIB
MAX_ENTRIES=8192
ROOT=Path(__file__).resolve()
def need(v,m):
    if not v:raise ValueError(m)
def sha(b):return hashlib.sha256(b).hexdigest()
def digest(s):return isinstance(s,str) and re.fullmatch('[a-f0-9]{64}',s) is not None
def write(p,x):
    p=Path(p);q=p.with_name(p.name+'.tmp');q.write_text(json.dumps(x,sort_keys=True,separators=(',',':')));os.replace(q,p)
def read(p):
    p=Path(p);need(p.is_file() and not p.is_symlink() and p.stat().st_size<=64*1024,'proof read bound')
    with p.open('rb') as f:b=f.read(64*1024+1)
    need(len(b)<=64*1024,'proof read bound')
    def strict(pairs):
        q={}
        for k,v in pairs:
            need(k not in q,'duplicate receipt key');q[k]=v
        return q
    return json.loads(b,object_pairs_hook=strict,parse_constant=lambda x:(_ for _ in ()).throw(ValueError('nonfinite JSON')))
def call(argv,timeout=10):return subprocess.run(argv,check=True,timeout=timeout,stdout=subprocess.PIPE,stderr=subprocess.PIPE).stdout
def fingerprint(helper,build):
    r=json.loads(call(['node',str(helper),str(build)],timeout=15))
    need(r['schema']==1 and digest(r['digest']) and 0<len(r['files'])<=MAX_ENTRIES,'snapshot fingerprint')
    n=sum(v['size'] for v in r['files']);need(0<n<=MAX_BYTES,'snapshot bound')
    index=build/'index.html';need(0<index.stat().st_size<=8*MIB,'index byte cap')
    return r['digest'],sha(index.read_bytes()),n,len(r['files'])
def safe_dir(p):
    p=Path(p);need(p.is_absolute() and p.resolve()==p and p.is_dir(),'symlink/non-directory root');return p
def copy_snapshot(src,dst):
    n=0;count=0
    for base,dirs,files in os.walk(src,followlinks=False):
        root=Path(base);out=dst/root.relative_to(src)
        for dirname in dirs:
            p=root/dirname;need(stat.S_ISDIR(p.lstat().st_mode),'non-directory/symlink')
            (out/dirname).mkdir(exist_ok=True)
        for name in files:
            p=root/name;q=out/name;count+=1;need(count<=MAX_ENTRIES,'snapshot entry cap')
            fd=os.open(p,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
            with os.fdopen(fd,'rb') as f:
                before=os.fstat(f.fileno());need(stat.S_ISREG(before.st_mode),'nonregular snapshot member')
                with q.open('xb') as g:
                    while b:=f.read(MIB):
                        n+=len(b);need(n<=MAX_BYTES,'snapshot byte cap');g.write(b)
                after=os.fstat(f.fileno());need((before.st_ino,before.st_size,before.st_mtime_ns,before.st_ctime_ns)==(after.st_ino,after.st_size,after.st_mtime_ns,after.st_ctime_ns),'source file changed during copy')
            os.utime(q,ns=(before.st_atime_ns,before.st_mtime_ns))
    need(count>0 and n>0,'empty source')
    return n,count
def mount_rows():
    def decode(s):return re.sub(r'\\([0-7]{3})',lambda m:chr(int(m.group(1),8)),s)
    rows=[]
    for line in Path('/proc/self/mountinfo').read_text().splitlines():
        p=line.split();split=p.index('-')
        rows.append({'id':p[0],'device':p[2],'root':decode(p[3]),'path':decode(p[4]),'flags':p[5].split(','),'optional':p[6:split],'fs':p[split+1],'super':p[split+3].split(',')})
    return rows
def caps():
    fields=dict(line.split(':',1) for line in Path('/proc/self/status').read_text().splitlines() if ':' in line)
    return {k:fields[k].strip() for k in ('CapInh','CapPrm','CapEff','CapBnd','CapAmb','NoNewPrivs')}
def assert_readonly(p):
    try:
        # No truncation/no bytes written even if enforcement is absent.
        fd=os.open(p/'index.html',os.O_WRONLY|os.O_NOFOLLOW)
    except OSError as e:need(e.errno==errno.EROFS,'not kernel read-only')
    else:os.close(fd);raise ValueError('snapshot not read-only')
def mount_proof(build,stage):
    rows=mount_rows();found=[]
    for p in (build,stage):
        matched=[r for r in rows if r['path']==str(p)];need(len(matched)==1,'mount target ambiguous')
        r=matched[0]
        need(r['root']=='/' and r['fs']=='tmpfs' and all(f in r['flags'] for f in ('ro','nosuid','nodev','noexec')) and 'ro' in r['super'] and not any(v.startswith(('shared:','master:')) for v in r['optional']),'snapshot mount not private and read-only')
        need(not any(x['path'].startswith(str(p)+'/') for x in rows),'nested mount under snapshot')
        assert_readonly(p);found.append(r)
    need(found[0]['device']==found[1]['device'],'snapshot devices differ')
    need(not any(r['device']==found[0]['device'] and ('rw' in r['flags'] or 'rw' in r['super']) for r in rows),'writeable alias')
    cap=caps();need(all(int(cap[k],16)==0 for k in cap if k.startswith('Cap')) and cap['NoNewPrivs']=='1','server retained mount privileges')
    return {'namespace':os.readlink('/proc/self/ns/mnt'),'userNamespace':os.readlink('/proc/self/ns/user'),'uid':os.getuid(),'gid':os.getgid(),'buildMount':found[0],'stageMount':found[1],'caps':cap}
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*a,**kw):return None
def served_index(url,expected):
    need(re.fullmatch(r'http://127\.0\.0\.1:[0-9]{1,5}/DungeonVeil/',url) is not None,'not exact local preview URL')
    opener=urllib.request.build_opener(urllib.request.ProxyHandler({}),NoRedirect())
    with opener.open(url,timeout=1) as r:
        need(r.status==200 and r.geturl()==url,'preview root redirect')
        b=r.read(8*MIB+1);need(len(b)<=8*MIB and sha(b)==expected,'actual served index mismatch')
    return sha(b)
def setup(args):
    build=safe_dir(args.build);stage=safe_dir(args.stage)
    need(str(stage)!=str(build) and not str(stage).startswith(str(build)+'/'),'snapshot stage overlaps build')
    call(['mount','-t','tmpfs','-o',f'size={MAX_BYTES},nr_inodes=20000,mode=0700,uid={os.getuid()},gid={os.getgid()},nosuid,nodev,noexec','tmpfs',str(stage)])
    copy_snapshot(build,stage)
    # Seal the superblock before exposing a second pathname; both aliases are RO.
    call(['mount','-o','remount,ro',str(stage)])
    call(['mount','--bind',str(stage),str(build)])
    call(['mount','-o','remount,bind,ro',str(build)])
    cmd=['setpriv','--bounding-set=-all','--inh-caps=-all','--ambient-caps=-all','--no-new-privs',sys.executable,str(ROOT),'serve',*args.common,'--stage',str(stage),'--',*args.command]
    os.execvp(cmd[0],cmd)
def process_identity(pid):
    # /proc stat starts pid (comm), comm may include spaces/parens. field22 starttime.
    p=Path('/proc')/str(pid);s=(p/'stat').read_text();tail=s[s.rfind(')')+2:].split()
    return {'pid':pid,'startTicks':tail[19],'namespace':os.readlink(p/'ns/mnt')}
def listener_identity(pid,url,namespace):
    port=int(url.split(':')[-1].split('/')[0]);pairs=[]
    for line in Path('/proc/net/tcp').read_text().splitlines()[1:]:
        cols=line.split();address,hexport=cols[1].split(':')
        if cols[3]=='0A' and int(hexport,16)==port:
            need(address!='00000000','wildcard listener on preview port')
            if address=='0100007F':pairs.append(cols[9])
    need(len(pairs)==1,'ambiguous or missing exact IPv4 preview listener')
    inode=pairs[0];pending=[pid];seen=set();owners=[];children={}
    # Proc task children can be omitted by virtualized procfs. Independently
    # enumerate bounded process stat parent links (same PID namespace).
    entries=[q for q in Path('/proc').iterdir() if q.name.isdecimal()]
    need(len(entries)<=8192,'process table cap')
    for q in entries:
        try:
            st=(q/'stat').read_text();tail=st[st.rfind(')')+2:].split()
            children.setdefault(int(tail[1]),[]).append(int(q.name))
        except (FileNotFoundError,PermissionError,IndexError,ValueError):continue
    while pending:
        child=pending.pop()
        if child in seen:continue
        seen.add(child);need(len(seen)<=128,'preview process tree cap')
        p=Path('/proc')/str(child)
        try:
            pending.extend(children.get(child,[]))
            for f in (p/'fd').iterdir():
                try:
                    if os.readlink(f)==f'socket:[{inode}]':owners.append(child);break
                except FileNotFoundError:continue
        except FileNotFoundError:continue
    need(len(owners)==1,'preview listener not owned by exact child tree')
    r=process_identity(owners[0]);need(r['namespace']==namespace,'listener escaped mount namespace')
    return {**r,'socketInode':inode}
def serve(args):
    build=safe_dir(args.build);stage=safe_dir(args.stage);proof=safe_dir(args.proof)
    mount=mount_proof(build,stage);need(mount['uid']==args.uid and mount['gid']==args.gid,'runtime UID/GID drift')
    actual=fingerprint(args.helper,build);need(actual[:2]==(args.digest,args.index),'sealed bytes differ from contracts')
    need(args.command and not (proof/'ready.json').exists(),'invalid/duplicate preview launch')
    preview=subprocess.Popen(args.command)
    stop=False
    def halt(*_):
        nonlocal stop;stop=True
    signal.signal(signal.SIGTERM,halt);signal.signal(signal.SIGINT,halt)
    try:
        until=time.monotonic()+15
        while time.monotonic()<until:
            need(preview.poll() is None,'preview exited')
            try:served_index(args.url,args.index);break
            except Exception:time.sleep(.1)
        else:raise ValueError('actual preview unavailable')
        identity=process_identity(preview.pid);need(identity['namespace']==mount['namespace'],'preview left sealed mount namespace')
        listener=listener_identity(preview.pid,args.url,mount['namespace'])
        session={'schema':1,'kind':'private-ro-tmpfs-preview','id':args.session,'buildDigest':actual[0],'indexSha256':actual[1],'bytes':actual[2],'files':actual[3],'url':args.url,'mount':mount,'server':identity,'listener':listener,'argvDigest':sha(json.dumps(args.command,separators=(',',':')).encode()),'monitor':process_identity(os.getpid()),'readyMonotonicNs':time.monotonic_ns(),'readyUtcNs':time.time_ns()}
        write(proof/'ready.json',session)
        seen={};stages=[];last_mono=session['readyMonotonicNs'];last_utc=session['readyUtcNs']
        while not stop:
            need(preview.poll() is None,'preview exited during sealed session')
            for rq in proof.glob('request-*.json'):
                need(rq.is_file() and not rq.is_symlink() and rq.stat().st_size<=64*1024,'request byte cap')
                stamp=(rq.stat().st_mtime_ns,rq.stat().st_ctime_ns,sha(rq.read_bytes()))
                if rq.name in seen:
                    need(stamp==seen[rq.name],'replayed or changed request nonce')
                    continue
                q=read(rq);need(set(q)=={'session','nonce','stage'} and q['session']==args.session and re.fullmatch('[a-f0-9]{32}',q['nonce']) and q['stage'] in ('before','after') and rq.name=='request-'+q['nonce']+'.json','bad proof challenge')
                need(len(stages)<2 and q['stage']==('before','after')[len(stages)],'duplicate/out-of-order stage')
                need(process_identity(preview.pid)==identity and listener_identity(preview.pid,args.url,mount['namespace'])==listener and mount_proof(build,stage)==mount,'preview identity/mount drift')
                served_index(args.url,args.index)
                mono=time.monotonic_ns();utc=time.time_ns();need(last_mono<mono and last_utc<utc,'non-increasing challenge clock')
                last_mono=mono;last_utc=utc
                write(proof/('response-'+q['nonce']+'.json'),{'session':args.session,'nonce':q['nonce'],'stage':q['stage'],'readySha256':sha((proof/'ready.json').read_bytes()),'server':identity,'listener':listener,'mountNamespace':mount['namespace'],'indexSha256':args.index,'monitor':session['monitor'],'monotonicNs':mono,'utcNs':utc})
                seen[rq.name]=stamp;stages.append(q['stage'])
            time.sleep(.05)
    finally:
        if preview.poll() is None:preview.terminate()
        try:preview.wait(timeout=2)
        except subprocess.TimeoutExpired:preview.kill();preview.wait()
def launch(args):
    proof=safe_dir(args.proof);build=safe_dir(args.build)
    need(digest(args.digest) and digest(args.index) and re.fullmatch('[a-f0-9]{32}',args.session) and set(q.name for q in proof.iterdir())=={'audit.json'} and (proof/'audit.json').is_file() and not (proof/'audit.json').is_symlink(),'invalid initial contract/proof directory not exact audit')
    with tempfile.TemporaryDirectory(prefix='dv-seal-private-') as staged:
        # Parent host never mounts or writes original build. Mount propagation private.
        cmd=['unshare','--user','--map-current-user','--keep-caps','--mount','--propagation','private','--fork','--kill-child',sys.executable,str(ROOT),'setup',*args.common,'--stage',staged,'--',*args.command]
        stopped=False
        def stop(*_):
            nonlocal stopped;stopped=True
        signal.signal(signal.SIGTERM,stop);signal.signal(signal.SIGINT,stop)
        if stopped:return
        proc=subprocess.Popen(cmd,start_new_session=True)
        try:
            while not stopped and proc.poll() is None:time.sleep(.05)
            if not stopped:raise ValueError('sealed preview setup/monitor failed')
        finally:
            try:os.killpg(proc.pid,signal.SIGTERM)
            except ProcessLookupError:pass
            try:proc.wait(timeout=3)
            except subprocess.TimeoutExpired:os.killpg(proc.pid,signal.SIGKILL);proc.wait()
            finally:
                # Process group may still contain Vite grandchildren after unshare exits.
                try:os.killpg(proc.pid,signal.SIGKILL)
                except ProcessLookupError:pass
def challenge(proof,session,stage,timeout=3):
    proof=safe_dir(proof);r=read(proof/'ready.json');need(r['id']==session,'session mismatch')
    nonce=uuid.uuid4().hex;write(proof/('request-'+nonce+'.json'),{'session':session,'nonce':nonce,'stage':stage})
    p=proof/('response-'+nonce+'.json');until=time.monotonic()+timeout
    while not p.exists() and time.monotonic()<until:time.sleep(.05)
    q=read(p);equal={'session':session,'nonce':nonce,'stage':stage,'readySha256':sha((proof/'ready.json').read_bytes()),'server':r['server'],'listener':r['listener'],'mountNamespace':r['mount']['namespace'],'indexSha256':r['indexSha256'],'monitor':r['monitor']}
    need(type(q.get('monotonicNs')) is int and q['monotonicNs']>r['readyMonotonicNs'] and type(q.get('utcNs')) is int and q['utcNs']>r['readyUtcNs'],'challenge timestamp missing')
    equal.update(monotonicNs=q['monotonicNs'],utcNs=q['utcNs'])
    need(q==equal,'bad challenge response')
    return q
def main():
    parser=argparse.ArgumentParser();parser.add_argument('mode',choices=('launch','setup','serve'))
    for k in ('build','helper','proof','digest','index','session','url'):parser.add_argument('--'+k,required=True)
    parser.add_argument('--uid',type=int,required=True);parser.add_argument('--gid',type=int,required=True);parser.add_argument('--stage')
    # Explicit separator prevents argparse remainder swallowing options.
    sep=sys.argv.index('--');args=parser.parse_args(sys.argv[1:sep]);args.command=sys.argv[sep+1:]
    args.common=[v for k in ('build','helper','proof','digest','index','session','url','uid','gid') for v in ('--'+k,str(getattr(args,k)))]
    try:globals()[args.mode](args)
    except Exception as e:print('Optional sealed preview unavailable: '+type(e).__name__+(': '+str(e) if isinstance(e,ValueError) else ''),file=sys.stderr);sys.exit(1)
if __name__=='__main__':main()
