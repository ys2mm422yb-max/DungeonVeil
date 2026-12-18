"""Tablet pilot local report contract: independent catalog, exact cases and original attachments."""
import base64
from datetime import datetime,timezone
from decimal import Decimal
import math
import re
from copy import deepcopy
from helper import _path, _require

_PROJECT='android-tablet-chromium'
_FILE=re.compile(r'[a-z0-9-]+\.spec\.mjs')

def _rows(suites):
    _require(type(suites) is list,'invalid suite tree')
    for s in suites:
        _require(type(s) is dict,'invalid suite branch')
        for spec in s.get('specs',[]):
            t=spec.get('tests',[])
            _require(type(t) is list and len(t)==1 and t[0].get('projectName')==_PROJECT,
                     'wrong case project/count')
            _require(type(spec.get('id')) is str and spec['id'] and
                     type(spec.get('file')) is str and _FILE.fullmatch(spec['file']) and
                     type(spec.get('title')) is str and spec['title'] and
                     all(type(spec.get(k)) is int and spec[k]>0 for k in ('line','column')),
                     'wrong authoritative case identity')
            yield tuple(spec[k] for k in ('id','file','title','line','column')),t[0]
        yield from _rows(s.get('suites',[]))

def _index(report):
    _require(type(report) is dict and report.get('errors')==[],'global report errors')
    rows=[];tops={}
    for s in report.get('suites',[]):
        f=s.get('file')
        _require(type(f) is str and _FILE.fullmatch(f) and f not in tops,'duplicate/unapproved file root')
        selected=list(_rows([s]))
        _require(selected and all(row[0][1]==f for row in selected),'mixed or empty file root')
        rows.extend(selected);tops[f]=s
    _require(len({r[0][0] for r in rows})==len(rows),'duplicate case ID')
    return rows,tops

def _report_authority(a,j):
    c=j['config']; m=c['metadata']; ci=m['ci']; git=m['gitCommit']
    org='https://github.com/'+a['repo']
    _require(c['version']=='1.55.0' and type(c['workers']) is int and c['workers']==1 and c['shard'] is None and
             ci['commitHash']==git['hash']==a['checkout'] and ci['prBaseHash']==a['base'] and
             git['subject']=='Merge '+a['source']+' into '+a['base'] and
             ci['prHref']==org+'/pull/'+str(a['number']) and
             ci['buildHref']==org+'/actions/runs/'+str(a['run']),'wrong report checkout or configuration')
    pp=[p for p in c['projects'] if p.get('name')==_PROJECT]
    _require(len(pp)==1 and type(pp[0].get('retries')) is int and pp[0]['retries']==0 and
             type(pp[0].get('repeatEach')) is int and pp[0]['repeatEach']==1,'changed report retry/repeat policy')

def validate_and_merge(auth,catalog,pair,files_a,*,attachment_roles,producer_root):
    """Report trees stay intact. Returned video bindings must be checked/rebased before use."""
    from pilot_plan import _COUNTS, _GROUPS
    groups={g:{x.removeprefix('tests/') for x in group} for g,group in _GROUPS.items()}
    rows,tops=_index(catalog)
    _require(len(tops)==20 and len(rows)==45 and type(files_a) is set and
             files_a==groups['A'] and set(tops)==set.union(*groups.values()),'wrong authoritative 20-file/45-case catalog')
    _require(type(pair) is dict and set(pair)==set(groups),'three reports required')
    _require(type(attachment_roles) is dict and set(attachment_roles)<={r[0][0] for r in rows},
             'unrecognized attachment role in independent catalog')
    _require(type(producer_root) is str and producer_root.startswith('/') and producer_root.endswith('/'),
             'missing authoritative attachment root')
    _path(producer_root[1:-1])
    acc={}; videos={}; starts=[]; ends=[]; body_count=0
    for g,number in _COUNTS.items():
        j=pair[g];_report_authority(auth,j)
        observed,root=_index(j)
        expected=[identity for identity,_ in rows if identity[1] in groups[g]]
        _require(len(expected)==number and [identity for identity,_ in observed]==expected,
                 'ordered case catalog mismatch')
        _require(j['config']==pair['A']['config'],'cohort report configurations differ')
        acc.update(root);videos[g]=[]
        for identity,t in observed:
            r=t.get('results')
            _require(type(r) is list and len(r)==1 and type(r[0].get('retry')) is int and
                     r[0]['retry']==0 and t.get('expectedStatus')=='passed' and
                     t.get('status')=='expected' and r[0].get('status')=='passed',
                     'unexpected Product result or retry')
            roles=[]
            for x in r[0].get('attachments',[]):
                if set(x)=={'name','contentType','path'}:
                    _require(x['name']=='video' and x['contentType']=='video/webm' and
                             type(x['path']) is str and x['path'].endswith('/video.webm'),
                             'unexpected file attachment')
                    rel=x['path']
                    for prefix in (producer_root,'test-results/'):
                        if rel.startswith(prefix):
                            rel=rel[len(prefix):];break
                    roles.append((x['name'],x['contentType'],_path(rel)))
                    videos[g].append((x['name'],x['contentType'],x['path']))
                else:
                    _require(set(x)=={'name','contentType','body'} and x['name']=='room0-menu-turn.json' and
                             x['contentType']=='application/json' and type(x['body']) is str and
                             0<len(x['body'])<=1024*1024,'unexpected embedded evidence')
                    base64.b64decode(x['body'],validate=True)
                    body_count+=1
                    roles.append((x['name'],x['contentType'],None))
            _require(roles==attachment_roles.get(identity[0],[]),'ordered attachment role differs from independent case contract')
        _require(len(videos[g])=={'A':2,'B':5,'C':0}[g] and
                 len({v[2] for v in videos[g]})==len(videos[g]),'missing or duplicated video attachment')
        s=j['stats']
        _require([s[k] for k in ('expected','skipped','unexpected','flaky')]==[number,0,0,0] and
                 type(s['duration']) in (int,float) and math.isfinite(s['duration']) and s['duration']>0,
                 'unexpected Product stats')
        start=round(datetime.fromisoformat(s['startTime'].replace('Z','+00:00')).timestamp()*1000)
        starts.append(start);ends.append(Decimal(start)+Decimal(str(s['duration'])))
    _require(body_count==1 and len(acc)==len(tops),'incomplete embedded evidence or file roots')
    combined=deepcopy(pair['A'])
    combined['suites']=[deepcopy(acc[f]) for f in tops]
    combined['stats'].update(expected=45,startTime=datetime.fromtimestamp(min(starts)/1000,timezone.utc)
                             .isoformat(timespec='milliseconds').replace('+00:00','Z'),
                             duration=float(max(ends)-min(starts)))
    return combined,videos

def rebase_report_videos(report,bound,admitted,producer_root,target_root):
    """Apply only the ordered exact mappings admitted by the ingester."""
    for root in (producer_root,target_root):
        _require(type(root) is str and root.startswith('/') and root.endswith('/'),
                 'bad attachment root')
        _path(root[1:-1])
    _require(all(type(groupmap) is dict and set(groupmap)=={'A','B','C'}
                 for groupmap in (bound,admitted)), 'missing group attachment map')
    mapping={}; destinations=set()
    for g,number in [('A',2),('B',5),('C',0)]:
        _require(len(bound[g])==len(admitted[g])==number,'bad attachment group count')
        for original,mapped in zip(bound[g],admitted[g]):
            name,mime,path=original
            rel=path
            for prefix in (producer_root,'test-results/'):
                if rel.startswith(prefix):
                    rel=rel[len(prefix):];break
            rel=_path(rel)
            _require((name,mime,rel)==mapped and path not in mapping and rel not in destinations,
                     'attachment path mismatch')
            mapping[path]=(name,mime,target_root+rel);destinations.add(rel)
    combined=deepcopy(report)
    for _,test in _rows(combined['suites']):
        for x in test['results'][0].get('attachments',[]):
            if 'path' in x:
                target=mapping.pop(x['path'],None)
                _require(target and tuple(x[k] for k in ('name','contentType'))==target[:2],
                         'unbound report attachment')
                x['path']=target[2]
    _require(not mapping,'unused admitted report attachment')
    return combined
