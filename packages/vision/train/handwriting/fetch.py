"""Download the sources of `sources.py` into a folder outside the repository.

    python fetch.py <data folder>

google/fonts comes as a sparse, blob-less clone at a fixed commit; everything else is a single file. The first run
writes the SHA-256 values to `sources.lock.json` beside this file, later runs compare against it.
"""

from __future__ import annotations

import hashlib
import json
import subprocess
import sys
import tarfile
import urllib.request
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import sources as S  # noqa: E402

LOCK = HERE / "sources.lock.json"


def git(folder: Path, *args: str) -> None:
    subprocess.run(["git", "-C", str(folder), *args], check=True, stdout=subprocess.DEVNULL)


def google_fonts(data: Path) -> None:
    folder = data / "google-fonts"
    if not (folder / ".git").exists():
        folder.mkdir(parents=True, exist_ok=True)
        git(folder, "init", "-q")
        git(folder, "remote", "add", "origin", S.GOOGLE_FONTS["repo"])
    git(folder, "config", "extensions.partialClone", "origin")
    names = S.PRINT_CJK + S.PRINT_LATIN + S.HAND_CJK + S.HAND_LATIN
    patterns = [f"/{lic}/{n}/{end}" for n in dict.fromkeys(names) for lic in ("ofl", "apache") for end in ("*.ttf", "METADATA.pb", "OFL.txt", "LICENSE.txt")]
    git(folder, "config", "core.sparseCheckout", "true")
    git(folder, "config", "core.sparseCheckoutCone", "false")
    (folder / ".git" / "info" / "sparse-checkout").write_text("\n".join(patterns) + "\n")
    git(folder, "fetch", "-q", "--depth", "1", "--filter=blob:none", "origin", S.GOOGLE_FONTS["revision"])
    git(folder, "checkout", "-q", "-f", "FETCH_HEAD")
    git(folder, "sparse-checkout", "reapply")
    missing = [n for n in dict.fromkeys(names) if not list(folder.glob(f"*/{n}/*.ttf"))]
    if missing:
        print("not in this revision:", " ".join(missing))


def single_files(data: Path) -> dict[str, str]:
    sums: dict[str, str] = {}
    lock = json.loads(LOCK.read_text()) if LOCK.exists() else {}
    for name, (_role, url, _licence, _terms) in S.FILES.items():
        # every download in a folder of its own: they are data from strangers
        folder = data / "files" / name.rsplit(".", 1)[0]
        folder.mkdir(parents=True, exist_ok=True)
        path = folder / name
        if not path.exists():
            request = urllib.request.Request(url, headers={"User-Agent": "curl/8"})
            with urllib.request.urlopen(request, timeout=300) as r:
                path.write_bytes(r.read())
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        if name in lock and lock[name] != digest:
            raise SystemExit(f"{name}: expected {lock[name]}, got {digest}")
        sums[name] = digest
        if name.endswith(".zip"):
            with zipfile.ZipFile(path) as z:
                for member in z.namelist():
                    if member.lower().endswith((".ttf", ".otf")):
                        (folder / Path(member).name).write_bytes(z.read(member))
        elif name.endswith(".tgz"):
            with tarfile.open(path) as t:
                for member in t:
                    if member.isfile() and member.name.endswith(".ttf"):
                        (folder / Path(member.name).name).write_bytes(t.extractfile(member).read())
        print(f"{name:26s} {path.stat().st_size / 1e6:6.1f} MB")
    return sums


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    target = Path(sys.argv[1]).resolve()
    google_fonts(target)
    sums = single_files(target)
    if not LOCK.exists():
        LOCK.write_text(json.dumps(sums, indent=1, sort_keys=True) + "\n")
