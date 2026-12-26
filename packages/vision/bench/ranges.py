"""How large the values between NERVE's layers get: the table in src/clear.ts.

    python -I bench/ranges.py models/nerve2x.onnx photo.jpg …

Needs onnx, onnxruntime, numpy and opencv-python-headless. Every photo is used as it is, small and
squeezed, grainy, and dark. The table in use was made with 14 pictures of NASA (public domain): eight
of bench/portraits.ts, six of people in rooms, near and far.
"""
import math
import sys

import cv2
import numpy as np
import onnx
import onnxruntime as ort

model = onnx.load(sys.argv[1])
convs = [n for n in model.graph.node if n.op_type == "Conv"]
stream = [c.input[0] for c in convs[1:-1:2]]
hidden = [n.output[0] for n in model.graph.node if n.op_type == "Relu"]
change = [c.output[0] for c in convs[2:-1:2]]
names = list(dict.fromkeys(stream + hidden + change))
model.graph.output.extend(onnx.helper.make_tensor_value_info(n, onnx.TensorProto.FLOAT, None) for n in names)
session = ort.InferenceSession(model.SerializeToString())
random = np.random.default_rng(1)


def kinds(photo):
    """The photo at a size like that of small pictures, and spoiled in the ways that this is for."""
    k = min(1, 900 / max(photo.shape[:2]))
    photo = cv2.resize(photo, None, fx=k, fy=k, interpolation=cv2.INTER_AREA)
    small = cv2.resize(photo, None, fx=0.5, fy=0.5, interpolation=cv2.INTER_AREA)
    yield photo
    yield cv2.imdecode(cv2.imencode(".jpg", small, [cv2.IMWRITE_JPEG_QUALITY, 20])[1], cv2.IMREAD_COLOR)
    yield np.clip(small + random.normal(0, 20, small.shape), 0, 255).astype(np.uint8)
    yield (photo * 0.15).astype(np.uint8)


low, high = dict.fromkeys(names, 0.0), dict.fromkeys(names, 0.0)
for file in sys.argv[2:]:
    for picture in kinds(cv2.imread(file)):
        for _ in range(3):
            y, x = (int(random.integers(0, max(1, n - 192))) for n in picture.shape[:2])
            piece = picture[y : y + 192, x : x + 192, ::-1].transpose(2, 0, 1)[None].astype(np.float32) / 255
            for name, value in zip(names, session.run(names, {"x": np.ascontiguousarray(piece)})):
                low[name], high[name] = min(low[name], float(value.min())), max(high[name], float(value.max()))

pair = lambda n: f"[{math.floor(low[n] * 100) / 100:g}, {math.ceil(high[n] * 100) / 100:g}]"
print(f"const STREAM = [{', '.join(map(pair, stream))}] as const;")
print(f"const HIDDEN = [{', '.join(f'{math.ceil(high[n] * 100) / 100:g}' for n in hidden)}] as const;")
print(f"const CHANGE = [{', '.join(map(pair, change))}] as const;")
