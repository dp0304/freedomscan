"""Train the network on rendered pages.

    python train.py <run folder> <pages folder>… [--steps N] [--from checkpoint.pt] [--lr 2e-3]

Every picture is new: workers take a random page, photograph it (photo.py) and cut squares out of it. The checkpoint
holds the running mean of the weights, which is what gets exported.
"""

from __future__ import annotations

import argparse
import copy
import json
import math
import os
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import numpy as np  # noqa: E402
import torch  # noqa: E402
from torch.nn import functional as F  # noqa: E402
from torch.utils.data import DataLoader, IterableDataset, get_worker_info  # noqa: E402

DPI = 210
SIDE = 512


class Tiles(IterableDataset):
    """Endless squares: 3×S×S uint8 (darkness, cover of the writing, cover of the print)."""

    def __init__(self, folders: list[str], seed: int, side: int = SIDE, per_page: int = 6) -> None:
        self.folders, self.seed, self.side, self.per_page = folders, seed, side, per_page

    def __iter__(self):
        import cv2

        import make
        import photo

        cv2.setNumThreads(1)
        os.nice(5)
        info = get_worker_info()
        g = np.random.default_rng([self.seed, info.id if info else 0, int(time.time())])
        shelf: list[np.ndarray] = []
        count = 0
        while True:
            if count % 200 == 0:  # pages may still be drawn while the training runs
                shares = [(sorted(Path(f.split("=")[0]).glob("*.pg")), float(f.split("=")[1]) if "=" in f else 1.0) for f in self.folders]
                weight = np.array([len(p) * w for p, w in shares], np.float64)
                weight /= weight.sum()
            count += 1
            files = shares[int(g.choice(len(shares), p=weight))][0]
            try:
                page = make.load(files[int(g.integers(len(files)))])
            except Exception:
                continue
            h, w = page["print"].shape
            mm = max(h, w) / DPI * 25.4
            # the app shrinks pages to a fixed long side, so the scale follows from the size of the paper
            side = float(g.choice([1600, 1920, g.uniform(1200, 2300)], p=[0.35, 0.25, 0.4]))
            if mm > 350:  # two pages side by side: the app enlarges them, their letters are small even so
                side = float(g.choice([2240, 1600, g.uniform(1500, 2900)], p=[0.45, 0.15, 0.4]))
            dpi = float(np.clip(side / mm * 25.4, 92, 215))
            dark, hand, prt = photo.shoot(g, page, DPI, dpi)
            shelf.extend(self.cut(g, dark, hand, prt))
            while len(shelf) > 90:
                i = int(g.integers(len(shelf)))
                shelf[i], shelf[-1] = shelf[-1], shelf[i]
                yield torch.from_numpy(shelf.pop())

    def cut(self, g: np.random.Generator, dark: np.ndarray, hand: np.ndarray, prt: np.ndarray) -> list[np.ndarray]:
        s = self.side
        a = np.stack([dark, hand, prt])
        if g.random() < 0.04:
            a = np.rot90(a, int(g.integers(1, 4)), (1, 2))
        _c, h, w = a.shape
        if h < s or w < s:
            a = np.pad(a, ((0, 0), (0, max(0, s - h)), (0, max(0, s - w))))
            _c, h, w = a.shape
        cand = [(int(g.integers(0, h - s + 1)), int(g.integers(0, w - s + 1))) for _ in range(self.per_page * 3)]
        q = [(float((a[1, y : y + s : 4, x : x + s : 4] > 100).mean()), float((a[2, y : y + s : 4, x : x + s : 4] > 100).mean())) for y, x in cand]
        # squares with writing first, then print, few empty ones
        key = [(1.0 if u > 0.001 else 0.45 if v > 0.004 else 0.05) * g.random() for u, v in q]
        order = np.argsort(key)[::-1][: self.per_page]
        return [np.ascontiguousarray(a[:, cand[i][0] : cand[i][0] + s, cand[i][1] : cand[i][1] + s]) for i in order]


def loss_of(logits: torch.Tensor, batch: torch.Tensor, print_cost: float) -> tuple[torch.Tensor, dict[str, float]]:
    x, t = batch[:, :1], batch[:, 1:]
    ink = (t.amax(1, keepdim=True) > 0.12).float()
    near = F.max_pool2d(ink, 7, 1, 3)
    # ink that the light has washed away cannot be found, and need not be
    seen = (F.max_pool2d(x, 3, 1, 1) > 0.04).float()
    # where a pen crosses print both answers matter, the print most: the letter below has to survive
    both = (t.amin(1, keepdim=True) > 0.5).float()
    plain = ink * (0.1 + 0.9 * seen)
    base = 0.06 + 0.34 * near + plain * (1 + 2.5 * both)
    only_print = ((t[:, 1:] > 0.4) & (t[:, :1] < 0.1)).float()
    w = torch.cat([base * (1 + (print_cost - 1) * only_print), (base + 6 * plain * both) * 0.8], 1)
    bce = F.binary_cross_entropy_with_logits(logits, t, reduction="none")
    # hard pixels count more (focal, mild)
    p = torch.sigmoid(logits)
    with torch.no_grad():
        hard = 0.35 + (p - t).abs()
    a = (bce * w * hard).sum() / w.sum() * 4
    wd = seen * ink + 0.15
    inter = (p * t * wd).sum((0, 2, 3))
    dice = 1 - (2 * inter + 20) / ((p * wd).sum((0, 2, 3)) + (t * wd).sum((0, 2, 3)) + 20)
    return a + 0.5 * dice.mean(), {"bce": a, "dice": dice.mean()}


@torch.no_grad()
def check(net: torch.nn.Module, tiles: torch.Tensor, device: str) -> dict[str, float]:
    """Share of writing found and of print taken for writing, on ink that stands alone and can be seen."""
    net.eval()
    s = dict.fromkeys(("h", "hh", "p", "ph", "pp", "x", "xh"), 0.0)
    for k in range(0, len(tiles), 8):
        b = tiles[k : k + 8].to(device).float() / 255
        q = torch.sigmoid(net(b[:, :1]))
        h, p, d = b[:, 1:2], b[:, 2:3], b[:, :1]
        alone_h = (h > 0.6) & (F.max_pool2d(p, 5, 1, 2) < 0.1) & (d > 0.08)
        alone_p = (p > 0.75) & (F.max_pool2d(h, 5, 1, 2) < 0.1) & (d > 0.08)
        hh, pp = q[:, :1] > 0.5, q[:, 1:] > 0.5
        s["h"] += alone_h.sum().item()
        s["hh"] += (alone_h & hh).sum().item()
        s["p"] += alone_p.sum().item()
        s["ph"] += (alone_p & hh).sum().item()
        s["pp"] += (alone_p & pp).sum().item()
        both = (h > 0.6) & (p > 0.6)
        s["x"] += both.sum().item()
        s["xh"] += (both & hh & pp).sum().item()
    net.train()
    pc = lambda a, b: round(100 * s[a] / max(1, s[b]), 3)  # noqa: E731
    return {"found": pc("hh", "h"), "print_taken": pc("ph", "p"), "print_seen": pc("pp", "p"), "both": pc("xh", "x")}


def check_squares(folder: str, pages: int = 90) -> torch.Tensor:
    """Two squares of every page, always the same ones."""
    import make
    import photo

    g = np.random.default_rng(99)
    src = Tiles([folder], 0)
    rows = []
    for f in sorted(Path(folder).glob("*.pg"))[:pages]:
        page = make.load(f)
        mm = max(page["print"].shape) / DPI * 25.4
        rows += src.cut(g, *photo.shoot(g, page, DPI, float(np.clip((2240 if mm > 350 else 1600) / mm * 25.4, 92, 215))))[:2]
    return torch.from_numpy(np.stack(rows))


def main() -> None:
    a = argparse.ArgumentParser()
    a.add_argument("run")
    a.add_argument("pages", nargs="+", help="folder, or folder=weight")
    a.add_argument("--steps", type=int, default=20000)
    a.add_argument("--batch", type=int, default=12)
    a.add_argument("--lr", type=float, default=2e-3)
    a.add_argument("--from", dest="start")
    a.add_argument("--jobs", type=int, default=4)
    a.add_argument("--print-cost", type=float, default=2.5)
    a.add_argument("--check", nargs="*", default=[], help="folders of pages with held-out fonts")
    a.add_argument("--seed", type=int, default=1)
    o = a.parse_args()
    from net import InkNet, cost

    os.nice(3)
    run = Path(o.run)
    run.mkdir(parents=True, exist_ok=True)
    device = "mps" if torch.backends.mps.is_available() else "cpu"
    torch.manual_seed(o.seed)
    net = InkNet().to(device, memory_format=torch.channels_last)
    print("MMAC per 512², M weights: %.0f %.2f" % cost(net), device, flush=True)
    if o.start:
        net.load_state_dict(torch.load(o.start, map_location=device, weights_only=True)["net"])
    mean = copy.deepcopy(net).eval()
    decay, plain = [], []
    for p in net.parameters():
        (decay if p.ndim > 1 else plain).append(p)
    opt = torch.optim.AdamW([{"params": decay, "weight_decay": 0.02}, {"params": plain, "weight_decay": 0.0}], lr=o.lr, betas=(0.9, 0.99))
    warm = 300
    plan = torch.optim.lr_scheduler.LambdaLR(opt, lambda i: min(1, (i + 1) / warm) * (0.01 + 0.99 * 0.5 * (1 + math.cos(math.pi * min(1, i / o.steps)))))
    data = iter(DataLoader(Tiles(o.pages, o.seed), batch_size=o.batch, num_workers=o.jobs, prefetch_factor=6, persistent_workers=True, multiprocessing_context="spawn"))
    held = {Path(f).name: check_squares(f) for f in o.check}
    t0, seen, log = time.time(), 0, []
    waited = 0.0
    for i in range(o.steps):
        t = time.time()
        b = next(data)
        waited += time.time() - t
        b = b.to(device).float() / 255
        # mirrored and turned upside down print does not exist; only strength changes here
        loss, parts = loss_of(net(b[:, :1].to(memory_format=torch.channels_last)), b, o.print_cost)
        opt.zero_grad(set_to_none=True)
        loss.backward()
        torch.nn.utils.clip_grad_norm_(net.parameters(), 2.0)
        opt.step()
        plan.step()
        keep = min(0.999, (i + 1) / (i + 20))
        with torch.no_grad():
            for m, p in zip(mean.state_dict().values(), net.state_dict().values()):
                if m.dtype.is_floating_point:
                    m.lerp_(p, 1 - keep)
                else:
                    m.copy_(p)
        seen += len(b)
        if (i + 1) % 100 == 0:
            row = {"step": i + 1, "loss": round(loss.item(), 4), **{k: round(v.item(), 4) for k, v in parts.items()}, "tiles/s": round(seen / (time.time() - t0), 1), "waited": round(waited, 1), "min": round((time.time() - t0) / 60, 1)}
            log.append(row)
            print(json.dumps(row), flush=True)
        if (i + 1) % 1000 == 0 or i + 1 == o.steps:
            torch.save({"net": mean.state_dict(), "args": net.args, "step": i + 1}, run / "last.pt")
            for name, squares in held.items():
                print(json.dumps({"step": i + 1, "pages": name, **check(mean, squares, device)}), flush=True)


if __name__ == "__main__":
    main()
