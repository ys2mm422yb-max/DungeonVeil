#!/usr/bin/env python3
"""Source-only regression for the exact integrated compactor and collector."""
import hashlib
import importlib.util
import pathlib
import struct
import subprocess
import sys
import tempfile
import zlib

paths = [pathlib.Path(p).resolve() for p in sys.argv[1:]]
if len(paths) != 3:
    raise SystemExit("usage: fixture.py compact-product-evidence-png.py create-product-evidence-file-manifest.mjs .github/workflows/product-autopilot-qa.yml")
spec = importlib.util.spec_from_file_location("compactor", paths[0])
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

def png(seed, split):
    width, height = 400, 60
    raw = b"".join(b"\0" + bytes([seed, 73, 128])*width for _ in range(height))
    header = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    z = zlib.compress(raw, 0)
    return m.PNG + m.chunk(b"IHDR", header) + m.chunk(b"IDAT", z[:split]) + m.chunk(b"IDAT", z[split:]) + m.chunk(b"IEND", b"")

with tempfile.TemporaryDirectory() as t:
    base = pathlib.Path(t).resolve()
    root = base/"evidence"
    root.mkdir()
    guard = base/"guard"
    guard.mkdir(mode=0o700)
    marker = guard/"uncertain"
    a, b, c = [root/f"visual-{name}.png" for name in "abc"]
    a.write_bytes(png(9, 100))
    b.write_bytes(png(9, 101))
    c.write_bytes(png(17, 100))
    (root/"irrelevant.png").write_bytes(png(21, 100))
    snapshots = {x.name:x.read_bytes() for x in root.iterdir()}
    before = m.inventory_at(root, paths[1])
    assert len(before["files"]) == 3
    assert a.read_bytes()!=b.read_bytes()
    assert m.projected_budget(root, paths[1]) > 200000
    calls=[]
    def compress(raw, maximum):
        calls.append(hashlib.sha256(raw).hexdigest())
        return zlib.compress(raw, 9)
    # Force proposal no-fit and cache-aware staged fallback. A and B have
    # equal decoded scanlines but distinct original IDAT grouping. Neither
    # may collapse into the other canonical SHA group.
    fit = m.guarded_optional_cli(root, paths[1], 7*1024**2, 200000, marker, compress_override=compress)
    assert fit and not marker.exists()
    assert a.read_bytes()==snapshots[a.name] and b.read_bytes()==snapshots[b.name]
    assert c.read_bytes()!=snapshots[c.name]
    assert m.inflate(m.parse(c.read_bytes()))==m.inflate(m.parse(snapshots[c.name]))
    assert (root/"irrelevant.png").read_bytes()==snapshots["irrelevant.png"]
    assert m.preserve_group_relation(before,m.inventory_at(root,paths[1]))
    assert len(calls)==3, calls
    assert m.projected_budget(root,paths[1])<=200000
    # Check deadline expires after encoding but before first file replace.
    d=root/"visual-d.png"; d.write_bytes(png(99,100)); exact=d.read_bytes()
    class DeadlineAfterEncode:
        calls=0
        def remaining(self):
            self.calls+=1
            if self.calls>=2: raise TimeoutError("synthetic deadline")
            return 10
    separate=base/"deadline"; separate.mkdir()
    only=separate/"visual-d.png"; only.write_bytes(exact)
    try:
        m.run(separate,1,minimum_size=1,compress_override=compress,deadline=DeadlineAfterEncode())
    except TimeoutError:
        pass
    else:
        raise AssertionError("deadline after encode did not stop write")
    assert only.read_bytes()==exact
    # The canonical collector and optional workflow guard never alter source
    # when only requesting inventory/budget projection.
    assert not marker.exists()
    print("V4 integration fixture: canonical collision identity, one compression per original, missing marker, excluded path and deadline before replacement PASS")

# Append to existing fixture.py after the collision/deadline fixture.
# Execute the actual workflow Bash rather than duplicating its marker logic.
def workflow_step(source, name):
    lines = source.splitlines()
    heading = "      - name: " + name
    starts = [i for i,line in enumerate(lines) if line == heading]
    assert len(starts) == 1, (name, starts)
    start = starts[0]
    end = next((i for i in range(start+1, len(lines)) if lines[i].startswith("      - ")), len(lines))
    return lines[start:end]

def workflow_shell(source, name):
    step = workflow_step(source, name)
    starts = [i for i,line in enumerate(step) if line == "        run: |"]
    assert len(starts) == 1, (name, starts)
    result = []
    for line in step[starts[0]+1:]:
        if line.strip() and not line.startswith("          "):
            break
        result.append(line[10:])
    assert result
    return "\n".join(result) + "\n"

def assert_condition(source, name, condition):
    assert [line for line in workflow_step(source, name) if line.startswith("        if: ")] == ["        if: "+condition], name

import os
workflow = paths[2].read_text()
stock = "steps.product-tests.outcome == 'success'"
guard_ok = "steps.product-tablet-guard.outcome == 'success'"
for name in ("Generate deterministic evidence file manifest", "Enforce successful product evidence budget", "Upload successful portrait screenshots and review video"):
    assert_condition(workflow,name,stock+" && "+guard_ok)
for name in ("Prove product evidence composition manifests exist", "Upload product evidence composition manifests"):
    assert_condition(workflow,name,"always() && "+stock+" && "+guard_ok)
assert_condition(workflow,"Emit optional original Product Draft evidence descriptor","success() && "+stock+" && "+guard_ok+" && steps.product-reuse-inputs.outcome == 'success'")
assert_condition(workflow,"Preserve optional immutable Product Draft evidence descriptor","success() && steps.product-reuse-emit.outcome == 'success'")
assert_condition(workflow,"Upload optional original raw Product terminal source","success() && steps.product-terminal.outcome == 'success' && steps.product-fgr-raw-death.outcome == 'success' && steps.product-fgr-raw-upload-budget.outcome == 'success'")

guard_shell = workflow_shell(workflow,"Verify Product evidence mutation guard")
terminal_shell = workflow_shell(workflow,"Prove required Product terminal coverage")
with tempfile.TemporaryDirectory() as t:
    temp = pathlib.Path(t).resolve()
    directory = temp/"dv-product-tablet-png-guard-1-1"
    directory.mkdir()
    marker = directory/"uncertain"
    base_env = dict(os.environ,RUNNER_TEMP=str(temp),GITHUB_RUN_ID="1",GITHUB_RUN_ATTEMPT="1",BROWSER_PROJECT="android-tablet-chromium",STOCK_OUTCOME="success",OPTIONAL_OUTCOME="success",TABLET_OPTIONAL_OUTCOME="success",TABLET_GUARD_OUTCOME="success")
    # Python terminal is deliberately a sentinel for continuation, not a
    # replacement for existing terminal.py tests. Bash itself remains exact.
    sentinel = 'python3() { printf "TERMINAL_CALLED\\n"; }\n'
    def execute(shell, env=None, terminal=False, accepted=True):
        result = subprocess.run(["bash","-c",(sentinel if terminal else "")+shell],env=base_env if env is None else env,text=True,capture_output=True,timeout=5)
        assert (result.returncode==0)==accepted, (terminal,accepted,result.returncode,result.stdout,result.stderr)
        if terminal:
            assert ("TERMINAL_CALLED" in result.stdout)==accepted, (accepted,result.stdout,result.stderr)
    for state in ("absent","regular","dangling"):
        if state=="regular": marker.write_text("unverified")
        if state=="dangling": marker.symlink_to(directory/"never-exists")
        for terminal,shell in ((False,guard_shell),(True,terminal_shell)):
            execute(shell,terminal=terminal,accepted=state=="absent")
        if state!="absent": marker.unlink()
    execute(guard_shell,dict(base_env,OPTIONAL_OUTCOME="failure"),accepted=False)
    execute(terminal_shell,dict(base_env,TABLET_OPTIONAL_OUTCOME="failure"),terminal=True,accepted=False)
    execute(terminal_shell,dict(base_env,TABLET_GUARD_OUTCOME="failure"),terminal=True,accepted=False)
    # Admission is deliberately confined to successful stock tablet work;
    # normal other-device and accepted-reuse terminal behavior is unchanged.
    marker.symlink_to(directory/"never-exists")
    execute(guard_shell,dict(base_env,BROWSER_PROJECT="iphone-webkit",OPTIONAL_OUTCOME="skipped"))
    execute(terminal_shell,dict(base_env,BROWSER_PROJECT="iphone-webkit",TABLET_OPTIONAL_OUTCOME="skipped",TABLET_GUARD_OUTCOME="skipped"),terminal=True)
    execute(terminal_shell,dict(base_env,STOCK_OUTCOME="skipped",TABLET_OPTIONAL_OUTCOME="skipped",TABLET_GUARD_OUTCOME="skipped"),terminal=True)
print("Actual workflow shell guard: regular + dangling marker veto, non-tablet/reuse unaffected, explicit downstream success conditions PASS")
# Scaled cap reproduces the stale-savings cutoff: after B invalidates A,
# A's earlier apparent saving must not stop the valid D candidate.
import random

def varied_png(width,height,seed,split):
    rng = random.Random(seed)
    raw = b"".join(b"\0"+bytes(rng.randrange(5) for _ in range(width*3)) for _ in range(height))
    value = zlib.compress(raw,0)
    header = struct.pack(">IIBBBBB",width,height,8,2,0,0,0)
    return m.PNG+m.chunk(b"IHDR",header)+m.chunk(b"IDAT",value[:split])+m.chunk(b"IDAT",value[split:])+m.chunk(b"IEND",b"")

def verify_scaled_collision():
    with tempfile.TemporaryDirectory() as t:
        temp = pathlib.Path(t).resolve()
        root = temp/"evidence"
        root.mkdir()
        private = temp/"guard"
        private.mkdir(mode=0o700)
        marker = private/"uncertain"
        specs = {"visual-a.png":(500,80,1,100),"visual-b.png":(500,80,1,200),"visual-c.png":(400,75,2,100),"visual-d.png":(400,70,3,100),"excluded.png":(100,30,8,64)}
        original = {name:varied_png(*args) for name,args in specs.items()}
        for name,value in original.items():
            (root/name).write_bytes(value)
        before = m.inventory_at(root,paths[1])
        budget = m.projected_budget(root,paths[1])
        compressed = {name:m.compact(value,lambda x,y:zlib.compress(x,9)) for name,value in original.items()}
        delta = {name:len(value)-len(compressed[name]) for name,value in original.items()}
        cap = budget-delta["visual-c.png"]-delta["visual-d.png"]+1
        calls=[]
        def compress(raw,maximum):
            calls.append(hashlib.sha256(raw).hexdigest())
            return zlib.compress(raw,9)
        cache = m.ExactCandidateCache(before,16*1024**2)
        previous = m.MAX_PRODUCT_BYTES
        m.MAX_PRODUCT_BYTES=cap
        try:
            fit = m.staged_legacy_fallback(root,paths[1],delta["visual-a.png"]+1,1,marker,cache,m.Deadline(30),compress_override=compress)
        finally:
            m.MAX_PRODUCT_BYTES=previous
        after = {name:(root/name).read_bytes() for name in original}
        assert fit, ("stale-saving cutoff failed feasible budget",budget,cap,len(calls),after==original)
        assert all(after[name]==original[name] for name in ("visual-a.png","visual-b.png","excluded.png"))
        assert all(after[name]==compressed[name] for name in ("visual-c.png","visual-d.png"))
        assert not marker.exists() and m.preserve_group_relation(before,m.inventory_at(root,paths[1]))
        assert m.projected_budget(root,paths[1])<=cap and len(calls)==4
        print("Scaled stale-savings regression PASS",budget,cap,m.projected_budget(root,paths[1]),"calls",len(calls))

verify_scaled_collision()

# Scaled target-push overflow: the fixed raw seven-MiB-equivalent cutoff can
# stop before a feasible distinct PNG, especially with exact SHA duplicates.
# Exercise the exact guarded staged fallback and real manifest collector.
def verify_guarded_budget_cutoff():
    with tempfile.TemporaryDirectory() as t:
        temp=pathlib.Path(t).resolve();root=temp/'evidence';root.mkdir()
        guard=temp/'guard';guard.mkdir(mode=0o700);marker=guard/'uncertain'
        a=varied_png(500,80,11,100);b=varied_png(400,70,12,100)
        originals={'visual-a.png':a,'visual-a-copy.png':a,'visual-b.png':b,
                   'excluded.png':varied_png(100,30,13,64),
                   'visual-recording.webm':b'original video bytes'*500,
                   'player-death-test.trace.json':b'{"original":"trace"}'}
        for p,data in originals.items():(root/p).write_bytes(data)
        before=m.inventory_at(root,paths[1]);initial=m.projected_budget(root,paths[1]);calls=[]
        def compress(raw,maximum):
            calls.append(hashlib.sha256(raw).hexdigest());return zlib.compress(raw,9)
        compressed_a=m.compact(a,lambda x,y:zlib.compress(x,9));compressed_b=m.compact(b,lambda x,y:zlib.compress(x,9))
        delta_a=len(a)-len(compressed_a);delta_b=len(b)-len(compressed_b)
        # Raw duplicate savings reaches the cutoff before B, but canonical
        # dedup budget would still exceed cap until B is compressed too.
        raw_target=delta_a+1;cap=initial-delta_a-delta_b+1
        old_cap=m.MAX_PRODUCT_BYTES;m.MAX_PRODUCT_BYTES=cap
        try:
            fit=m.staged_legacy_fallback(root,paths[1],raw_target,cap,marker,m.ExactCandidateCache(before,16*1024**2),m.Deadline(30),compress_override=compress)
        finally:m.MAX_PRODUCT_BYTES=old_cap
        assert fit, ('fixed raw cutoff rejected feasible exact canonical budget',initial,cap,raw_target,calls)
        assert len(calls)==2, calls
        assert (root/'visual-a.png').read_bytes()==compressed_a and (root/'visual-a-copy.png').read_bytes()==compressed_a
        assert (root/'visual-b.png').read_bytes()==compressed_b
        assert all((root/name).read_bytes()==originals[name] for name in ('excluded.png','visual-recording.webm','player-death-test.trace.json'))
        assert m.projected_budget(root,paths[1])<=cap and not marker.exists()
        assert m.preserve_group_relation(before,m.inventory_at(root,paths[1]))
        # Impossible budget: candidate exhaustion must leave all live bytes
        # unchanged, preserve mandatory cap and leave no mutation marker.
        for p,data in originals.items():(root/p).write_bytes(data)
        before=m.inventory_at(root,paths[1]);calls.clear();old_cap=m.MAX_PRODUCT_BYTES;m.MAX_PRODUCT_BYTES=1
        try:
            fit=m.staged_legacy_fallback(root,paths[1],raw_target,1,marker,m.ExactCandidateCache(before,16*1024**2),m.Deadline(30),compress_override=compress)
        finally:m.MAX_PRODUCT_BYTES=old_cap
        assert fit is False and len(calls)==2 and not marker.exists()
        assert m.inventory_at(root,paths[1])==before
        assert all((root/name).read_bytes()==data for name,data in originals.items())
        print('Guarded exact canonical cutoff regression PASS',initial,cap,raw_target,'calls',len(calls))
verify_guarded_budget_cutoff()

# Worker capacity/ordering regression: real child processes run the same L11
# encoder, each deliberately spends one scaled work interval. Sequential old
# fallback needs four intervals and misses the worker window; two batches fit.
def verify_parallel_capacity():
    import time
    with tempfile.TemporaryDirectory() as t:
        temp=pathlib.Path(t).resolve();root=temp/'evidence';root.mkdir()
        guard=temp/'guard';guard.mkdir(mode=0o700);marker=guard/'uncertain'
        originals={f'visual-{i}.png':varied_png(500-i*12,80,40+i,100) for i in range(4)}
        for path,data in originals.items():(root/path).write_bytes(data)
        before=m.inventory_at(root,paths[1]);original_total=m.projected_budget(root,paths[1])
        enc,release=m.libdeflate_scope()
        try:exact={p:m.compact(data,enc) for p,data in originals.items()}
        finally:release()
        cap=original_total-sum(len(originals[p])-len(exact[p]) for p in originals)+2
        old_cap=m.MAX_PRODUCT_BYTES;m.MAX_PRODUCT_BYTES=cap
        try:
            # Small actual timed batch, with compression reserve scaled only
            # in fixture, never in production. Four serial sleeps=4.8s.
            def delayed(data,dest):
                time.sleep(1.2);m.lossless_worker(data,dest)
            fit=m.staged_legacy_fallback(root,paths[1],1,cap,marker,m.ExactCandidateCache(before,16*1024**2),m.Deadline(12),worker_target=delayed,final_reserve=8)
            assert fit, 'two parallel batches did not reach feasible capacity before reserve'
            assert all((root/p).read_bytes()==exact[p] for p in originals)
            assert m.projected_budget(root,paths[1])<=cap and not marker.exists()
            assert m.preserve_group_relation(before,m.inventory_at(root,paths[1]))
        finally:m.MAX_PRODUCT_BYTES=old_cap
        print('Bounded two-process scaled capacity reaches exact cap PASS')
verify_parallel_capacity()

def verify_worker_failure_deadline():
    import multiprocessing,time
    data=varied_png(300,80,31,100)
    with tempfile.TemporaryDirectory() as t:
        temp=pathlib.Path(t);late=temp/'late'
        def slow(raw,dest):
            time.sleep(2);late.write_bytes(b'escaped');m.lossless_worker(raw,dest)
        result=m.parallel_batch([((len(data),m.sha(data)),data)],m.Deadline(.8),.4,target=slow)
        assert result is None and not multiprocessing.active_children() and not late.exists()
        def bad(raw,dest):dest.write_bytes(b'not PNG')
        try:m.parallel_batch([((len(data),m.sha(data)),data)],m.Deadline(3),.2,target=bad)
        except ValueError:pass
        else:raise AssertionError('malformed worker result accepted')
        def crash(raw,dest):raise RuntimeError('injected')
        try:m.parallel_batch([((len(data),m.sha(data)),data)],m.Deadline(3),.2,target=crash)
        except ValueError:pass
        else:raise AssertionError('worker failure accepted')
        assert not multiprocessing.active_children() and not late.exists()
    print('Worker timeout, kill/join, malformed result and child exception PASS')
verify_worker_failure_deadline()

def verify_parallel_collision_duplicate_no_fit():
    with tempfile.TemporaryDirectory() as t:
        temp=pathlib.Path(t).resolve();root=temp/'evidence';root.mkdir();guard=temp/'guard';guard.mkdir();marker=guard/'uncertain'
        a=varied_png(500,80,1,100);b=varied_png(500,80,1,200);c=varied_png(400,75,2,100);d=varied_png(400,70,3,100)
        originals={'visual-a.png':a,'visual-a-copy.png':a,'visual-b.png':b,'visual-c.png':c,'visual-d.png':d,'ignored.png':a,'visual-video.webm':b'video exact','player-death-test.trace.json':b'{}'}
        for p,data in originals.items():(root/p).write_bytes(data)
        before=m.inventory_at(root,paths[1]);initial=m.projected_budget(root,paths[1]);enc,release=m.libdeflate_scope()
        try:exact={p:m.compact(data,enc) for p,data in originals.items() if p.endswith('.png')}
        finally:release()
        cap=initial-(len(c)-len(exact['visual-c.png']))-(len(d)-len(exact['visual-d.png']))+2
        old_cap=m.MAX_PRODUCT_BYTES;m.MAX_PRODUCT_BYTES=cap
        try:
            fit=m.staged_legacy_fallback(root,paths[1],1,cap,marker,m.ExactCandidateCache(before,1024),m.Deadline(16),worker_target=m.lossless_worker,final_reserve=7)
            assert fit and not marker.exists() and m.preserve_group_relation(before,m.inventory_at(root,paths[1]))
            assert all((root/p).read_bytes()==originals[p] for p in originals if p not in ('visual-c.png','visual-d.png'))
            assert all((root/p).read_bytes()==exact[p] for p in ('visual-c.png','visual-d.png'))
            for p,data in originals.items():(root/p).write_bytes(data)
            m.MAX_PRODUCT_BYTES=1
            fit=m.staged_legacy_fallback(root,paths[1],1,1,marker,m.ExactCandidateCache(before,1024),m.Deadline(16),worker_target=m.lossless_worker,final_reserve=7)
            assert fit is False and not marker.exists() and m.inventory_at(root,paths[1])==before
            assert all((root/p).read_bytes()==data for p,data in originals.items())
        finally:m.MAX_PRODUCT_BYTES=old_cap
        print('Parallel ordered collision rollback, exact duplicate spill, excluded media and impossible budget PASS')
verify_parallel_collision_duplicate_no_fit()

def verify_parallel_reserve_rollback():
    import time
    with tempfile.TemporaryDirectory() as t:
        temp=pathlib.Path(t).resolve();root=temp/'evidence';root.mkdir();guard=temp/'guard';guard.mkdir();marker=guard/'uncertain'
        originals={'visual-a.png':varied_png(500,80,11,100),'visual-b.png':varied_png(490,80,12,100)}
        for p,data in originals.items():(root/p).write_bytes(data)
        before=m.inventory_at(root,paths[1]);original_total=m.projected_budget(root,paths[1]);enc,release=m.libdeflate_scope()
        try:exact={p:m.compact(data,enc) for p,data in originals.items()}
        finally:release()
        cap=original_total-sum(len(originals[p])-len(exact[p]) for p in originals)+2
        old_cap=m.MAX_PRODUCT_BYTES;m.MAX_PRODUCT_BYTES=cap
        try:
            def slow(raw,dest):time.sleep(3);m.lossless_worker(raw,dest)
            fit=m.staged_legacy_fallback(root,paths[1],1,cap,marker,m.ExactCandidateCache(before,1024),m.Deadline(8),worker_target=slow,final_reserve=6)
            assert not fit and not marker.exists() and m.inventory_at(root,paths[1])==before
            actual_replace=m.replace_bytes;attempts=[]
            def fail_after(path,data,mode):
                actual_replace(path,data,mode)
                if path.parent==root and not attempts:
                    attempts.append(path);raise OSError('injected fail after original mutation')
            m.replace_bytes=fail_after
            try:
                try:m.staged_legacy_fallback(root,paths[1],1,cap,marker,m.ExactCandidateCache(before,1024),m.Deadline(16),worker_target=m.lossless_worker,final_reserve=7)
                except OSError:pass
                else:raise AssertionError('mutation failure not surfaced')
            finally:m.replace_bytes=actual_replace
            assert len(attempts)==1 and not marker.exists() and m.inventory_at(root,paths[1])==before
            assert all((root/p).read_bytes()==d for p,d in originals.items())
        finally:m.MAX_PRODUCT_BYTES=old_cap
        print('Parallel reserve-exhausted no-fit and fail-after-replace exact rollback/guard PASS')
verify_parallel_reserve_rollback()
