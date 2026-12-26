"""The network: a small U-Net, one plane in (darkness), two planes out (writing, print), same size.

It works on quarter resolution and below: the app knows from `darkness` where ink is, the network only has to say
whose ink it is. Plain 3×3 convolutions, additions, ReLU, nearest ×2 enlargement and one rearrangement of pixels: the
operators ONNX Runtime has the fastest 8-bit kernels for on a CPU (a depthwise design with fewer multiplications took
longer, on the phone and in training). The two outputs are independent, not a choice: where a pen crosses a printed
line both are 1, and that is what lets the app take the pen away and keep the line.
"""

from __future__ import annotations

import torch
from torch import nn
from torch.nn import functional as F

STRIDE = 32


def conv(i: int, o: int, k: int = 3, s: int = 1, act: bool = True, pad: int | None = None) -> nn.Sequential:
    layers: list[nn.Module] = [nn.Conv2d(i, o, k, s, k // 2 if pad is None else pad, bias=False), nn.BatchNorm2d(o, momentum=0.03)]
    if act:
        layers.append(nn.ReLU(inplace=True))
    return nn.Sequential(*layers)


class Res(nn.Module):
    def __init__(self, c: int) -> None:
        super().__init__()
        self.body = nn.Sequential(conv(c, c), conv(c, c, act=False))

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return F.relu(x + self.body(x))


class Up(nn.Module):
    """Deep features enlarged, added to those of the level, mixed once."""

    def __init__(self, low: int, c: int) -> None:
        super().__init__()
        self.low = conv(low, c, 1, act=False)
        self.side = conv(c, c, 1, act=False)
        self.mix = conv(c, c)

    def forward(self, low: torch.Tensor, side: torch.Tensor) -> torch.Tensor:
        return self.mix(F.relu(F.interpolate(self.low(low), scale_factor=2.0, mode="nearest") + self.side(side)))


class InkNet(nn.Module):
    def __init__(self, c: tuple[int, ...] = (32, 64, 112, 160), deep: tuple[int, ...] = (1, 2, 3, 2)) -> None:
        super().__init__()
        self.args = {"c": tuple(c), "deep": tuple(deep)}
        a, b, d, e = c
        self.stem = conv(1, a, 6, 4, pad=1)
        self.l1 = nn.Sequential(*[Res(a) for _ in range(deep[0])])
        self.l2 = nn.Sequential(conv(a, b, 3, 2), *[Res(b) for _ in range(deep[1])])
        self.l3 = nn.Sequential(conv(b, d, 3, 2), *[Res(d) for _ in range(deep[2])])
        self.l4 = nn.Sequential(conv(d, e, 3, 2), *[Res(e) for _ in range(deep[3])])
        self.u3, self.u2, self.u1 = Up(e, d), Up(d, b), Up(b, a)
        self.head = nn.Conv2d(a, 32, 1)
        nn.init.constant_(self.head.bias, -2.0)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        """x: 0..1, N×1×H×W with H and W multiples of 32 → logits N×2×H×W (writing, print)."""
        a = self.l1(self.stem(x))
        b = self.l2(a)
        c = self.l3(b)
        d = self.l4(c)
        return F.pixel_shuffle(self.head(self.u1(self.u2(self.u3(d, c), b), a)), 4)


def cost(net: nn.Module, side: int = 512) -> tuple[float, float]:
    """(million multiplications for one square of `side`, million weights)"""
    total = 0

    def hook(m: nn.Conv2d, _i, o) -> None:
        nonlocal total
        total += o.shape[2] * o.shape[3] * m.weight.numel()

    hooks = [m.register_forward_hook(hook) for m in net.modules() if isinstance(m, nn.Conv2d)]
    was = net.training
    net.eval()
    with torch.no_grad():
        net(torch.zeros(1, 1, side, side, device=next(net.parameters()).device))
    net.train(was)
    for h in hooks:
        h.remove()
    return total / 1e6, sum(p.numel() for p in net.parameters()) / 1e6
