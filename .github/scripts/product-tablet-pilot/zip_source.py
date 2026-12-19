"""Bounded framing check on a held, caller-isolated controlled inner ZIP32."""
import os
import stat
import struct
from helper import _require,MAX_FILES,MAX_RAW_BYTES

def scan_zip32(fd,expected_count,max_size):
    _require(type(expected_count) is int and 0<expected_count<=MAX_FILES and
             type(max_size) is int and 0<max_size<=MAX_RAW_BYTES+2*1024*1024,
             'invalid controlled ZIP quota')
    info=os.fstat(fd)
    size=info.st_size
    _require(stat.S_ISREG(info.st_mode) and 22<=size<=max_size,'unsupported file or raw input cap')
    def at(offset,count):
        _require(0<=offset<=size-count,'read outside archive')
        data=os.pread(fd,count,offset)
        _require(len(data)==count,'short archive framing')
        return data
    end=size-22
    tag,disk,cd_disk,on_disk,count,cd_size,offset,comment=struct.unpack('<4s4H2LH',at(end,22))
    _require(tag==b'PK\x05\x06' and disk==cd_disk==comment==0 and
             on_disk==count==expected_count and offset+cd_size==end,
             'unsupported inner ZIP framing or unexpected count')
    for _ in range(count):
        _require(offset+46<=end,'truncated central directory')
        entry=at(offset,46)
        _require(entry.startswith(b'PK\x01\x02'),'invalid central header')
        name,extra,comment=struct.unpack_from('<3H',entry,28)
        _require(0<name<=2048 and extra==comment==0,'unexpected central entry fields')
        offset+=46+name
    _require(offset==end,'unlisted central records')
    return size
