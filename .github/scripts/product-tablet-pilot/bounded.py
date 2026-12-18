
"""Pure streaming transaction core. Filesystem publication is a separate adapter."""
import hashlib
import zipfile
import zlib
from helper import Error, _require, _check_path_set, _SHA

MAX_CHUNK=1024*1024

def stage_pair(a,b,sink,*,allowed,max_decoded,compressed_pair,max_compressed,chunk=MAX_CHUNK):
    """Stream approved (path,size,sha256,open_reader) into a private sink.

    The caller obtains compressed sizes from fstat on the same held archive handles
    and verifies inventory and provenance before entry. The sink owns unique quarantine,
    exclusive output opens, and an indivisible commit. No filesystem operation here.
    """
    _require(type(chunk) is int and 0<chunk<=MAX_CHUNK,'invalid chunk size')
    _require(type(max_decoded) is int and max_decoded>=0 and
             type(max_compressed) is int and max_compressed>=0,'invalid quota')
    _require(type(compressed_pair) in (tuple,list) and len(compressed_pair)==2 and
             all(type(n) is int and n>=0 for n in compressed_pair) and
             sum(compressed_pair)<=max_compressed,'combined compressed quota exceeded')
    _require(type(a) in (tuple,list) and type(b) in (tuple,list) and a and b,
             'both bounded inventory lists required')
    rows=(*a,*b)
    _require(all(type(r) in (tuple,list) and len(r)==4 for r in rows),'bad inventory record')
    paths=[r[0] for r in rows]
    _check_path_set(paths)
    _require(type(allowed) in (set,frozenset) and set(paths)==allowed,'untrusted output path set')
    _require(all(type(n) is int and n>=0 and type(h) is str and _SHA.fullmatch(h)
                 and callable(reader) for _,n,h,reader in rows),'bad integrity metadata')
    _require(sum(row[1] for row in rows)<=max_decoded,'combined decoded quota exceeded')
    try:
        for path,size,digest,open_reader in rows:
            h=hashlib.sha256()
            remaining=size
            with open_reader() as src,sink.open(path) as out:
                while remaining:
                    ceiling=min(chunk,remaining)
                    block=src.read(ceiling)
                    _require(type(block) is bytes and 0<len(block)<=ceiling,'bad or short raw member')
                    _require(out.write(block)==len(block),'short quarantine write')
                    h.update(block);remaining-=len(block)
                _require(src.read(1)==b'' and h.hexdigest()==digest,'wrong raw member bytes')
        sink.publish()
    except BaseException as e:
        sink.abort()
        if isinstance(e,(zlib.error,zipfile.BadZipFile)):
            raise Error('invalid compressed member') from e
        raise
