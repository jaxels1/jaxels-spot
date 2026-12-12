"""Makes installer/bluetooth.patch and installer/bluetooth-vendor.patch: the changes that let the Spot's Bluetooth scan
for Bluetooth LE devices.

  py -3 -I tools/make_bluetooth_patch.py <Bluetooth.apk> <libbt-vendor.so>   (both pulled from the Spot)

Why: the Spot's Bluetooth is a Broadcom BCM43569A2 on a UART. LineageOS' Broadcom vendor library puts it in UART sleep
mode 1 (it sleeps when idle and is woken through its BT_WAKE pin), but the Spot has no driver through which that library
can drive BT_WAKE. So the first command after a quiet spell never reaches an awake chip, times out after 2 s, and
Android's Bluetooth aborts and restarts: every Bluetooth LE scan did that (first on the filter command 0xFD57, then,
without filters, on LE Set Scan Parameters 0x200B).

bluetooth-vendor.patch sets the library's lpm_param.sleep_mode to 0 (1 byte), so the sleep-mode command it sends tells
the chip never to sleep, which is how other drivers of this chip run it. The byte is found by following hw_lpm_enable's
PC-relative load to the 12-byte lpm_param in .data and checked against the library's defaults.

bluetooth.patch also has the scan manager skip the chip's own scan filters (one vendor command fewer per scan): with
zero filters reported it scans the plain way and filters in software.

The patch makes AdapterProperties.getNumOfOffloadedScanFilterSupported() return 0 (6 bytes of bytecode) and then fixes
the dex header checksum and SHA-1 and the zip CRC-32 of classes.dex, so the APK keeps its size and every offset.
Android does not re-verify the signature of apps on the system partition (PackageManagerService passes skipVerify for
them), so the original signature block stays valid for the certificates it carries. ART sees the new CRC, drops the
prebuilt odex for this one app and runs it from the APK.

The installer applies each patch on the Spot only if the file there is byte-for-byte the one it was made from, and the
uninstall zip writes the original bytes back. No copy of either file is shipped.
"""
import hashlib
import struct
import sys
import zipfile
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'installer' / 'bluetooth.patch'
VENDOR_OUT = ROOT / 'installer' / 'bluetooth-vendor.patch'
LPM_DEFAULTS = bytes([1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0])  # sleep mode 1 (UART + BT_WAKE), thresholds, polarities...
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


def write_patch(out, target, path, data, edits, what):
    data = bytearray(data)
    before = hashlib.sha256(data).hexdigest()
    lines = []
    for off, new in edits:
        old = bytes(data[off:off + len(new)])
        data[off:off + len(new)] = new
        lines.append(f'at {off} {octal(old)} {octal(new)}')
    after = hashlib.sha256(data).hexdigest()
    out.write_text(
        f'# {what}: made by tools/make_bluetooth_patch.py, applied by update-binary.\n'
        f'# {target} of LineageOS 18.1 rook, {len(data)} bytes. Each "at" line: offset, original bytes, new bytes.\n'
        f'path {path}\nsize {len(data)}\nfrom {before}\nto {after}\n' + '\n'.join(lines) + '\n', newline='\n')
    print(f'{out.relative_to(ROOT)}: {len(edits)} edits, {before[:12]} -> {after[:12]}')


def vendor_edit(lib):
    """The file offset of lpm_param.sleep_mode, found from hw_lpm_enable's code."""
    if lib[:4] != b'\x7fELF' or lib[4] != 1:
        fail('libbt-vendor.so is not a 32-bit ELF')
    shoff, = struct.unpack_from('<I', lib, 0x20)
    ent, num, strx = struct.unpack_from('<HHH', lib, 0x2e)
    secs = [struct.unpack_from('<10I', lib, shoff + i * ent) for i in range(num)]
    so = secs[strx][4]
    named = {lib[so + s[0]:lib.index(b'\0', so + s[0])].decode(): s for s in secs}
    dyn, dstr, text, data = named['.dynsym'], named['.dynstr'], named['.text'], named['.data']
    func = None
    for i in range(dyn[5] // 16):
        nm, val, size, info, _, _ = struct.unpack_from('<IIIBBH', lib, dyn[4] + 16 * i)
        if lib[dstr[4] + nm:lib.index(b'\0', dstr[4] + nm)] == b'hw_lpm_enable':
            func = (val & ~1, size)
    if not func:
        fail('libbt-vendor.so has no hw_lpm_enable')
    delta = text[4] - text[3]
    targets = set()
    for pc in range(func[0], func[0] + func[1], 2):
        hw, = struct.unpack_from('<H', lib, pc + delta)
        if hw & 0xff78 != 0x4478:  # ADD Rd, PC
            continue
        rd = (hw & 7) | ((hw >> 4) & 8)
        for back in range(2, 40, 2):  # the LDR Rd, [PC, #imm] that loaded its offset
            h2, = struct.unpack_from('<H', lib, pc - back + delta)
            if h2 >> 11 == 0b01001 and (h2 >> 8) & 7 == rd:
                lit, = struct.unpack_from('<I', lib, ((pc - back + 4) & ~3) + (h2 & 0xff) * 4 + delta)
                targets.add((pc + 4 + lit) & 0xffffffff)
                break
    found = [t for t in targets if data[3] <= t < data[3] + data[5]]
    if len(found) != 1:
        fail(f'hw_lpm_enable does not read exactly one .data address ({[hex(t) for t in targets]})')
    off = found[0] - data[3] + data[4]
    if lib[off:off + 12] != LPM_DEFAULTS:
        fail(f'lpm_param is not the expected defaults ({lib[off:off + 12].hex()})')
    return off


def main():
    if len(sys.argv) != 3:
        fail('usage: make_bluetooth_patch.py <Bluetooth.apk> <libbt-vendor.so>')
    lib = Path(sys.argv[2]).read_bytes()
    write_patch(VENDOR_OUT, 'libbt-vendor.so', 'VENDOR:lib/libbt-vendor.so', lib, [(vendor_edit(lib), b'\x00')],
                "Keeps the Spot's Bluetooth chip awake (UART sleep mode off)")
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
    write_patch(OUT, 'Bluetooth.apk', 'SYS:app/Bluetooth/Bluetooth.apk', apk, edits,
                "Has the Spot's Bluetooth scan without the chip's own filters")


if __name__ == '__main__':
    main()
