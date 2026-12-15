#!/usr/bin/env python3
"""Losslessly compact a bounded set of curated PNGs without altering other chunks."""
import argparse
import ctypes
import os
from pathlib import Path
import struct
import tempfile
import zlib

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

def run(root, savings_target, minimum_size=64*1024):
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
    args = parser.parse_args()
    if args.self_test:
        self_test()
    elif args.folder is not None and args.savings is not None and args.savings > 0:
        run(args.folder.resolve(strict=True), args.savings)
    else:
        parser.error('specify --self-test or a folder and positive savings target')
