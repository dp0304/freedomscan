"""Checkpoint → 8-bit ONNX.

    python export.py <last.pt>[=weight][,<other.pt>…] <out.onnx> <pages folder>

Several checkpoints (of runs that went on from each other): the mean of their weights, which is steadier than the
last of them.

Weights per channel in 8 bit, activations 8 bit with ranges measured on training pictures (QDQ format). The result
speaks bytes at both ends, so nothing has to be converted on the phone: input `ink` 1×1×H×W uint8 (`inkPlane` of
@freedomscan/imaging, H and W multiples of 32), output `planes` 1×2×H×W uint8: probability of writing, of print.
"""

from __future__ import annotations

import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import numpy as np  # noqa: E402
import onnx  # noqa: E402
import torch  # noqa: E402

OPSET = 17


def to_onnx(net: torch.nn.Module, path: Path) -> None:
    net = net.cpu().eval()
    x = torch.zeros(1, 1, 256, 320)
    torch.onnx.export(
        net, (x,), str(path), input_names=["darkness"], output_names=["logits"], opset_version=OPSET, dynamo=False,
        dynamic_axes={"darkness": {2: "h", 3: "w"}, "logits": {2: "h", 3: "w"}},
    )
    m = onnx.load(str(path))
    onnx.checker.check_model(m)
    m.ir_version = min(m.ir_version, 9)
    onnx.save(m, str(path))


def quantize(src: Path, dst: Path, samples: list[np.ndarray], keep_float: tuple[str, ...] = ()) -> None:
    from onnxruntime.quantization import CalibrationDataReader, CalibrationMethod, QuantFormat, QuantType, quantize_static
    from onnxruntime.quantization.shape_inference import quant_pre_process

    class Reader(CalibrationDataReader):
        def __init__(self) -> None:
            self.it = iter(samples)

        def get_next(self):
            s = next(self.it, None)
            return None if s is None else {"darkness": s}

    with tempfile.TemporaryDirectory() as tmp:
        pre = Path(tmp) / "pre.onnx"
        quant_pre_process(str(src), str(pre), skip_symbolic_shape=True)
        names = [n.name for n in onnx.load(str(pre)).graph.node if any(k in n.name for k in keep_float)] if keep_float else []
        quantize_static(
            str(pre), str(dst), Reader(), quant_format=QuantFormat.QDQ, per_channel=True,
            activation_type=QuantType.QUInt8, weight_type=QuantType.QInt8,
            calibrate_method=CalibrationMethod.MinMax, nodes_to_exclude=names,
            extra_options={"ActivationSymmetric": False, "WeightSymmetric": True, "CalibMovingAverage": True, "CalibMovingAverageConstant": 0.05},
        )
    m = in_bytes(onnx.load(str(dst)))
    m.ir_version = min(m.ir_version, 9)
    onnx.checker.check_model(m)
    onnx.save(m, str(dst))


def in_bytes(m: onnx.ModelProto) -> onnx.ModelProto:
    """Bytes in, bytes out: drops the conversion to float at the start, adds sigmoid and rounding at the end."""
    from onnx import TensorProto, helper, numpy_helper

    g = m.graph
    first = next(n for n in g.node if n.op_type == "QuantizeLinear" and n.input[0] == "darkness")
    back = [n for n in g.node if n.op_type == "DequantizeLinear" and n.input[0] == first.output[0]]
    g.initializer.append(numpy_helper.from_array(np.float32(1 / 255), "byte_scale"))
    g.initializer.append(numpy_helper.from_array(np.uint8(0), "byte_zero"))
    for n in back:
        del n.input[:]
        n.input.extend(["ink", "byte_scale", "byte_zero"])
    g.node.remove(first)
    used = {name for n in g.node for name in n.input}
    for unused in [t for t in g.initializer if t.name not in used]:
        g.initializer.remove(unused)
    size = [1, 1, "h", "w"]
    del g.input[:]
    g.input.append(helper.make_tensor_value_info("ink", TensorProto.UINT8, size))
    logits = g.output[0].name
    g.node.append(helper.make_node("Sigmoid", [logits], ["share"], name="share"))
    g.node.append(helper.make_node("QuantizeLinear", ["share", "byte_scale", "byte_zero"], ["planes"], name="bytes"))
    del g.output[:]
    g.output.append(helper.make_tensor_value_info("planes", TensorProto.UINT8, [1, 2, "h", "w"]))
    del g.value_info[:]
    return m


def samples(pages: Path, n: int, seed: int = 7) -> list[np.ndarray]:
    from train import Tiles

    it = iter(Tiles([str(pages)], seed, per_page=2))
    return [next(it)[:1].numpy()[None].astype(np.float32) / 255 for _ in range(n)]


if __name__ == "__main__":
    if len(sys.argv) != 4:
        raise SystemExit(__doc__)
    from net import InkNet

    names, shares = zip(*((p, float(w or 1)) for p, _, w in (a.partition("=") for a in sys.argv[1].split(","))))
    cks = [torch.load(p, map_location="cpu", weights_only=True) for p in names]
    last = cks[-1]["net"]
    net = InkNet(**cks[-1]["args"])
    net.load_state_dict({k: sum(c["net"][k] * (w / sum(shares)) for c, w in zip(cks, shares)) if v.is_floating_point() else v for k, v in last.items()})
    out = Path(sys.argv[2])
    full = out.with_suffix(".fp32.onnx")
    to_onnx(net, full)
    quantize(full, out, samples(Path(sys.argv[3]), 160))
    print(full.stat().st_size, out.stat().st_size)
