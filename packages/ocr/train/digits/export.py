# The net as one string: for each layer the steps and the biases of its outputs (32-bit) and its weights (8-bit).
#   python export.py <net.pt> <digits-net.ts>
import torch, base64, numpy as np, sys
sd = torch.load(sys.argv[1]); out = b""
def fused(c, n):
    w, b = sd[c + ".weight"].numpy(), sd[c + ".bias"].numpy()
    if n:
        g, be, m, v = (sd[f"{n}.{k}"].numpy() for k in ("weight", "bias", "running_mean", "running_var"))
        k = g / np.sqrt(v + 1e-5); w = w * k[:, None, None, None]; b = (b - m) * k + be
    return w, b
for c, n in (("c1", "n1"), ("c2", "n2"), ("c3", "n3"), ("c4", "n4"), ("c5", "n5"), ("out", None)):
    w, b = fused(c, n)
    s = np.abs(w).reshape(len(w), -1).max(1) / 127
    q = np.round(w / s[:, None, None, None]).astype(np.int8)
    print(c, w.shape, "off by at most", float(np.abs(q * s[:, None, None, None] - w).max()))
    out += s.astype("<f4").tobytes() + b.astype("<f4").tobytes() + q.tobytes()
open(sys.argv[2], "w").write(f'''/** Weights of the net in `digits.ts`: steps and biases of each layer's outputs (32-bit), then its weights (8-bit). Trained by us on drawn numbers (see there). */
export const WEIGHTS =
  "{base64.b64encode(out).decode()}";
''')
print(len(out), "bytes")
