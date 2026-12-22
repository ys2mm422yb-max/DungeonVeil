#!/usr/bin/env python3
"""Read exact selected ZIP members without extracting or executing any bytes."""
import base64, io, json, os, re, stat, sys, unicodedata, zipfile

def require(ok, message):
    if not ok:
        raise ValueError(message)

def normalized(name, directory=False):
    require(isinstance(name, str) and name and '\x00' not in name and '\\' not in name, 'invalid ZIP member path')
    require(not name.startswith('/') and not re.match(r'^[A-Za-z]:', name), 'absolute ZIP member path')
    if directory:
        require(name.endswith('/'), 'invalid ZIP directory name')
        name = name[:-1]
    require(name and all(part not in ('', '.', '..') for part in name.split('/')), 'unsafe ZIP member path')
    require(unicodedata.normalize('NFC', name) == name and not any(ord(c) < 32 or ord(c) == 127 for c in name), 'noncanonical ZIP member name')
    return name

def main():
    limits = json.loads(sys.argv[1]); members = json.loads(sys.argv[2]); exact = len(sys.argv)>3 and sys.argv[3]=='1'
    require(isinstance(members, list) and 1 <= len(members) <= limits['maxMembers'], 'invalid member selection')
    require(len(set(members)) == len(members), 'duplicate requested member')
    for member in members:
        normalized(member)
    binary = sys.stdin.buffer.read(limits['maxCompressed'] + 1)
    require(len(binary) <= limits['maxCompressed'], 'compressed ZIP exceeds limit')
    with zipfile.ZipFile(io.BytesIO(binary), 'r') as z:
        infos = z.infolist(); require(0 < len(infos) <= limits['maxMembers'], 'ZIP entry count exceeds limit')
        normalized_names, files, directories = set(), {}, set()
        total = 0
        for i in infos:
            require(i.orig_filename == i.filename, 'NUL-truncated ZIP filename')
            directory = i.is_dir(); name = normalized(i.filename, directory)
            folded = name.casefold()
            require(folded not in normalized_names, 'duplicate ZIP member')
            normalized_names.add(folded)
            require(not (i.flag_bits & 1), 'encrypted ZIP member')
            require(i.compress_type in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED), 'unsupported ZIP compression')
            mode = (i.external_attr >> 16) & 0xFFFF if i.create_system == 3 else 0
            kind = stat.S_IFMT(mode)
            require(kind in (0, stat.S_IFDIR if directory else stat.S_IFREG), 'ZIP symlink or special member')
            require(0 <= i.file_size <= limits['maxMemberBytes'], 'ZIP member exceeds uncompressed limit')
            if directory:
                require(i.file_size == 0, 'nonempty ZIP directory')
                directories.add(folded)
            else:
                files[name] = i
            total += i.file_size
            require(total <= limits['maxTotalUncompressed'], 'ZIP total uncompressed limit exceeded')
        folded_files = {n.casefold() for n in files}
        for name in list(folded_files) + list(directories):
            segments = name.split('/')
            for k in range(1, len(segments)):
                require('/'.join(segments[:k]) not in folded_files, 'ZIP file/directory collision')
        if exact:
            require(set(files) == set(members), 'unexpected ZIP member in exact proof archive')
            allowed_dirs = {'/'.join(name.casefold().split('/')[:i]) for name in members for i in range(1,len(name.split('/')))}
            require(directories <= allowed_dirs, 'unexpected ZIP directory in exact proof archive')
        out = {}; selected_total = 0
        for name in members:
            require(name in files, 'required ZIP member missing')
            info = files[name]
            with z.open(info, 'r') as stream:
                content = stream.read(limits['maxMemberBytes'] + 1)
                require(len(content) == info.file_size and len(content) <= limits['maxMemberBytes'], 'ZIP member size mismatch')
                require(stream.read(1) == b'', 'extra ZIP member bytes')
            selected_total += len(content)
            require(selected_total <= limits['maxSelectedBytes'], 'selected ZIP members exceed limit')
            out[name] = base64.b64encode(content).decode('ascii')
        print(json.dumps(out, separators=(',', ':')))

if __name__ == '__main__':
    try:
        main()
    except (ValueError, KeyError, TypeError, OSError, zipfile.BadZipFile, RuntimeError, NotImplementedError):
        # Never echo an archive-controlled filename or raw error to Actions logs.
        sys.stderr.write('Unsafe, malformed or oversized ZIP/member rejected.\n')
        sys.exit(1)
