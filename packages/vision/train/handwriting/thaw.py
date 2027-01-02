"""The 8-bit network back into a checkpoint that training can go on from.

    python thaw.py <network.onnx> <folder of pages> <out.pt>

The normalisation of every layer was folded into its weights when the file was made. It is put back with the means and
spreads measured on training tiles, and the weights are divided by them, so that the answers stay what they were.
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import numpy as np  # noqa: E402
import onnx  # noqa: E402
import torch  # noqa: E402
from onnx import numpy_helper  # noqa: E402

from net import InkNet  # noqa: E402


def module_of(node: str) -> str:
    """`/l1/l1.0/body/body.0/body.0.0/Conv` → `l1.0.body.0.0`"""
    path: list[str] = []
    for part in node.strip("/").replace("/Conv", "").split("/"):
        if path and part.startswith(path[-1].split(".")[0] + "."):
            path[-1] = part
        else:
            path.append(part)
    return ".".join(path)


def thaw(file: str) -> InkNet:
    graph = onnx.load(file).graph
    values = {t.name: numpy_helper.to_array(t) for t in graph.initializer}
    packed = {n.output[0]: n for n in graph.node if n.op_type == "DequantizeLinear"}
    net = InkNet().eval()
    modules = dict(net.named_modules())
    for n in (n for n in graph.node if n.op_type == "Conv"):
        w, scale, zero = (values[x] for x in packed[n.input[1]].input)
        weight = (w.astype(np.float32) - zero.reshape(-1, 1, 1, 1)) * scale.reshape(-1, 1, 1, 1)
        if n.input[2] in values:
            bias = values[n.input[2]]
        else:
            b, scale, zero = (values[x] for x in packed[n.input[2]].input)
            bias = (b.astype(np.float64) - zero) * scale
        name = module_of(n.name)
        conv = modules[name]
        conv.weight.data = torch.from_numpy(weight.copy())
        holder = conv if conv.bias is not None else modules[name.rsplit(".", 1)[0] + ".1"]
        holder.bias.data = torch.from_numpy(np.float32(bias))
    return net


@torch.no_grad()
def normalise(net: InkNet, pages: str) -> float:
    """Returns the largest change of an answer (a logit)."""
    from train import Tiles

    norms = [m for m in net.modules() if isinstance(m, torch.nn.BatchNorm2d)]
    for m in norms:
        m.running_mean.zero_()
        m.running_var.fill_(1 - m.eps)
        m.weight.data.fill_(1)
    tiles = iter(Tiles([pages], 5, per_page=2))
    x = torch.stack([next(tiles)[:1] for _ in range(96)]).float() / 255
    sums = {m: [0, 0, 0] for m in norms}

    def note(m: torch.nn.Module, given: tuple[torch.Tensor], _out: torch.Tensor) -> None:
        v = given[0]
        sums[m] = [sums[m][0] + v.mean((0, 2, 3)), sums[m][1] + (v**2).mean((0, 2, 3)), sums[m][2] + 1]

    hooks = [m.register_forward_hook(note) for m in norms]
    before = torch.cat([net(b) for b in x.split(8)])
    for h in hooks:
        h.remove()
    for m in norms:
        mean = sums[m][0] / sums[m][2]
        spread = (sums[m][1] / sums[m][2] - mean**2).clamp_min(1e-6)
        m.running_mean.copy_(mean)
        m.running_var.copy_(spread)
        m.weight.data.copy_((spread + m.eps).sqrt())
        m.bias.data.add_(mean)
    return float((torch.cat([net(b) for b in x.split(8)]) - before).abs().max())


if __name__ == "__main__":
    if len(sys.argv) != 4:
        raise SystemExit(__doc__)
    network = thaw(sys.argv[1])
    print("largest change of a logit:", round(normalise(network, sys.argv[2]), 4))
    torch.save({"net": network.state_dict(), "args": network.args, "step": 0}, sys.argv[3])
