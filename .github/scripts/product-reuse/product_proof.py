"""Fail-closed Product proof primitives. No admission, network, extraction or workflow changes."""
import hashlib, io, json, math, re, stat, struct, zipfile, zlib
from pathlib import PurePosixPath
MIB=1024**2
PROFILES={'iphone-webkit','android-chromium','ipad-portrait-webkit','android-tablet-chromium'}
PHONES={'iphone-webkit','android-chromium'}
CHAPTER='kaykit-chapter-evidence.spec.mjs'
TABLET='android-tablet-chromium'
TABLET_PNG_WIDTH=1600
TABLET_PNG_HEIGHT=2560
TABLET_PNG_CAPTURE_LIMIT=16*1024**2
TABLET_CHAPTER_TITLES=(
 'compact chapter and boss evidence stays readable on the supported portrait device (tablet rooms 1–59)',
 'compact chapter and boss evidence stays readable on the supported portrait device (tablet rooms 60–100)',
)
TABLET_CHAPTER_ROOMS=(1,10,11,20,21,30,31,40,41,50,51,59,60,61,69,70,71,79,80,81,89,90,91,99,100)
TABLET_MEDIA=tuple(sorted([f'chapter-evidence-room-{r:02d}-{TABLET}.png' for r in TABLET_CHAPTER_ROOMS]+[f'chapter-evidence-room-11-after-{n}s-{TABLET}.png' for n in (4,8)]))
PRODUCT_RECEIPT_SCHEMA=2
PRODUCT_TOPOLOGY={'schema':2,'tabletCases':47,'tabletChapterCases':2,'tabletComplementCases':45,'tabletChapterTitles':list(TABLET_CHAPTER_TITLES),'tabletChapterOriginalCount':27,'tabletChapterOriginalDimensions':[TABLET_PNG_WIDTH,TABLET_PNG_HEIGHT]}
def check_tablet_topology(project,keys):
    if project==TABLET:
        keys=set(keys);chapter={k for k in keys if k[1]==CHAPTER}
        require(len(keys)==47 and len(chapter)==2 and len(keys-chapter)==45 and all(k[3]==TABLET for k in keys),'exact tablet full 47/2+45 topology')
        equal({k[2] for k in chapter},set(TABLET_CHAPTER_TITLES),'exact tablet two chapter titles')
    return keys
def require_tablet_originals(project,rows):
    if project==TABLET:
        require(set(TABLET_MEDIA)<=set(rows),'missing original tablet chapter PNG from either split or Room11 delayed captures')
        if isinstance(rows,dict):
            for path in TABLET_MEDIA:
                dims=rows[path].get('png',{});require(exact_int(dims.get('width'),TABLET_PNG_WIDTH) and exact_int(dims.get('height'),TABLET_PNG_HEIGHT),'tablet chapter original manifest not exact 1600x2560')
    return rows
REPO='ys2mm422yb-max/DungeonVeil'
WORKFLOW_ID=317531758
def require(cond, msg):
    if not cond: raise ValueError(msg)
def sha(b): return hashlib.sha256(b).hexdigest()
def digest(s): return isinstance(s,str) and re.fullmatch('[a-f0-9]{64}',s) is not None
def gitsha(s): return isinstance(s,str) and re.fullmatch('[a-f0-9]{40}',s) is not None
def strict_json(b):
    def pairs(xs):
        a={}
        for k,v in xs:
            require(k not in a,'duplicate JSON key'); a[k]=v
        return a
    return json.loads(b,object_pairs_hook=pairs,parse_constant=lambda x: (_ for _ in ()).throw(ValueError('nonfinite JSON')))
def equal(a,b,msg): require(a==b,msg)
def exact_int(x,n=None):return type(x) is int and (n is None or x==n)
def nonnegative_number(x):return type(x) in (float,int) and math.isfinite(x) and x>=0
def safe_path(p):
    require(isinstance(p,str) and 0<len(p)<=512 and '\\' not in p and not p.startswith('/') and ':' not in p and all(32<=ord(c)<127 for c in p),'unsafe member name')
    require(all(x not in ('','.','..') for x in p.split('/')),'relative member path')
    return p
def sha_stream(f,limit):
    f.seek(0); h=hashlib.sha256(); n=0
    while b:=f.read(1024*1024):
        n+=len(b);require(n<=limit,'ZIP compressed budget');h.update(b)
    f.seek(0);return h.hexdigest(),n
class Archive:
    """Verified seekable byte source, original ZIP digest checked once. Unpack each member once, chunkwise."""
    def __init__(self,f,expected_sha,*,max_bytes=100*MIB,archive_limit=110*MIB,max_entries=2048):
        require(digest(expected_sha),'invalid trusted ZIP sha')
        require(type(max_entries) is int and 0<max_entries<=8192,'invalid ZIP entry cap')
        self.f=f; self.max_bytes=max_bytes; self.seen=set(); self.closed=False; self.poisoned=False
        self.sha,self.compressed_bytes=sha_stream(f,archive_limit)
        require(self.sha==expected_sha,'ZIP SHA disagreement')
        # Reject huge central-directory entry counts before ZipFile allocates entry objects.
        require(self.compressed_bytes>=22,'truncated ZIP')
        f.seek(-22,2); sig,disk,central_disk,n_disk,n_total,central_size,central_offset,comment=struct.unpack('<4s4H2LH',f.read(22))
        require(sig==b'PK\x05\x06' and disk==central_disk==0 and n_total==n_disk and 0<n_total<=max_entries and comment==0 and central_offset+central_size==self.compressed_bytes-22,'unsupported/malformed ZIP end record')
        f.seek(0)
        self.z=zipfile.ZipFile(f); entries=self.z.infolist();require(len(entries)==n_total,'ZIP count disagreement')
        try:
            require(0<len(entries)<=max_entries,'invalid ZIP entry count')
            self.entries={}; casefold=set(); total=0
            for z in entries:
                p=safe_path(z.filename); require(p==z.orig_filename,'truncated ZIP filename')
                require(p.casefold() not in casefold,'duplicate/case-fold collision');casefold.add(p.casefold())
                mode=(z.external_attr>>16)&0xffff
                require(not z.is_dir() and stat.S_IFMT(mode) in (0,stat.S_IFREG),'non-regular ZIP entry')
                require(z.flag_bits&1==0 and z.compress_type in (zipfile.ZIP_STORED,zipfile.ZIP_DEFLATED),'unsupported ZIP method')
                require(0<z.file_size<=max_bytes and z.compress_size<=archive_limit,'invalid ZIP entry size')
                require(z.header_offset>=0 and z.header_offset<self.compressed_bytes,'invalid ZIP member offset')
                total+=z.file_size;require(total<=max_bytes,'ZIP uncompressed evidence budget')
                self.entries[p]=z
            self.total=total
            # Validate local headers, exact contiguous byte extents and optional descriptors before decoding.
            self.spans={}
            ordered=sorted(entries,key=lambda q:q.header_offset)
            require(ordered[0].header_offset==0,'unclaimed ZIP prefix')
            for i,z in enumerate(ordered):
                nxt=ordered[i+1].header_offset if i+1<len(ordered) else central_offset
                f.seek(z.header_offset)
                sig,version,flags,method,mtime,mdate,crc,compressed,uncompressed,nlen,xlen=struct.unpack('<4s5H3I2H',f.read(30))
                require(sig==b'PK\x03\x04' and flags==z.flag_bits and method==z.compress_type,'local/central method or flags')
                raw_name=f.read(nlen)
                require(raw_name.decode('utf-8' if flags&0x800 else 'cp437')==z.filename,'local/central name disagreement')
                f.seek(xlen,1); start=f.tell();end=start+z.compress_size
                require(end<=nxt and start>=z.header_offset+30,'overlapping local ZIP member')
                if flags&8:
                    require((crc,compressed,uncompressed) in ((0,0,0),(z.CRC,z.compress_size,z.file_size)),'local data-descriptor values')
                    f.seek(end);span=nxt-end;require(span in (12,16),'invalid descriptor size')
                    descriptor=f.read(span)
                    if span==16:require(descriptor[:4]==b'PK\x07\x08','missing descriptor signature');descriptor=descriptor[4:]
                    require(struct.unpack('<III',descriptor)==(z.CRC,z.compress_size,z.file_size),'descriptor metadata disagreement')
                else:
                    require((crc,compressed,uncompressed)==(z.CRC,z.compress_size,z.file_size) and end==nxt,'local sizes/CRC or hidden bytes')
                if method==zipfile.ZIP_STORED:require(z.compress_size==z.file_size,'stored size disagreement')
                self.spans[z.filename]=(start,end)
        except:
            self.z.close();raise
    def read(self,p,*,capture=0):
        require(not self.closed and not self.poisoned,'closed/poisoned ZIP')
        try:
            result=self._read(p,capture=capture)
        except Exception:
            self.poisoned=True
            raise
        self.seen.add(p)
        return result
    def _read(self,p,*,capture=0):
        require(p in self.entries and p not in self.seen,'missing/repeated ZIP member')
        z=self.entries[p]; require(capture==0 or z.file_size<=capture,'capture budget')
        h=hashlib.sha256(); n=0; crc=0; prefix=bytearray(); data=bytearray()
        def accept(b):
            nonlocal n,crc
            n+=len(b);require(n<=z.file_size,'ZIP member expanded beyond receipt')
            h.update(b);crc=zlib.crc32(b,crc)
            if len(prefix)<32:prefix.extend(b[:32-len(prefix)])
            if capture:data.extend(b)
        start,end=self.spans[p]; self.f.seek(start); remaining=end-start
        decoder=zlib.decompressobj(-15) if z.compress_type==zipfile.ZIP_DEFLATED else None
        while remaining:
            chunk=self.f.read(min(remaining,64*1024));require(chunk,'truncated compressed member');remaining-=len(chunk)
            if decoder:
                require(not decoder.eof,'trailing compressed bytes')
                while chunk:
                    b=decoder.decompress(chunk,min(1024*1024,z.file_size-n+1));accept(b)
                    require(not decoder.unused_data,'trailing data after raw DEFLATE EOF')
                    tail=decoder.unconsumed_tail
                    require(len(tail)<len(chunk) or len(b)>0,'nonprogressing DEFLATE')
                    chunk=tail
            else:accept(chunk)
        if decoder:
            # At the max_length boundary zlib can consume all compressed input yet
            # retain decoded output (including the end marker) internally. Drain
            # with empty input, still bounded by declared size+one error byte.
            while not decoder.eof:
                b=decoder.decompress(b'',min(1024*1024,z.file_size-n+1));accept(b)
                require(not decoder.unconsumed_tail and not decoder.unused_data,'trailing data during raw DEFLATE drain')
                require(bool(b) or decoder.eof,'incomplete/nonprogressing raw DEFLATE member')
            require(not decoder.unconsumed_tail and not decoder.unused_data,'trailing raw DEFLATE data')
        require(n==z.file_size,'ZIP member length mismatch')
        if crc!=z.CRC:raise zipfile.BadZipFile('original ZIP CRC mismatch')
        return {'bytes':n,'sha256':h.hexdigest(),'prefix':bytes(prefix),'data':bytes(data)}
    def finish(self):
        require(not self.closed and not self.poisoned and self.seen==self.entries.keys(),'closed/poisoned or unverified original ZIP entries');self.z.close();self.closed=True
    def close(self):self.z.close();self.closed=True
def metadata_receipt(meta,*,run,head,project,kind):
    """Call only on trusted GitHub API source response. Do not trust caller-authored artifact metadata."""
    require(project in PROFILES and gitsha(head) and isinstance(run,int) and run>0,'source inputs')
    names={'report':'product-autopilot-results-','composition':'product-autopilot-evidence-composition-','original':'product-autopilot-evidence-','partition':'dungeon-veil-product-partition-reports-','negative':'runtime-monitor-negative-probe-evidence-'}
    require(kind in names,'wrong receipt kind')
    require(meta.get('name')==names[kind]+project and meta.get('expired') is False,'artifact name/expiry')
    w=meta.get('workflow_run',{})
    equal(w.get('id'),run,'wrong source run'); equal(w.get('head_sha'),head,'wrong source head')
    equal(w.get('repository_id'),1290214151,'wrong repository');equal(w.get('head_repository_id'),1290214151,'wrong head repository')
    d=meta.get('digest','');require(d.startswith('sha256:') and digest(d[7:]),'missing artifact digest')
    require(isinstance(meta.get('id'),int) and meta['id']>0 and isinstance(meta.get('size_in_bytes'),int) and meta['size_in_bytes']>0,'missing artifact identity/size')
    return {'id':meta['id'],'sha256':d[7:],'bytes':meta['size_in_bytes'],'name':meta['name'],'run':run,'head':head}
def manifest_rows(b):
    m=strict_json(b); require(m.get('version')==1 and isinstance(m.get('files'),list),'invalid manifest')
    rows={};fold=set(); hashes=set()
    for r in m['files']:
        p=safe_path(r['path']); require(p.casefold() not in fold,'duplicate manifest path');fold.add(p.casefold())
        require(type(r.get('bytes')) is int and r['bytes']>0 and digest(r.get('sha256')),'invalid file digest/size')
        require(r['sha256'] not in hashes,'duplicate retained media');hashes.add(r['sha256'])
        if p.endswith('.png'): require(type(r.get('png',{}).get('width')) is int and type(r.get('png',{}).get('height')) is int and 0<r['png']['width']<=8192 and 0<r['png']['height']<=8192,'missing png dimensions')
        rows[p]=r
    equal(m.get('mediaFiles'),len(rows),'manifest count');equal(m.get('uniqueMediaFiles'),len(rows),'unique manifest count');equal(m.get('duplicateHashes'),[],'manifest duplicate hashes')
    require(isinstance(m.get('deduplicatedFiles'),list),'dedup receipt missing')
    removed=set()
    for d in m['deduplicatedFiles']:
        k=safe_path(d['kept']); gone=safe_path(d['removed']);require(k in rows and gone not in rows and gone.casefold() not in fold and gone.casefold() not in removed and d['sha256']==rows[k]['sha256'],'invalid dedup proof');removed.add(gone.casefold())
    require(rows,'empty media');return rows
def media_class(p):
    if p.endswith('.png'):return 'png'
    if p.endswith('.webm'):return 'video'
    if p.endswith('.trace.json'):return 'trace'
    raise ValueError('unsupported Product media')
def composition(a,project):
    mf=f'product-evidence-file-manifest-{project}.json'; bf=f'product-artifact-budget-manifest-{project}.json'
    equal(set(a.entries),{mf,bf},'composition member set')
    m=a.read(mf,capture=2*MIB)['data']; b=a.read(bf,capture=2*MIB)['data'];a.finish()
    rows=manifest_rows(m); budget=strict_json(b); require(budget.get('version')==1 and budget.get('label')==f'product-success-{project}' and budget.get('maxBytes')==100*MIB and budget.get('maxMiB')==100,'budget identity')
    equal(budget.get('missingPaths'),[],'missing evidence'); equal(budget.get('skippedIndependentArtifacts'),[],'unexpected independent skips')
    expected={f'artifacts/dungeon-rpg/test-results/{p}':(r['bytes'],media_class(p)) for p,r in rows.items()}
    expected[f'artifacts/dungeon-rpg/test-results/{mf}']=(len(m),'curated-evidence-manifest')
    listed={}
    for x in budget.get('files',[]):
        p=safe_path(x['path']);require(p not in listed,'duplicate budget path');listed[p]=(x['bytes'],x['class'])
    equal(listed,expected,'budget files vs manifest')
    total=sum(x[0] for x in expected.values());equal(budget.get('totalBytes'),total,'budget byte total');equal(budget.get('fileCount'),len(expected),'budget file count');require(total<=100*MIB,'composition over budget')
    classes={}
    for n,c in expected.values(): 
        count,sz=classes.get(c,(0,0));classes[c]=(count+1,sz+n)
    declared={}
    for x in budget.get('classTotals',[]):
        require(x['class'] not in declared,'duplicate budget class');declared[x['class']]=(x['fileCount'],x['totalBytes'])
    equal(classes,declared,'budget class totals')
    return m,rows
def verify_tablet_png(raw):
    """Bounded complete noninterlaced RGB/RGBA8 PNG structure and zlib scanlines.
    This is image integrity, not decoded pixel quality or independent visual acceptance.
    """
    require(type(raw) is bytes and 0<len(raw)<=TABLET_PNG_CAPTURE_LIMIT and raw[:8]==b'\x89PNG\r\n\x1a\n','tablet PNG signature/byte bound')
    p=8;chunks=0;seen_ihdr=False;seen_idat=False;idat_done=False;seen_iend=False;seen_plte=False
    decoder=None;stride=None;total=None;decoded=0
    def accept(b):
        nonlocal decoded
        require(decoded+len(b)<=total,'tablet PNG scanline output overflow')
        first=(-decoded)%stride
        require(all(b[i]<=4 for i in range(first,len(b),stride)),'invalid PNG scanline filter')
        decoded+=len(b)
    def feed(data):
        require(not decoder.eof or not data,'trailing PNG IDAT bytes after zlib EOF')
        while data:
            out=decoder.decompress(data,min(MIB,total-decoded+1));accept(out)
            require(not decoder.unused_data,'trailing PNG zlib data')
            nxt=decoder.unconsumed_tail
            require(len(nxt)<len(data) or bool(out),'nonprogressing PNG zlib stream')
            data=nxt
    while p<len(raw):
        require(not seen_iend and p+12<=len(raw),'truncated/trailing PNG chunk')
        n=struct.unpack_from('>I',raw,p)[0];kind=raw[p+4:p+8];end=p+8+n
        require(n<=0x7fffffff and end+4<=len(raw),'PNG chunk bounds')
        require(re.fullmatch(b'[A-Za-z]{4}',kind) is not None and 65<=kind[2]<=90,'invalid PNG chunk type')
        chunks+=1;require(chunks<=65536,'PNG chunk count cap')
        data=raw[p+8:end];crc=struct.unpack_from('>I',raw,end)[0]
        require(zlib.crc32(data,zlib.crc32(kind))==crc,'PNG chunk CRC mismatch')
        if not seen_ihdr:
            require(kind==b'IHDR' and n==13,'PNG IHDR not first/exact')
            w,h,depth,color,compression,filter_method,interlace=struct.unpack('>IIBBBBB',data)
            require((w,h)==(TABLET_PNG_WIDTH,TABLET_PNG_HEIGHT),'tablet original PNG bytes not exact 1600x2560')
            require(depth==8 and color in (2,6) and compression==filter_method==interlace==0,'unsupported tablet RGB/RGBA8 PNG encoding')
            stride=w*(3 if color==2 else 4)+1;total=stride*h;decoder=zlib.decompressobj();seen_ihdr=True
        elif kind==b'IHDR':raise ValueError('duplicate PNG IHDR')
        elif kind==b'PLTE':
            require(not seen_plte and not seen_idat and 0<n<=768 and n%3==0,'invalid PNG PLTE')
            seen_plte=True
        elif kind==b'IDAT':
            require(not idat_done,'nonconsecutive PNG IDAT')
            seen_idat=True;feed(data)
        elif kind==b'IEND':
            require(n==0 and seen_idat,'invalid PNG IEND')
            while not decoder.eof:
                b=decoder.decompress(b'',min(MIB,total-decoded+1));accept(b)
                require(not decoder.unused_data and not decoder.unconsumed_tail and (bool(b) or decoder.eof),'truncated/nonprogressing PNG zlib stream')
            require(decoded==total and not decoder.unused_data and not decoder.unconsumed_tail,'PNG exact scanline size/EOF')
            seen_iend=True
        else:
            require(97<=kind[0]<=122,'unknown critical PNG chunk')
            if seen_idat:idat_done=True
        p=end+4
    require(seen_ihdr and seen_idat and seen_iend and p==len(raw),'incomplete/trailing PNG')
    return True
def verify_media(a,project,m,rows,*,required_paths):
    mf=f'product-evidence-file-manifest-{project}.json'
    equal(set(a.entries),set(rows)|{mf},'original ZIP member set')
    require_tablet_originals(project,rows)
    require(set(required_paths)<=set(rows) and required_paths,'required original media missing')
    equal(a.read(mf,capture=2*MIB)['data'],m,'embedded manifest differs')
    for p,r in rows.items():
        chapter_png=project==TABLET and p in TABLET_MEDIA
        b=a.read(p,capture=TABLET_PNG_CAPTURE_LIMIT if chapter_png else 0);equal((b['bytes'],b['sha256']),(r['bytes'],r['sha256']),'original bytes '+p)
        if chapter_png:verify_tablet_png(b['data'])
        if p.endswith('.png'):
            require(b['prefix'][:16]==b'\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR','invalid PNG header')
            equal(struct.unpack('>II',b['prefix'][16:24]),(r['png']['width'],r['png']['height']),'PNG dimension disagreement')
        if p.endswith('.webm'):require(b['prefix'][:4]==b'\x1aE\xdf\xa3','invalid WebM header')
    a.finish();return {'mediaCount':len(rows),'totalBytes':a.total,'zipSha256':a.sha}
NEG_MARKER='dungeon-veil-post-reload-runtime-monitor-probe'
NEG_ASSERT='pageerror: '+NEG_MARKER
NEG_SPEC='autopilot-product-journeys.spec.mjs'
NEG_TITLE='signed-out hub, solo run and duo entry remain functional'
ANSI=re.compile(r'\x1b\[[0-9;]*[A-Za-z]')
def without_ansi(s):return ANSI.sub('',s)
def exact_deliberate_message(message):
    require(type(message) is str,'missing deliberate message')
    lines=without_ansi(message).splitlines()
    require(bool(lines) and lines[0].strip()=='Error: '+NEG_ASSERT,'wrong terminal error')
    # Match the full assertion, with exactly one expected runtime error. Do not accept a prefix plus unrelated errors.
    compact=[x.strip() for x in lines if x.strip()]
    require(compact==['Error: '+NEG_ASSERT,'expect(received).toEqual(expected) // deep equality','- Expected  - 1','+ Received  + 3','- Array []','+ Array [','+   "'+NEG_ASSERT+'",','+ ]'],'nonexact deliberate assertion message')
    return True
def path_stack_has(stack,file,line=None,func=None):
    return isinstance(stack,list) and any(isinstance(v,dict) and str(v.get('file','')).endswith('/tests/'+file) and (line is None or v.get('line')==line) and (func is None or v.get('function')==func) for v in stack)
def verify_negative_trace(events,library,project,*,assertion_line=314):
    terminal=[x for x in events if x.get('type')=='error'];require(len(terminal)==1,'wrong terminal error multiplicity')
    exact_deliberate_message(terminal[0].get('message')); require(path_stack_has(terminal[0].get('stack'),NEG_SPEC,assertion_line),'terminal assertion source mismatch')
    befores={}; afters={}
    for x in events:
        k=x.get('type');i=x.get('callId')
        if k not in ('before','after'):continue
        dst=befores if k=='before' else afters
        require(isinstance(i,str) and i not in dst,'duplicate trace call identity');dst[i]=x
    target=[b for b in befores.values() if b.get('title')==NEG_ASSERT]
    require(len(target)==1,'wrong deliberate assertion step multiplicity');b=target[0]
    require(b.get('method')=='expect' and b.get('params',{}).get('expected')=='[]' and path_stack_has(b.get('stack'),NEG_SPEC,assertion_line),'wrong deliberate assertion source/expected')
    a=afters.get(b['callId'],{});require(isinstance(a.get('error'),dict),'missing deliberate failed step')
    exact_deliberate_message(a['error'].get('message'))
    # Poll retries produce child errors in genuine Playwright traces, never additional terminal errors.
    # Require source-linked known assertion, exact parent identity, and successful enclosing polling step.
    allowed=[('Expect "toBeGreaterThan"','Expect "poll toBeGreaterThan"',NEG_SPEC,196,'gotoMenu','Error: expect(received).toBeGreaterThan(expected)'),
             ('Room renderer did not reach ready state','Room renderer did not reach ready state','visual-render-readiness.mjs',70,'waitForRoomRendererReady','Error: Room renderer did not reach ready state'),
             ('WebGL canvas remained blank, room-preparing, run-opening, or insufficiently painted','WebGL canvas remained blank, room-preparing, run-opening, or insufficiently painted','visual-render-readiness.mjs',168,'waitForPaintedCanvas','Error: WebGL canvas remained blank, room-preparing, run-opening, or insufficiently painted'),
             ('Restored armour evidence did not remain uncovered and transition-free','Restored armour evidence did not remain uncovered and transition-free','visual-render-readiness.mjs',114,'waitForStableRestoredArmorEvidence','Error: Restored armour evidence did not remain uncovered and transition-free')]
    for k,a2 in afters.items():
        err=a2.get('error')
        if not err or k==b['callId']:continue
        c=befores.get(k,{});parent=befores.get(c.get('parentId'),{});done=afters.get(c.get('parentId'),{})
        first=without_ansi(err.get('message','')).splitlines(); first=first[0] if first else ''
        require(bool(parent) and bool(done) and not done.get('error') and c.get('method')=='expect' and any(c.get('title')==title and parent.get('title')==ptitle and path_stack_has(c.get('stack'),f,line,func) and first==message for title,ptitle,f,line,func,message in allowed),'unrelated failed trace step')
    page_errors=[];context=[]
    for xs in library:
        for x in xs:
            require(x.get('type')!='error' and not x.get('error'),'unrelated library trace terminal/step error')
            if x.get('type')=='context-options':context.append(x)
            if x.get('type')=='event' and x.get('method') in ('pageError','pageerror'):page_errors.append(x)
    require(len(page_errors)==1,'wrong injected pageError multiplicity')
    err=page_errors[0].get('params',{}).get('error',{}).get('error',{})
    equal(err.get('message'),NEG_MARKER,'wrong injected pageError message')
    expected_browser='webkit' if project=='iphone-webkit' else 'chromium'
    require(len(context)==1 and context[0].get('browserName')==expected_browser,'wrong negative browser context')
    return True
def verify_negative_log(log,project,*,assertion_line=314):
    log=without_ansi(log)
    require(len(re.findall(r'(?m)^\s*Running 1 test using 1 worker\s*$',log))==1,'wrong negative worker multiplicity')
    lines=[x.strip() for x in log.splitlines()]
    targets=[x for x in lines if f'[{project}]' in x and 'tests/'+NEG_SPEC+':227:1' in x and x.endswith(NEG_TITLE)]
    require(len(targets)==3,'wrong negative target multiplicity')
    errors=[x for x in lines if re.search(r'(?i)(?:^|[^A-Za-z0-9])(?:[A-Za-z_]*Error:|unhandled (?:error|exception|rejection)|fatal:|\[error\]|error\s*[:\[]|failed to )',x)]
    equal(errors,['Error: '+NEG_ASSERT,f'+   "{NEG_ASSERT}",'],'wrong negative error multiplicity/content')
    require(lines.count('1 failed')==1,'missing/duplicate negative terminal count')
    require(sum(1 for x in lines if re.search(r'\bat /.+/tests/'+re.escape(NEG_SPEC)+':'+str(assertion_line)+r':\d+$',x))==1,'wrong failing assertion stack')
    require(sum(1 for x in lines if x=='+   "'+NEG_ASSERT+'",')==1,'wrong assertion received marker')
    require(not re.search(r'(?i)\btimeout(?:error| exceeded)|\b[2-9][0-9]* failed|\b[1-9][0-9]* passed',log),'negative timed out/wrong execution')
    return True
def verify_negative(a,project,*,trusted_exit,command_digest,expected_command_digest):
    require(project in PHONES and type(trusted_exit) is int and trusted_exit==1 and digest(command_digest) and command_digest==expected_command_digest,'negative probe execution contract')
    stem=f'runtime-monitor-negative-probe-{project}'
    mf=f'runtime-monitor-negative-probe-manifest-{project}.json'
    expected={stem+'.log',stem+'.trace.zip',stem+'.webm'}
    equal(set(a.entries),expected|{mf},'negative archive member set')
    m=a.read(mf,capture=128*1024)['data'];rows=manifest_rows(m);equal(set(rows),expected,'negative manifest member set')
    log=None
    for p,r in rows.items():
        b=a.read(p,capture=MIB if p.endswith('.log') else 100*MIB if p.endswith('.zip') else 0);equal((b['bytes'],b['sha256']),(r['bytes'],r['sha256']),'negative bytes '+p)
        if p.endswith('.log'): log=b['data'].decode('utf-8')
        if p.endswith('.webm'):require(b['prefix'][:4]==b'\x1aE\xdf\xa3','invalid negative webm')
        if p.endswith('.zip'):
            require(b['prefix'][:4]==b'PK\x03\x04','invalid negative trace zip header')
            trace=Archive(io.BytesIO(b['data']),r['sha256'],max_bytes=256*MIB,archive_limit=100*MIB)
            libs=[n for n in trace.entries if n.endswith('-trace.trace')]
            require('test.trace' in trace.entries and len(libs)==1,'missing/extra trace control streams')
            event_streams={}
            for n in trace.entries:
                q=trace.read(n,capture=8*MIB if n=='test.trace' or n in libs else 0)
                if n=='test.trace' or n in libs:event_streams[n]=[strict_json(line) for line in q['data'].splitlines()]
            trace.finish();verify_negative_trace(event_streams['test.trace'],[event_streams[n] for n in libs],project)
    require(log is not None,'missing negative log');verify_negative_log(log,project)
    a.finish();return {'project':project,'zipSha256':a.sha,'probeExit':1}
def config_shape(c,*,independent_checkout_root=None):
    def rel(p):
        if independent_checkout_root:
            root=independent_checkout_root.rstrip('/')+'/'
            if isinstance(p,str) and p.startswith(root):
                return 'artifacts/dungeon-rpg/'+safe_path(p[len(root):])
        key='/artifacts/dungeon-rpg/'
        require(isinstance(p,str) and key in p,'wrong config path');return p[p.rfind(key)+1:]
    out={k:v for k,v in c.items() if k not in ('metadata','reporter','projects','configFile','rootDir')}
    out.update(configFile=rel(c['configFile']),rootDir=rel(c['rootDir']))
    out['projects']=[{**{k:v for k,v in p.items() if k not in ('metadata','outputDir','testDir')},'outputDir':rel(p['outputDir']),'testDir':rel(p['testDir'])} for p in c['projects']]
    return out
def object_digest(o):return sha(json.dumps(o,separators=(',',':'),sort_keys=True,ensure_ascii=False).encode())
def cases(r,project,*,catalog):
    require(project in PROFILES,'profile')
    equal(r.get('errors'),[],'report errors')
    stats=r['stats'];require(all(exact_int(stats.get(k)) and stats[k]>=0 for k in ('expected','skipped','unexpected','flaky')) and nonnegative_number(stats.get('duration')),'invalid stats integers/duration');equal(stats.get('unexpected'),0,'unexpected test');equal(stats.get('flaky'),0,'flaky tests')
    c=r['config'];require(exact_int(c.get('workers'),1),'workers');equal(c.get('shard'),None,'unexpected shard')
    require(len([p for p in c['projects'] if p['name']==project])==1,'profile not unique')
    require(all(exact_int(p.get('retries'),0) and exact_int(p.get('repeatEach'),1) for p in c['projects']),'retry/repeat config')
    out={};worker_indexes=set()
    def walk(suites):
        for s in suites:
            for sp in s.get('specs',[]):
                require(re.fullmatch(r'[a-f0-9]{20}-[a-f0-9]{20}',sp['id']) is not None,'case identity')
                require(safe_path(sp['file']).endswith('.spec.mjs') and isinstance(sp['title'],str) and sp['title'],'case path/title')
                for t in sp.get('tests',[]):
                    k=(sp['id'],sp['file'],sp['title'],project)
                    equal(t['projectId'],project,'wrong project id');equal(t['projectName'],project,'wrong project')
                    require(k not in out,'duplicate case')
                    if catalog: 
                        equal(t['status'],'skipped','not list-only');equal(t['results'],[],'catalog contains execution result');equal(t['expectedStatus'],'passed','unexpected declared skip')
                    else:
                        equal(t['status'],'expected','non-passing case');equal(t['expectedStatus'],'passed','skip or unexpected case')
                        require(len(t['results'])==1,'retry/missing result');result=t['results'][0]
                        require(exact_int(result.get('retry'),0),'retry result');equal(result.get('status'),'passed','failed result')
                        require(exact_int(result.get('parallelIndex'),0) and exact_int(result.get('workerIndex')) and result['workerIndex']>=0 and nonnegative_number(result.get('duration')),'invalid worker/parallel index or duration');worker_indexes.add(result['workerIndex'])
                        equal(result.get('errors'),[],'result errors');require(not result.get('error'),'result error')
                    out[k]=t
            walk(s.get('suites',[]))
    walk(r['suites']);require(out,'no cases')
    if not catalog:require(bool(worker_indexes) and max(worker_indexes)<len(out) and worker_indexes==set(range(max(worker_indexes)+1)),'impossible worker index sequence')
    equal((stats['expected'],stats['skipped']),(0,len(out)) if catalog else (len(out),0),'stats mismatch')
    return out
def verify_report(r,project,expected_cases,expected_config,identity):
    """Expected inputs from independent exact checkout --list, never derived from execution."""
    equal(object_digest(config_shape(r['config'])),expected_config,'execution config digest')
    for holder in [r['config'],*r['config']['projects']]:
        meta=holder['metadata'];require(exact_int(meta.get('actualWorkers'),1),'actual workers')
        ci=meta['ci'];git=meta['gitCommit']
        equal((ci['commitHash'],git['hash'],ci['prBaseHash'],ci['prHref'],ci['buildHref']),(identity['checkout'],identity['checkout'],identity['base'],identity['prUrl'],identity['runUrl']),'exact report provenance')
    actual=cases(r,project,catalog=False);equal(set(actual),set(expected_cases),'discovered case set mismatch')
    return actual
def verify_partition(canonical,first,rest,merged,chapter_last,rest_last,project,expected_cases,expected_config,identity):
    require(project=='android-tablet-chromium','partition only tablet')
    equal(object_digest(config_shape(canonical['config'])),expected_config,'canonical configuration')
    frozen=cases(canonical,project,catalog=True);check_tablet_topology(project,frozen);check_tablet_topology(project,expected_cases);equal(set(frozen),set(expected_cases),'canonical vs independent listing')
    akeys={k for k in frozen if k[1]==CHAPTER};bkeys=set(frozen)-akeys
    require(len(akeys)==2 and len(bkeys)==45,'wrong exact tablet chapter/rest scope')
    a=verify_report(first,project,akeys,expected_config,identity);b=verify_report(rest,project,bkeys,expected_config,identity)
    equal(chapter_last,{'status':'passed','failedTests':[]},'chapter execution state');equal(rest_last,{'status':'passed','failedTests':[]},'complement execution state')
    alltests=verify_report(merged,project,expected_cases,expected_config,identity)
    equal({**a,**b},alltests,'merged test records vs originals')
    equal(merged['stats']['duration'],first['stats']['duration']+rest['stats']['duration'],'partition aggregate duration')
    return {'chapter':len(a),'rest':len(b),'total':len(alltests)}
def verify_product_lane_receipt(receipt,expected):
    """Compare parsed producer receipt to independently recomputed inputs+trusted source artifacts.

    Caller must independently query exact successful Draft run/job/history, current SHA/tree,
    source CI artifact metadata, normalized selector/config/discovery, actual runner/build,
    and accepted originals; this routine confers no approval. Full selected lanes only.
    """
    required={'schema','kind','workflowId','project','head','base','checkout','tree','sourceRun','sourceJob','sourceAttempt','sourceDraft','mode','orderedSpecs','changedFilesDigest','selectorDigest','caseManifestDigest','configDigest','runnerDigest','buildDigest','artifacts','proof','topology'}
    equal(set(receipt),required,'receipt schema');equal(set(expected),required,'expected schema')
    equal(receipt,expected,'receipt/current exact inputs differ')
    equal(receipt['topology'],PRODUCT_TOPOLOGY,'Product topology schema mismatch')
    require(exact_int(receipt['schema'],PRODUCT_RECEIPT_SCHEMA) and receipt['kind']=='product-stock-success' and exact_int(receipt['workflowId'],WORKFLOW_ID) and receipt['sourceDraft'] is True and exact_int(receipt['sourceAttempt'],1) and receipt['mode']=='full','receipt is not original full Draft success')
    project=receipt['project'];require(project in PROFILES,'invalid receipt profile')
    require(all(gitsha(receipt[k]) for k in ('head','base','checkout','tree')),'invalid git identity')
    require(all(type(receipt[k]) is int and receipt[k]>0 for k in ('sourceJob','sourceRun')),'invalid source job/run')
    require(all(digest(receipt[k]) for k in ('changedFilesDigest','selectorDigest','caseManifestDigest','configDigest','runnerDigest','buildDigest')),'invalid exact inputs')
    selected=receipt['orderedSpecs'];require(type(selected) is list and len(selected)==20 and len(set(selected))==20 and all(safe_path(p).startswith('tests/') and p.endswith('.spec.mjs') for p in selected),'not explicit full registry')
    arts=receipt['artifacts'];required_arts={'report','composition','original','negative'} if project in PHONES else {'report','composition','original'}|({'partition'} if project=='android-tablet-chromium' else set())
    equal(set(arts),required_arts,'missing/extra artifact receipt')
    ids=set()
    for k,a in arts.items():
        equal(set(a),{'id','sha256','bytes','name','run','head'},'artifact summary fields')
        require(type(a['id']) is int and a['id']>0 and a['id'] not in ids and type(a['bytes']) is int and a['bytes']>0 and digest(a['sha256']),'artifact summary invalid');ids.add(a['id'])
        equal((a['run'],a['head']),(receipt['sourceRun'],receipt['head']),'artifact wrong source identity')
        prefixes={'report':'product-autopilot-results-','composition':'product-autopilot-evidence-composition-','original':'product-autopilot-evidence-','partition':'dungeon-veil-product-partition-reports-','negative':'runtime-monitor-negative-probe-evidence-'}
        equal(a['name'],prefixes[k]+project,'wrong artifact name')
    proof=receipt['proof'];equal(set(proof),{'passed','skipped','retries','flaky','errors','negativeExit','partitionChapter','partitionRest','originalBytes','originalMediaCount'},'proof shape')
    require(type(proof['passed']) is int and proof['passed']>0 and type(proof['originalMediaCount']) is int and proof['originalMediaCount']>0 and type(proof['originalBytes']) is int and 0<proof['originalBytes']<=100*MIB,'proof totals')
    require(all(type(proof[k]) is int and proof[k]==0 for k in ('skipped','retries','flaky','errors')),'nonzero/invalid test outcome')
    if project in PHONES: require(exact_int(proof['negativeExit'],1) and proof['partitionChapter'] is None and proof['partitionRest'] is None,'phone negative proof missing')
    elif project=='android-tablet-chromium': require(proof['negativeExit'] is None and exact_int(proof['passed'],47) and exact_int(proof['partitionChapter'],2) and exact_int(proof['partitionRest'],45) and proof['originalMediaCount']>=27,'tablet partition/full original proof missing')
    else:require(all(proof[k] is None for k in ('negativeExit','partitionChapter','partitionRest')),'unexpected iPad proof')
    return True
