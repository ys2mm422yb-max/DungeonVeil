
"""Fail-closed paired Product tablet raw ZIP preflight; coordinator supplies trusted authority.
No GitHub workflow integration. Never extract archive members to disk with this module.
"""
import hashlib
import io
import re
import stat
import struct
import zlib
import zipfile

class Error(ValueError):
    """Invalid or inconsistent Product raw input."""

_KEYS = ('event', 'repo', 'project', 'number', 'run', 'attempt', 'checkout',
         'tree', 'build', 'admission', 'base', 'source', 'parents')
_RESERVED = frozenset(('full-game-results.json', '.last-run.json', 'receipt.json', 'catalog.json'))
_DEVICE = re.compile(r'(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)', re.I)
_PATH = re.compile(r'[A-Za-z0-9._/-]{1,2048}')
_SHA = re.compile(r'[a-f0-9]{64}')
_COMMIT = re.compile(r'[a-f0-9]{40}')
# Prototype upper guard, NOT a change to the canonical evidence or failure budget.
MAX_RAW_BYTES = 350 * 1024 * 1024
MAX_FILES = 4000

def _require(ok, msg):
    if not ok:
        raise Error(msg)

def _hash(raw):
    return hashlib.sha256(raw).hexdigest()

def _path(name):
    _require(isinstance(name, str) and _PATH.fullmatch(name), 'unsafe path encoding')
    for part in name.split('/'):
        _require(part and len(part) <= 255 and not part.startswith('.') and
                 not part.endswith('.') and not _DEVICE.match(part) and
                 part.casefold() not in _RESERVED, 'unsafe or reserved component')
    return name

def _check_path_set(paths):
    folded = set()
    prefixes = {}
    for name in paths:
        f = _path(name).casefold()
        _require(f not in folded, 'duplicate or case-fold collision')
        folded.add(f)
        prefix = name
        while '/' in prefix:
            prefix = prefix.rsplit('/',1)[0]
            key = prefix.casefold()
            _require(prefixes.setdefault(key,prefix) == prefix,'inconsistent directory spelling')
    for f in folded:
        while '/' in f:
            f = f.rsplit('/',1)[0]
            _require(f not in folded, 'file shadows parent directory')

def _authority(auth):
    _require(isinstance(auth, dict) and set(auth) == set(_KEYS), 'authority schema')
    _require(auth['event'] == 'pull_request' and auth['repo'] == 'ys2mm422yb-max/DungeonVeil'
             and auth['project'] == 'android-tablet-chromium', 'unexpected route')
    _require(all(type(auth[k]) is int and auth[k] > 0 for k in ('number','run','attempt')),
             'invalid authority numeric fields')
    _require(all(isinstance(auth[k],str) and _COMMIT.fullmatch(auth[k])
                 for k in ('base','source','checkout','tree')), 'invalid Git identity')
    _require(auth['parents'] == [auth['base'],auth['source']] and auth['base'] != auth['source'],
             'invalid ordered parents')
    _require(all(isinstance(auth[k],str) and _SHA.fullmatch(auth[k]) for k in ('build','admission')),
             'invalid build/admission hash')

def manifest(auth, group, files, attachments):
    """Model the receipt produced by trusted exact-checkout staging, before archiving."""
    _authority(auth)
    _require(group in ('A','B') and type(files) is dict and 0 < len(files) <= MAX_FILES, 'invalid group/files')
    _check_path_set(files)
    _require(all(type(v) is bytes for v in files.values()), 'not bytes')
    _require(type(attachments) is list and all(type(v) is str for v in attachments), 'bad attachment list')
    return {**auth, 'parents': list(auth['parents']), 'group':group,
            'inventory':{p:(len(raw), _hash(raw)) for p,raw in files.items()}, 'attachments':list(attachments)}

def _validate_receipt(auth, g, receipt, required):
    _require(type(receipt) is dict and set(receipt) == {*_KEYS,'group','inventory','attachments'}, 'receipt schema')
    _require(receipt['group'] == g and all(type(receipt[k]) is type(auth[k]) and
             receipt[k] == auth[k] for k in _KEYS), 'receipt authority mismatch')
    inventory = receipt['inventory']
    _require(type(inventory) is dict and 0 < len(inventory) <= MAX_FILES, 'bad inventory')
    _check_path_set(inventory)
    for r in inventory.values():
        _require(type(r) in (tuple,list) and len(r)==2 and type(r[0]) is int and r[0]>=0
                 and type(r[1]) is str and _SHA.fullmatch(r[1]), 'bad inventory size/hash')
    _require(set(required).issubset(inventory), 'required raw path missing')
    return inventory

def _zip_header(raw, expected):
    # This is our controlled inner ZIP32 format, not a generic GitHub envelope.
    # Scan actual central count before ZipFile builds its metadata object list.
    _require(len(raw)>=22,'missing end record')
    tag,disk,cd_disk,on_disk,count,cd_size,cd_off,comment=struct.unpack_from('<4s4H2LH',raw,len(raw)-22)
    _require(tag==b'PK\x05\x06' and disk==cd_disk==comment==0 and
             on_disk==count==expected and cd_off+cd_size==len(raw)-22,
             'unsupported inner ZIP framing or unexpected count')
    offset=cd_off
    for _ in range(count):
        _require(offset+46<=len(raw)-22 and raw[offset:offset+4]==b'PK\x01\x02',
                 'truncated central directory')
        name,extra,comment=struct.unpack_from('<3H',raw,offset+28)
        _require(0<name<=2048 and extra==comment==0,'unexpected central entry fields')
        offset+=46+name
    _require(offset==len(raw)-22,'unlisted central records')

def _zip_inventory(raw, inventory):
    _require(type(raw) is bytes and len(raw) <= MAX_RAW_BYTES + 2*1024*1024, 'compressed input cap')
    out = {}
    try:
        with zipfile.ZipFile(io.BytesIO(raw)) as z:
            infos = z.infolist()
            _require(len(infos)==len(inventory), 'archive member count')
            _check_path_set(i.orig_filename for i in infos)
            for i in infos:
                p=i.orig_filename
                _require(p == i.filename and p in inventory and not i.is_dir()
                         and not (i.external_attr & 0x10) and not (i.flag_bits & 1)
                         and i.compress_type in (zipfile.ZIP_STORED,zipfile.ZIP_DEFLATED)
                         and stat.S_IFMT(i.external_attr >> 16) in (0,stat.S_IFREG),
                         'not an expected plain member')
                size,digest=inventory[p]
                _require(i.file_size==size, 'zip/receipt size mismatch')
                with z.open(i) as stream:
                    b=stream.read(size+1)
                    _require(len(b)==size and not stream.read(1) and _hash(b)==digest,
                             'wrong bytes or digest')
                out[p]=b
    except (OSError, EOFError, RuntimeError, zipfile.BadZipFile, NotImplementedError, zlib.error) as e:
        raise Error('invalid archive') from e
    _require(set(out)==set(inventory), 'archive inventory mismatch')
    return out

def join(auth, shards, producer_root, required, cap=MAX_RAW_BYTES):
    """Return original bytes and rebase map, or nothing on failed validation.

    Required paths are a separately trusted two-group contract; receipt inventories
    never define their own minimum. Caller owns catalog/report binding, sidecar
    provenance, and eventual atomic publish. Only plain-file ZIPs are supported.
    """
    _authority(auth)
    _require(isinstance(producer_root,str) and producer_root.startswith('/') and
             producer_root.endswith('/'), 'invalid trusted root')
    _path(producer_root[1:-1])
    _require(type(required) is dict and set(required)=={'A','B'} and len(shards)==2, 'expected pair')
    _require(type(cap) is int and 0 < cap <= MAX_RAW_BYTES, 'invalid combined cap')
    _check_path_set(p for g in ('A','B') for p in required[g])
    plan=[]
    for g, (receipt, raw) in zip(('A','B'),shards):
        inventory=_validate_receipt(auth,g,receipt,required[g]);plan.append((g,receipt,raw,inventory))
    _check_path_set(p for _,_,_,inv in plan for p in inv)
    _require(sum(v[0] for _,_,_,inv in plan for v in inv.values())<=cap,'combined raw cap')
    _require(all(type(raw) is bytes for _,_,raw,_ in plan) and
             sum(len(raw) for _,_,raw,_ in plan)<=MAX_RAW_BYTES+2*1024*1024 and
             sum(len(inv) for _,_,_,inv in plan)<=MAX_FILES,'paired transport cap')
    for _,_,raw,inv in plan:
        _zip_header(raw,len(inv))
    out={};rebased={}
    for g,r,raw,inv in plan:
        out.update(_zip_inventory(raw,inv))
        found=[]
        _require(type(r['attachments']) is list, 'attachments not list')
        for p in r['attachments']:
            _require(type(p) is str, 'invalid attachment encoding')
            for prefix in (producer_root,'test-results/'):
                if p.startswith(prefix):
                    p=p[len(prefix):];break
            p=_path(p)
            _require(p in inv and p not in found,'missing/cross-shard/duplicate attachment')
            found.append(p)
        rebased[g]=found
    return out,rebased

def bind_verified(auth, shards, expected_artifacts, fetched_artifacts, report_videos,*,groups=('A','B')):
    """Transport admission. The coordinator builds both artifact maps independently
    from trusted workflow output and fetch metadata, and supplies the validated
    report's ordered file attachments. No self-reported archive IDs are read.
    Embedded report attachments are not ZIP paths and stay in the report.
    """
    _authority(auth)
    _require(groups in (('A','B'),('A','B','C')) and len(shards)==len(groups),'wrong cohort count')
    _require(all(type(x) is dict and set(x)==set(groups) for x in
                 (expected_artifacts,fetched_artifacts,report_videos)), 'missing group binding')
    fields={'artifact_id','run','attempt','route','group','admission'}
    ids=set()
    for i,g in enumerate(groups):
        exp,got=expected_artifacts[g],fetched_artifacts[g]
        _require(type(exp) is dict and type(got) is dict and set(exp)==set(got)==fields
                 and all(type(got[k]) is type(exp[k]) and got[k]==exp[k] for k in fields),
                 'fetched-artifact binding mismatch')
        _require(type(exp['artifact_id']) is int and exp['artifact_id']>0 and
                 exp['artifact_id'] not in ids and type(exp['run']) is int and
                 type(exp['attempt']) is int and exp['run']==auth['run'] and
                 exp['attempt']==auth['attempt'] and exp['group']==g and
                 exp['route']=='draft-tablet-product' and exp['admission']==auth['admission'],
                 'invalid upstream artifact authority')
        ids.add(exp['artifact_id'])
        _require(type(report_videos[g]) is list and len(report_videos[g])=={'A':2,'B':5,'C':0}[g],
                 'unexpected ordered file attachment count')
        for row in report_videos[g]:
            _require(type(row) in (tuple,list) and len(row)==3 and row[0]=='video' and
                     row[1]=='video/webm' and type(row[2]) is str and row[2].endswith('/video.webm'),
                     'unexpected role/type/path in authoritative report')
        _require(type(shards[i][0]) is dict and shards[i][0].get('attachments') ==
                 [a[2] for a in report_videos[g]], 'ordered receipt/report attachment mismatch')

def join_verified(auth, shards, producer_root, required, cap,
                  expected_artifacts, fetched_artifacts, report_videos):
    bind_verified(auth,shards,expected_artifacts,fetched_artifacts,report_videos)
    files,rebased=join(auth,shards,producer_root,required,cap)
    return files,{g:[(row[0],row[1],p) for row,p in zip(report_videos[g],rebased[g])]
                  for g in ('A','B')}
