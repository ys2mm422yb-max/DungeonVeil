"""Preserve original successful tablet evidence before canonical processing."""
import hashlib
import json
import os
from pathlib import Path
import stat
from tempfile import TemporaryDirectory

from assemble import _parse
from helper import _authority, _path, _require, MAX_FILES, MAX_RAW_BYTES
from pilot_plan import _COUNTS, _GROUPS
from report_join import _index, _report_authority
from zip_producer import produce

_META=1024**2
_REPORT='full-game-results.json'


def _regular(path):
    fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
    try:
        _require(stat.S_ISREG(os.fstat(fd).st_mode),'unexpected non-regular cohort result')
        return os.fdopen(fd,'rb')
    except BaseException:
        os.close(fd)
        raise


def _evidence(path):
    name=path.rsplit('/',1)[-1]
    return (name.endswith('.png') or (name=='video.webm' and '/' in path)
            or (name.startswith('player-death-') and name.endswith('.trace.json') and '/' in path))


def _list(root):
    count=0
    for directory, dirs, names in os.walk(root,followlinks=False):
        for d in dirs:
            child=Path(directory)/d
            _require(not child.is_symlink(),'symlink in runner evidence directory')
            _path(child.relative_to(root).as_posix())
        for n in names:
            count+=1
            _require(count<=MAX_FILES+2,'cohort file count exceeded')
            child=Path(directory)/n
            data=child.stat(follow_symlinks=False)
            _require(stat.S_ISREG(data.st_mode),'unexpected cohort result type')
            name=child.relative_to(root).as_posix()
            if name in (_REPORT,'.last-run.json'): continue
            _require(_evidence(_path(name)),'unclassified cohort evidence')
            yield name,child,data.st_size


def package(root,destination,auth,group,*,report_root=None):
    """Call in an isolated runner after all browser writers have exited."""
    _authority(auth)
    root,destination=Path(root),Path(destination)
    _require(group in _GROUPS and root.is_dir() and not root.is_symlink()
             and not os.path.lexists(destination), 'need a fresh cohort package directory')
    report_root=report_root or (str(root.absolute())+'/')
    with _regular(root/_REPORT) as f:
        blob=f.read(_META+1)
    _require(0<len(blob)<=_META,'oversized or empty cohort report')
    report=_parse(blob)
    _report_authority(auth,report)
    observed,_=_index(report)
    _require(len(observed)==_COUNTS[group] and
             {'tests/'+r[0][1] for r in observed}==_GROUPS[group],
             'wrong cohort case count or spec set')
    attachments=[]
    for _,test in observed:
        r=test.get('results')
        _require(type(r) is list and len(r)==1 and type(r[0].get('retry')) is int
                 and r[0]['retry']==0 and r[0].get('status')=='passed',
                 'cohort failed or retried')
        attachments.extend(a['path'] for a in r[0].get('attachments',[]) if 'path' in a)
    _require(len(attachments)=={'A':2,'B':5,'C':0}[group] and
             len(set(attachments))==len(attachments),'missing/duplicate original cohort videos')
    files=list(_list(root))
    paths={name for name,_,_ in files}
    for path in attachments:
        _require(type(path) is str and (path.startswith(report_root) or path.startswith('test-results/')),
                 'original report video is outside the authorized results root')
        prefix=report_root if path.startswith(report_root) else 'test-results/'
        relative=_path(path[len(prefix):])
        _require(relative in paths and relative.endswith('/video.webm'),'missing original report video')
    _require(sum(length for _,_,length in files)<=MAX_RAW_BYTES,'cohort original evidence exceeds limit')
    sources=[]
    for name,file,length in files:
        with _regular(file) as src:
            digest=hashlib.file_digest(src,'sha256').hexdigest()
        sources.append((name,length,digest,lambda p=file:_regular(p)))
    receipt=dict(auth,group=group,inventory={p:[n,h] for p,n,h,_ in sources},
                 attachments=attachments)
    receipt_blob=json.dumps(receipt,separators=(',',':')).encode()
    _require(len(receipt_blob)<=_META,'oversized cohort receipt')
    with TemporaryDirectory(prefix='producer-',dir=destination.parent) as work:
        stage=Path(work)/'transfer'
        stage.mkdir()
        (stage/'receipt.json').write_bytes(receipt_blob)
        (stage/'product-report.json').write_bytes(blob)
        with (stage/'inner.zip').open('x+b') as out:
            produce(out,sources,expected_paths=paths,max_decoded=MAX_RAW_BYTES)
        _require(not os.path.lexists(destination),'cohort package destination changed')
        stage.rename(destination)


def main():
    import argparse
    parser=argparse.ArgumentParser()
    parser.add_argument('--plan',type=Path,required=True)
    parser.add_argument('--build-receipt',type=Path,required=True)
    parser.add_argument('--build-id',type=int,required=True)
    parser.add_argument('--build-digest',required=True)
    parser.add_argument('--cohort',choices=tuple(_GROUPS),required=True)
    parser.add_argument('--results',type=Path,required=True)
    parser.add_argument('--destination',type=Path,required=True)
    a=parser.parse_args()
    auth=_parse(a.plan.read_bytes())['authority']
    receipt=_parse(a.build_receipt.read_bytes())
    digest=a.build_digest.removeprefix('sha256:')
    _require(receipt==dict(group=a.cohort,artifact_id=a.build_id,artifact_sha256=digest,
                           run=auth['run'],attempt=auth['attempt'],checkout=auth['checkout'],
                           admission=auth['admission']), 'cohort build staging receipt differs')
    package(a.results,a.destination,dict(auth,build=digest),a.cohort)


if __name__=='__main__':
    main()
