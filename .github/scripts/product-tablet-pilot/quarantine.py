"""Private scratch prototype: anchored staging and Linux no-replace publish."""
import ctypes
import hashlib
import stat
import os
import re
import secrets
import shutil

_DIRECTORY = os.O_DIRECTORY | os.O_NOFOLLOW
_COMPONENT = re.compile(r"[A-Za-z0-9._-]+",re.ASCII)
def _parts(path):
    if not isinstance(path,str):
        raise ValueError("unapproved file path")
    parts=path.split("/")
    if any(p in {".",".."} or not _COMPONENT.fullmatch(p) for p in parts):
        raise ValueError("unapproved file path")
    return parts

def _publish(parent_fd, stage, target):
    libc=ctypes.CDLL(None,use_errno=True)
    rename=libc.renameat2  # Do not fall back to a possibly replacing rename.
    rename.argtypes=(ctypes.c_int,ctypes.c_char_p,ctypes.c_int,ctypes.c_char_p,ctypes.c_uint)
    rename.restype=ctypes.c_int
    if rename(parent_fd,os.fsencode(stage),parent_fd,os.fsencode(target),1):
        err=ctypes.get_errno()
        raise OSError(err,os.strerror(err),target)

def _identity(st):
    return st.st_dev, st.st_ino

def _assert_private(st):
    if not stat.S_ISDIR(st.st_mode) or st.st_uid!=os.geteuid() or stat.S_IMODE(st.st_mode)&0o077:
        raise ValueError("job-owned private parent required")

def _inventory_adjacent(paths):
    nodes={}
    tree={}
    for path in paths:
        parts=_parts(path)
        if len(parts)>16 or len(path)>2048:
            raise ValueError("unapproved tree depth")
        for idx,part in enumerate(parts):
            stem=part.split(".",1)[0].upper()
            if len(part)>255 or part.endswith(".") or re.fullmatch(r"CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9]",stem):
                raise ValueError("unapproved portable path")
            prefix=tuple(parts[:idx+1])
            kind="file" if idx==len(parts)-1 else "directory"
            folded=tuple(segment.lower() for segment in prefix)
            correct=prefix,kind
            if nodes.setdefault(folded,correct)!=correct:
                raise ValueError("ambiguous inventory path or file ancestor")
            tree.setdefault(prefix[:-1],{})[part]=kind
    return tree

class Quarantine:
    """Caller supplies an already-trusted directory FD of an isolated job.
    No untrusted process under the same UID may write into this directory.
    Publication is atomic/non-replacing, not a crash-durability guarantee.
    """
    def __init__(self,parent_fd,target,expected):
        if len(_parts(target))!=1 or not expected or type(parent_fd) is not int:
            raise ValueError("invalid publish contract")
        self.target=target
        self.expected=dict(expected)
        for path,(length,digest) in self.expected.items():
            _parts(path)
            if type(length) is not int or length<0 or not isinstance(digest,str) or not re.fullmatch(r"[a-f0-9]{64}",digest):
                raise ValueError("invalid output receipt")
        self.tree=_inventory_adjacent(self.expected)
        _assert_private(os.fstat(parent_fd))
        if not shutil.rmtree.avoids_symlink_attacks:
            raise RuntimeError("anchored quarantine cleanup unavailable")
        self.parent=os.dup(parent_fd)
        self.stage=".stage-"+secrets.token_hex(16)
        staged=False
        try:
            os.mkdir(self.stage,0o700,dir_fd=self.parent)
            staged=True
            self.root=os.open(self.stage,_DIRECTORY,dir_fd=self.parent)
        except BaseException:
            try:
                if staged: os.rmdir(self.stage,dir_fd=self.parent)
            finally: os.close(self.parent)
            raise
        self.stage_id=_identity(os.fstat(self.root))
        self.files={}
        self.verified={}
        self.published=False
        self.closed=False

    def _inside(self,path,create=False):
        parts=_parts(path)
        fd=os.dup(self.root)
        try:
            for part in parts[:-1]:
                if create:
                    try: os.mkdir(part,0o700,dir_fd=fd)
                    except FileExistsError: pass
                child=os.open(part,_DIRECTORY,dir_fd=fd)
                os.close(fd)
                fd=child
            return fd,parts[-1]
        except BaseException:
            os.close(fd)
            raise

    def open(self,path):
        if self.closed or self.published or path not in self.expected or path in self.files:
            raise ValueError("unexpected, repeated or late output")
        fd,leaf=self._inside(path,create=True)
        try:
            output=os.open(leaf,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600,dir_fd=fd)
        finally: os.close(fd)
        try: file=os.fdopen(output,"wb")
        except BaseException:
            os.close(output)
            raise
        self.files[path]=file
        return file

    def _file_stamp(self,st):
        if not stat.S_ISREG(st.st_mode) or st.st_uid!=os.geteuid() or st.st_nlink!=1:
            raise ValueError("invalid staged output type")
        return _identity(st),st.st_size,st.st_mtime_ns,st.st_ctime_ns

    def finish(self,path):
        if self.closed or self.published or path not in self.files or not self.files[path].closed or path in self.verified:
            raise ValueError("output must be closed, known and not yet finalized")
        length,expected=self.expected[path]
        fd,leaf=self._inside(path)
        try:
            raw=os.open(leaf,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK,dir_fd=fd)
            try:
                original=self._file_stamp(os.fstat(raw))
                if original[1]!=length:
                    raise ValueError("wrong staged output length")
                digest=hashlib.sha256()
                remaining=length
                while remaining:
                    chunk=os.read(raw,min(1024*1024,remaining))
                    if not chunk: raise ValueError("short staged output")
                    digest.update(chunk)
                    remaining-=len(chunk)
                if os.read(raw,1) or digest.hexdigest()!=expected or self._file_stamp(os.fstat(raw))!=original:
                    raise ValueError("wrong staged output bytes")
            finally: os.close(raw)
        finally: os.close(fd)
        self.verified[path]=original

    def _check_stage(self):
        st=os.stat(self.stage,dir_fd=self.parent,follow_symlinks=False)
        _assert_private(st)
        if _identity(st)!=self.stage_id:
            raise ValueError("wrong staging directory identity")

    def _verify_tree(self,fd,prefix=()):
        children=self.tree[prefix]
        seen=set()
        with os.scandir(fd) as entries:
            for entry in entries:
                name=entry.name
                if name in seen or name not in children:
                    raise ValueError("unexpected staged entry")
                seen.add(name)
                path=prefix+(name,)
                st=entry.stat(follow_symlinks=False)
                if children[name]=="file":
                    if self._file_stamp(st)!=self.verified["/".join(path)]:
                        raise ValueError("staged output changed after verification")
                else:
                    _assert_private(st)
                    child=os.open(name,_DIRECTORY,dir_fd=fd)
                    try:
                        if _identity(os.fstat(child))!=_identity(st):
                            raise ValueError("staged directory changed during validation")
                        self._verify_tree(child,path)
                    finally: os.close(child)
        if seen!=children.keys():
            raise ValueError("expected staged entry missing")

    def commit(self):
        if self.closed or self.published or self.verified.keys()!=self.expected.keys():
            raise ValueError("cannot publish unverified outputs")
        _assert_private(os.fstat(self.parent))
        self._check_stage()
        self._verify_tree(self.root)
        _publish(self.parent,self.stage,self.target)
        self.published=True

    def __enter__(self):
        return self

    def __exit__(self,_,primary,__):
        if self.closed: return
        failures=[]
        def attempt(f):
            try: f()
            except Exception as e: failures.append(e)
        for f in self.files.values():
            if not f.closed: attempt(f.close)
        if not self.published:
            def cleanup():
                self._check_stage()
                shutil.rmtree(self.stage,dir_fd=self.parent)
            attempt(cleanup)
        attempt(lambda:os.close(self.root))
        attempt(lambda:os.close(self.parent))
        self.closed=True
        if failures:
            if primary is None: raise failures[0]
            for f in failures: primary.add_note(f"quarantine cleanup: {f!r}")
