"""What the finished network says about pages it has never seen.

    python measure.py pages <network.onnx> <folder of pages> <out folder> [--side 2240]   pages of `make.py --held-out`
    python measure.py forms <network.onnx> <hsf_page.zip> <out folder> [--writers 12]

`forms` takes real handwriting: the scanned forms of NIST Special Database 19 (hsf_page.zip, 348 MB, from
https://www.nist.gov/srd/nist-special-database-19). They are used for measuring only. Nobody has drawn the truth for
them, but forms of the same template carry the same print: laid over each other, what is black on most of them is
print, and what is black far away from it was written.

Writes one file per page with five planes after each other (darkness, truth of the writing, truth of the print,
opinion on the writing, opinion on the print) and an `index.json`; `node measure.mjs <out folder>` runs the vote of the app
over them.
"""

from __future__ import annotations

import argparse
import json
import sys
import zipfile
from collections.abc import Iterator
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import cv2  # noqa: E402
import numpy as np  # noqa: E402

SIDE = 1600  # HANDWRITING_SIDE in src/handwriting.ts
STEP = 32
TEMPLATES = ("00", "12", "40", "05")
LAID = 24  # forms laid over each other to tell the print of a template from what people wrote
Page = tuple[str, np.ndarray, np.ndarray, np.ndarray]  # name, darkness, writing, print


def shrink(planes: list[np.ndarray]) -> list[np.ndarray]:
    k = SIDE / max(planes[0].shape)
    if k >= 1:
        return planes
    size = (round(planes[0].shape[1] * k), round(planes[0].shape[0] * k))
    return [cv2.resize(p, size, interpolation=cv2.INTER_AREA) for p in planes]


def drawn(folder: Path) -> Iterator[Page]:
    """Rendered pages, photographed; three of four in high resolution and shrunk, as the app does it."""
    import make
    import photo
    from train import DPI

    g = np.random.default_rng(7)
    for n, f in enumerate(sorted(folder.glob("*.pg"))):
        page = make.load(f)
        mm = max(page["print"].shape) / DPI * 25.4
        side = SIDE if n % 4 == 3 else 1.5 * SIDE
        dark, hand, prt = shrink(list(photo.shoot(g, page, DPI, float(np.clip(side / mm * 25.4, 92, 300)), photo.MEASURING)))
        yield f.stem, dark, hand, prt


def forms(archive: Path, writers: int) -> Iterator[Page]:
    with zipfile.ZipFile(archive) as z:
        # (f0899_05.png: writer 899, template 05; the forms after writer 3000 have print where the others have a paragraph to write)
        names = sorted((n for n in z.namelist() if n.endswith(".png") and int(Path(n).stem[1:5]) < 3000), key=lambda n: Path(n).name)
        for t in TEMPLATES:
            mine = [n for n in names if n.endswith(f"_{t}.png")]
            mine = mine[:: max(1, len(mine) // LAID)][:LAID]
            black = []
            for n in mine:
                gray = cv2.imdecode(np.frombuffer(z.read(n), np.uint8), cv2.IMREAD_GRAYSCALE)
                black.append(255 - gray)
            first = black[0]
            small = lambda p: cv2.GaussianBlur(cv2.resize(p, None, fx=0.25, fy=0.25, interpolation=cv2.INTER_AREA), (0, 0), 3).astype(np.float32)  # noqa: E731
            laid, turns = [], []
            for b in black:
                b = b[: first.shape[0], : first.shape[1]]
                b = np.pad(b, ((0, first.shape[0] - b.shape[0]), (0, first.shape[1] - b.shape[1])))
                m = np.float32([[1, 0, 0], [0, 1, 0]])
                try:
                    _cc, m = cv2.findTransformECC(small(first), small(b), m, cv2.MOTION_AFFINE, (cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 200, 1e-6))
                except cv2.error:
                    continue
                m[:, 2] *= 4
                laid.append((b, m))
                turns.append(cv2.warpAffine(b, m, first.shape[::-1], flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP))
            share = np.mean([cv2.GaussianBlur(p, (0, 0), 1.5).astype(np.float32) / 255 for p in turns], 0)
            sure = cv2.dilate((share > 0.6).astype(np.uint8), np.ones((3, 3), np.uint8))
            near = cv2.dilate((share > 0.5).astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (17, 17)))
            for n, (b, m) in list(zip(mine, laid))[:: max(1, LAID // writers)][:writers]:
                # the print of this template back onto the sheet, not the sheet onto the template: its pixels stay as scanned
                back = lambda p: cv2.warpAffine(p, m, first.shape[::-1], flags=cv2.INTER_NEAREST)  # noqa: E731
                s, k = back(sure) > 0, back(near) > 0
                hand = np.where(k, 0, b).astype(np.uint8)
                prt = np.where(s, b, 0).astype(np.uint8)
                doubt = k & ~s & (b > 0)
                hand[doubt] = prt[doubt] = 128
                # the head of the form is not the same on all of them, and the name has been blacked out
                for p in (hand, prt):
                    p[: int(0.15 * p.shape[0])][b[: int(0.15 * p.shape[0])] > 0] = 128
                yield Path(n).stem, *shrink([b, hand, prt])


def main() -> None:
    a = argparse.ArgumentParser()
    a.add_argument("what", choices=["pages", "forms"])
    a.add_argument("network")
    a.add_argument("source")
    a.add_argument("out")
    a.add_argument("--writers", type=int, default=12, help="per template")
    a.add_argument("--side", type=int, default=SIDE, help="2240 for two pages side by side, which the app enlarges")
    o = a.parse_args()
    globals()["SIDE"] = o.side
    import onnxruntime as ort

    options = ort.SessionOptions()
    options.intra_op_num_threads = 4
    net = ort.InferenceSession(o.network, options, providers=["CPUExecutionProvider"])
    out = Path(o.out)
    out.mkdir(parents=True, exist_ok=True)
    index = []
    found = wrote = taken = printed = 0
    for name, dark, hand, prt in drawn(Path(o.source)) if o.what == "pages" else forms(Path(o.source), o.writers):
        h, w = dark.shape
        x = np.zeros((1, 1, -(-h // STEP) * STEP, -(-w // STEP) * STEP), np.uint8)
        x[0, 0, :h, :w] = dark
        q = net.run(None, {net.get_inputs()[0].name: x})[0][0, :, :h, :w]
        index.append({"name": name, "width": w, "height": h})
        (out / f"{name}.bin").write_bytes(np.stack([dark, hand, prt, *q]).astype(np.uint8).tobytes())
        wide = lambda p: cv2.dilate(p, np.ones((5, 5), np.uint8))  # noqa: E731
        a1 = (hand > 153) & (wide(prt) < 26) & (dark > 20)
        a2 = (prt > 191) & (wide(hand) < 26) & (dark > 20)
        says = q[0] > q[1]
        found, wrote = found + int((a1 & says).sum()), wrote + int(a1.sum())
        taken, printed = taken + int((a2 & says).sum()), printed + int(a2.sum())
    (out / "index.json").write_text(json.dumps(index))
    print(f"{len(index)} pages, pixel by pixel: {100 * found / max(1, wrote):.2f} % of the writing found, {100 * taken / max(1, printed):.2f} % of the print taken for writing")


if __name__ == "__main__":
    main()
