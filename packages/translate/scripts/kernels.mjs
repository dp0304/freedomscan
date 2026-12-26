/**
 * Builds the matrix kernels (src/nmt/kernels.ts) from the WebAssembly text below. Run it after a change:
 *   node scripts/kernels.mjs
 * Two builds of the same functions: `relaxed` uses the dot product instruction of the CPU through relaxed
 * SIMD (Chrome 114+; SDOT on ARM phones), `plain` runs wherever there is SIMD. Weights stay in the layout of
 * the model file, one output column after the other, so a model needs no second copy in memory.
 */
import { writeFileSync } from "node:fs";
import wabt from "wabt";

const range = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join("\n");
const f4 = (v) => `(v128.const f32x4 ${v} ${v} ${v} ${v})`;

/** Out[rows × cols] = scale · (A · Bᵀ) + bias. `picked`: B's columns come from a list of addresses. */
function affine(name, picked, relaxed) {
  const block = (R) => {
    const acc = (r, k) => `$s${r}${k}`;
    const dot = (r, k) =>
      relaxed
        ? `(local.set ${acc(r, k)} (i32x4.relaxed_dot_i8x16_i7x16_add_s (local.get $vb) (local.get $va${r}) (local.get ${acc(r, k)})))`
        : `(local.set ${acc(r, k)} (i32x4.add (local.get ${acc(r, k)}) (i32x4.extadd_pairwise_i16x8_s (i16x8.add (i16x8.extmul_low_i8x16_s (local.get $vb) (local.get $va${r})) (i16x8.extmul_high_i8x16_s (local.get $vb) (local.get $va${r}))))))`;
    const pair = (a, b) => `(i32x4.add (i8x16.shuffle 0 1 2 3 16 17 18 19 8 9 10 11 24 25 26 27 (local.get ${a}) (local.get ${b})) (i8x16.shuffle 4 5 6 7 20 21 22 23 12 13 14 15 28 29 30 31 (local.get ${a}) (local.get ${b})))`;
    return `
      (local.set $c (i32.const 0))
      (loop $cols
        ${range(4, (k) =>
          picked
            ? `(local.set $b${k} (i32.load offset=${4 * k} (i32.add (local.get $b) (i32.shl (local.get $c) (i32.const 2)))))`
            : k === 0
              ? `(local.set $b0 (i32.add (local.get $b) (i32.mul (local.get $c) (local.get $width))))`
              : `(local.set $b${k} (i32.add (local.get $b${k - 1}) (local.get $width)))`,
        )}
        ${range(R, (r) => range(4, (k) => `(local.set ${acc(r, k)} (v128.const i32x4 0 0 0 0))`))}
        ${range(R, (r) => `(local.set $a${r} ${r === 0 ? "(local.get $a)" : `(i32.add (local.get $a) (local.get $width))`})`)}
        (local.set $n (local.get $width))
        (loop $dot
          ${range(R, (r) => `(local.set $va${r} (v128.load (local.get $a${r})))`)}
          ${range(4, (k) => `(local.set $vb (v128.load (local.get $b${k}))) ${range(R, (r) => dot(r, k))}`)}
          ${range(R, (r) => `(local.set $a${r} (i32.add (local.get $a${r}) (i32.const 16)))`)}
          ${range(4, (k) => `(local.set $b${k} (i32.add (local.get $b${k}) (i32.const 16)))`)}
          (br_if $dot (local.tee $n (i32.sub (local.get $n) (i32.const 16)))))
        ${range(
          R,
          (r) => `
        (local.set $t0 ${pair(acc(r, 0), acc(r, 1))})
        (local.set $t1 ${pair(acc(r, 2), acc(r, 3))})
        (v128.store (i32.add (local.get $out) (i32.shl (i32.add (local.get $c) ${r === 0 ? "(i32.const 0)" : "(local.get $cols)"}) (i32.const 2)))
          (f32x4.add
            (f32x4.mul (f32x4.convert_i32x4_s (i32x4.add
              (i8x16.shuffle 0 1 2 3 4 5 6 7 16 17 18 19 20 21 22 23 (local.get $t0) (local.get $t1))
              (i8x16.shuffle 8 9 10 11 12 13 14 15 24 25 26 27 28 29 30 31 (local.get $t0) (local.get $t1)))) (local.get $k))
            (v128.load (i32.add (local.get $bias) (i32.shl (local.get $c) (i32.const 2))))))`,
        )}
        (br_if $cols (i32.lt_u (local.tee $c (i32.add (local.get $c) (i32.const 4))) (local.get $cols))))`;
  };
  return `
  (func (export "${name}") (param $a i32) (param $b i32) (param $bias i32) (param $out i32) (param $rows i32) (param $width i32) (param $cols i32) (param $scale f32)
    (local $c i32) (local $n i32) (local $k v128) (local $vb v128) (local $t0 v128) (local $t1 v128)
    ${range(4, (k) => `(local $b${k} i32)`)}
    ${range(2, (r) => `(local $a${r} i32) (local $va${r} v128) ${range(4, (k) => `(local $s${r}${k} v128)`)}`)}
    (local.set $k (f32x4.splat (local.get $scale)))
    (block $one
      (loop $two
        (br_if $one (i32.lt_u (local.get $rows) (i32.const 2)))
        ${block(2)}
        (local.set $a (i32.add (local.get $a) (i32.shl (local.get $width) (i32.const 1))))
        (local.set $out (i32.add (local.get $out) (i32.shl (local.get $cols) (i32.const 3))))
        (local.set $rows (i32.sub (local.get $rows) (i32.const 2)))
        (br $two)))
    (if (local.get $rows) (then ${block(1)})))`;
}

const wat = (relaxed) => `
(module
  (import "env" "memory" (memory 1))

  ;; e^x, four at a time (the polynomial of Cephes' expf).
  (func $exp (param $x v128) (result v128) (local $n v128)
    (local.set $x (f32x4.max (f32x4.min (local.get $x) ${f4(88)}) ${f4(-87)}))
    (local.set $n (f32x4.nearest (f32x4.mul (local.get $x) ${f4(1.44269504088896341)})))
    (local.set $x (f32x4.add (f32x4.sub (local.get $x) (f32x4.mul (local.get $n) ${f4(0.693359375)})) (f32x4.mul (local.get $n) ${f4(2.12194440e-4)})))
    (f32x4.mul
      (f32x4.add (f32x4.add (f32x4.mul (f32x4.mul (local.get $x) (local.get $x))
        ${[1.3981999507e-3, 8.3334519073e-3, 4.1665795894e-2, 1.6666665459e-1, 5.0000001201e-1].reduce((poly, c) => `(f32x4.add (f32x4.mul ${poly} (local.get $x)) ${f4(c)})`, f4(1.9875691500e-4))}
      ) (local.get $x)) ${f4(1)})
      (i32x4.shl (i32x4.add (i32x4.trunc_sat_f32x4_s (local.get $n)) (v128.const i32x4 127 127 127 127)) (i32.const 23))))

  ;; Floats to signed bytes. n is a multiple of 16.
  (func (export "quantize") (param $x i32) (param $out i32) (param $n i32) (param $scale f32) (local $k v128)
    (local.set $k (f32x4.splat (local.get $scale)))
    (loop $l
      (v128.store (local.get $out) (i8x16.max_s (v128.const i32x4 0x81818181 0x81818181 0x81818181 0x81818181) (i8x16.narrow_i16x8_s
        (i16x8.narrow_i32x4_s ${[0, 16].map((o) => `(i32x4.trunc_sat_f32x4_s (f32x4.nearest (f32x4.mul (v128.load offset=${o} (local.get $x)) (local.get $k))))`).join(" ")})
        (i16x8.narrow_i32x4_s ${[32, 48].map((o) => `(i32x4.trunc_sat_f32x4_s (f32x4.nearest (f32x4.mul (v128.load offset=${o} (local.get $x)) (local.get $k))))`).join(" ")}))))
      (local.set $x (i32.add (local.get $x) (i32.const 64)))
      (local.set $out (i32.add (local.get $out) (i32.const 16)))
      (br_if $l (local.tee $n (i32.sub (local.get $n) (i32.const 16))))))

  ${affine("affine", false, relaxed)}
  ${affine("affineOf", true, relaxed)}

  (func (export "relu") (param $x i32) (param $n i32)
    (loop $l
      (v128.store (local.get $x) (f32x4.max (v128.load (local.get $x)) (v128.const i32x4 0 0 0 0)))
      (local.set $x (i32.add (local.get $x) (i32.const 16)))
      (br_if $l (local.tee $n (i32.sub (local.get $n) (i32.const 4))))))

  ;; x = norm(x + y) · scale + bias, row by row.
  (func (export "addNorm") (param $x i32) (param $y i32) (param $scale i32) (param $bias i32) (param $rows i32) (param $dim i32)
    (local $i i32) (local $s v128) (local $m v128) (local $v v128) (local $bytes i32)
    (local.set $bytes (i32.shl (local.get $dim) (i32.const 2)))
    (loop $row
      (local.set $s (v128.const i32x4 0 0 0 0))
      (local.set $i (i32.const 0))
      (loop $l
        (local.set $v (f32x4.add (v128.load (i32.add (local.get $x) (local.get $i))) (v128.load (i32.add (local.get $y) (local.get $i)))))
        (v128.store (i32.add (local.get $x) (local.get $i)) (local.get $v))
        (local.set $s (f32x4.add (local.get $s) (local.get $v)))
        (br_if $l (i32.lt_u (local.tee $i (i32.add (local.get $i) (i32.const 16))) (local.get $bytes))))
      (local.set $m (f32x4.splat (f32.div (f32.add (f32.add (f32x4.extract_lane 0 (local.get $s)) (f32x4.extract_lane 1 (local.get $s))) (f32.add (f32x4.extract_lane 2 (local.get $s)) (f32x4.extract_lane 3 (local.get $s)))) (f32.convert_i32_u (local.get $dim)))))
      (local.set $s (v128.const i32x4 0 0 0 0))
      (local.set $i (i32.const 0))
      (loop $l
        (local.set $v (f32x4.sub (v128.load (i32.add (local.get $x) (local.get $i))) (local.get $m)))
        (local.set $s (f32x4.add (local.get $s) (f32x4.mul (local.get $v) (local.get $v))))
        (br_if $l (i32.lt_u (local.tee $i (i32.add (local.get $i) (i32.const 16))) (local.get $bytes))))
      (local.set $s (f32x4.splat (f32.div (f32.const 1) (f32.sqrt (f32.add (f32.const 1e-9) (f32.div (f32.add (f32.add (f32x4.extract_lane 0 (local.get $s)) (f32x4.extract_lane 1 (local.get $s))) (f32.add (f32x4.extract_lane 2 (local.get $s)) (f32x4.extract_lane 3 (local.get $s)))) (f32.convert_i32_u (local.get $dim))))))))
      (local.set $i (i32.const 0))
      (loop $l
        (v128.store (i32.add (local.get $x) (local.get $i))
          (f32x4.add (f32x4.mul (f32x4.mul (f32x4.sub (v128.load (i32.add (local.get $x) (local.get $i))) (local.get $m)) (local.get $s)) (v128.load (i32.add (local.get $scale) (local.get $i)))) (v128.load (i32.add (local.get $bias) (local.get $i)))))
        (br_if $l (i32.lt_u (local.tee $i (i32.add (local.get $i) (i32.const 16))) (local.get $bytes))))
      (local.set $x (i32.add (local.get $x) (local.get $bytes)))
      (local.set $y (i32.add (local.get $y) (local.get $bytes)))
      (br_if $row (local.tee $rows (i32.sub (local.get $rows) (i32.const 1))))))

  ;; One step of the recurrent unit: f = sigmoid(f), c = f·c + (1 − f)·x, x = max(0, c).
  (func (export "ssru") (param $c i32) (param $f i32) (param $x i32) (param $n i32) (local $g v128) (local $v v128)
    (loop $l
      (local.set $g (f32x4.div ${f4(1)} (f32x4.add ${f4(1)} (call $exp (f32x4.neg (v128.load (local.get $f)))))))
      (local.set $v (f32x4.add (f32x4.mul (local.get $g) (v128.load (local.get $c))) (f32x4.mul (f32x4.sub ${f4(1)} (local.get $g)) (v128.load (local.get $x)))))
      (v128.store (local.get $c) (local.get $v))
      (v128.store (local.get $x) (f32x4.max (local.get $v) (v128.const i32x4 0 0 0 0)))
      (local.set $c (i32.add (local.get $c) (i32.const 16)))
      (local.set $f (i32.add (local.get $f) (i32.const 16)))
      (local.set $x (i32.add (local.get $x) (i32.const 16)))
      (br_if $l (local.tee $n (i32.sub (local.get $n) (i32.const 4))))))

  ;; Attention of rows of q over rows of k and v, all heads. w: room for the weights of one row.
  (func (export "attend") (param $q i32) (param $k i32) (param $v i32) (param $out i32) (param $rows i32) (param $keys i32) (param $heads i32) (param $head i32) (param $w i32)
    (local $row i32) (local $h i32) (local $s i32) (local $i i32) (local $qp i32) (local $kp i32) (local $vp i32) (local $op i32) (local $wp i32) (local $stride i32) (local $size i32) (local $full i32)
    (local $a v128) (local $b v128) (local $c v128) (local $d v128) (local $max v128) (local $sum v128) (local $root v128)
    (local.set $size (i32.shl (local.get $head) (i32.const 2)))
    (local.set $stride (i32.mul (local.get $size) (local.get $heads)))
    (local.set $full (i32.shl (i32.and (i32.add (local.get $keys) (i32.const 3)) (i32.const -4)) (i32.const 2)))
    (local.set $root (f32x4.splat (f32.div (f32.const 1) (f32.sqrt (f32.convert_i32_u (local.get $head))))))
    (loop $rows
      (local.set $h (i32.const 0))
      (loop $heads
        (local.set $qp (i32.add (local.get $q) (i32.mul (local.get $h) (local.get $size))))
        (local.set $kp (i32.add (local.get $k) (i32.mul (local.get $h) (local.get $size))))
        ;; Keys that fill up the last four get no weight.
        (v128.store (i32.add (local.get $w) (i32.sub (local.get $full) (i32.const 16))) ${f4(-1e9)})
        (local.set $s (i32.const 0))
        (loop $keys
          ${["a", "b", "c", "d"].map((r) => `(local.set $${r} (v128.const i32x4 0 0 0 0))`).join(" ")}
          (local.set $i (i32.const 0))
          (loop $dot
            ${["a", "b", "c", "d"].map((r, o) => `(local.set $${r} (f32x4.add (local.get $${r}) (f32x4.mul (v128.load offset=${16 * o} (i32.add (local.get $qp) (local.get $i))) (v128.load offset=${16 * o} (i32.add (local.get $kp) (local.get $i))))))`).join("\n")}
            (br_if $dot (i32.lt_u (local.tee $i (i32.add (local.get $i) (i32.const 64))) (local.get $size))))
          (local.set $a (f32x4.mul (local.get $root) (f32x4.add (f32x4.add (local.get $a) (local.get $b)) (f32x4.add (local.get $c) (local.get $d)))))
          (f32.store (i32.add (local.get $w) (i32.shl (local.get $s) (i32.const 2)))
            (f32.add (f32.add (f32x4.extract_lane 0 (local.get $a)) (f32x4.extract_lane 1 (local.get $a))) (f32.add (f32x4.extract_lane 2 (local.get $a)) (f32x4.extract_lane 3 (local.get $a)))))
          (local.set $kp (i32.add (local.get $kp) (local.get $stride)))
          (br_if $keys (i32.lt_u (local.tee $s (i32.add (local.get $s) (i32.const 1))) (local.get $keys))))
        ;; Softmax
        (local.set $max ${f4(-1e9)})
        (local.set $i (i32.const 0))
        (loop $l
          (local.set $max (f32x4.max (local.get $max) (v128.load (i32.add (local.get $w) (local.get $i)))))
          (br_if $l (i32.lt_u (local.tee $i (i32.add (local.get $i) (i32.const 16))) (local.get $full))))
        (local.set $max (f32x4.splat (f32.max (f32.max (f32x4.extract_lane 0 (local.get $max)) (f32x4.extract_lane 1 (local.get $max))) (f32.max (f32x4.extract_lane 2 (local.get $max)) (f32x4.extract_lane 3 (local.get $max))))))
        (local.set $sum (v128.const i32x4 0 0 0 0))
        (local.set $i (i32.const 0))
        (loop $l
          (local.set $wp (i32.add (local.get $w) (local.get $i)))
          (local.set $a (call $exp (f32x4.sub (v128.load (local.get $wp)) (local.get $max))))
          (v128.store (local.get $wp) (local.get $a))
          (local.set $sum (f32x4.add (local.get $sum) (local.get $a)))
          (br_if $l (i32.lt_u (local.tee $i (i32.add (local.get $i) (i32.const 16))) (local.get $full))))
        (local.set $sum (f32x4.splat (f32.div (f32.const 1) (f32.add (f32.add (f32x4.extract_lane 0 (local.get $sum)) (f32x4.extract_lane 1 (local.get $sum))) (f32.add (f32x4.extract_lane 2 (local.get $sum)) (f32x4.extract_lane 3 (local.get $sum)))))))
        ;; What it sees
        (local.set $op (i32.add (local.get $out) (i32.mul (local.get $h) (local.get $size))))
        (local.set $i (i32.const 0))
        (loop $clear (v128.store (i32.add (local.get $op) (local.get $i)) (v128.const i32x4 0 0 0 0)) (br_if $clear (i32.lt_u (local.tee $i (i32.add (local.get $i) (i32.const 16))) (local.get $size))))
        (local.set $vp (i32.add (local.get $v) (i32.mul (local.get $h) (local.get $size))))
        (local.set $s (i32.const 0))
        (loop $keys
          (local.set $a (f32x4.mul (local.get $sum) (v128.load32_splat (i32.add (local.get $w) (i32.shl (local.get $s) (i32.const 2))))))
          (local.set $i (i32.const 0))
          (loop $l
            (v128.store (i32.add (local.get $op) (local.get $i)) (f32x4.add (v128.load (i32.add (local.get $op) (local.get $i))) (f32x4.mul (local.get $a) (v128.load (i32.add (local.get $vp) (local.get $i))))))
            (br_if $l (i32.lt_u (local.tee $i (i32.add (local.get $i) (i32.const 16))) (local.get $size))))
          (local.set $vp (i32.add (local.get $vp) (local.get $stride)))
          (br_if $keys (i32.lt_u (local.tee $s (i32.add (local.get $s) (i32.const 1))) (local.get $keys))))
        (br_if $heads (i32.lt_u (local.tee $h (i32.add (local.get $h) (i32.const 1))) (local.get $heads))))
      (local.set $q (i32.add (local.get $q) (local.get $stride)))
      (local.set $out (i32.add (local.get $out) (local.get $stride)))
      (br_if $rows (i32.lt_u (local.tee $row (i32.add (local.get $row) (i32.const 1))) (local.get $rows)))))
)`;

const w = await wabt();
const make = (relaxed) => {
  const m = w.parseWat("kernels.wat", wat(relaxed), { simd: true, relaxed_simd: relaxed });
  m.resolveNames();
  m.validate();
  return Buffer.from(m.toBinary({}).buffer);
};
const [relaxed, plain] = [make(true), make(false)];
writeFileSync(
  new URL("../src/nmt/kernels.ts", import.meta.url),
  `// Generated by scripts/kernels.mjs. The same functions twice; see there.\nexport const RELAXED = ${JSON.stringify(relaxed.toString("base64"))};\nexport const PLAIN = ${JSON.stringify(plain.toString("base64"))};\n`,
);
console.log(`relaxed ${relaxed.length} bytes, plain ${plain.length} bytes, valid here: ${WebAssembly.validate(relaxed)} ${WebAssembly.validate(plain)}`);
