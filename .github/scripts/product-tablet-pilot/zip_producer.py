"""Build the narrow flat-metadata inner ZIP32 format from trusted staged sources."""
import hashlib
import stat
import zipfile
from helper import _path, _check_path_set, _require, _SHA, MAX_FILES, MAX_RAW_BYTES

def produce(out,rows,*,expected_paths,max_decoded):
    _require(out.seekable() and out.writable() and out.tell()==0,'empty private ZIP output required')
    _require(out.seek(0,2)==0,'empty private ZIP output required')
    _require(type(rows) in (tuple,list) and 0<len(rows)<=MAX_FILES and
             all(type(t) in (tuple,list) and len(t)==4 for t in rows),'bad producer inventory')
    _require(type(max_decoded) is int and 0<max_decoded<=MAX_RAW_BYTES,'bad ZIP producer cap')
    paths=[_path(row[0]) for row in rows]
    _check_path_set(paths)
    _require(type(expected_paths) in (set,frozenset) and set(paths)==expected_paths,
             'ZIP producer path inventory mismatch')
    _require(all(type(n) is int and n>=0 and type(h) is str and _SHA.fullmatch(h) and callable(opener)
                 for _,n,h,opener in rows), 'bad ZIP producer receipt')
    _require(sum(row[1] for row in rows)<=max_decoded,'ZIP producer exceeds cap')
    try:
        # Files already include compressed media; transfer-size caps remain separate.
        with zipfile.ZipFile(out,'w',compression=zipfile.ZIP_STORED,allowZip64=False) as z:
            for path,size,expected,opener in sorted(rows,key=lambda row:row[0]):
                item=zipfile.ZipInfo(path)
                item.create_system=3
                item.external_attr=(stat.S_IFREG|0o600)<<16
                item.file_size=size
                digest=hashlib.sha256();left=size
                with opener() as src,z.open(item,'w') as dst:
                    while left:
                        limit=min(1024*1024,left)
                        chunk=src.read(limit)
                        _require(type(chunk) is bytes and 0<len(chunk)<=limit,'short/oversized ZIP source')
                        _require(dst.write(chunk)==len(chunk),'short inner archive write')
                        digest.update(chunk);left-=len(chunk)
                    _require(src.read(1)==b'' and digest.hexdigest()==expected,'changed stored archive source')
        out.flush()
    except BaseException as e:
        try:
            out.seek(0)
            out.truncate(0)
        except Exception as cleanup:
            e.add_note(f'failed private inner archive cleanup: {cleanup!r}')
        raise
