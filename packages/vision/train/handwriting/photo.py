"""From the planes of a page to what the network gets on a phone: photograph, flatten, divide by the paper.

The input of the network is `darkness`: how much darker than the paper around it a pixel is (0..255). The division is
a port of `estimatePaperBackground` in packages/imaging/src/internal/background.ts, so the training pictures carry the
same leftovers at shadow edges, in glare and at the border of photographs as the real ones.
"""

from __future__ import annotations

import math

import cv2
import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components


def paper(gray: np.ndarray, max_side: int = 320, floor: float = 0.4) -> np.ndarray:
    """Brightness of the paper at every pixel (float32, size of `gray`)."""
    h0, w0 = gray.shape
    k = min(1.0, max_side / max(h0, w0))
    w, h = max(1, round(w0 * k)), max(1, round(h0 * k))
    small = cv2.resize(gray, (w, h), interpolation=cv2.INTER_AREA).astype(np.float32)
    rad = max(2, round(max(w, h) / 100))
    dil = cv2.dilate(small, np.ones((2 * rad + 1, 2 * rad + 1), np.uint8))
    near = (small >= 0.75 * dil).astype(np.float32)
    frac = cv2.blur(near, (2 * rad + 3, 2 * rad + 3), borderType=cv2.BORDER_REPLICATE)
    p90 = np.floor(np.quantile(dil, 0.9))
    level = max(1.0, float(np.median(dil[dil >= p90])))
    cand = (frac >= 0.5) & (dil >= 0.45 * level)
    # paper grows from clearly blank cells through gradual changes only
    idx = np.arange(w * h).reshape(h, w)
    step = 0.03 * level
    e1 = cand[:, 1:] & cand[:, :-1] & (np.abs(np.diff(dil, axis=1)) <= step)
    e2 = cand[1:] & cand[:-1] & (np.abs(np.diff(dil, axis=0)) <= step)
    a = np.concatenate([idx[:, 1:][e1], idx[1:][e2]])
    b = np.concatenate([idx[:, :-1][e1], idx[:-1][e2]])
    _n, lab = connected_components(coo_matrix((np.ones(len(a), np.uint8), (a, b)), shape=(w * h, w * h)), directed=False)
    seeds = np.unique(lab[(cand & (dil >= 0.97 * level)).ravel()])
    blank = (np.isin(lab, seeds).reshape(h, w) & cand).astype(np.float32)
    if blank.all():
        est = dil
    else:
        rr = max(rad * 3, round(max(w, h) / 8))
        box = lambda p: cv2.blur(cv2.blur(p, (2 * rr + 1, 2 * rr + 1), borderType=cv2.BORDER_REPLICATE), (2 * rr + 1, 2 * rr + 1), borderType=cv2.BORDER_REPLICATE)  # noqa: E731
        den, num = box(blank), box(blank * dil)
        t = np.minimum(1, den / 0.02)
        est = np.where(blank > 0, dil, np.where(den > 1e-6, num / np.maximum(den, 1e-6), level) * t + level * (1 - t))
    est = np.maximum(est, level * floor)
    est = cv2.GaussianBlur(est.astype(np.float32), (0, 0), max(1.0, rad * 0.75), borderType=cv2.BORDER_REPLICATE)
    return cv2.resize(est, (w0, h0), interpolation=cv2.INTER_LINEAR)


def darkness(gray: np.ndarray) -> np.ndarray:
    """uint8 picture → 255 − brightness relative to the paper."""
    rel = gray.astype(np.float32) * 255 / np.maximum(1, paper(gray))
    return (255 - np.minimum(255, rel)).astype(np.uint8)


def _waves(g: np.random.Generator, h: int, w: int, size: float) -> np.ndarray:
    n = g.normal(size=(max(2, int(h / size) + 2), max(2, int(w / size) + 2))).astype(np.float32)
    return cv2.resize(n, (w, h), interpolation=cv2.INTER_CUBIC)


def _light(g: np.random.Generator, h: int, w: int, hard: float) -> tuple[np.ndarray, np.ndarray]:
    """Light on the page (0..1) and glare (0..1)."""
    q = 4
    hh, ww = h // q + 1, w // q + 1
    yy, xx = np.mgrid[0:hh, 0:ww].astype(np.float32)
    yy, xx = yy / hh - 0.5, xx / ww - 0.5
    a = g.uniform(0, 2 * math.pi)
    lit = 1 - g.uniform(0, 0.12 + 0.4 * hard) * (0.5 + xx * math.cos(a) + yy * math.sin(a))
    lit *= 1 - g.uniform(0, 0.1 + 0.3 * hard) * ((xx - g.normal() * 0.2) ** 2 + (yy - g.normal() * 0.2) ** 2) * 2
    for _ in range(g.choice([0, 1, 2], p=[0.45, 0.35, 0.2]) if hard < 0.5 else g.choice([1, 2, 3])):
        # shadow of a hand, a phone, the edge of a lamp
        pts = np.float32([[g.uniform(-0.3, 1.3) * ww, g.uniform(-0.3, 1.3) * hh] for _ in range(g.integers(3, 7))])
        m = np.zeros((hh, ww), np.float32)
        cv2.fillPoly(m, [cv2.convexHull(pts).astype(np.int32)], 1.0)
        soft = g.choice([g.uniform(0.004, 0.02), g.uniform(0.02, 0.08)]) * max(hh, ww)
        lit *= 1 - g.uniform(0.08, 0.25 + 0.35 * hard) * cv2.GaussianBlur(m, (0, 0), max(0.6, soft))
    glare = np.zeros((hh, ww), np.float32)
    if g.random() < 0.15 + 0.6 * hard:
        cx, cy, s = g.uniform(-0.45, 0.45), g.uniform(-0.45, 0.45), g.uniform(0.04, 0.3)
        glare = g.uniform(0.15, 1.1) * np.exp(-((xx - cx) ** 2 + ((yy - cy) * g.uniform(0.6, 1.6)) ** 2) / (2 * s * s))
    up = lambda p: cv2.resize(p.astype(np.float32), (w, h), interpolation=cv2.INTER_LINEAR)  # noqa: E731
    return np.clip(up(lit), 0.05, 1), np.minimum(1, up(glare))


# How often a page comes as what. The pages that measure a network keep the mix they have always had, so that its numbers
# can be compared with those of the networks before it.
TRAINING = {"photo": 0.6, "scan": 0.1, "digital": 0.05, "binary": 0.05, "cleaned": 0.2}
MEASURING = {"photo": 0.78, "scan": 0.12, "digital": 0.05, "binary": 0.05}


def _cleaned(g: np.random.Generator, img: np.ndarray, dpi: float) -> np.ndarray:
    """A page that an app or a copier has been at before: paper white, ink black, little in between, no colour; stored
    small, compressed, sent on and enlarged again. Print and pen are equally black in it, and their edges equally soft."""
    h, w = img.shape
    k = min(1.0, g.uniform(85, 170) / dpi)
    img = cv2.GaussianBlur(img, (0, 0), g.uniform(0.3, 0.8) / k ** 0.5)
    if k < 0.98:
        img = cv2.resize(img, (max(8, round(w * k)), max(8, round(h * k))), interpolation=cv2.INTER_AREA)
    img = img + cv2.GaussianBlur(g.normal(size=img.shape).astype(np.float32), (0, 0), 0.7) * g.uniform(0, 0.03)
    low, high = g.uniform(0.05, 0.45), g.uniform(0.62, 0.95)
    img = np.clip((img - low) / (high - low), 0, 1)
    if g.random() < 0.7:
        img = np.clip(img + g.uniform(0.2, 1.2) * (img - cv2.GaussianBlur(img, (0, 0), g.uniform(0.7, 1.4))), 0, 1)
    ok, data = cv2.imencode(".jpg", (img * 255).astype(np.uint8), [cv2.IMWRITE_JPEG_QUALITY, int(g.uniform(45, 92))])
    img = cv2.imdecode(data, cv2.IMREAD_GRAYSCALE).astype(np.float32) / 255
    return cv2.resize(img, (w, h), interpolation=cv2.INTER_CUBIC if g.random() < 0.5 else cv2.INTER_LINEAR) if k < 0.98 else img


def shoot(
    g: np.random.Generator, page: dict[str, np.ndarray], dpi: float, out_dpi: float, looks: dict[str, float] = TRAINING
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """One photograph of a page: darkness, cover of the writing, cover of the print (uint8, same size)."""
    h0, w0 = page["print"].shape
    s = out_dpi / dpi
    h, w = int(h0 * s), int(w0 * s)
    look = g.choice(list(looks), p=list(looks.values()))
    hard = float(g.beta(1.2, 2.2)) if look == "photo" else 0.0

    # geometry: a little turned, a little curved, cut a little wide or tight
    m = np.float32([[s, 0, 0], [0, s, 0], [0, 0, 1]])
    a = math.radians(float(g.normal() * 0.7 if g.random() < 0.85 else g.uniform(-4, 4)))
    z = 1 + (g.uniform(-0.03, 0.04) if g.random() < 0.5 else 0)
    c = np.float32([[z * math.cos(a), -z * math.sin(a), 0], [z * math.sin(a), z * math.cos(a), 0], [0, 0, 1]])
    t0 = np.float32([[1, 0, -w / 2], [0, 1, -h / 2], [0, 0, 1]])
    t1 = np.float32([[1, 0, w / 2], [0, 1, h / 2], [g.normal() * 0.02 / w, g.normal() * 0.02 / h, 1]])
    m = t1 @ c @ t0 @ m
    curl = g.uniform(1, 5) * out_dpi / 150 if g.random() < 0.35 else 0.0
    inv = np.linalg.inv(m)
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    if curl:
        yy = yy + curl * _waves(g, h, w, max(h, w) / 2.5)
    den = inv[2, 0] * xx + inv[2, 1] * yy + inv[2, 2]
    mx = ((inv[0, 0] * xx + inv[0, 1] * yy + inv[0, 2]) / den).astype(np.float32)
    my = ((inv[1, 0] * xx + inv[1, 1] * yy + inv[1, 2]) / den).astype(np.float32)
    pre = 0.42 / s if s < 0.95 else 0.0

    def warp(p: np.ndarray, border: float = 0) -> np.ndarray:
        q = cv2.GaussianBlur(p, (0, 0), pre) if pre > 0.35 else p
        return cv2.remap(q, mx, my, cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=border)

    cov_h, cov_p = warp(page["hand_cover"]), warp(page["print_cover"])
    # strength of print and pen, each on its own
    # (faint print is as common as pencil: gray alone must not mean writing)
    kp, kh = g.uniform(0.72, 1.0) if g.random() < 0.8 else g.uniform(0.3, 0.75), g.uniform(0.62, 1.05)
    ink_p = page["print"].astype(np.float32) / 255 * kp
    ink_h = np.minimum(1, page["hand"].astype(np.float32) / 255 * kh)
    refl = (1 - ink_p) * (1 - ink_h) * (1 - page["tint"].astype(np.float32) / 255)
    if g.random() < 0.08:  # the other side of the sheet shines through
        refl *= 1 - g.uniform(0.04, 0.2) * cv2.GaussianBlur(ink_p[:, ::-1], (0, 0), g.uniform(0.8, 2.5))
    desk = float(g.uniform(0.05, 0.9)) if g.random() < 0.5 else 1.0
    img = warp(refl, desk)
    white = np.ones((h, w), np.float32)
    if look in ("photo", "scan"):
        img *= 1 + g.uniform(0, 0.012) * _waves(g, h, w, g.uniform(1.5, 12))
    if look == "photo" and g.random() < 0.18:  # folds and dirt
        for _ in range(g.integers(1, 4)):
            p, q = g.uniform(0, w, 2), g.uniform(0, h, 2)
            f = np.zeros((h, w), np.float32)
            cv2.line(f, (int(p[0]), 0 if g.random() < 0.5 else int(q[0])), (int(p[1]), h if g.random() < 0.5 else int(q[1])), 1.0, 1, cv2.LINE_AA)
            img *= 1 - g.uniform(-0.12, 0.25) * np.minimum(1, 2.5 * cv2.GaussianBlur(f, (0, 0), g.uniform(0.8, 4)))
    if look == "photo":
        lit, glare = _light(g, h, w, hard)
        lit = lit * g.uniform(0.6, 1.0)
        img = img * lit
        img = img + (1 - img) * glare
        white = lit + (1 - lit) * glare
    elif look == "scan":
        k = g.uniform(0.85, 1.0)
        img = img * k
        white = white * k
    blur = {"photo": g.uniform(0.15, 0.65) + 0.95 * hard * g.random(), "scan": g.uniform(0.1, 0.6)}.get(look, 0.0) * out_dpi / 145
    if blur > 0.25:
        if g.random() < 0.12:
            n = int(g.integers(3, 6))
            k = np.zeros((n, n), np.float32)
            t = g.uniform(0, math.pi)
            cv2.line(k, (int(n / 2 - n * math.cos(t) / 2), int(n / 2 - n * math.sin(t) / 2)), (int(n / 2 + n * math.cos(t) / 2), int(n / 2 + n * math.sin(t) / 2)), 1.0)
            if k.sum() > 0:
                img = cv2.filter2D(img, -1, k / k.sum())
        img = cv2.GaussianBlur(img, (0, 0), blur)
    if look in ("photo", "scan"):
        if g.random() < 0.6:  # phones sharpen
            img = img + g.uniform(0.1, 0.9) * (img - cv2.GaussianBlur(img, (0, 0), g.uniform(0.8, 1.6)))
        if g.random() < 0.3:  # and raise the contrast
            c0 = g.uniform(0.0, 0.5)
            img = np.clip(img, 0, 1)
            img = img * (1 - c0) + c0 * (img * img * (3 - 2 * img))
            white = white * (1 - c0) + c0 * (white * white * (3 - 2 * white))
        n = g.normal(size=(h, w)).astype(np.float32)
        if g.random() < 0.6:
            n = cv2.GaussianBlur(n, (0, 0), g.uniform(0.4, 0.9)) * 1.8
        img = img + n * (g.uniform(0.001, 0.008) + 0.014 * hard * g.random())
    if look == "binary":
        n = cv2.GaussianBlur(g.normal(size=(h, w)).astype(np.float32), (0, 0), 0.8)
        img = (img + n * g.uniform(0, 0.12) > g.uniform(0.4, 0.75)).astype(np.float32)
        if g.random() < 0.5:
            img = cv2.GaussianBlur(img, (0, 0), g.uniform(0.3, 0.7))
    if look == "cleaned":
        img = _cleaned(g, img, out_dpi)
    u8 = np.clip(img * 255 + 0.5, 0, 255).astype(np.uint8)
    if look == "photo" or g.random() < 0.3:
        ok, data = cv2.imencode(".jpg", u8, [cv2.IMWRITE_JPEG_QUALITY, int(g.uniform(40 if hard > 0.4 else 60, 97))])
        if ok:
            u8 = cv2.imdecode(data, cv2.IMREAD_GRAYSCALE)
    if g.random() < 0.55:
        return darkness(u8), cov_h, cov_p
    # the app's paper model is close to the true light, up to a slow error
    white = white * (1 + g.uniform(0, 0.02) * _waves(g, h, w, max(h, w) / 6))
    return (255 - np.clip(u8 / np.maximum(0.02, white), 0, 255)).astype(np.uint8), cov_h, cov_p
