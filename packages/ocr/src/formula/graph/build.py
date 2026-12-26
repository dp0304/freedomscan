"""
Joins the three files of the formula network into one graph that reads a formula in a single run:

    picture -> encoder -> loop over the decoder -> token numbers and how sure each one is

Without it every token would need a run of its own, with the 24 tables the decoder remembers going
back and forth. The graph holds no weights: they stay in the downloaded files, and the graph says at
which byte of which file they are. It has to lie next to those files, and fits only these versions.

    python -I build.py <folder with the three files and tokenizer.json> <formula.onnx> <tokens.ts>

Needs onnx 1.19 or newer. The files are listed in `../model.ts`.
"""
import json
import sys
from pathlib import Path

import onnx
from onnx import TensorProto, compose, helper, numpy_helper, utils

ENCODER, FIRST, NEXT = "encoder_model_quantized.onnx", "decoder_model_quantized.onnx", "decoder_with_past_model_quantized.onnx"
LAYERS, HEADS, WIDTH, START, END = 6, 8, 32, 2, 2
KINDS = ("key", "value")


def outside(model: onnx.ModelProto, name: str, blob: bytes) -> onnx.ModelProto:
    """Large weights become places in the file they came from."""
    for t in model.graph.initializer:
        if len(t.raw_data) < 256:
            continue
        at = blob.find(t.raw_data)
        assert at >= 0, t.name
        size = len(t.raw_data)
        t.ClearField("raw_data")
        t.data_location = TensorProto.EXTERNAL
        for key, value in (("location", name), ("offset", str(at)), ("length", str(size))):
            e = t.external_data.add()
            e.key, e.value = key, value
    return model


def load(folder: Path, name: str, prefix: str, inputs=None, outputs=None) -> onnx.GraphProto:
    path = folder / name
    model = onnx.load(str(path))
    if inputs:
        model = utils.Extractor(model).extract_model(inputs, outputs)
    model = outside(model, name, path.read_bytes())
    del model.graph.value_info[:]
    return compose.add_prefix(model, prefix).graph


def tokens(folder: Path, out: Path) -> None:
    """The text of every token. Bytes of foreign letters and control characters are left out: LaTeX has none."""
    plain = [*range(33, 127), *range(161, 173), *range(174, 256)]
    byte = {chr(b): b for b in plain} | {chr(256 + i): b for i, b in enumerate(b for b in range(256) if b not in plain)}
    known = json.loads((folder / "tokenizer.json").read_text("utf-8"))
    vocabulary = known["model"]["vocab"]
    texts = [""] * (max(vocabulary.values()) + 1)
    for token, i in vocabulary.items():
        text = bytes(byte[c] for c in token).decode("ascii", "ignore")
        texts[i] = " " if text.isspace() else "".join(c for c in text if c.isprintable())
    for sign in known["added_tokens"]:
        texts[sign["id"]] = ""
    out.write_text('/** What the numbers of the network stand for. Written by `graph/build.py`. */\nexport const TOKENS: readonly string[] =\n  ' + json.dumps("\n".join(texts)) + '.split("\\n");\n', "utf-8")


def shorten(graph: onnx.GraphProto) -> None:
    """Names are most of the file: numbers do."""
    known = {v.name: v.name for v in [*graph.input, *graph.output]} | {"": ""}
    short = lambda name: known.setdefault(name, f"{len(known):x}")

    def walk(g: onnx.GraphProto) -> None:
        for t in g.initializer:
            t.name = short(t.name)
        for v in [*g.input, *g.output]:
            v.name = short(v.name)
        for node in g.node:
            node.ClearField("name")
            node.ClearField("doc_string")
            node.input[:] = [short(n) for n in node.input]
            node.output[:] = [short(n) for n in node.output]
            for a in node.attribute:
                if a.type == onnx.AttributeProto.GRAPH:
                    walk(a.g)

    walk(graph)


def main(folder: Path, out: Path) -> None:
    cross = [f"present.{n}.encoder.{k}" for n in range(LAYERS) for k in KINDS]
    encoder = load(folder, ENCODER, "e/")
    # Of the first step only what the decoder keeps of the picture is needed.
    first = load(folder, FIRST, "f/", ["input_ids", "encoder_hidden_states"], cross)
    step = load(folder, NEXT, "d/")

    # Names of one part are given to the next one.
    rename = {"d/input_ids": "last", "f/input_ids": "start", "f/encoder_hidden_states": "e/last_hidden_state"}
    kept = [f"{n}.decoder.{k}" for n in range(LAYERS) for k in KINDS]
    for n in range(LAYERS):
        for k in KINDS:
            rename[f"d/past_key_values.{n}.encoder.{k}"] = f"f/present.{n}.encoder.{k}"
    for part in (first, step):
        for node in part.node:
            for i, name in enumerate(node.input):
                node.input[i] = rename.get(name, name)

    # The loop: one token per turn, until the end sign or `limit` ---------------------------------
    floats, longs = TensorProto.FLOAT, TensorProto.INT64
    const = lambda name, values, kind=longs, dims=None: helper.make_tensor(name, kind, [len(values)] if dims is None else dims, values)
    weights = [
        const("one", [1]), const("one-one", [1, 1]), const("last-axis", [-1]), const("end", [END]), const("start", [START], longs, [1, 1]),
        const("empty", [], floats, [1, HEADS, 0, WIDTH]), const("scalar", [], longs, [0]), const("go", [True], TensorProto.BOOL, []),
    ]
    body = list(step.node) + [
        helper.make_node("ArgMax", ["d/logits"], ["best"], axis=-1, keepdims=0),
        helper.make_node("Reshape", ["best", "one-one"], ["next"]),
        helper.make_node("Reshape", ["best", "one"], ["id"]),
        helper.make_node("Softmax", ["d/logits"], ["shares"], axis=-1),
        helper.make_node("ReduceMax", ["shares", "last-axis"], ["most"], keepdims=0),
        helper.make_node("Reshape", ["most", "one"], ["sure"]),
        helper.make_node("Equal", ["id", "end"], ["ended"]),
        helper.make_node("Not", ["ended"], ["open"]),
        helper.make_node("Reshape", ["open", "scalar"], ["more"]),
    ]
    info = helper.make_tensor_value_info
    table = [1, HEADS, None, WIDTH]
    loop = helper.make_graph(
        body,
        "token",
        [info("turn", longs, []), info("going", TensorProto.BOOL, []), info("last", longs, [1, 1])] + [info(f"d/past_key_values.{n}", floats, table) for n in kept],
        [info("more", TensorProto.BOOL, []), info("next", longs, [1, 1])] + [info(f"d/present.{n}", floats, table) for n in kept] + [info("id", longs, [1]), info("sure", floats, [1])],
    )
    nodes = list(encoder.node) + list(first.node)
    nodes.append(helper.make_node("Loop", ["limit", "go", "start"] + ["empty"] * len(kept), ["end-id"] + [f"end/{n}" for n in kept] + ["ids", "probs"], name="read", body=loop))
    # The pictures are grey: one channel comes in, the network wants three.
    nodes.insert(0, helper.make_node("Concat", ["picture"] * 3, ["e/pixel_values"], axis=1))
    graph = helper.make_graph(
        nodes,
        "formula",
        [info("picture", floats, [1, 1, 384, 384]), info("limit", longs, [])],
        [info("ids", longs, [None, 1]), info("probs", floats, [None, 1])],
        initializer=weights + list(encoder.initializer) + list(first.initializer) + list(step.initializer),
    )
    shorten(graph)
    model = helper.make_model(graph, opset_imports=[helper.make_opsetid("", 18)], ir_version=8, producer_name="freedomscan")
    out.write_bytes(model.SerializeToString())
    print(out, out.stat().st_size, "bytes,", sum(1 for t in graph.initializer if t.external_data), "weights outside")


main(Path(sys.argv[1]), Path(sys.argv[2]))
tokens(Path(sys.argv[1]), Path(sys.argv[3]))
