"""Local integration of bound ZIP32 inputs and the verified disk transaction."""
from contextlib import ExitStack
from functools import partial
import os
import stat
import zipfile
import zlib

from helper import (bind_verified,_check_path_set,_path,_require,_validate_receipt,
                    Error,MAX_FILES,MAX_RAW_BYTES)
from zip_source import scan_zip32
from bridge import publish_verified_pair

def ingest(parent_fd,target,auth,shards,producer_root,required,expected,fetched,report,
           *,allowed,max_decoded,max_compressed,groups=('A','B')):
    """Caller owns safe upstream fetch, independently verified metadata and report.
    The two opened inner ZIP files must remain private/unchanged until this returns.
    """
    _require(type(shards) in (tuple,list) and groups in (('A','B'),('A','B','C')) and len(shards)==len(groups) and
             all(type(s) in (tuple,list) and len(s)==2 for s in shards),
             'expected pair')
    bind_verified(auth,shards,expected,fetched,report,groups=groups)
    _require(isinstance(producer_root,str) and producer_root.startswith('/') and
             producer_root.endswith('/'), 'invalid trusted root')
    _path(producer_root[1:-1])
    _require(type(required) is dict and set(required)==set(groups),'required paths missing')
    _check_path_set(p for g in groups for p in required[g])
    _require(type(max_decoded) is int and 0<max_decoded<=MAX_RAW_BYTES and
             type(max_compressed) is int and 0<max_compressed<=MAX_RAW_BYTES+2*1024*1024,
             'invalid paired archive caps')
    inventories=[_validate_receipt(auth,g,r,required[g]) for g,(r,_) in zip(groups,shards)]
    _require(sum(map(len,inventories))<=MAX_FILES,'paired file count')
    allpaths=[p for inv in inventories for p in inv]
    _check_path_set(allpaths)
    _require(type(allowed) in (set,frozenset) and set(allpaths)==allowed,'untrusted output path set')
    _require(sum(n for inv in inventories for n,_ in inv.values())<=max_decoded,'combined decoded quota exceeded')
    compressed=[os.fstat(f.fileno()).st_size for _,f in shards]
    _require(sum(compressed)<=max_compressed,'combined compressed quota exceeded')
    rebased={}
    for g,inv in zip(groups,inventories):
        seen=set();rebased[g]=[]
        for name,mime,path in report[g]:
            for prefix in (producer_root,'test-results/'):
                if path.startswith(prefix):
                    path=path[len(prefix):];break
            path=_path(path)
            _require(path in inv and path not in seen,'missing/cross-shard/duplicate attachment')
            seen.add(path);rebased[g].append((name,mime,path))
    try:
        with ExitStack() as closer:
            group_rows=[]
            for idx,((_,f),inv) in enumerate(zip(shards,inventories)):
                _require(scan_zip32(f.fileno(),len(inv),max_compressed)==compressed[idx],
                         'archive changed before reading')
                z=closer.enter_context(zipfile.ZipFile(f))
                infos=z.infolist()
                _require(len(infos)==len(inv),'archive member count')
                _check_path_set(i.orig_filename for i in infos)
                rows=[]
                for i in infos:
                    p=i.orig_filename
                    _require(p==i.filename and p in inv and not i.is_dir()
                             and not (i.external_attr&0x10) and not (i.flag_bits&1)
                             and i.compress_type in (zipfile.ZIP_STORED,zipfile.ZIP_DEFLATED)
                             and stat.S_IFMT(i.external_attr>>16) in (0,stat.S_IFREG),
                             'not an expected plain member')
                    n,digest=inv[p]
                    _require(i.file_size==n,'zip/receipt size mismatch')
                    rows.append((p,n,digest,partial(z.open,i)))
                group_rows.append(rows)
            publish_verified_pair(parent_fd,target,group_rows[0],sum(group_rows[1:],[]),
                                  allowed=allowed,max_decoded=max_decoded,
                                  compressed_pair=[compressed[0],sum(compressed[1:])],max_compressed=max_compressed)
    except (zipfile.BadZipFile,zlib.error,EOFError) as e:
        raise Error('invalid archive') from e
    return rebased
