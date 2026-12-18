"""Stage the actual admitted Pages output for local cohort-pilot verification."""
from contextlib import contextmanager
import os
from pathlib import Path
import stat
from tempfile import TemporaryDirectory
import zipfile
import zlib

from held_build import verified_build_pair
from helper import Error, _require

_MAX_FILES = 8192
_MAX_EXPANDED = 512 * 1024**2
_CHUNK = 1024**2


def _stage(archive, target):
    try:
        with zipfile.ZipFile(archive) as source:
            entries = source.infolist()
            paths = set()
            _require(0 < len(entries) <= _MAX_FILES and
                     sum(x.file_size for x in entries) <= _MAX_EXPANDED,
                     'unexpected product build size')
            for entry in entries:
                name = entry.orig_filename
                parts = name.split('/')
                _require(name == entry.filename and len(name) <= 1024
                         and all(p not in ('', '.', '..') for p in parts)
                         and chr(92) not in name and ':' not in name
                         and not any(ord(c) < 32 for c in name)
                         and name not in paths and not entry.is_dir()
                         and not (entry.external_attr & 0x10 or entry.flag_bits & 1)
                         and stat.S_IFMT(entry.external_attr >> 16) in (0, stat.S_IFREG)
                         and entry.compress_type in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED),
                         'unexpected product build entry')
                paths.add(name)
            _require('index.html' in paths and any(p.startswith('assets/') and p.endswith('.js')
                                                  for p in paths),
                     'missing Pages entrypoint')
            _require(not any('/'.join(p.split('/')[:i]) in paths for p in paths
                             for i in range(1, len(p.split('/')))),
                     'product filename collides with directory')
            for entry in entries:
                path = target / entry.filename
                path.parent.mkdir(parents=True, exist_ok=True)
                with source.open(entry) as src, path.open('xb') as dst:
                    remain = entry.file_size
                    while remain:
                        data = src.read(min(_CHUNK, remain))
                        _require(0 < len(data) <= remain and dst.write(data) == len(data),
                                 'unexpected product file length')
                        remain -= len(data)
                    _require(src.read(1) == b'', 'product file larger than declared')
            with (target / 'index.html').open('rb') as index:
                _require(b'/DungeonVeil/' in index.read(_CHUNK), 'wrong Pages base path')
    except (zipfile.BadZipFile, zlib.error, EOFError) as err:
        raise Error('invalid verified product build archive') from err


@contextmanager
def staged_build_pair(parent, admission, expected, sources):
    """Expose destinations only after both exact held streams were extracted."""
    fd = os.open(parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        with verified_build_pair(fd, admission, expected, sources) as (authority, pair):
            with TemporaryDirectory(prefix='build-', dir=parent) as work:
                destinations = {group: Path(work) / group for group in ('A', 'B')}
                for group, dest in destinations.items():
                    dest.mkdir()
                    _stage(pair[group], dest)
                yield authority, destinations
    finally:
        os.close(fd)


def stage_build_worker(parent, destination, admission, expected, group, reader,
                       *, cap=256*1024**2):
    """Stage a genuine single job download; the run must use this destination."""
    from build_bind import _scope
    from outer_spool import spool_groups

    _require(expected.get('scope')==_scope(admission) and 'build' not in admission,
             'build authority does not belong to this fresh attempt')
    _require(group in ('A','B','C'), 'unknown tablet cohort')
    destination=Path(destination)
    _require(destination.is_absolute() and destination.parent.is_dir()
             and not destination.parent.is_symlink() and not os.path.lexists(destination),
             'fresh private build destination required')
    receipt=expected['receipt']
    fd=os.open(parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        with spool_groups(fd,{group:(receipt['size'],receipt['digest'])},
                          {group:reader},cap=cap,groups=(group,)) as staged:
            with TemporaryDirectory(prefix='build-',dir=parent) as work:
                source=Path(work)/'build'
                source.mkdir()
                _stage(staged[group],source)
                _require(not os.path.lexists(destination),'build destination changed while staging')
                source.rename(destination)
    finally:
        os.close(fd)
    return dict(group=group,artifact_id=receipt['id'],artifact_sha256=receipt['digest'],
                run=admission['run'],attempt=admission['attempt'],
                checkout=admission['checkout'],admission=admission['admission'])
