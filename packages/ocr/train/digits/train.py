# A tiny net that reads eastern digits on strips 32 px high (CTC, one step every 4 px):
#   python train.py <epochs> <net.pt> <strips,strips,…> <strips to test on>
import json, sys, time, os
os.environ["PYTORCH_ENABLE_MPS_FALLBACK"] = "1"
import numpy as np, torch, torch.nn as nn, torch.nn.functional as F
torch.manual_seed(1); np.random.seed(1)
CLASSES = 33  # blank, 10 eastern digits, 10 western ones, 11 signs, letters
def load(names):
    out = []
    for n in names:
        b = np.fromfile(n + ".bin", np.uint8)
        for lab, w, at, t, f in json.load(open(n + ".json")): out.append((lab, b[at : at + w * 32].reshape(32, w), f, t))
    return out
def norm(s):
    # The same as `strip` in `guess.ts`: paper 0, ink 1, whichever of the two is darker.
    v = np.sort(s.reshape(-1)); n = len(v)
    lo, mid, hi = float(v[int(0.03 * n)]), float(v[n // 2]), float(v[int(0.97 * n)])
    dark = mid - lo >= hi - mid
    span = max(24.0, mid - lo if dark else hi - mid)
    x = (mid - s) / span if dark else (s - mid) / span
    return np.clip(x, -0.5, 1.5).astype(np.float32)
class Net(nn.Module):
    def __init__(s, a=10, b=20, c=30, d=44, e=44):
        super().__init__()
        s.c1 = nn.Conv2d(1, a, 5, 2, 2); s.c2 = nn.Conv2d(a, b, 3, 2, 1); s.c3 = nn.Conv2d(b, c, 3, (2, 1), 1); s.c4 = nn.Conv2d(c, d, (4, 3), 1, (0, 1)); s.c5 = nn.Conv2d(d, e, (1, 3), 1, (0, 1)); s.out = nn.Conv2d(e, CLASSES, 1)
        s.n1, s.n2, s.n3, s.n4, s.n5 = nn.BatchNorm2d(a), nn.BatchNorm2d(b), nn.BatchNorm2d(c), nn.BatchNorm2d(d), nn.BatchNorm2d(e)
    def forward(s, x):
        x = F.relu(s.n1(s.c1(x))); x = F.relu(s.n2(s.c2(x))); x = F.relu(s.n3(s.c3(x))); x = F.relu(s.n4(s.c4(x)))
        if s.training: x = F.dropout(x, 0.1)
        x = F.relu(s.n5(s.c5(x)))
        return s.out(x)[:, :, 0]  # n, classes, w/4
def batches(data, n, shuffle):
    order = np.argsort([d[1].shape[1] + (np.random.rand() * 24 if shuffle else 0) for d in data])
    groups = [order[i : i + n] for i in range(0, len(order), n)]
    if shuffle: np.random.shuffle(groups)
    for g in groups:
        W = -(-max(data[i][1].shape[1] for i in g) // 8) * 8
        x = np.zeros((len(g), 1, 32, W), np.float32)
        for k, i in enumerate(g):
            s = data[i][4]; x[k, 0, :, : s.shape[1]] = s
        yield torch.from_numpy(x), [-(-data[i][1].shape[1] // 4) for i in g], [data[i][0] for i in g], [i for i in g]
def decode(ids, n):
    out, last = [], 0
    for k in ids[:n]:
        if k and k != last: out.append(int(k))
        last = k
    return out
def test(net, data, dev, show=0):
    net.eval(); ok = east = eok = 0; wrong = []; by = {}
    with torch.no_grad():
        for x, n, y, idx in batches(data, 128, False):
            k = net(x.to(dev)).argmax(1).cpu().numpy()
            for i in range(len(y)):
                got = decode(k[i], n[i]); want = [c for c in y[i]]
                # Letters are one class: a run of them counts once.
                sq = lambda l: [c for j, c in enumerate(l) if not (c == 32 and j and l[j - 1] == 32)]
                good = sq(got) == sq(want); ok += good
                if any(1 <= c <= 10 for c in want):
                    east += 1; eok += good; f = data[idx[i]][2]; a = by.setdefault(f, [0, 0]); a[0] += good; a[1] += 1
                    if not good: wrong.append((data[idx[i]][3], got, f))
    return ok / len(data), eok / max(1, east), wrong, by
if __name__ == "__main__":
    E, save, names, tests = int(sys.argv[1]), sys.argv[2], sys.argv[3].split(","), sys.argv[4].split(",")
    t = time.time()
    train = [(*d, norm(d[1])) for d in load(names)]; held = [(*d, norm(d[1])) for d in load(tests)]
    # What has more signs than steps can't be learnt.
    train = [d for d in train if len(d[0]) + sum(a == b for a, b in zip(d[0], d[0][1:])) <= d[1].shape[1] // 4]
    print(len(train), len(held), "loaded", round(time.time() - t), flush=True)
    dev = "mps"; net = Net().to(dev); print("weights", sum(p.numel() for p in net.parameters()), flush=True)
    steps = E * (len(train) // 128 + 1); opt = torch.optim.AdamW(net.parameters(), 4e-3, weight_decay=2e-3); sch = torch.optim.lr_scheduler.OneCycleLR(opt, 7e-3, total_steps=steps + 5)
    for e in range(E):
        net.train(); tot = 0; m = 0
        for x, n, y, _ in batches(train, 128, True):
            if np.random.rand() < 0.5: x = x * (0.8 + 0.4 * np.random.rand())
            lp = net(x.to(dev)).log_softmax(1).permute(2, 0, 1).cpu()
            loss = F.ctc_loss(lp, torch.tensor([c for l in y for c in l]), torch.tensor(n), torch.tensor([len(l) for l in y]), zero_infinity=True)
            opt.zero_grad(); loss.backward(); nn.utils.clip_grad_norm_(net.parameters(), 5); opt.step(); sch.step(); tot += loss.item(); m += 1
        if e % 4 == 3 or e == E - 1:
            a, b, wrong, by = test(net, held, dev)
            print(e + 1, "loss", round(tot / m, 4), "held fonts: all right", round(a, 4), "eastern right", round(b, 4), round(time.time() - t), "s", flush=True)
    for w in wrong[:40]: print(w)
    print({f: f"{a}/{n}" for f, (a, n) in by.items()})
    torch.save(net.cpu().state_dict(), save)
