"""Bound the controlled three-member GitHub envelope before inner ZIP admission."""
from contextlib import contextmanager, ExitStack
import fcntl
import os
import secrets
import stat
import zipfile
import zlib

from helper import Error, _require, MAX_RAW_BYTES
from quarantine import _assert_private
from zip_source import scan_zip32

_OUTER_FIELDS={'inner.zip','receipt.json','product-report.json'}
_METADATA_LIMIT=1024*1024

@contextmanager
def unwrap_pair(parent,archives,*,cap,groups=('A','B')):
    """archives are read-only private anonymous handles from authenticated spool."""
    _require(type(archives) is dict and groups in (('A','B'),('A','B','C')) and set(archives)==set(groups) and
             type(cap) is int and 0<cap<=MAX_RAW_BYTES+2*_METADATA_LIMIT,
             'invalid paired unwrap cap')
    _assert_private(os.fstat(parent))
    try:
        with ExitStack() as cleanup:
            admitted=[]
            for g in groups:
                f=archives[g]
                _require(fcntl.fcntl(f.fileno(),fcntl.F_GETFL)&os.O_ACCMODE==os.O_RDONLY and
                         os.fstat(f.fileno()).st_nlink==0,'expected read-only anonymous archive')
                scan_zip32(f.fileno(),len(_OUTER_FIELDS),MAX_RAW_BYTES+2*_METADATA_LIMIT)
                z=cleanup.enter_context(zipfile.ZipFile(f))
                rows=z.infolist()
                _require(len(rows)==len(_OUTER_FIELDS) and {i.orig_filename for i in rows}==_OUTER_FIELDS,
                         'unexpected GitHub envelope members')
                for i in rows:
                    _require(i.orig_filename==i.filename and not i.is_dir()
                             and not (i.external_attr&0x10) and not (i.flag_bits&1)
                             and stat.S_IFMT(i.external_attr>>16) in (0,stat.S_IFREG)
                             and i.compress_type in (zipfile.ZIP_STORED,zipfile.ZIP_DEFLATED)
                             and (22<=i.file_size<=MAX_RAW_BYTES if i.filename=='inner.zip'
                                  else 0<i.file_size<=_METADATA_LIMIT),
                             'invalid envelope file type or size')
                admitted.append((g,z,{i.filename:i for i in rows}))
            _require(sum(i.file_size for _,_,rows in admitted for i in rows.values())<=cap,
                     'combined unwrap cap exceeded')
            results={}
            for g,z,rows in admitted:
                item=rows['inner.zip']
                name='.inner-'+secrets.token_hex(16)
                fd=os.open(name,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600,dir_fd=parent)
                try:
                    with os.fdopen(fd,'wb',closefd=False) as out,z.open(item) as src:
                        remain=item.file_size
                        while remain:
                            limit=min(1024*1024,remain)
                            chunk=src.read(limit)
                            _require(0<len(chunk)<=limit and out.write(chunk)==len(chunk),'inner ZIP wrong length')
                            remain-=len(chunk)
                        _require(src.read(1)==b'','unexpected extra inner bytes')
                    readfd=os.open(name,os.O_RDONLY|os.O_NONBLOCK|os.O_NOFOLLOW,dir_fd=parent)
                    try:
                        _require(os.fstat(readfd)==os.fstat(fd),'inner ZIP identity changed')
                        inner=cleanup.enter_context(os.fdopen(readfd,'rb'))
                    except BaseException:
                        os.close(readfd);raise
                finally:
                    try:os.close(fd)
                    finally:os.unlink(name,dir_fd=parent)
                data={}
                for kind,n in (('receipt','receipt.json'),('report','product-report.json')):
                    with z.open(rows[n]) as src:
                        blob=src.read(rows[n].file_size)
                        _require(len(blob)==rows[n].file_size and src.read(1)==b'','bad envelope metadata length')
                        data[kind]=blob
                results[g]={'inner':inner,**data}
            yield results
    except (zipfile.BadZipFile,zlib.error,EOFError) as e:
        raise Error('invalid authenticated archive envelope') from e
