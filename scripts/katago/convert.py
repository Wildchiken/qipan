"""把 KataGo 的 .bin.gz 模型（模型版本 8，V7 输入特征）转成 ONNX，给浏览器里的 onnxruntime-web 用。

用法：python convert.py <model.bin.gz> <out.onnx>

层的含义照 KataGo 源码 cpp/neuralnet/desc.cpp 和 eigenbackend.cpp：
- 批归一化后面总跟着激活（v8 都是 ReLU），这里合并成 x*scale+bias 再 ReLU。
- 棋盘多大网络就多大（H、W 可变），所以不需要 KataGo 的 mask 通道乘法：棋盘外没有格子，卷积补零就等于盘外。
- 全局池化：均值、均值×(√面积−14)/10、最大值；价值头用均值、均值×(√面积−14)/10、均值×((√面积−14)²/100−0.1)。
  两个和面积有关的系数由调用方算好，从输入 scale 传进来：[ (√A−14)/10 , (√A−14)²/100−0.1 ]。

输出（都是"轮到下的一方"的视角，和 KataGo 一样）：
  policy   [N, H*W+1]  落子概率的 logits，最后一个是停一手
  value    [N, 3]      赢 / 输 / 无结果 的 logits
  score    [N, 4]      目差均值/20、目差标准差（softplus 前）/20、领先目数/20、剩余手数方差
  ownership[N, H, W]   每个点归谁（tanh 前），正数是轮到下的一方
"""

import gzip
import sys

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper


class Reader:
    def __init__(self, data: bytes):
        self.d = data
        self.i = 0

    def tok(self) -> str:
        d = self.d
        while d[self.i] in b" \t\r\n":
            self.i += 1
        j = self.i
        while d[j] not in b" \t\r\n":
            j += 1
        s = d[self.i : j].decode()
        self.i = j
        return s

    def int(self) -> int:
        return int(self.tok())

    def float(self) -> float:
        return float(self.tok())

    def floats(self, n: int) -> np.ndarray:
        d = self.d
        while d[self.i] != ord("@"):
            self.i += 1
        assert d[self.i : self.i + 5] == b"@BIN@", "缺少二进制块头"
        self.i += 5
        a = np.frombuffer(d, dtype="<f4", count=n, offset=self.i).copy()
        self.i += 4 * n
        a[np.abs(a) < np.finfo(np.float32).tiny] = 0
        return a


def conv(r: Reader):
    name = r.tok()
    ky, kx, ic, oc, dy, dx = (r.int() for _ in range(6))
    assert dy == 1 and dx == 1
    w = r.floats(ky * kx * ic * oc).reshape(ky, kx, ic, oc).transpose(3, 2, 0, 1)  # → oc,ic,y,x
    return {"name": name, "w": np.ascontiguousarray(w)}


def bn(r: Reader):
    name = r.tok()
    n = r.int()
    eps = r.float()
    has_scale = r.int()
    has_bias = r.int()
    mean = r.floats(n)
    var = r.floats(n)
    scale = r.floats(n) if has_scale else np.ones(n, np.float32)
    bias = r.floats(n) if has_bias else np.zeros(n, np.float32)
    s = scale / np.sqrt(var + eps)
    return {"name": name, "s": s.astype(np.float32), "b": (bias - s * mean).astype(np.float32)}


def act(r: Reader):
    r.tok()  # 名字；v8 没有激活种类，都是 ReLU


def matmul(r: Reader):
    name = r.tok()
    ic, oc = r.int(), r.int()
    return {"name": name, "w": r.floats(ic * oc).reshape(ic, oc)}


def matbias(r: Reader):
    name = r.tok()
    n = r.int()
    return {"name": name, "b": r.floats(n)}


def parse(data: bytes):
    r = Reader(data)
    m = {"name": r.tok(), "version": r.int(), "nin": r.int(), "nglobal": r.int()}
    assert m["version"] == 8, f"只支持模型版本 8，这个是 {m['version']}"
    t = {"name": r.tok()}
    nblocks = r.int()
    t["c"], t["mid"], t["regular"], _dil, t["gpool"] = (r.int() for _ in range(5))
    t["conv1"] = conv(r)
    t["mm1"] = matmul(r)
    blocks = []
    for _ in range(nblocks):
        kind = r.tok()
        b = {"kind": kind, "name": r.tok()}
        b["preBN"] = bn(r)
        act(r)
        b["regular"] = conv(r)
        if kind == "gpool_block":
            b["gpool"] = conv(r)
            b["gpoolBN"] = bn(r)
            act(r)
            b["gpoolMul"] = matmul(r)
        else:
            assert kind == "ordinary_block", kind
        b["midBN"] = bn(r)
        act(r)
        b["final"] = conv(r)
        blocks.append(b)
    t["blocks"] = blocks
    t["tipBN"] = bn(r)
    act(r)
    m["trunk"] = t

    p = {"name": r.tok()}
    p["p1"] = conv(r)
    p["g1"] = conv(r)
    p["g1BN"] = bn(r)
    act(r)
    p["gpoolBias"] = matmul(r)
    p["p1BN"] = bn(r)
    act(r)
    p["p2"] = conv(r)
    p["pass"] = matmul(r)
    m["policy"] = p

    v = {"name": r.tok()}
    v["v1"] = conv(r)
    v["v1BN"] = bn(r)
    act(r)
    v["v2"] = matmul(r)
    v["v2b"] = matbias(r)
    act(r)
    v["v3"] = matmul(r)
    v["v3b"] = matbias(r)
    v["sv3"] = matmul(r)
    v["sv3b"] = matbias(r)
    v["own"] = conv(r)
    m["value"] = v
    rest = data[r.i :].strip()
    assert not rest, f"模型末尾还有 {len(rest)} 字节没读"
    return m


# ---------------------------------------------------------------- numpy 参考实现（核对 ONNX 用）


def np_conv(x, w):
    n, c, h, wd = x.shape
    oc, ic, ky, kx = w.shape
    py, px = ky // 2, kx // 2
    xp = np.pad(x, ((0, 0), (0, 0), (py, py), (px, px)))
    out = np.zeros((n, oc, h, wd), np.float64)
    for dy in range(ky):
        for dx in range(kx):
            patch = xp[:, :, dy : dy + h, dx : dx + wd]
            out += np.einsum("nchw,oc->nohw", patch, w[:, :, dy, dx])
    return out


def np_bnact(x, b):
    return np.maximum(x * b["s"][None, :, None, None] + b["b"][None, :, None, None], 0)


def np_gpool(x, sc):
    mean = x.mean(axis=(2, 3))
    return np.concatenate([mean, mean * sc[0], x.max(axis=(2, 3))], axis=1)


def np_forward(m, spatial, glob):
    h, w = spatial.shape[2:]
    s = np.sqrt(h * w) - 14
    sc = (s * 0.1, s * s * 0.01 - 0.1)
    t = m["trunk"]
    x = np_conv(spatial, t["conv1"]["w"]) + (glob @ t["mm1"]["w"])[:, :, None, None]
    for b in t["blocks"]:
        a = np_bnact(x, b["preBN"])
        reg = np_conv(a, b["regular"]["w"])
        if b["kind"] == "gpool_block":
            g = np_bnact(np_conv(a, b["gpool"]["w"]), b["gpoolBN"])
            reg = reg + (np_gpool(g, sc) @ b["gpoolMul"]["w"])[:, :, None, None]
        x = x + np_conv(np_bnact(reg, b["midBN"]), b["final"]["w"])
    x = np_bnact(x, t["tipBN"])
    p = m["policy"]
    p1 = np_conv(x, p["p1"]["w"])
    g1 = np_gpool(np_bnact(np_conv(x, p["g1"]["w"]), p["g1BN"]), sc)
    p1 = p1 + (g1 @ p["gpoolBias"]["w"])[:, :, None, None]
    pol = np_conv(np_bnact(p1, p["p1BN"]), p["p2"]["w"]).reshape(len(x), -1)
    pol = np.concatenate([pol, g1 @ p["pass"]["w"]], axis=1)
    v = m["value"]
    v1 = np_bnact(np_conv(x, v["v1"]["w"]), v["v1BN"])
    mean = v1.mean(axis=(2, 3))
    vm = np.concatenate([mean, mean * sc[0], mean * sc[1]], axis=1)
    v2 = np.maximum(vm @ v["v2"]["w"] + v["v2b"]["b"], 0)
    value = v2 @ v["v3"]["w"] + v["v3b"]["b"]
    score = v2 @ v["sv3"]["w"] + v["sv3b"]["b"]
    own = np_conv(v1, v["own"]["w"])[:, 0]
    return pol, value, score, own


# ---------------------------------------------------------------- ONNX


class G:
    def __init__(self):
        self.nodes = []
        self.inits = []
        self.n = 0

    def name(self, p):
        self.n += 1
        return f"{p}_{self.n}"

    def const(self, arr, p="c"):
        nm = self.name(p)
        self.inits.append(numpy_helper.from_array(np.asarray(arr, np.float32), nm))
        return nm

    def op(self, kind, ins, p=None, **attrs):
        out = self.name(p or kind.lower())
        self.nodes.append(helper.make_node(kind, ins, [out], **attrs))
        return out

    def conv(self, x, c):
        k = c["w"].shape[2]
        return self.op("Conv", [x, self.const(c["w"], c["name"])], pads=[k // 2] * 4)

    def bnact(self, x, b):
        s = self.const(b["s"].reshape(1, -1, 1, 1), b["name"] + "_s")
        bb = self.const(b["b"].reshape(1, -1, 1, 1), b["name"] + "_b")
        return self.op("Relu", [self.op("Add", [self.op("Mul", [x, s]), bb])])

    def matmul(self, x, mm):
        return self.op("MatMul", [x, self.const(mm["w"], mm["name"])])

    def as_bias(self, v):
        return self.op("Unsqueeze", [v, self.axes23])

    def gpool(self, x, sc0):
        mean = self.op("ReduceMean", [x, self.axes23], keepdims=0)
        mx = self.op("ReduceMax", [x, self.axes23], keepdims=0)
        return self.op("Concat", [mean, self.op("Mul", [mean, sc0]), mx], axis=1)


def build(m):
    g = G()
    g.axes23 = "axes23"
    g.inits.append(numpy_helper.from_array(np.array([2, 3], np.int64), "axes23"))
    sc0 = g.op("Slice", ["scale", g_i64(g, [0]), g_i64(g, [1])], "sc0")
    sc1 = g.op("Slice", ["scale", g_i64(g, [1]), g_i64(g, [2])], "sc1")

    t = m["trunk"]
    x = g.op("Add", [g.conv("spatial", t["conv1"]), g.as_bias(g.matmul("global", t["mm1"]))], "trunk0")
    for b in t["blocks"]:
        a = g.bnact(x, b["preBN"])
        reg = g.conv(a, b["regular"])
        if b["kind"] == "gpool_block":
            gp = g.bnact(g.conv(a, b["gpool"]), b["gpoolBN"])
            reg = g.op("Add", [reg, g.as_bias(g.matmul(g.gpool(gp, sc0), b["gpoolMul"]))])
        x = g.op("Add", [x, g.conv(g.bnact(reg, b["midBN"]), b["final"])], "trunk")
    x = g.bnact(x, t["tipBN"])

    p = m["policy"]
    g1 = g.gpool(g.bnact(g.conv(x, p["g1"]), p["g1BN"]), sc0)
    p1 = g.op("Add", [g.conv(x, p["p1"]), g.as_bias(g.matmul(g1, p["gpoolBias"]))])
    pol = g.op("Flatten", [g.conv(g.bnact(p1, p["p1BN"]), p["p2"])], axis=1)
    nodes_out = {}
    nodes_out["policy"] = g.op("Concat", [pol, g.matmul(g1, p["pass"])], axis=1)

    v = m["value"]
    v1 = g.bnact(g.conv(x, v["v1"]), v["v1BN"])
    mean = g.op("ReduceMean", [v1, g.axes23], keepdims=0)
    vm = g.op("Concat", [mean, g.op("Mul", [mean, sc0]), g.op("Mul", [mean, sc1])], axis=1)
    v2 = g.op("Relu", [g.op("Add", [g.matmul(vm, v["v2"]), g.const(v["v2b"]["b"])])])
    nodes_out["value"] = g.op("Add", [g.matmul(v2, v["v3"]), g.const(v["v3b"]["b"])])
    nodes_out["score"] = g.op("Add", [g.matmul(v2, v["sv3"]), g.const(v["sv3b"]["b"])])
    own = g.conv(v1, v["own"])
    nodes_out["ownership"] = g.op("Squeeze", [own, g_i64(g, [1])])

    # 把最后的节点改名成输出名
    for out_name, tensor in nodes_out.items():
        for node in g.nodes:
            if tensor in node.output:
                node.output[list(node.output).index(tensor)] = out_name

    F = TensorProto.FLOAT
    graph = helper.make_graph(
        g.nodes,
        m["name"],
        [
            helper.make_tensor_value_info("spatial", F, ["N", m["nin"], "H", "W"]),
            helper.make_tensor_value_info("global", F, ["N", m["nglobal"]]),
            helper.make_tensor_value_info("scale", F, [2]),
        ],
        [
            helper.make_tensor_value_info("policy", F, ["N", "P"]),
            helper.make_tensor_value_info("value", F, ["N", 3]),
            helper.make_tensor_value_info("score", F, ["N", 4]),
            helper.make_tensor_value_info("ownership", F, ["N", "H", "W"]),
        ],
        g.inits,
    )
    model = helper.make_model(graph, opset_imports=[helper.make_opsetid("", 18)], producer_name="qipan-katago-convert")
    model.ir_version = 8
    onnx.checker.check_model(model)
    return model


def g_i64(g, v):
    nm = g.name("i64")
    g.inits.append(numpy_helper.from_array(np.array(v, np.int64), nm))
    return nm


def main():
    src, out = sys.argv[1], sys.argv[2]
    m = parse(gzip.open(src).read())
    t = m["trunk"]
    print(f"{m['name']}：版本 {m['version']}，输入 {m['nin']}+{m['nglobal']}，{len(t['blocks'])} 块 × {t['c']} 通道")
    model = build(m)
    onnx.save(model, out)

    # 核对：随机输入，ONNX 和 numpy 参考实现的输出一致
    import onnxruntime as ort

    sess = ort.InferenceSession(out, providers=["CPUExecutionProvider"])
    rng = np.random.default_rng(1)
    for size in (9, 13, 19):
        sp = (rng.random((2, m["nin"], size, size)) < 0.3).astype(np.float32)
        sp[:, 0] = 1
        gl = rng.normal(0, 0.5, (2, m["nglobal"])).astype(np.float32)
        s = np.sqrt(size * size) - 14
        scale = np.array([s * 0.1, s * s * 0.01 - 0.1], np.float32)
        got = sess.run(None, {"spatial": sp, "global": gl, "scale": scale})
        ref = np_forward(m, sp.astype(np.float64), gl.astype(np.float64))
        errs = [float(np.max(np.abs(a - b))) for a, b in zip(got, ref)]
        print(f"  {size} 路：最大误差 policy {errs[0]:.2e} value {errs[1]:.2e} score {errs[2]:.2e} ownership {errs[3]:.2e}")
        assert max(errs) < 1e-3


if __name__ == "__main__":
    main()
