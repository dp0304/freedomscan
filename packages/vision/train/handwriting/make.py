"""Render training pages.

    python make.py <data folder> <output folder> <first seed> <count> [--held-out] [--jobs N]
                   [--lettering share of the hands that write like print] [--kai share of the Chinese styles in Kai]
                   [--kinds exam,work,notes]

Every page is one zstd-packed file with its five planes; the seed is the name. Pages of the held-out fonts are only
for measuring.
"""

from __future__ import annotations

import argparse
import json
import multiprocessing as mp
import os
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import numpy as np  # noqa: E402
import zstandard  # noqa: E402

PLANES = ("print", "print_cover", "hand", "hand_cover", "tint")


def save(path: Path, planes: dict[str, np.ndarray]) -> None:
    h, w = planes["print"].shape
    head = json.dumps({"h": h, "w": w}).encode()
    body = b"".join(planes[k].tobytes() for k in PLANES)
    tmp = path.with_suffix(".tmp")
    tmp.write_bytes(len(head).to_bytes(4, "little") + head + zstandard.ZstdCompressor(level=3).compress(body))
    os.replace(tmp, path)


def load(path: Path) -> dict[str, np.ndarray]:
    raw = path.read_bytes()
    n = int.from_bytes(raw[:4], "little")
    head = json.loads(raw[4 : 4 + n])
    a = np.frombuffer(zstandard.ZstdDecompressor().decompress(raw[4 + n :]), np.uint8).reshape(len(PLANES), head["h"], head["w"])
    return {k: a[i] for i, k in enumerate(PLANES)}


_lib = None
_kinds: tuple[str, ...] = ()


def _start(data: str, held_out: bool, lettering: float | None, kai: float | None, kinds: tuple[str, ...]) -> None:
    global _lib, _kinds
    os.nice(8)
    import cv2

    import pages
    import sheet
    from glyphs import Library

    cv2.setNumThreads(1)
    if lettering is not None:
        pages.NEAT = lettering
    if kai is not None:
        sheet.KAI = kai
    _lib, _kinds = Library(Path(data), held_out), kinds


def _one(job: tuple[int, str]) -> tuple[int, str | None]:
    seed, out = job
    path = Path(out) / f"{seed:07d}.pg"
    if path.exists():
        return seed, None
    from pages import make

    try:
        save(path, make(seed, _lib, _kinds))
        return seed, None
    except Exception as e:  # one bad page must not stop ten thousand
        return seed, f"{type(e).__name__}: {e}"


if __name__ == "__main__":
    a = argparse.ArgumentParser()
    a.add_argument("data")
    a.add_argument("out")
    a.add_argument("first", type=int)
    a.add_argument("count", type=int)
    a.add_argument("--held-out", action="store_true")
    a.add_argument("--jobs", type=int, default=5)
    a.add_argument("--lettering", type=float)
    a.add_argument("--kai", type=float)
    a.add_argument("--kinds", default="")
    o = a.parse_args()
    Path(o.out).mkdir(parents=True, exist_ok=True)
    t = time.time()
    bad = 0
    with mp.get_context("spawn").Pool(o.jobs, _start, (o.data, o.held_out, o.lettering, o.kai, tuple(filter(None, o.kinds.split(",")))), maxtasksperchild=400) as pool:
        for i, (seed, err) in enumerate(pool.imap_unordered(_one, ((s, o.out) for s in range(o.first, o.first + o.count)), chunksize=4)):
            if err:
                bad += 1
                print(seed, err, flush=True)
            if (i + 1) % 500 == 0:
                print(f"{i + 1} pages, {time.time() - t:.0f} s", flush=True)
    print(f"done: {o.count} pages, {bad} failed, {time.time() - t:.0f} s")
