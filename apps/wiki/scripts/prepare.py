"""
Prepares what the server needs to know about an edition: run once per edition.

    python3 scripts/prepare.py <package url> <enwiki image.sql.gz> <work folder>

- edition/guide.gz        path of every 512th entry of the package, so any
                          article is found with two or three small reads
- edition/local-files.gz  files stored on the English Wikipedia itself, which
                          are mostly non-free and must not be stored on chain
- edition/edition.json    where the package is, and how many articles it has

Only the directory of the package is downloaded, about 2.4 GB of 130 GB.
"""

import gzip
import hashlib
import json
import mmap
import re
import struct
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "edition"
STEP = 512  # GUIDE_STEP in server/zim.ts
CHUNK = 16_000_000
REDIRECT = 0xFFFF
AGENT = {"User-Agent": "wiki-edition-builder/1.0"}


def fetch(url, start, size):
    request = urllib.request.Request(url, headers={**AGENT, "Range": f"bytes={start}-{start + size - 1}"})
    for attempt in range(6):
        try:
            with urllib.request.urlopen(request, timeout=120) as r:
                body = r.read()
            if r.status == 206 and len(body) == size:
                return body
        except OSError as e:
            print("again:", e, file=sys.stderr)
    raise SystemExit(f"could not read {url} at {start}")


def directory(url, work):
    """Download the end of the package, where the directory is."""
    head = struct.unpack_from("<IHH16sIIQQQQIIQ", fetch(url, 0, 80), 0)
    count, paths, end = head[4], head[6], head[12]
    # The entries are one block, in the same order as the list of paths.
    start = struct.unpack("<Q", fetch(url, paths, 8))[0]
    target = work / "directory.bin"
    if not target.exists() or target.stat().st_size != end - start:
        with open(target, "wb") as f:
            f.truncate(end - start)
        with open(target, "r+b") as f, ThreadPoolExecutor(3) as pool:
            offsets = range(start, end, CHUNK)
            for at, body in zip(offsets, pool.map(lambda a: fetch(url, a, min(CHUNK, end - a)), offsets)):
                f.seek(at - start)
                f.write(body)
    return target, start, count, paths


def read_directory(path, start, count, paths):
    """The guide, and how many pages of each type there are outside Category:, Portal: and the like."""
    guide = []
    pages = {}
    outside = re.compile(rb"_|(?:Category|File|Portal|Template|Help|Wikipedia|Module|Draft|User|Talk|MediaWiki):")
    with open(path, "rb") as f:
        data = mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ)
        for rank, (offset,) in enumerate(struct.iter_unpack("<Q", data[paths - start : paths - start + 8 * count])):
            at = offset - start
            mime = data[at] | data[at + 1] << 8
            begin = at + (12 if mime == REDIRECT else 16)
            if rank % STEP == 0:
                guide.append(chr(data[at + 3]) + data[begin : data.find(b"\0", begin)].decode())
            if mime != REDIRECT and not outside.match(data, begin):
                pages[mime] = pages.get(mime, 0) + 1
    return guide, pages


def local_files(path):
    row = re.compile(rb"^\('((?:[^'\\]|\\.)*)',\d+,")
    hashes = set()
    with gzip.open(path) as f:
        for line in f:
            m = row.match(line)
            if m:
                hashes.add(hashlib.sha1(re.sub(rb"\\(.)", rb"\1", m.group(1))).digest()[:4])
    if len(hashes) < 100_000:
        raise SystemExit(f"only {len(hashes)} files found: is this the image table?")
    return b"".join(sorted(hashes))


def write_gz(name, body):
    with open(OUT / name, "wb") as f, gzip.GzipFile("", "wb", 9, f, mtime=0) as z:
        z.write(body)
    print(name, (OUT / name).stat().st_size)


def main(url, image_table, work):
    OUT.mkdir(exist_ok=True)
    work = Path(work)
    work.mkdir(exist_ok=True)
    path, start, count, paths = directory(url, work)
    mime_names = fetch(url, 80, 4000).split(b"\0\0")[0].decode().split("\0")
    guide, pages = read_directory(path, start, count, paths)
    articles = sum(n for m, n in pages.items() if m != REDIRECT and mime_names[m] == "text/html")
    write_gz("guide.gz", "\n".join(guide).encode())
    write_gz("local-files.gz", local_files(image_table))
    name = url.rsplit("/", 1)[-1]
    edition = re.search(r"\d{4}-\d{2}", name).group(0)
    size = int(urllib.request.urlopen(urllib.request.Request(url, headers=AGENT, method="HEAD")).headers["Content-Length"])
    info = {"edition": edition, "package": name, "url": url, "bytes": size, "articles": articles}
    (OUT / "edition.json").write_text(json.dumps(info, indent=2) + "\n")
    print(info)


if __name__ == "__main__":
    main(*sys.argv[1:])
