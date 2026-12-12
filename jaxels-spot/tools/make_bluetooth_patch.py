"""Makes installer/bluetooth.patch: the change that lets the Spot's Bluetooth scan for Bluetooth LE devices.

  py -3 -I tools/make_bluetooth_patch.py <Bluetooth.apk pulled from the Spot>

Why: the Spot's Bluetooth chip says it can filter Bluetooth LE scans itself (vendor capabilities, 16+ filters), so
Android's scan manager sends it the filter-enable command (HCI 0xFD57) before every scan. The chip never answers, the
command times out after 2 s and Android's Bluetooth aborts and restarts. With zero filters reported, the scan manager
skips every filter command and scans the plain way, filtering in software.

The patch makes AdapterProperties.getNumOfOffloadedScanFilterSupported() return 0 (6 bytes of bytecode) and then fixes
the dex header checksum and SHA-1 and the zip CRC-32 of classes.dex, so the APK keeps its size and every offset.
Android does not re-verify the signature of apps on the system partition (PackageManagerService passes skipVerify for
them), so the original signature block stays valid for the certificates it carries. ART sees the new CRC, drops the
prebuilt odex for this one app and runs it from the APK.

The installer applies it on the Spot only if the APK there is byte-for-byte the one this patch was made from, and the
uninstall zip writes the original bytes back. No copy of the Bluetooth app is shipped.
"""
import hashlib
import struct
import sys
import zipfile
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'installer' / 'bluetooth.patch'
CLASS = 'Lcom/android/bluetooth/btservice/AdapterProperties;'
METHOD = 'getNumOfOffloadedScanFilterSupported'
NEW_CODE = bytes([0x12, 0x00, 0x0f, 0x00, 0x00, 0x00])  # const/4 v0, #0 ; return v0 ; nop


def fail(message):
    sys.exit(f'make_bluetooth_patch: {message}')


def uleb(data, pos):
    value = shift = 0
    while True:
        byte = data[pos]
        pos += 1
        value |= (byte & 0x7f) << shift
        if byte < 0x80:
            return value, pos
        shift += 7


def find_method(dex):
    """Returns the file offset of the method's instructions and their size in bytes."""
    if dex[:4] != b'dex\n':
        fail('classes.dex is not a dex file')
    (string_n, string_off, type_n, type_off, _, _, _, _, method_n, method_off,
     class_n, class_off) = struct.unpack_from('<12I', dex, 0x38)

    def string(i):
        off = struct.unpack_from('<I', dex, string_off + 4 * i)[0]
        _, pos = uleb(dex, off)
        return dex[pos:dex.index(b'\0', pos)].decode('utf-8', 'replace')

    def type_name(i):
        return string(struct.unpack_from('<I', dex, type_off + 4 * i)[0])

    for c in range(class_n):
        cls, _, _, _, _, _, data_off, _ = struct.unpack_from('<8I', dex, class_off + 32 * c)
        if type_name(cls) != CLASS:
            continue
        if not data_off:
            fail(f'{CLASS} has no code')
        pos = data_off
        sizes = []
        for _ in range(4):
            n, pos = uleb(dex, pos)
            sizes.append(n)
        for _ in range(sizes[0] + sizes[1]):  # static and instance fields
            _, pos = uleb(dex, pos)
            _, pos = uleb(dex, pos)
        index = 0
        for j in range(sizes[2] + sizes[3]):  # direct then virtual methods (indices restart for the virtual list)
            if j == sizes[2]:
                index = 0
            diff, pos = uleb(dex, pos)
            _, pos = uleb(dex, pos)
            code, pos = uleb(dex, pos)
            index += diff
            name = string(struct.unpack_from('<HHI', dex, method_off + 8 * index)[2])
            if name == METHOD and code:
                regs, ins, outs, tries, _, insns = struct.unpack_from('<4H2I', dex, code)
                return code + 16, insns * 2
        fail(f'{CLASS} has no {METHOD}')
    fail(f'{CLASS} is not in classes.dex')


def octal(data):
    return ''.join(f'\\{b:03o}' for b in data)


def main():
    if len(sys.argv) != 2:
        fail('usage: make_bluetooth_patch.py <Bluetooth.apk>')
    apk_path = Path(sys.argv[1])
    apk = bytearray(apk_path.read_bytes())
    with zipfile.ZipFile(apk_path) as z:
        info = z.getinfo('classes.dex')
        if info.compress_type != zipfile.ZIP_STORED:
            fail('classes.dex is compressed in this APK; the in-place patch needs it stored')
        if info.flag_bits & 0x08:
            fail('classes.dex has a data descriptor; not handled')
    name_len, extra_len = struct.unpack_from('<HH', apk, info.header_offset + 26)
    start = info.header_offset + 30 + name_len + extra_len
    dex = bytearray(apk[start:start + info.file_size])
    if zlib.crc32(dex) != info.CRC:
        fail('classes.dex does not match its CRC')

    code, size = find_method(bytes(dex))
    old_code = bytes(dex[code:code + size])
    if size != 6 or old_code[0] != 0x52 or old_code[1] != 0x10 or old_code[4:6] != b'\x0f\x00':
        fail(f'{METHOD} is not the expected "iget v0, v1, field; return v0" ({old_code.hex()})')
    dex[code:code + size] = NEW_CODE
    dex[12:32] = hashlib.sha1(dex[32:]).digest()
    dex[8:12] = struct.pack('<I', zlib.adler32(dex[12:]))
    crc = zlib.crc32(dex)

    # The CRC sits in the local header and in the central directory entry.
    eocd = apk.rindex(b'PK\x05\x06')
    cd_off = struct.unpack_from('<I', apk, eocd + 16)[0]
    pos = cd_off
    central = None
    while apk[pos:pos + 4] == b'PK\x01\x02':
        n, m, k = struct.unpack_from('<HHH', apk, pos + 28)
        if apk[pos + 46:pos + 46 + n] == b'classes.dex':
            central = pos
            break
        pos += 46 + n + m + k
    if central is None:
        fail('classes.dex is not in the central directory')

    edits = [
        (start + code, NEW_CODE),
        (start + 8, bytes(dex[8:32])),
        (info.header_offset + 14, struct.pack('<I', crc)),
        (central + 16, struct.pack('<I', crc)),
    ]
    before = hashlib.sha256(apk).hexdigest()
    lines = []
    for off, new in edits:
        old = bytes(apk[off:off + len(new)])
        apk[off:off + len(new)] = new
        lines.append(f'at {off} {octal(old)} {octal(new)}')
    after = hashlib.sha256(apk).hexdigest()

    OUT.write_text(
        '# Lets the Echo Spot scan for Bluetooth LE devices: made by tools/make_bluetooth_patch.py, applied by update-binary.\n'
        f'# Bluetooth.apk of LineageOS 18.1 rook, {apk_path.stat().st_size} bytes. Each "at" line: offset, original bytes, new bytes.\n'
        f'size {len(apk)}\nfrom {before}\nto {after}\n' + '\n'.join(lines) + '\n', newline='\n')
    print(f'{OUT.relative_to(ROOT)}: {METHOD} at dex {code:#x}, {len(edits)} edits, {before[:12]} -> {after[:12]}')


if __name__ == '__main__':
    main()
