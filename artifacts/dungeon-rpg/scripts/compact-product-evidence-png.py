#!/usr/bin/env python3
"""Losslessly compact a bounded set of curated PNGs without altering other chunks."""
import argparse
import ctypes
import os
from pathlib import Path
import struct
import tempfile
import zlib
import json
import subprocess
import time
import sys

PNG = b'\x89PNG\r\n\x1a\n'
MAX_FILE = 16 * 1024**2
MAX_RAW = 32 * 1024**2

def chunk(tag, payload):
    body = tag + payload
    return struct.pack('>I', len(payload)) + body + struct.pack('>I', zlib.crc32(body))

def parse(data):
    if not data.startswith(PNG) or len(data) > MAX_FILE:
        raise ValueError('Unexpected PNG signature or size')
    start = len(PNG)
    result = []
    while start < len(data):
        if start + 12 > len(data):
            raise ValueError('Truncated PNG chunk')
        n = struct.unpack_from('>I', data, start)[0]
        end = start + n + 12
        if end > len(data) or zlib.crc32(data[start+4:end-4]) != struct.unpack_from('>I', data, end-4)[0]:
            raise ValueError('Malformed PNG chunk')
        tag = data[start+4:start+8]
        result.append((tag, data[start+8:end-4], data[start:end]))
        start = end
    tags = [x[0] for x in result]
    if not tags or tags[0] != b'IHDR' or tags[-1] != b'IEND' or tags.count(b'IEND') != 1 or b'IDAT' not in tags:
        raise ValueError('Invalid PNG layout')
    ids = [i for i, t in enumerate(tags) if t == b'IDAT']
    if ids != list(range(ids[0], ids[-1]+1)):
        raise ValueError('Discontinuous PNG IDAT')
    return result

def inflate(chunks):
    inflater = zlib.decompressobj()
    raw = inflater.decompress(b''.join(p for t,p,_ in chunks if t == b'IDAT'), MAX_RAW + 1)
    if len(raw) > MAX_RAW or not inflater.eof or inflater.unused_data or inflater.unconsumed_tail:
        raise ValueError('Unexpected decoded PNG size or stream')
    return raw

def compact(data, compress):
    chunks = parse(data)
    raw = inflate(chunks)
    maximum = sum(len(p) for t,p,_ in chunks if t == b'IDAT')
    value = compress(raw, maximum)
    if not value:
        return data
    output = [PNG]
    written = False
    for t,_,c in chunks:
        if t != b'IDAT':
            output.append(c)
        elif not written:
            output.append(chunk(b'IDAT', value))
            written = True
    result = b''.join(output)
    if len(result) >= len(data):
        return data
    if inflate(parse(result)) != raw:
        raise ValueError('Replacement changes decoded PNG scanlines')
    return result

def projected_budget(root, script, timeout_seconds=3.0):
    result = subprocess.run(['node', str(script), '--project-budget', str(root)],
                            capture_output=True, text=True, timeout=timeout_seconds, check=True)
    value = json.loads(result.stdout)
    keys = {'version', 'mediaFiles', 'deduplicatedFiles', 'mediaBytes', 'manifestBytes', 'totalBytes'}
    if set(value) != keys or any(type(value[k]) is not int for k in keys):
        raise ValueError('Uncertain budget projection schema')
    if (value['version'] != 1 or value['mediaFiles'] <= 0 or value['deduplicatedFiles'] < 0
            or value['mediaBytes'] <= 0 or value['manifestBytes'] <= 0
            or value['totalBytes'] != value['mediaBytes'] + value['manifestBytes']):
        raise ValueError('Uncertain budget projection values')
    return value['totalBytes']

def initial_pass(root, files, run_group, budget_check, budget_limit,
                 budget_seconds=3.0, group_size=16):
    """Run unchanged lossless workers; project only at quiescent boundaries."""
    if group_size <= 0 or budget_limit <= 0 or budget_seconds <= 0:
        raise ValueError('Invalid initial-pass bounds')
    remaining = budget_seconds
    active = True

    def fits():
        nonlocal remaining, active
        started = time.monotonic()
        try:
            if remaining <= 0:
                raise TimeoutError('Aggregate initial projection budget exhausted')
            total = budget_check(root, remaining)
            if time.monotonic() - started > remaining:
                raise TimeoutError('Aggregate initial projection budget exhausted')
            if type(total) is not int or total <= 0:
                raise ValueError('Uncertain estimate')
            if total <= budget_limit:
                print(f'Exact initial curated evidence budget fits: {total} <= {budget_limit}; leaving remaining PNGs unchanged', flush=True)
                return True
        except Exception as exc:
            print(f'Initial budget projection unavailable; retaining legacy full PNG pass ({type(exc).__name__})', flush=True)
            active = False
        finally:
            remaining -= time.monotonic() - started
        return False

    offset = 0
    while offset < len(files):
        if active and fits():
            return
        # The complete old worker command finishes synchronously before any
        # later projection. On uncertainty, run it once for all remaining PNGs.
        end = min(offset + group_size, len(files)) if active and remaining > 0 else len(files)
        run_group(files[offset:end])
        offset = end


def initial_worker_pass(root, workers, budget_script, budget_limit):
    raw = sys.stdin.buffer.read()
    if raw and not raw.endswith(b'\0'):
        raise ValueError('Incomplete initial PNG list')
    files = raw[:-1].split(b'\0') if raw else []
    if any(not f for f in files):
        raise ValueError('Invalid initial PNG list')

    def group(items):
        subprocess.run(['xargs', '-0', '-r', '-n', '1', '-P', str(workers),
                        'bash', '-u', '-o', 'pipefail', '-c', 'compact_png "$1"', '_'],
                       input=b'\0'.join(items) + b'\0', check=True)

    initial_pass(root, files, group,
                 lambda folder, remaining: projected_budget(folder, budget_script, remaining),
                 budget_limit)


# Two killable child processes; only private candidate files are writable by
# workers. The parent owns all cache, stage and live-root operations.
FINAL_RESERVE_SECONDS = 30.0
ROLLBACK_RESERVE_SECONDS = 8.0

def lossless_worker(data, destination):
    compress, release = libdeflate_scope()
    try:
        result = compact(data, compress)
        with open(destination, 'xb') as f:
            f.write(result)
    finally:
        release()

def parallel_batch(items, deadline, reserve, target=lossless_worker):
    import multiprocessing
    context = multiprocessing.get_context('fork')
    if not 0 < len(items) <= 2:
        raise ValueError('Invalid worker batch size')
    if deadline.remaining() <= reserve:
        return None
    with tempfile.TemporaryDirectory(prefix='.lossless-workers-') as tmp:
        jobs = []
        try:
            for index,(identity,data) in enumerate(items):
                destination = Path(tmp)/str(index)
                worker = context.Process(target=target,args=(data,destination),daemon=True)
                worker.start()
                jobs.append((identity,data,destination,worker))
            for _,_,_,worker in jobs:
                remaining = deadline.remaining()-reserve
                if remaining <= 0:return None
                worker.join(remaining)
                if worker.is_alive():return None
                if worker.exitcode != 0:raise ValueError('Lossless worker failed')
            results={}
            for identity,data,destination,_ in jobs:
                if destination.is_symlink() or not destination.is_file() or not 0 < destination.stat().st_size <= len(data):
                    raise ValueError('Malformed lossless worker result')
                candidate=destination.read_bytes()
                if candidate!=data and (len(candidate)>=len(data) or inflate(parse(candidate))!=inflate(parse(data)) or [x[2] for x in parse(candidate) if x[0]!=b'IDAT']!=[x[2] for x in parse(data) if x[0]!=b'IDAT']):
                    raise ValueError('Worker result not exact lossless candidate')
                results[identity]=candidate
            if deadline.remaining() <= reserve:return None
            return results
        finally:
            # Kill and join before removing private outputs or resuming proof.
            # No running worker may outlive this batch (including failures).
            for _,_,_,worker in jobs:
                if worker.is_alive():worker.kill()
            for _,_,_,worker in jobs:
                worker.join()
                worker.close()

def guarded_candidates(files, root, cache, deadline, reserve, worker_target):
    # Ordered batches are quiescent before serial application. Only exact
    # cache misses are compressed, once per original identity within a batch.
    iterator=iter(files)
    while deadline.remaining()>reserve:
        batch=[]
        for _ in range(2):
            try:size,path=next(iterator)
            except StopIteration:break
            data=path.read_bytes()
            relative=path.relative_to(root).as_posix()
            identity=(len(data),sha(data))
            if size!=len(data) or cache.originals.get(relative)!=identity:
                raise ValueError('Stale worker source identity')
            batch.append((size,path,data,identity))
        if not batch:return
        misses={}
        for _,path,data,identity in batch:
            if cache.take(path.relative_to(root).as_posix(),data,root) is None:
                misses.setdefault(identity,data)
        results=parallel_batch(list(misses.items()),deadline,reserve,target=worker_target) if misses else {}
        if results is None:return
        for size,path,data,identity in batch:
            if deadline.remaining()<=reserve:return
            if path.read_bytes()!=data:raise ValueError('Worker source changed before ordered application')
            yield size,path,data,results.get(identity)

def run(root, savings_target, minimum_size=64*1024, budget_check=None, budget_limit=None, budget_seconds=3.0, cache=None, compress_override=None, backup=None, deadline=None, guarded_budget_only=False, worker_target=None, final_reserve=FINAL_RESERVE_SECONDS):
    if guarded_budget_only and (cache is None or backup is None or deadline is None or budget_check is None):
        raise ValueError('Exact budget-only pass requires isolated guarded stage and projection')
    if cache is not None and backup is None:
        raise ValueError('Fallback cache requires verified original backup')
    if (budget_check is None) != (budget_limit is None):
        raise ValueError('Both budget projection inputs must be present')
    budget_active = budget_check is not None
    budget_remaining = budget_seconds
    def budget_met():
        nonlocal budget_active, budget_remaining
        if not budget_active:
            return False
        started = time.monotonic()
        try:
            if budget_remaining <= 0 or worker_target is not None and deadline.remaining()<=final_reserve:
                raise TimeoutError('Aggregate optional projection budget exhausted')
            total = budget_check(root, budget_remaining)
            if time.monotonic() - started > budget_remaining:
                raise TimeoutError('Aggregate optional projection budget exhausted')
            if type(total) is not int or total <= 0:
                raise ValueError('Uncertain estimate')
            if total <= budget_limit:
                print(f'Exact projected curated evidence budget fits: {total} <= {budget_limit}; leaving remaining PNGs unchanged', flush=True)
                return True
        except Exception as exc:
            print(f'Optional budget projection unavailable; retaining {"bounded eligible stage" if guarded_budget_only else "legacy full savings target"} ({type(exc).__name__})', flush=True)
            budget_active = False
        finally:
            budget_remaining -= time.monotonic() - started
        return False
    if worker_target is not None and (not guarded_budget_only or not 0 < final_reserve):
        raise ValueError('Parallel workers require guarded stage and reserve')
    if worker_target is not None and deadline.remaining()<=final_reserve:return
    if budget_met():
        return
    if worker_target is None:
        compress,release=libdeflate_scope()
        if compress_override is not None:compress=compress_override
    else:
        def compress(raw,maximum):
            raise ValueError('Missing prepared exact worker result')
        def release():pass
    saved = 0
    count = 0
    staged_savings = {}
    try:
        files = [(f.stat().st_size,f) for f in root.rglob('*.png') if f.is_file() and not f.is_symlink() and f.resolve().is_relative_to(root)]
        eligible=sorted(files,key=lambda pair: (-pair[0],str(pair[1])))
        if worker_target is not None:
            eligible=[(size,path) for size,path in eligible if minimum_size<=size<=MAX_FILE]
            candidates=guarded_candidates(eligible,root,cache,deadline,final_reserve,worker_target)
        else:
            candidates=((size,path,None,None) for size,path in eligible)
        for size,path,prepared,precomputed in candidates:
            if deadline is not None: deadline.remaining()
            if (not guarded_budget_only and saved >= savings_target) or size < minimum_size:
                break
            if size > MAX_FILE:
                continue
            data = path.read_bytes() if prepared is None else prepared
            result = compact_for_fallback(path.relative_to(root).as_posix(),data,compress,cache,root,precomputed=precomputed) if cache is not None else compact(data, compress)
            if deadline is not None: deadline.remaining()
            # A newly discovered collision invalidates any earlier positives
            # in that identity class. Restore immediately, BEFORE either
            # savings-target cutoff or budget projection can observe them.
            if cache is not None:
                for prior,(old_hash,old_size,delta) in list(staged_savings.items()):
                    if old_hash not in cache.blocked:
                        continue
                    entry = {'path': prior, 'bytes': old_size, 'sha256': old_hash}
                    original,mode = read_verified(backup,entry)
                    replace_bytes(secure_path(root,prior),original,mode)
                    read_verified(root,entry)
                    saved -= delta
                    count -= 1
                    del staged_savings[prior]
            if result == data:
                continue
            fd,temp = tempfile.mkstemp(prefix='.lossless-', suffix='.tmp', dir=path.parent)
            try:
                with os.fdopen(fd, 'wb') as stream:
                    stream.write(result)
                os.replace(temp,path)
            finally:
                Path(temp).unlink(missing_ok=True)
            delta = len(data) - len(result)
            if cache is not None:
                staged_savings[path.relative_to(root).as_posix()] = (sha(data),len(data),delta)
            saved += delta
            count += 1
            print(f'{path.name}: {len(data)} -> {len(result)}; sum {saved}', flush=True)
            # Recount after bounded groups, and at the dynamic raw-savings
            # checkpoint on guarded stage only. Raw saved bytes can count an
            # exact duplicate more than once, and omit manifest effects: they
            # must never terminate that stage. Only exact projection, eligible
            # exhaustion or the existing deadline may do so. Standalone legacy
            # callers retain their original fixed savings cutoff.
            crossed_checkpoint = guarded_budget_only and saved >= savings_target > saved - delta
            if (count % 8 == 0 or crossed_checkpoint) and budget_met():
                break
    finally:
        release()
    print(f'Lossless IDAT pass: {count} PNGs, {saved} bytes saved; required evidence unchanged', flush=True)

def self_test():
    header = struct.pack('>IIBBBBB', 16, 16, 8, 6, 0, 0, 0)
    pixels = (b'\0' + bytes([17, 127, 191, 255])*16)*16
    source_z = zlib.compress(pixels, 0)
    source = (PNG + chunk(b'IHDR', header) + chunk(b'tEXt', b'Test\0evidence')
              + chunk(b'IDAT', source_z[:20]) + chunk(b'IDAT', source_z[20:])
              + chunk(b'IEND', b''))
    with tempfile.TemporaryDirectory() as directory:
        path = Path(directory) / 'fixture.png'
        path.write_bytes(source)
        run(path.parent, 1, minimum_size=1)
        result = path.read_bytes()
        assert len(result) < len(source)
        assert inflate(parse(result)) == pixels
        assert [x for x in parse(source) if x[0] != b'IDAT'] == [x for x in parse(result) if x[0] != b'IDAT']
        corrupt = source[:-1] + bytes([source[-1] ^ 1])
        try:
            parse(corrupt)
        except ValueError:
            pass
        else:
            raise AssertionError('Malformed checksum accepted')
    print('Lossless IDAT self-test passed.')


# Local-only proposal helper; not invoked by any production workflow.
# Inventory must originate from the exact canonical manifest collector above.
import hashlib
from pathlib import PurePosixPath

def curated_png_groups(inventory, candidates):
    if (type(inventory) is not dict or set(inventory) != {'version','files'}
            or type(inventory['version']) is not int or inventory['version'] != 1
            or not isinstance(inventory['files'], list) or not inventory['files']):
        raise ValueError('Uncertain manifest inventory')
    def rel(value):
        if (not isinstance(value,str) or not value or '\\' in value or '\0' in value
                or any(x in ('','.','..') for x in value.split('/'))
                or PurePosixPath(value).is_absolute()):
            raise ValueError('Unsafe relative evidence path')
        return value
    allowed = set()
    for path in candidates:
        path = rel(path)
        if path in allowed or not path.endswith('.png'):
            raise ValueError('Uncertain candidate inventory')
        allowed.add(path)
    seen=set(); groups={}
    for entry in inventory['files']:
        if type(entry) is not dict or not {'path','sha256','bytes'} <= set(entry):
            raise ValueError('Malformed canonical inventory entry')
        path=rel(entry['path']); sha=entry['sha256']; size=entry['bytes']
        if (path in seen or type(size) is not int or size<=0 or type(sha) is not str
                or len(sha)!=64 or any(c not in '0123456789abcdef' for c in sha)):
            raise ValueError('Invalid canonical entry')
        seen.add(path)
        if path.endswith('.png'):
            if path not in allowed or 'png' not in entry:
                raise ValueError('Canonical PNG missing in candidate snapshot')
            groups.setdefault((sha,size),[]).append(path)
    return tuple((sha,size,tuple(sorted(paths))) for (sha,size),paths in sorted(
        groups.items(),key=lambda x:(-x[0][1],x[0][0])))

def propose_curated_png_pass(inventory, candidates, read_bytes, compress, project,
                             budget_limit, max_groups=16, max_candidate_bytes=16*1024**2):
    # Pure proposal. No writes. Caller must obtain projection from the identical
    # manifest collector on an isolated candidate snapshot, then revalidate
    # current original hashes before any group replacement. A fallback never
    # modifies the originals or changes the legacy mandatory budget check.
    if type(budget_limit) is not int or budget_limit<=0 or max_groups <=0 or max_candidate_bytes<=0:
        raise ValueError('Invalid proposal bound')
    replacements={}; sizes=0; original_hashes={}
    try:
        groups=curated_png_groups(inventory,candidates)
        for sha,size,paths in groups[:max_groups]:
            if size > MAX_FILE: continue
            first=None
            for path in paths:
                value=read_bytes(path)
                if len(value)!=size or hashlib.sha256(value).hexdigest()!=sha or (first is not None and value!=first):
                    raise ValueError('Current originals changed')
                first=value
            result=compact(first,compress)
            if result==first: continue
            if (inflate(parse(first))!=inflate(parse(result))
                    or [x[2] for x in parse(first) if x[0]!=b'IDAT']!=[x[2] for x in parse(result) if x[0]!=b'IDAT']):
                raise ValueError('Lossless metadata/scanline identity failed')
            if sizes+len(result)*len(paths)>max_candidate_bytes: break
            for path in paths:
                replacements[path]=result; original_hashes[path]=sha
            sizes+=len(result)*len(paths)
        projected=project(replacements)
        if type(projected) is not int or projected <=0 or projected>budget_limit:
            return None
        return {'replacements':replacements,'original_hashes':original_hashes,'projected_bytes':projected}
    except Exception:  # no source bytes mutated; retain legacy path on any uncertainty
        return None

# Exact original-identity candidate cache.
import hashlib,time
def sha(data): return hashlib.sha256(data).hexdigest()
class Deadline:
    def __init__(self,seconds):
        if not isinstance(seconds,(int,float)) or not seconds>0: raise ValueError('Invalid bound')
        self.end=time.monotonic()+seconds
    def remaining(self):
        rem=self.end-time.monotonic()
        if rem<=0:raise TimeoutError('Aggregate plan budget exceeded')
        return rem

class IdentityCollision(ValueError): pass
class ExactCandidateCache:
    def __init__(self,inventory,byte_limit):
        # Same exact canonical pre-dedup inventory. Identity classes include
        # non-PNGs too, so no collision-induced canonical winner changes.
        self.originals={e['path']:(e['bytes'],e['sha256']) for e in inventory['files']}
        if len(self.originals)!=len(inventory['files']):raise ValueError('Duplicate originals')
        self.original_hashes={e['sha256'] for e in inventory['files']}
        self.replacements={}
        self.result_owners={}
        self.blocked=set()
        self.spilled={}
        self.byte_limit=byte_limit
        self.used=0
    def offer(self,paths,old,new,spill_path=None):
        old_hash=sha(old);result_hash=sha(new)
        if not paths or any(self.originals.get(p)!=(len(old),old_hash) for p in paths):
            raise ValueError('Wrong original group')
        expected={p for p,(_,h) in self.originals.items() if h==old_hash}
        if set(paths)!=expected:raise ValueError('Incomplete original SHA group')
        if result_hash==old_hash and new!=old:raise ValueError('Original hash collision')
        if new!=old:
            if len(new)>=len(old) or inflate(parse(new))!=inflate(parse(old)) or [x[2] for x in parse(new) if x[0]!=b'IDAT']!=[x[2] for x in parse(old) if x[0]!=b'IDAT']:
                raise ValueError('Non-lossless candidate')
        owner=self.result_owners.get(result_hash)
        if owner is not None and owner!=old_hash or result_hash in self.original_hashes and result_hash!=old_hash:
            # Drop *both* colliding transformed groups. No staged plan
            # publication may proceed with this mapping.
            self.blocked.add(old_hash)
            if owner is not None:self.blocked.add(owner)
            if result_hash in self.original_hashes:self.blocked.add(result_hash)
            for k,v in list(self.replacements.items()):
                if k[2] in self.blocked:self.used-=len(v);del self.replacements[k]
            for h in self.blocked:self.spilled.pop(h,None)
            raise IdentityCollision('Cross-original identity collision')
        if old_hash in self.blocked:raise IdentityCollision('Previously blocked group')
        if self.used+len(new)*len(paths)>self.byte_limit:
            if spill_path not in paths:raise ValueError('Candidate cache bound')
            self.result_owners[result_hash]=old_hash
            self.spilled[old_hash]=(spill_path,len(new),result_hash)
            return
        self.result_owners[result_hash]=old_hash
        for p in paths:
            k=(p,len(old),old_hash)
            if k in self.replacements:raise ValueError('Duplicate cached identity')
            self.replacements[k]=new;self.used+=len(new)
    def take(self,path,current,stage=None):
        # Exact byte identity is rechecked even when caller just used canonical
        # inventory. Unknown or stale sources must follow normal compressor.
        key=(path,len(current),sha(current))
        if self.originals.get(path)!=key[1:]:return None
        if key[2] in self.blocked:return current # exact verified negative cache
        result=self.replacements.get(key)
        if result is not None:return result
        spill=self.spilled.get(key[2])
        if spill is not None:
            if stage is None:raise ValueError('Spilled cache requires isolated stage')
            rel,size,digest_expected=spill
            candidate=secure_path(stage,rel).read_bytes()
            if len(candidate)!=size or sha(candidate)!=digest_expected:raise ValueError('Spilled cache verification failed')
            return candidate
        return None

def preserve_group_relation(before,after):
    a={e['path']:e['sha256'] for e in before['files']}
    b={e['path']:e['sha256'] for e in after['files']}
    if len(a)!=len(before['files']) or len(b)!=len(after['files']) or a.keys()!=b.keys():
        raise ValueError('Canonical inventory path set changed')
    forward={};reverse={}
    for p,src in a.items():
        dest=b[p]
        if (src in forward and forward[src]!=dest) or (dest in reverse and reverse[dest]!=src):
            raise ValueError('Canonical equivalence group/winner map changed')
        forward[src]=dest;reverse[dest]=src
    return True
def compact_for_fallback(path,data,compress,cache,stage=None,precomputed=None):
    candidate=cache.take(path,data,stage)
    if candidate is not None:return candidate
    old_hash=sha(data)
    if cache.originals.get(path)!=(len(data),old_hash):raise ValueError('Stale or noncanonical fallback path')
    candidate=compact(data,compress) if precomputed is None else precomputed
    paths=[p for p,(_,h) in cache.originals.items() if h==old_hash]
    try:cache.offer(paths,data,candidate,spill_path=path if stage is not None else None)
    except IdentityCollision:return data # keep original bytes, restore any earlier staged collision
    return candidate
# Transactional curated evidence pass; invoked only at quiescent worker boundary.
# Assumes existing quiescent worker boundary. No fallback on unproved rollback.
import stat
class RollbackUnverified(RuntimeError): pass
def digest(b): return hashlib.sha256(b).hexdigest()

def inventory_at(root, script, timeout=3.0):
    p=subprocess.run(['node',str(script),'--compression-inventory',str(root)],
                     check=True,capture_output=True,text=True,timeout=timeout)
    inventory=json.loads(p.stdout)
    curated_png_groups(inventory, [e['path'] for e in inventory['files'] if e['path'].endswith('.png')])
    return inventory

def secure_path(root, relative):
    # Inventory path must always stay inside root; reject even in-root symlinks.
    if not isinstance(relative,str) or not relative or '\\' in relative or '\0' in relative or any(p in ('','.','..') for p in relative.split('/')):
        raise ValueError('Unsafe relative path')
    node=root
    for part in relative.split('/'):
        node=node/part
        if node.is_symlink(): raise ValueError('Symlink forbidden')
    if not node.is_file(): raise ValueError('Not a regular source file')
    return node

def read_verified(root, entry):
    p=secure_path(root,entry['path'])
    fd=os.open(p,os.O_RDONLY|os.O_NOFOLLOW)
    with os.fdopen(fd,'rb') as f:
        first=os.fstat(f.fileno())
        if not stat.S_ISREG(first.st_mode) or first.st_size!=entry['bytes']:
            raise ValueError('Source stat mismatch')
        b=f.read()
        last=os.fstat(f.fileno())
    if (first.st_ino,first.st_dev,first.st_size,first.st_mtime_ns)!=(last.st_ino,last.st_dev,last.st_size,last.st_mtime_ns) or len(b)!=entry['bytes'] or digest(b)!=entry['sha256']:
        raise ValueError('Source identity mismatch')
    return b,stat.S_IMODE(first.st_mode)

def replace_bytes(path, value, mode):
    fd,tmp=tempfile.mkstemp(prefix='.curated-',suffix='.tmp',dir=path.parent)
    try:
        with os.fdopen(fd,'wb') as f:
            os.fchmod(f.fileno(),mode)
            f.write(value)
        os.replace(tmp,path)
    finally:
        Path(tmp).unlink(missing_ok=True)

def curated_transaction(root,script,compress,budget_limit,replace=replace_bytes,
                        max_groups=16,max_saved_memory=16*1024**2, cache=None, plan_seconds=20.0, deadline=None, initial_inventory=None, final_reserve=0):
    # Call only on quiescent private CI evidence directory, before mandatory
    # canonical manifest creation. True indicates exact budget fit; False
    # indicates verified no change, so run unchanged legacy pass.
    root=root.resolve(strict=True); script=script.resolve(strict=True)
    original=None; journal={}; touched=[]; deadline=deadline or Deadline(plan_seconds)
    def snapshot(): return inventory_at(root,script,deadline.remaining())
    def verified_fallback():
        if original is not None and snapshot()!=original: raise RollbackUnverified('Source differs from inventory after fallback')
        return False
    try:
        original=initial_inventory if initial_inventory is not None else inventory_at(root,script,deadline.remaining())
        entries={e['path']:e for e in original['files']}
        if projected_budget(root,script,deadline.remaining())<=budget_limit: return True
        groups=curated_png_groups(original,[p for p in entries if p.endswith('.png')])
        memory=0
        # Stage only exact pre-dedup canonical inventory. Unchanged files are
        # hard links (never written); candidate paths used by replace are new
        # private inodes. Same collector sees same directory and file names.
        with tempfile.TemporaryDirectory(prefix='.curated-stage-',dir=root.parent) as tmp:
            stage=Path(tmp)
            for name,e in entries.items():
                deadline.remaining()
                source=secure_path(root,name)
                d=stage/name; d.parent.mkdir(parents=True,exist_ok=True)
                os.link(source,d,follow_symlinks=False)
            if inventory_at(stage,script,deadline.remaining())!=original:
                raise ValueError('Stage differs from actual inventory')
            changes={}
            for sha,size,paths in groups[:max_groups]:
                if deadline.remaining()<=final_reserve:break
                if size>MAX_FILE or memory+2*size*len(paths)>max_saved_memory: continue
                group={}
                for name in paths:
                    raw,mode=read_verified(root,entries[name])
                    if group and raw!=next(iter(group.values()))[0]: raise ValueError('Original group hash collision')
                    group[name]=(raw,mode)
                raw=next(iter(group.values()))[0]; new=compact(raw,compress)
                deadline.remaining()
                if cache is not None:cache.offer(paths,raw,new)
                if new==raw: continue
                if len(new)>=len(raw) or inflate(parse(new))!=inflate(parse(raw)) or [x[2] for x in parse(new) if x[0]!=b'IDAT']!=[x[2] for x in parse(raw) if x[0]!=b'IDAT']:
                    raise ValueError('Lossless transformation invalid')
                for name,(old,mode) in group.items():
                    replace_bytes(stage/name,new,mode)
                    journal[name]=(old,mode)
                changes[paths]=new; memory+=2*size*len(paths)
            expected=inventory_at(stage,script,deadline.remaining())
            preserve_group_relation(original,expected)
            expected_files={e['path']:e for e in expected['files']}
            if set(expected_files)!=set(entries): raise ValueError('Stage file identity lost')
            for name,e in expected_files.items():
                if name in journal:
                    planned=next(new for paths,new in changes.items() if name in paths)
                    if e['sha256']!=digest(planned) or e['bytes']!=len(planned) or e.get('png')!=entries[name].get('png'): raise ValueError('Stage PNG identity mismatch')
                elif e!=entries[name]: raise ValueError('Unexpected staged mutation')
            if not changes or deadline.remaining()<=final_reserve or projected_budget(stage,script,deadline.remaining())>budget_limit: return verified_fallback()
            deadline.remaining()
            if inventory_at(root,script,deadline.remaining())!=original: raise RollbackUnverified('Live originals changed before commit')
            if deadline.remaining()<=final_reserve:return verified_fallback()
            # No test runs or evidence uploader operate until this step exits.
            # Group commits consist of atomic file replacements. The source
            # journal supports rollback of all attempted current groups.
            for paths,new in changes.items():
                for name in paths:
                    if deadline.remaining()<=min(final_reserve,ROLLBACK_RESERVE_SECONDS):raise TimeoutError('Curated commit rollback reserve reached')
                    old,mode=read_verified(root,entries[name])
                    if old!=journal[name][0] or mode!=journal[name][1]: raise ValueError('Commit input differs from staged original')
                    touched.append(name) # include fail-after-replace injection
                    replace(secure_path(root,name),new,mode)
                for name in paths:
                    raw,mode=read_verified(root,expected_files[name])
                    if raw!=new or mode!=journal[name][1]:raise ValueError('Atomic group verification failed')
            proof_remaining=deadline.remaining()-min(final_reserve,ROLLBACK_RESERVE_SECONDS)
            if proof_remaining<=0:raise TimeoutError('Curated proof rollback reserve reached')
            if inventory_at(root,script,proof_remaining)!=expected:raise ValueError('Final actual canonical inventory differs')
            proof_remaining=deadline.remaining()-min(final_reserve,ROLLBACK_RESERVE_SECONDS)
            if proof_remaining<=0 or projected_budget(root,script,proof_remaining)>budget_limit:
                raise ValueError('Final actual canonical projection differs')
            return True
    except RollbackUnverified:
        if not touched: raise
        # Continue restoration below if this occurred during actual writes.
    except Exception:
        pass
    if touched:
        try:
            for name in reversed(touched):
                old,mode=journal[name]
                replace_bytes(secure_path(root,name),old,mode)
            for name in touched:
                raw,mode=read_verified(root,entries[name])
                if raw!=journal[name][0] or mode!=journal[name][1]:raise ValueError('Rollback originals differ')
        except Exception as exc:
            raise RollbackUnverified('Cannot prove exact rollback') from exc
    return verified_fallback()
# Executable mutation guard shared by proposal and fallback commit.
import os,stat
from pathlib import Path
class UnverifiedMutation(RuntimeError): pass
def absent(marker):
    try:marker.lstat()
    except FileNotFoundError:return True
    return False
def marker_valid_path(marker,private):
    # Private unique RUNNER_TEMP directory, created by the current job;
    # reject symlinks, invalid name/path, or stale guard even if dangling.
    if marker.parent!=private or private.is_symlink() or not private.is_dir() or private.resolve()!=private:
        raise UnverifiedMutation('unsafe guard directory')
    if not absent(marker):raise UnverifiedMutation('stale or unsafe guard marker')
class Guard:
    def __init__(self,marker,private):
        self.marker=Path(marker); self.private=Path(private)
        marker_valid_path(self.marker,self.private)
        self.active=False
    def before_mutation(self):
        if self.active:return
        fd=os.open(self.marker,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
        try:
            os.write(fd,b'UNVERIFIED PRODUCT PNG MUTATION\n');os.fsync(fd)
        finally:os.close(fd)
        # Directory update durable before source writes.
        dirfd=os.open(self.private,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
        try:os.fsync(dirfd)
        finally:os.close(dirfd)
        self.active=True
    def complete(self,verify):
        # Clear only after independent exact stage/canonical relation proof or
        # exact rollback. Any exception/unproved result leaves guard present.
        if verify() is not True:
            raise UnverifiedMutation('Mutation or rollback not verified')
        if self.active:
            s=self.marker.lstat()
            if not stat.S_ISREG(s.st_mode) or self.marker.is_symlink():
                raise UnverifiedMutation('guard marker changed')
            self.marker.unlink()
            self.active=False
        elif not absent(self.marker):raise UnverifiedMutation('unexpected guard marker')
def optional_outcome(rc,marker):
    # Called by wrapper after child exit; only timeout before mutation can
    # safely be treated as benign. Any marker blocks success evidence.
    if not absent(marker):return False
    return rc in (0,124)
def terminal_coverage_gate(stock_outcome,project,optional_step,guard_step,marker):
    # Existing terminal.py still runs; this is only an extra hard veto for
    # stock tablet runs. Reused/other profiles retain existing behavior.
    if stock_outcome=="success" and project=="android-tablet-chromium":
        return optional_step=="success" and guard_step=="success" and absent(marker)
    return True

def guarded_curated_candidate(root,script,compress,budget_limit,marker,plan_seconds=315,replace=replace_bytes,deadline=None):
    # Guarded proposal; a clean non-fit hands cache to the staged fallback.
    root=root.resolve(strict=True);script=script.resolve(strict=True)
    guard=Guard(marker,Path(marker).parent)
    deadline=deadline or Deadline(plan_seconds)
    first=inventory_at(root,script,deadline.remaining())
    cache=ExactCandidateCache(first,16*1024**2)
    def replace_guarded(path,data,mode):
        guard.before_mutation()
        replace(path,data,mode)
    fit=curated_transaction(root,script,compress,budget_limit,replace=replace_guarded, cache=cache,deadline=deadline,initial_inventory=first,final_reserve=FINAL_RESERVE_SECONDS)
    # This clean return is only valid if exact committed stage or verified
    # rollback. If guard remains on exception, wrapper fails closed.
    def verify():
        after=inventory_at(root,script,deadline.remaining())
        return preserve_group_relation(first,after) and ((projected_budget(root,script,deadline.remaining())<=budget_limit) if fit else after==first)
    guard.complete(verify)
    return fit,cache

MAX_PRODUCT_BYTES=100*1024**2
def staged_legacy_fallback(root,script,savings_target,budget_limit,marker,cache,deadline,compress_override=None,worker_target=None,final_reserve=FINAL_RESERVE_SECONDS):
    # Reuse actual old run loop on isolated canonical included originals only.
    # No source mutation until whole stage provenance and mandatory budget fit.
    root=root.resolve(strict=True);script=script.resolve(strict=True)
    guard=Guard(marker,Path(marker).parent)
    if worker_target is None and compress_override is None:worker_target=lossless_worker
    first=inventory_at(root,script,deadline.remaining())
    entries={e['path']:e for e in first['files']}
    if cache.originals!={p:(e['bytes'],e['sha256']) for p,e in entries.items()}:
        raise UnverifiedMutation('Stale fallback inventory')
    with tempfile.TemporaryDirectory(prefix='.curated-legacy-stage-',dir=root.parent) as tmp:
        stage=Path(tmp)/'stage';stage.mkdir();backup=Path(tmp)/'backup';backup.mkdir()
        for p,e in entries.items():
            deadline.remaining()
            source=secure_path(root,p)
            for dst in (stage/p,backup/p):
                dst.parent.mkdir(parents=True,exist_ok=True)
                os.link(source,dst,follow_symlinks=False)
        if inventory_at(stage,script,deadline.remaining())!=first or inventory_at(backup,script,deadline.remaining())!=first:
            raise UnverifiedMutation('Stage/backup original inventory mismatch')
        # Derive a necessary checkpoint from the exact canonical projection
        # (unique media plus manifest), not the legacy raw 7 MiB threshold.
        # Raw duplicate savings are not canonical savings: even reaching the
        # dynamic checkpoint cannot certify a fit. The normal bounded stage
        # must continue until exact projection fits, candidates are exhausted,
        # or the unchanged shared deadline expires. Final proof still occurs
        # after restoring collisions and normalizing exact duplicate groups.
        initial_total=projected_budget(stage,script,deadline.remaining())
        needed=max(0,initial_total-budget_limit)
        print(f'Guarded canonical budget checkpoint: {initial_total} - {budget_limit} = {needed} bytes needed (legacy raw threshold {savings_target} does not stop stage)',flush=True)
        run(stage,needed,budget_check=lambda folder,remain:projected_budget(folder,script,min(remain,deadline.remaining()-(final_reserve if worker_target is not None else 0))),
            budget_limit=budget_limit,budget_seconds=min(3.0,deadline.remaining()),cache=cache,compress_override=compress_override,backup=backup,deadline=deadline,guarded_budget_only=True,worker_target=worker_target,final_reserve=final_reserve)
        deadline.remaining()
        # A newly found collision can invalidate an earlier staged positive.
        # Restore every blocked original group from verified backup before
        # computing the stage relation, never recompress blocked originals.
        for p,e in entries.items():
            if e['sha256'] in cache.blocked:
                old,mode=read_verified(backup,e)
                candidate=secure_path(stage,p).read_bytes()
                if candidate!=old:replace_bytes(stage/p,old,mode)
        # The old loop's savings cutoff can stop halfway through a duplicate
        # original hash group. Normalize only the stage to one identical
        # verified result for every member, never propagate a new group hash.
        interim=inventory_at(stage,script,deadline.remaining())
        bypath={e['path']:e for e in interim['files']}
        if set(bypath)!=set(entries):raise UnverifiedMutation('Stage path set changed')
        groups=curated_png_groups(first,[p for p in entries if p.endswith('.png')])
        for sha,size,paths in groups:
            deadline.remaining()
            changed=[p for p in paths if bypath[p]!=entries[p]]
            if not changed:continue
            outcomes={bypath[p]['sha256'] for p in changed}
            if len(outcomes)!=1:raise UnverifiedMutation('Conflicting stage group results')
            candidate,_=read_verified(stage,bypath[changed[0]])
            for p in paths:
                old,mode=read_verified(backup,entries[p])
                if inflate(parse(candidate))!=inflate(parse(old)) or [x[2] for x in parse(candidate) if x[0]!=b'IDAT']!=[x[2] for x in parse(old) if x[0]!=b'IDAT'] or len(candidate)>=len(old):
                    raise UnverifiedMutation('Stage lossless group identity mismatch')
                if p not in changed:replace_bytes(stage/p,candidate,mode)
        expected=inventory_at(stage,script,deadline.remaining())
        preserve_group_relation(first,expected)
        efiles={e['path']:e for e in expected['files']}
        if projected_budget(stage,script,deadline.remaining())>MAX_PRODUCT_BYTES:
            # Clean no-fit: do not touch originals; mandatory100MiB check
            # remains required and will reject over-budget originals.
            return False
        if inventory_at(root,script,deadline.remaining())!=first:
            raise UnverifiedMutation('Original evidence changed before legacy commit')
        changed=[p for p in entries if efiles[p]!=entries[p]]
        if not changed:return True
        touched=[]
        try:
            # New source mutation starts only after whole staged proof fits.
            rollback_reserve=ROLLBACK_RESERVE_SECONDS if worker_target is lossless_worker else min(ROLLBACK_RESERVE_SECONDS,final_reserve/2)
            if deadline.remaining()<=rollback_reserve:return False
            guard.before_mutation()
            for p in changed:
                if deadline.remaining()<=rollback_reserve:raise TimeoutError('Commit rollback reserve reached')
                raw,_=read_verified(stage,efiles[p])
                old,mode=read_verified(root,entries[p])
                touched.append(p)
                replace_bytes(secure_path(root,p),raw,mode)
            def commit_proof():
                remain=deadline.remaining()-rollback_reserve
                if remain<=0:raise TimeoutError('Commit proof rollback reserve reached')
                if inventory_at(root,script,remain)!=expected:return False
                remain=deadline.remaining()-rollback_reserve
                if remain<=0:raise TimeoutError('Commit proof rollback reserve reached')
                return projected_budget(root,script,remain)<=MAX_PRODUCT_BYTES
            guard.complete(commit_proof)
            return True
        except BaseException as exc:
            try:
                for p in reversed(touched):
                    raw,mode=read_verified(backup,entries[p])
                    replace_bytes(secure_path(root,p),raw,mode)
                guard.complete(lambda:inventory_at(root,script,deadline.remaining())==first)
            except BaseException as rollback:
                raise UnverifiedMutation('Legacy stage rollback not verified') from rollback
            # Failure was proven rollback; exiting nonzero remains fail closed
            # at actual workflow. Never silently report success after error.
            raise exc

def libdeflate_scope():
    lib=ctypes.CDLL('libdeflate.so.0')
    lib.libdeflate_alloc_compressor.argtypes=[ctypes.c_int];lib.libdeflate_alloc_compressor.restype=ctypes.c_void_p
    lib.libdeflate_free_compressor.argtypes=[ctypes.c_void_p]
    lib.libdeflate_zlib_compress.argtypes=[ctypes.c_void_p,ctypes.c_char_p,ctypes.c_size_t,ctypes.c_char_p,ctypes.c_size_t]
    lib.libdeflate_zlib_compress.restype=ctypes.c_size_t
    encoder=lib.libdeflate_alloc_compressor(11)
    if not encoder:raise RuntimeError('Cannot allocate lossless compressor')
    def compress(raw,maximum):
        dst=ctypes.create_string_buffer(maximum)
        n=lib.libdeflate_zlib_compress(encoder,raw,len(raw),dst,len(dst))
        return dst.raw[:n] if n else b''
    return compress,lambda:lib.libdeflate_free_compressor(encoder)

def guarded_optional_cli(root,script,savings,budget,marker,compress_override=None):
    # Production caller retains fixed 99MiB target and mandatory100MiB.
    deadline=Deadline(315)
    compress,release=libdeflate_scope()
    if compress_override is not None:compress=compress_override
    try:
        fit,cache=guarded_curated_candidate(root,script,compress,budget,marker,deadline=deadline)
        if fit:return True
        return staged_legacy_fallback(root,script,savings,budget,marker,cache,deadline,compress_override=compress_override)
    finally:release()

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--self-test', action='store_true')
    parser.add_argument('folder', type=Path, nargs='?')
    parser.add_argument('savings', type=int, nargs='?')
    parser.add_argument('--project-budget-script', type=Path)
    parser.add_argument('--budget-bytes', type=int)
    parser.add_argument('--initial-pass-workers', type=int, choices=(1, 2))
    parser.add_argument('--guard-marker', type=Path)
    args = parser.parse_args()
    if args.guard_marker is not None:
        if (args.self_test or args.initial_pass_workers is not None or args.folder is None or args.savings is None or args.savings<=0 or args.project_budget_script is None or args.budget_bytes is None or not 0<args.budget_bytes<=99*1024**2):
            parser.error('guarded optional pass requires folder, savings, projection and positive <=99MiB target')
        guarded_optional_cli(args.folder.resolve(strict=True),args.project_budget_script.resolve(strict=True),args.savings,args.budget_bytes,args.guard_marker)
    elif args.self_test:
        self_test()
    elif args.initial_pass_workers is not None:
        if (args.folder is None or args.savings is not None or args.project_budget_script is None
                or args.budget_bytes is None or args.budget_bytes <= 0):
            parser.error('initial pass requires a folder, projection script and positive budget')
        initial_worker_pass(args.folder.resolve(strict=True), args.initial_pass_workers,
                            args.project_budget_script, args.budget_bytes)
    elif args.folder is not None and args.savings is not None and args.savings > 0:
        if (args.project_budget_script is None) != (args.budget_bytes is None):
            parser.error('specify both projection arguments')
        if args.budget_bytes is not None and args.budget_bytes <= 0:
            parser.error('budget must be positive')
        check = None if args.project_budget_script is None else lambda root, remaining: projected_budget(root, args.project_budget_script, remaining)
        run(args.folder.resolve(strict=True), args.savings, budget_check=check, budget_limit=args.budget_bytes)
    else:
        parser.error('specify --self-test or a folder and positive savings target')
