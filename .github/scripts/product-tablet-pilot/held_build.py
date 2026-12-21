"""Bind a pair of downloaded build streams and expose only checked read handles.

This local component supplies checked handles to the build unpacker; callers
must not substitute separately downloaded paths or shell-extracted files.
"""
from contextlib import contextmanager
from build_bind import _scope
from helper import _require
from outer_spool import spool_pair

@contextmanager
def verified_build_pair(parent_fd,admission,expected,sources,*,cap=400*1024**2):
    _require(expected.get('scope')==_scope(admission) and 'build' not in admission,
             'build authority does not belong to this fresh attempt')
    r=expected['receipt']
    claims={g:(r['size'],r['digest']) for g in ('A','B')}
    with spool_pair(parent_fd,claims,sources,cap=cap) as pair:
        yield dict(admission,build=r['digest']),pair
