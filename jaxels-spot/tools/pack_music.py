"""Packs home-server/music (app.py, Dockerfile) into add-music.sh and setup-proxmox.sh, between their
"# music payload begins" and "# music payload ends" lines, as base64 of a .tar.gz: a short paste for the Proxmox Shell.
Run it after changing anything in home-server/music. Usage: py -3 -I jaxels-spot/tools/pack_music.py (from outputs/)."""
import base64
import gzip
import io
import pathlib
import tarfile

HOME = pathlib.Path(__file__).resolve().parent.parent / 'home-server'
FILES = ['app.py', 'Dockerfile']


def pack():
    raw = io.BytesIO()
    with tarfile.open(fileobj=raw, mode='w', format=tarfile.USTAR_FORMAT) as tar:
        for name in FILES:
            data = (HOME / 'music' / name).read_bytes().replace(b'\r\n', b'\n')
            info = tarfile.TarInfo(name)
            info.size, info.mode, info.mtime, info.uname, info.gname = len(data), 0o644, 0, 'root', 'root'
            tar.addfile(info, io.BytesIO(data))
    packed = gzip.compress(raw.getvalue(), compresslevel=9, mtime=0)
    text = base64.b64encode(packed).decode()
    return [text[i:i + 100] for i in range(0, len(text), 100)]


def main():
    lines = pack()
    for script in ['add-music.sh', 'setup-proxmox.sh']:
        path = HOME / script
        old = path.read_text(encoding='utf-8').split('\n')
        start = next(i for i, line in enumerate(old) if line.strip() == '# music payload begins')
        end = next(i for i, line in enumerate(old) if line.strip() == '# music payload ends')
        new = old[:start + 1] + lines + old[end:]
        path.write_bytes('\n'.join(new).encode())
        print(f'{script}: {len(lines)} lines of payload')


if __name__ == '__main__':
    main()
