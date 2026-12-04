"""Builds the Node.js runtime that the jaxels launcher runs on the Echo Spot (32-bit ARM, Android 11).

The runtime is Termux's Node.js LTS build plus the libraries it links against. Android only installs files named
lib*.so from an app's lib/<abi>/ folder, and only those may be executed, so every file is renamed to a unique
lib*.so name (libjx…, never clashing with Android's own libcrypto, libz or ICU) and the references between them are
rewritten in place. DT_RUNPATH becomes $ORIGIN so each file finds the others in its own folder.

Usage:
  py -3 -I tools/node_runtime.py build <debs-dir> <out-dir>
  py -3 -I tools/node_runtime.py fetch <debs-dir>     (downloads the pinned packages while Termux still serves them)
"""
import hashlib, io, json, lzma, os, struct, sys, tarfile, urllib.request

TERMUX = 'https://packages.termux.dev/apt/termux-main/'
PACKAGES = {  # file name: (pool path, SHA-256)
    'nodejs-lts_24.23.0_arm.deb': ('pool/main/n/nodejs-lts/nodejs-lts_24.23.0_arm.deb', 'd502a1aeb646a9f1f149852cb9a90afa6ce191a2fb50a3bb14b5aec2adc55699'),
    'libc++_30_arm.deb': ('pool/main/libc/libc++/libc++_30_arm.deb', '5d4e4dfea77402c0b3ee05b6cb4c73108bb69cc149e2d3a73d4ec6ee6919fd16'),
    'openssl_3.6.5_arm.deb': ('pool/main/o/openssl/openssl_1%3A3.6.5_arm.deb', '4271df34c1cad73da0143b6d9013df4b80a4f6fc4d8a107f4069ef864606e0a9'),
    'c-ares_1.34.9_arm.deb': ('pool/main/c/c-ares/c-ares_1.34.9_arm.deb', '6c9b77ed08a606c854ea73875f7fb8ae389f7752b49e2b473d589a418ce222d1'),
    'libicu_79.1_arm.deb': ('pool/main/libi/libicu/libicu_79.1_arm.deb', '0cd8ea9a4719da20e8ddeb05a3901c510880c56536ce7ea80b10609fb2933c7b'),
    'libsqlite_3.54.1-2_arm.deb': ('pool/main/libs/libsqlite/libsqlite_3.54.1-2_arm.deb', 'cd0169da8570cf231c544b2c0bb42aff12ae5077aee767e72bc645f0a907e4d9'),
    'zlib_1.4_arm.deb': ('pool/main/z/zlib/zlib_1.4_arm.deb', 'a04f6ce4f36749b49a7ee0432e6fe3f235bdde95ed53f6b9f86138d58fbdc816'),
}
PREFIX = './data/data/com.termux/files/usr/'
# Installed file name on the Spot: (package, path inside the package)
FILES = {
    'libjxnode.so': ('nodejs-lts_24.23.0_arm.deb', 'bin/node'),
    'libc++_shared.so': ('libc++_30_arm.deb', 'lib/libc++_shared.so'),
    'libjxcrypto.so': ('openssl_3.6.5_arm.deb', 'lib/libcrypto.so.3'),
    'libjxssl.so': ('openssl_3.6.5_arm.deb', 'lib/libssl.so.3'),
    'libcares.so': ('c-ares_1.34.9_arm.deb', 'lib/libcares.so'),
    'libjxicudata.so': ('libicu_79.1_arm.deb', 'lib/libicudata.so.79.1'),
    'libjxicuuc.so': ('libicu_79.1_arm.deb', 'lib/libicuuc.so.79.1'),
    'libjxicui18n.so': ('libicu_79.1_arm.deb', 'lib/libicui18n.so.79.1'),
    'libsqlite3.so': ('libsqlite_3.54.1-2_arm.deb', 'lib/libsqlite3.so.3.54.1'),
    'libjxz.so': ('zlib_1.4_arm.deb', 'lib/libz.so.1.4'),
}
# Library names as they appear in DT_NEEDED and DT_SONAME, and what they become. Each new name is no longer than the old.
RENAMES = {
    'libz.so.1': 'libjxz.so', 'libcrypto.so.3': 'libjxcrypto.so', 'libssl.so.3': 'libjxssl.so',
    'libicudata.so.79': 'libjxicudata.so', 'libicuuc.so.79': 'libjxicuuc.so', 'libicui18n.so.79': 'libjxicui18n.so',
}
SYSTEM = {'libc.so', 'libm.so', 'libdl.so', 'liblog.so'}
RUNPATH = '$ORIGIN'

NOTICES = {  # package: its license file, or None where LINKED_NOTICES explains (the file is a link or empty)
    'nodejs-lts_24.23.0_arm.deb': 'share/doc/nodejs-lts/copyright',
    'openssl_3.6.5_arm.deb': None,
    'libicu_79.1_arm.deb': None,
    'c-ares_1.34.9_arm.deb': 'share/doc/c-ares/copyright',
    'zlib_1.4_arm.deb': 'share/doc/zlib/copyright',
    'libsqlite_3.54.1-2_arm.deb': None,
    'libc++_30_arm.deb': None,
}

LINKED_NOTICES = {
    'openssl_3.6.5_arm.deb': 'OpenSSL 3 is under the Apache License, Version 2.0. The full license text is in the Node.js\n'
                             'license above, in the section "OpenSSL, located at deps/openssl".',
    'libicu_79.1_arm.deb': 'ICU is under the Unicode License v3. The full license text is in the Node.js license above, in\n'
                           'the section "ICU, located at deps/icu-small". (Termux\'s own copy of the ICU license file is empty.)',
    'libsqlite_3.54.1-2_arm.deb': 'SQLite is in the public domain: https://sqlite.org/copyright.html',
    'libc++_30_arm.deb': 'libc++ (libc++_shared.so) is part of the LLVM Project, under the Apache License v2.0 with LLVM\n'
                         'Exceptions; older portions are under the University of Illinois/NCSA Open Source License.\n'
                         'Full license texts: https://github.com/llvm/llvm-project/blob/main/libcxx/LICENSE.TXT',
}

def sha256(data): return hashlib.sha256(data).hexdigest()

def fetch(folder):
    os.makedirs(folder, exist_ok=True)
    for name, (path, digest) in PACKAGES.items():
        target = os.path.join(folder, name)
        if os.path.exists(target) and sha256(open(target, 'rb').read()) == digest: continue
        data = urllib.request.urlopen(TERMUX + path, timeout=120).read()
        if sha256(data) != digest: raise SystemExit(f'{name}: checksum mismatch')
        open(target, 'wb').write(data)
        print('fetched', name)

def ar_members(data):
    if data[:8] != b'!<arch>\n': raise ValueError('not a .deb (ar) archive')
    at = 8
    while at + 60 <= len(data):
        header = data[at:at + 60]; name = header[:16].decode().strip().rstrip('/'); size = int(header[48:58])
        yield name, data[at + 60:at + 60 + size]
        at += 60 + size + (size & 1)

def package_file(folder, deb, path):
    data = open(os.path.join(folder, deb), 'rb').read()
    if sha256(data) != PACKAGES[deb][1]: raise SystemExit(f'{deb}: checksum mismatch')
    payload = dict(ar_members(data))['data.tar.xz']
    with tarfile.open(fileobj=io.BytesIO(lzma.decompress(payload))) as archive:
        member = archive.getmember(PREFIX + path)
        if not member.isfile(): raise SystemExit(f'{deb}:{path} is not a regular file')
        return archive.extractfile(member).read()

def package_doc(folder, deb, path):
    """A license file from a package, following symlinks inside it (some point at a shared license)."""
    data = open(os.path.join(folder, deb), 'rb').read()
    if sha256(data) != PACKAGES[deb][1]: raise SystemExit(f'{deb}: checksum mismatch')
    with tarfile.open(fileobj=io.BytesIO(lzma.decompress(dict(ar_members(data))['data.tar.xz']))) as archive:
        name = PREFIX + path
        for _ in range(8):
            member = archive.getmember(name)
            if member.isfile(): return archive.extractfile(member).read()
            if not member.issym(): break
            name = './' + os.path.normpath(os.path.join(os.path.dirname(name), member.linkname)).replace(os.sep, '/').lstrip('./')
            if member.linkname.startswith('/'): name = '.' + member.linkname
        raise SystemExit(f'{deb}:{path} does not lead to a regular file')

def patch(data, label):
    """Rewrites DT_NEEDED / DT_SONAME / DT_RUNPATH strings of a 32-bit little-endian ELF in place."""
    data = bytearray(data)
    if data[:4] != b'\x7fELF' or data[4] != 1 or data[5] != 1: raise SystemExit(f'{label}: not a 32-bit little-endian ELF')
    phoff, = struct.unpack_from('<I', data, 28); phentsize, phnum = struct.unpack_from('<HH', data, 42)
    loads, dynamic = [], None
    for i in range(phnum):
        p_type, p_offset, p_vaddr, _, p_filesz, *_ = struct.unpack_from('<8I', data, phoff + i * phentsize)
        if p_type == 1: loads.append((p_vaddr, p_offset, p_filesz))
        if p_type == 2: dynamic = (p_offset, p_filesz)
    def offset(vaddr):
        for v, o, s in loads:
            if v <= vaddr < v + s: return vaddr - v + o
        raise SystemExit(f'{label}: address {vaddr:#x} outside loaded segments')
    entries = []
    for i in range(0, dynamic[1], 8):
        tag, value = struct.unpack_from('<iI', data, dynamic[0] + i)
        if tag == 0: break
        entries.append((tag, value))
    table = dict((t, v) for t, v in entries)
    strtab, strsz = offset(table[5]), table[10]
    def text(at): return bytes(data[strtab + at:data.index(b'\0', strtab + at)]).decode()
    # Every string offset the dynamic linker reads, so a rewrite never corrupts a string sharing the same bytes.
    used = {v for t, v in entries if t in (1, 14, 15, 29)}
    shoff, = struct.unpack_from('<I', data, 32); shentsize, shnum = struct.unpack_from('<HH', data, 46)
    symbols = 0
    for i in range(shnum if shoff else 0):  # .dynsym names (SHT_DYNSYM = 11)
        _, sh_type, _, _, sh_offset, sh_size, _, _, _, sh_entsize = struct.unpack_from('<10I', data, shoff + i * shentsize)
        if sh_type == 11 and sh_entsize:
            symbols += sh_size // sh_entsize
            used |= {struct.unpack_from('<I', data, sh_offset + j * sh_entsize)[0] for j in range(sh_size // sh_entsize)}
    if not symbols: raise SystemExit(f'{label}: no section headers to find symbol names')
    if 0x6ffffffe in table:  # DT_VERNEED: vn_file and vna_name
        at = offset(table[0x6ffffffe])
        for _ in range(table.get(0x6fffffff, 0)):
            _, vn_cnt, vn_file, vn_aux, vn_next = struct.unpack_from('<HHIII', data, at); used.add(vn_file)
            aux = at + vn_aux
            for _ in range(vn_cnt):
                _, _, _, vna_name, vna_next = struct.unpack_from('<IHHII', data, aux); used.add(vna_name); aux += vna_next
            if not vn_next: break
            at += vn_next
    changes = []
    for tag, value in entries:
        if tag in (1, 14):
            old = text(value)
            if old in RENAMES: changes.append((value, old, RENAMES[old]))
            elif tag == 1 and old not in SYSTEM and old not in FILES: raise SystemExit(f'{label}: unexpected dependency {old}')
        elif tag in (15, 29):
            changes.append((value, text(value), RUNPATH))
    for at, old, new in {c[0]: c for c in changes}.values():
        if len(new) > len(old): raise SystemExit(f'{label}: {new} is longer than {old}')
        inside = [u for u in used if at < u < at + len(old)]
        if inside: raise SystemExit(f'{label}: another string shares the bytes of {old}')
        data[strtab + at:strtab + at + len(old)] = new.encode() + b'\0' * (len(old) - len(new))
    return bytes(data), [f'{old} -> {new}' for _, old, new in changes]

def build(folder, out):
    os.makedirs(out, exist_ok=True)
    manifest = {'node': '24.23.0 (Termux nodejs-lts, arm)', 'files': {}}
    for name, (deb, path) in FILES.items():
        data, changes = patch(package_file(folder, deb, path), name)
        open(os.path.join(out, name), 'wb').write(data)
        manifest['files'][name] = {'from': f'{deb}:{path}', 'sha256': sha256(data), 'size': len(data), 'rewrites': changes}
    open(os.path.join(out, 'runtime.json'), 'w').write(json.dumps(manifest, indent=2))
    # The runtime is redistributed in the APK and the flash zip, so each package's license goes with it.
    notices = ['Third-party software in the jaxels Echo Spot runtime (Node.js and the libraries it links).',
               'Built by the Termux project for Android (arm); unmodified apart from renamed library files.', '']
    for deb, doc in NOTICES.items():
        text = LINKED_NOTICES[deb] if doc is None else package_doc(folder, deb, doc).decode('utf-8', 'replace').strip()
        notices += ['=' * 78, deb if doc is None else f'{deb}  ({doc})', '=' * 78, text, '']
    open(os.path.join(out, 'THIRD_PARTY_NOTICES.txt'), 'w', encoding='utf-8', newline=chr(10)).write(chr(10).join(notices))
    print(json.dumps(manifest, indent=2))

if __name__ == '__main__':
    if len(sys.argv) >= 3 and sys.argv[1] == 'fetch': fetch(sys.argv[2])
    elif len(sys.argv) >= 4 and sys.argv[1] == 'build': build(sys.argv[2], sys.argv[3])
    else: raise SystemExit(__doc__)
