"""One private repeatable transport/validate/consume transaction for the tablet pilot."""
from contextlib import contextmanager
import json
import os
from pathlib import Path
import tempfile

from artifact_bind import attest_pair
from helper import Error, _require
from outer_spool import spool_pair
from outer_unpack import unwrap_pair
from quarantine import _assert_private
from report_join import validate_and_merge,rebase_report_videos
from zip_ingest import ingest

def _parse(blob):
    def pairs(xs):
        items={}
        for k,v in xs:
            _require(k not in items,'duplicate JSON field')
            items[k]=v
        return items
    def reject(_):
        raise Error('non-finite JSON value')
    try:
        return json.loads(blob.decode('utf-8'),object_pairs_hook=pairs,parse_constant=reject)
    except (ValueError,TypeError) as e:
        if isinstance(e,Error): raise
        raise Error('invalid UTF-8 envelope metadata') from e

@contextmanager
def assemble(parent_fd,parent_path,auth,repo_id,run,upload,metadata,sources,catalog,
             files_a,producer_root,required,allowed,*,attachment_roles,transfer_cap,unwrap_cap,evidence_cap):
    parent=Path(parent_path)
    held=os.fstat(parent_fd)
    _assert_private(held)
    by_name=parent.stat(follow_symlinks=False)
    _require(parent.is_absolute() and (held.st_dev,held.st_ino)==(by_name.st_dev,by_name.st_ino),
             'private work path is not the held directory')
    verified=attest_pair(auth,repo_id,run,upload,metadata)
    with spool_pair(parent_fd,verified,sources,cap=transfer_cap) as outer:
        with unwrap_pair(parent_fd,outer,cap=unwrap_cap) as pair:
            reports={g:_parse(pair[g]['report']) for g in ('A','B')}
            receipts={g:_parse(pair[g]['receipt']) for g in ('A','B')}
            combined,videos=validate_and_merge(auth,catalog,reports,files_a,attachment_roles=attachment_roles,producer_root=producer_root)
            if callable(allowed):
                inventories=[receipts[g].get('inventory') for g in 'AB']
                _require(all(type(inventory) is dict for inventory in inventories),'invalid raw evidence inventories')
                allowed=allowed(*inventories)
            refs={g:dict(run=auth['run'],attempt=auth['attempt'],route='draft-tablet-product',
                         group=g,admission=auth['admission']) for g in ('A','B')}
            expected={g:dict(refs[g],artifact_id=upload[g]['id']) for g in refs}
            fetched={g:dict(refs[g],artifact_id=metadata[g]['id']) for g in refs}
            with tempfile.TemporaryDirectory(prefix='join-',dir=parent) as work:
                name=Path(work).name
                fd=os.open(name,os.O_DIRECTORY|os.O_NOFOLLOW,dir_fd=parent_fd)
                try:
                    media=Path(work)/'evidence'
                    checked=ingest(fd,'evidence',auth,[(receipts[g],pair[g]['inner']) for g in ('A','B')],
                                   producer_root,required,expected,fetched,videos,allowed=allowed,
                                   max_decoded=evidence_cap,max_compressed=unwrap_cap)
                    report=rebase_report_videos(combined,videos,checked,producer_root,str(media)+'/')
                    yield media,report
                finally:
                    os.close(fd)
