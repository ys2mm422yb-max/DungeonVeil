"""Constrain authenticated outer transfer before any ZIP parse; local prototype."""
from contextlib import contextmanager, ExitStack
import hashlib
import os
import secrets
import stat

from helper import _require,_SHA
from quarantine import _assert_private

_CHUNK=1024*1024
_MAX_PAIR=400*1024*1024

@contextmanager
def spool_pair(parent_fd, expected, sources, *, cap):
    """expected: (size, SHA-256) from authenticated artifact metadata.
    Callers bind those digests to separately admitted GitHub IDs before entering.
    sources are bounded readers for already authorized response URLs.
    Caller guarantees no untrusted writer reachable as runner UID.
    """
    with spool_groups(parent_fd, expected, sources, cap=cap, groups=('A', 'B')) as pair:
        yield pair


@contextmanager
def spool_groups(parent_fd, expected, sources, *, cap, groups):
    _require(groups in (('A',), ('B',), ('A', 'B'), ('A','B','C')), 'unknown archive group')
    _require(type(cap) is int and 0<cap<=_MAX_PAIR,'invalid outer aggregate cap')
    _require(type(expected) is dict and type(sources) is dict and
             set(expected)==set(sources)==set(groups),'missing authenticated archive sources')
    _require(all(type(v) in (tuple,list) and len(v)==2 and type(v[0]) is int and v[0]>0
                 and type(v[1]) is str and _SHA.fullmatch(v[1]) for v in expected.values())
             and all(callable(fetch) for fetch in sources.values()),'invalid outer attestations')
    _require(sum(v[0] for v in expected.values())<=cap,'outer aggregate cap exceeded')
    _assert_private(os.fstat(parent_fd))
    handles={}
    with ExitStack() as cleanup:
        for group in groups:
            size,digest=expected[group]
            name='.outer-'+secrets.token_hex(16)
            fd=os.open(name,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600,dir_fd=parent_fd)
            try:
                with os.fdopen(fd,'wb',closefd=False) as out,sources[group]() as src:
                    observed=hashlib.sha256();remaining=size
                    while remaining:
                        limit=min(remaining,_CHUNK)
                        block=src.read(limit)
                        _require(type(block) is bytes and 0<len(block)<=limit,'short/oversized outer archive')
                        _require(out.write(block)==len(block),'short outer spool write')
                        observed.update(block);remaining-=len(block)
                    _require(src.read(1)==b'' and observed.hexdigest()==digest,'wrong archive length or SHA-256')
                original=os.fstat(fd)
                readonly=os.open(name,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK,dir_fd=parent_fd)
                try:
                    current=os.fstat(readonly)
                    _require(stat.S_ISREG(current.st_mode) and current.st_nlink==1 and
                             current.st_size==size and current==original,'changed outer archive identity')
                    handles[group]=cleanup.enter_context(os.fdopen(readonly,'rb'))
                except BaseException:
                    os.close(readonly);raise
            finally:
                try: os.close(fd)
                finally: os.unlink(name,dir_fd=parent_fd)
        yield handles
