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


def run(root, savings_target, minimum_size=64*1024, budget_check=None, budget_limit=None, budget_seconds=3.0):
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
            if budget_remaining <= 0:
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
            print(f'Optional budget projection unavailable; retaining legacy full savings target ({type(exc).__name__})', flush=True)
            budget_active = False
        finally:
            budget_remaining -= time.monotonic() - started
        return False
    if budget_met():
        return
    lib = ctypes.CDLL('libdeflate.so.0')
    lib.libdeflate_alloc_compressor.argtypes = [ctypes.c_int]
    lib.libdeflate_alloc_compressor.restype = ctypes.c_void_p
    lib.libdeflate_free_compressor.argtypes = [ctypes.c_void_p]
    lib.libdeflate_zlib_compress.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_size_t, ctypes.c_char_p, ctypes.c_size_t]
    lib.libdeflate_zlib_compress.restype = ctypes.c_size_t
    encoder = lib.libdeflate_alloc_compressor(11)
    if not encoder:
        raise RuntimeError('Cannot allocate lossless compressor')
    def compress(raw, maximum):
        dst = ctypes.create_string_buffer(maximum)
        n = lib.libdeflate_zlib_compress(encoder, raw, len(raw), dst, len(dst))
        return dst.raw[:n] if n else b''
    saved = 0
    count = 0
    try:
        files = [(f.stat().st_size,f) for f in root.rglob('*.png') if f.is_file() and not f.is_symlink() and f.resolve().is_relative_to(root)]
        for size,path in sorted(files,key=lambda pair: (-pair[0],str(pair[1]))):
            if saved >= savings_target or size < minimum_size:
                break
            if size > MAX_FILE:
                continue
            data = path.read_bytes()
            result = compact(data, compress)
            if result is data:
                continue
            fd,temp = tempfile.mkstemp(prefix='.lossless-', suffix='.tmp', dir=path.parent)
            try:
                with os.fdopen(fd, 'wb') as stream:
                    stream.write(result)
                os.replace(temp,path)
            finally:
                Path(temp).unlink(missing_ok=True)
            saved += len(data) - len(result)
            count += 1
            print(f'{path.name}: {len(data)} -> {len(result)}; sum {saved}', flush=True)
            # Recount after bounded groups to avoid hashing the unchanged
            # original media on every individual replacement. Never exceed
            # the original savings target; projection failure does not alter it.
            if count % 8 == 0 and budget_met():
                break
    finally:
        lib.libdeflate_free_compressor(encoder)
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


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--self-test', action='store_true')
    parser.add_argument('folder', type=Path, nargs='?')
    parser.add_argument('savings', type=int, nargs='?')
    parser.add_argument('--project-budget-script', type=Path)
    parser.add_argument('--budget-bytes', type=int)
    parser.add_argument('--initial-pass-workers', type=int, choices=(1, 2))
    args = parser.parse_args()
    if args.self_test:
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
