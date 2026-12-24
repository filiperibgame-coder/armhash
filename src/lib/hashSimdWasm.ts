// Hand-assembled 4-way WebAssembly 128-bit SIMD (i32x4 / ARM64 NEON) module for
// SHA-256d (Bitcoin double-SHA256 midstate) and BLAKE3-Eco.
// Executes 4 nonces in parallel per loop iteration with SIMD threshold filtering.

export const HASH_PTR_MIDSTATE = 0x0120; // 32 bytes (8 x u32)
export const HASH_PTR_TAIL3 = 0x0140;    // 12 bytes (3 x u32: header words 16..18)
export const HASH_PTR_OUT = 0x0180;      // 32 bytes (8 x u32 winning digest words)

const PTR_K = 0x0000;        // 256 bytes (64 x u32 SHA256_K)
const PTR_IV = 0x0100;       // 32 bytes (8 x u32 SHA256_IV / BLAKE3_IV)
const PTR_W = 0x0200;        // 1024 bytes (64 x v128)
const PTR_W2 = 0x0600;       // 1024 bytes (64 x v128)
const PTR_ST = 0x0a00;       // 128 bytes (8 x v128)
const PTR_B3_MSG = 0x0b00;   // 256 bytes (16 x v128)
const PTR_B3_TMP = 0x0c00;   // 256 bytes (16 x v128)

const SHA256_K_U32 = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

const SHA256_IV_U32 = [
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
];

const BLAKE3_MSG_PERM = [2, 6, 3, 10, 7, 0, 4, 13, 1, 11, 12, 5, 9, 14, 15, 8];

function uleb(n: number): number[] {
  const out: number[] = [];
  let v = n >>> 0;
  do {
    let b = v & 0x7f;
    v >>>= 7;
    if (v !== 0) b |= 0x80;
    out.push(b);
  } while (v !== 0);
  return out;
}

function sleb(n: number): number[] {
  const out: number[] = [];
  let v = n | 0;
  let more = true;
  while (more) {
    let b = v & 0x7f;
    v >>= 7;
    if ((v === 0 && (b & 0x40) === 0) || (v === -1 && (b & 0x40) !== 0)) {
      more = false;
    } else {
      b |= 0x80;
    }
    out.push(b);
  }
  return out;
}

function section(id: number, body: number[]): number[] {
  return [id, ...uleb(body.length), ...body];
}

function strBytes(s: string): number[] {
  const bytes = Array.from(new TextEncoder().encode(s));
  return [...uleb(bytes.length), ...bytes];
}

function u32leBytes(words: number[]): number[] {
  const out: number[] = [];
  for (const w of words) {
    out.push(w & 0xff, (w >>> 8) & 0xff, (w >>> 16) & 0xff, (w >>> 24) & 0xff);
  }
  return out;
}

const I32 = 0x7f;
const V128 = 0x7b;
const VOID = 0x40;

const OP = {
  block: 0x02,
  loop: 0x03,
  if_: 0x04,
  end: 0x0b,
  br: 0x0c,
  br_if: 0x0d,
  return_: 0x0f,
  call: 0x10,
  local_get: 0x20,
  local_set: 0x21,
  local_tee: 0x22,
  i32_store: 0x36,
  i32_const: 0x41,
  i32_ge_u: 0x4f,
  i32_add: 0x6a,
  i32_shl: 0x74,
};

const SIMD = {
  prefix: 0xfd,
  v128_load: 0,
  v128_load32_splat: 9,
  v128_store: 11,
  v128_const: 12,
  i8x16_shuffle: 13,
  i32x4_splat: 17,
  i32x4_extract_lane: 27,
  i32x4_le_u: 62,
  v128_or: 80,
  v128_xor: 81,
  v128_bitselect: 82,
  v128_any_true: 83,
  i32x4_shl: 171,
  i32x4_shr_u: 173,
  i32x4_add: 174,
  i32x4_mul: 181,
};

const lget = (i: number) => [OP.local_get, ...uleb(i)];
const lset = (i: number) => [OP.local_set, ...uleb(i)];
const ltee = (i: number) => [OP.local_tee, ...uleb(i)];
const i32c = (v: number) => [OP.i32_const, ...sleb(v)];
const st32 = (off = 0) => [OP.i32_store, 0x02, ...uleb(off)];
const ld128 = (off = 0) => [SIMD.prefix, ...uleb(SIMD.v128_load), 0x04, ...uleb(off)];
const ld32Splat = (off = 0) => [SIMD.prefix, ...uleb(SIMD.v128_load32_splat), 0x02, ...uleb(off)];
const st128 = (off = 0) => [SIMD.prefix, ...uleb(SIMD.v128_store), 0x04, ...uleb(off)];
const vconst = (bytes16: number[]) => [SIMD.prefix, ...uleb(SIMD.v128_const), ...bytes16];
const i32x4Splat = () => [SIMD.prefix, ...uleb(SIMD.i32x4_splat)];
const i32x4LeU = () => [SIMD.prefix, ...uleb(SIMD.i32x4_le_u)];
const vxor = () => [SIMD.prefix, ...uleb(SIMD.v128_xor)];
const vor = () => [SIMD.prefix, ...uleb(SIMD.v128_or)];
const vbitselect = () => [SIMD.prefix, ...uleb(SIMD.v128_bitselect)];
const vanyTrue = () => [SIMD.prefix, ...uleb(SIMD.v128_any_true)];
const i32x4Add = () => [SIMD.prefix, ...uleb(SIMD.i32x4_add)];
const i32x4Mul = () => [SIMD.prefix, ...uleb(SIMD.i32x4_mul)];
const i32x4Shl = () => [SIMD.prefix, ...uleb(SIMD.i32x4_shl)];
const i32x4ShrU = () => [SIMD.prefix, ...uleb(SIMD.i32x4_shr_u)];
const lane32 = (idx: number) => [SIMD.prefix, ...uleb(SIMD.i32x4_extract_lane), idx];
const shuffleBytes = (lanes: number[]) => [SIMD.prefix, ...uleb(SIMD.i8x16_shuffle), ...lanes];

const SHUFFLE_BSWAP32 = [3, 2, 1, 0, 7, 6, 5, 4, 11, 10, 9, 8, 15, 14, 13, 12];

function rotr32x4(vLocal: number, k: number): number[] {
  return [
    ...lget(vLocal),
    ...i32c(k),
    ...i32x4ShrU(),
    ...lget(vLocal),
    ...i32c(32 - k),
    ...i32x4Shl(),
    ...vor(),
  ];
}

export function buildHashSimdWasmBytes(): Uint8Array {
  // Types:
  // 0: (i32, i32) -> void
  // 1: (i32, i32, i32, i32) -> i32
  const typeSec = section(1, [
    ...uleb(2),
    0x60, 2, I32, I32, 0,
    0x60, 4, I32, I32, I32, I32, 1, I32,
  ]);

  const memSec = section(5, [
    ...uleb(1),
    0x00, ...uleb(1), // 1 page = 64 KB
  ]);

  // Functions:
  // 0: sha256Compress4Way(stPtr, wPtr) [0]
  // 1: mineSha256dBatch(startNonce, stride, count, threshTop32) -> matchedIterOrMinus1 [1]
  // 2: mineBlake3Batch(startNonce, stride, count, threshTop32) -> matchedIterOrMinus1 [1]
  const funcSec = section(3, [...uleb(3), 0, 1, 1]);

  const exportSec = section(7, [
    ...uleb(3),
    ...strBytes('memory'), 0x02, ...uleb(0),
    ...strBytes('mineSha256dBatch'), 0x00, ...uleb(1),
    ...strBytes('mineBlake3Batch'), 0x00, ...uleb(2),
  ]);

  // --- Func 0: sha256Compress4Way(stPtr: 0, wPtr: 1) ---
  const f0: number[] = [
    ...uleb(2),
    ...uleb(3), I32,
    ...uleb(12), V128,
    ...lget(1), ...ltee(2),
    ...i32c(768), OP.i32_add, ...lset(3),
    OP.block, VOID,
    OP.loop, VOID,
    ...lget(2), ...lget(3), OP.i32_ge_u, OP.br_if, 1,
    ...lget(2), ...ld128(16), ...lset(13),
    ...rotr32x4(13, 7),
    ...rotr32x4(13, 18), ...vxor(),
    ...lget(13), ...i32c(3), ...i32x4ShrU(), ...vxor(), ...lset(14),
    ...lget(2), ...ld128(224), ...lset(13),
    ...rotr32x4(13, 17),
    ...rotr32x4(13, 19), ...vxor(),
    ...lget(13), ...i32c(10), ...i32x4ShrU(), ...vxor(), ...lset(15),
    ...lget(2),
    ...lget(2), ...ld128(0),
    ...lget(14), ...i32x4Add(),
    ...lget(2), ...ld128(144), ...i32x4Add(),
    ...lget(15), ...i32x4Add(),
    ...st128(256),
    ...lget(2), ...i32c(16), OP.i32_add, ...lset(2),
    OP.br, 0,
    OP.end,
    OP.end,

    ...lget(0), ...ld128(0), ...lset(5),
    ...lget(0), ...ld128(16), ...lset(6),
    ...lget(0), ...ld128(32), ...lset(7),
    ...lget(0), ...ld128(48), ...lset(8),
    ...lget(0), ...ld128(64), ...lset(9),
    ...lget(0), ...ld128(80), ...lset(10),
    ...lget(0), ...ld128(96), ...lset(11),
    ...lget(0), ...ld128(112), ...lset(12),

    ...lget(1), ...ltee(2),
    ...i32c(1024), OP.i32_add, ...lset(3),
    ...i32c(PTR_K), ...lset(4),
    OP.block, VOID,
    OP.loop, VOID,
    ...lget(2), ...lget(3), OP.i32_ge_u, OP.br_if, 1,
    ...rotr32x4(9, 6),
    ...rotr32x4(9, 11), ...vxor(),
    ...rotr32x4(9, 25), ...vxor(),
    ...lget(10), ...lget(11), ...lget(9), ...vbitselect(),
    ...i32x4Add(),
    ...lget(12), ...i32x4Add(),
    ...lget(4), ...ld32Splat(0), ...i32x4Add(),
    ...lget(2), ...ld128(0), ...i32x4Add(), ...lset(16),
    ...rotr32x4(5, 2),
    ...rotr32x4(5, 13), ...vxor(),
    ...rotr32x4(5, 22), ...vxor(),
    ...lget(7), ...lget(5), ...lget(5), ...lget(6), ...vxor(), ...vbitselect(),
    ...i32x4Add(), ...lset(13),

    ...lget(11), ...lset(12),
    ...lget(10), ...lset(11),
    ...lget(9), ...lset(10),
    ...lget(8), ...lget(16), ...i32x4Add(), ...lset(9),
    ...lget(7), ...lset(8),
    ...lget(6), ...lset(7),
    ...lget(5), ...lset(6),
    ...lget(16), ...lget(13), ...i32x4Add(), ...lset(5),

    ...lget(2), ...i32c(16), OP.i32_add, ...lset(2),
    ...lget(4), ...i32c(4), OP.i32_add, ...lset(4),
    OP.br, 0,
    OP.end,
    OP.end,

    ...lget(0), ...lget(0), ...ld128(0), ...lget(5), ...i32x4Add(), ...st128(0),
    ...lget(0), ...lget(0), ...ld128(16), ...lget(6), ...i32x4Add(), ...st128(16),
    ...lget(0), ...lget(0), ...ld128(32), ...lget(7), ...i32x4Add(), ...st128(32),
    ...lget(0), ...lget(0), ...ld128(48), ...lget(8), ...i32x4Add(), ...st128(48),
    ...lget(0), ...lget(0), ...ld128(64), ...lget(9), ...i32x4Add(), ...st128(64),
    ...lget(0), ...lget(0), ...ld128(80), ...lget(10), ...i32x4Add(), ...st128(80),
    ...lget(0), ...lget(0), ...ld128(96), ...lget(11), ...i32x4Add(), ...st128(96),
    ...lget(0), ...lget(0), ...ld128(112), ...lget(12), ...i32x4Add(), ...st128(112),
    OP.end,
  ];

  // --- Func 1: mineSha256dBatch(startNonce: 0, stride: 1, count: 2, threshTop32: 3) -> matchedIterOrMinus1 ---
  // Locals i32 (4..4): 4=iter
  // Locals v128 (5..9): 5=vecNonces, 6=vecStride4, 7=vecThresh, 8=hit4, 9=zeroVec
  const f1: number[] = [
    ...uleb(2),
    ...uleb(1), I32,
    ...uleb(5), V128,

    ...vconst(new Array(16).fill(0)), ...lset(9),
    ...lget(3), ...i32x4Splat(), ...lset(7),
    // vecNonces = splat(startNonce) + [0,1,2,3] * splat(stride)
    ...lget(0), ...i32x4Splat(),
    ...vconst(u32leBytes([0, 1, 2, 3])),
    ...lget(1), ...i32x4Splat(),
    ...i32x4Mul(),
    ...i32x4Add(),
    ...lset(5),
    ...lget(1), ...i32c(2), OP.i32_shl, ...i32x4Splat(), ...lset(6),

    // Static parts of PTR_W[0..15]
    ...i32c(PTR_W), ...i32c(HASH_PTR_TAIL3 + 0), ...ld32Splat(0), ...st128(0),
    ...i32c(PTR_W), ...i32c(HASH_PTR_TAIL3 + 4), ...ld32Splat(0), ...st128(16),
    ...i32c(PTR_W), ...i32c(HASH_PTR_TAIL3 + 8), ...ld32Splat(0), ...st128(32),
    ...i32c(PTR_W), ...i32c(0x80000000 | 0), ...i32x4Splat(), ...st128(4 * 16),
    ...(() => {
      const ops: number[] = [];
      for (let k = 5; k <= 14; k++) ops.push(...i32c(PTR_W), ...lget(9), ...st128(k * 16));
      return ops;
    })(),
    ...i32c(PTR_W), ...i32c(640), ...i32x4Splat(), ...st128(15 * 16),

    // Static parts of PTR_W2[8..15]
    ...i32c(PTR_W2), ...i32c(0x80000000 | 0), ...i32x4Splat(), ...st128(8 * 16),
    ...(() => {
      const ops: number[] = [];
      for (let k = 9; k <= 14; k++) ops.push(...i32c(PTR_W2), ...lget(9), ...st128(k * 16));
      return ops;
    })(),
    ...i32c(PTR_W2), ...i32c(256), ...i32x4Splat(), ...st128(15 * 16),

    ...i32c(0), ...lset(4),
    OP.block, VOID,
    OP.loop, VOID,
    ...lget(4), ...lget(2), OP.i32_ge_u, OP.br_if, 1,

    // PTR_W[3] = bswap32(vecNonces)
    ...i32c(PTR_W),
    ...lget(5), ...lget(5), ...shuffleBytes(SHUFFLE_BSWAP32),
    ...st128(3 * 16),

    // Pass 1: midstate -> PTR_ST, compress4Way
    ...(() => {
      const ops: number[] = [];
      for (let j = 0; j < 8; j++) {
        ops.push(...i32c(PTR_ST + j * 16), ...i32c(HASH_PTR_MIDSTATE + j * 4), ...ld32Splat(0), ...st128(0));
      }
      return ops;
    })(),
    ...i32c(PTR_ST), ...i32c(PTR_W), OP.call, 0,

    // Pass 2: PTR_ST -> PTR_W2[0..7], IV -> PTR_ST, compress4Way
    ...(() => {
      const ops: number[] = [];
      for (let j = 0; j < 8; j++) {
        ops.push(...i32c(PTR_W2 + j * 16), ...i32c(PTR_ST + j * 16), ...ld128(0), ...st128(0));
      }
      for (let j = 0; j < 8; j++) {
        ops.push(...i32c(PTR_ST + j * 16), ...i32c(PTR_IV + j * 4), ...ld32Splat(0), ...st128(0));
      }
      return ops;
    })(),
    ...i32c(PTR_ST), ...i32c(PTR_W2), OP.call, 0,

    // Check bswap(PTR_ST[7]) <= vecThresh across all 4 lanes
    ...i32c(PTR_ST + 7 * 16), ...ld128(0),
    ...i32c(PTR_ST + 7 * 16), ...ld128(0),
    ...shuffleBytes(SHUFFLE_BSWAP32),
    ...lget(7),
    ...i32x4LeU(),
    ...ltee(8),
    ...vanyTrue(),
    OP.if_, VOID,
      ...(() => {
        const laneChecks: number[] = [];
        for (let lane = 0; lane < 4; lane++) {
          const writeAndRet: number[] = [];
          for (let j = 0; j < 8; j++) {
            writeAndRet.push(
              ...i32c(HASH_PTR_OUT + j * 4),
              ...i32c(PTR_ST + j * 16), ...ld128(0), ...lane32(lane),
              ...st32(0)
            );
          }
          writeAndRet.push(...lget(4), ...i32c(lane), OP.i32_add, OP.return_);
          laneChecks.push(
            ...lget(8), ...lane32(lane),
            OP.if_, VOID,
            ...writeAndRet,
            OP.end
          );
        }
        return laneChecks;
      })(),
    OP.end,

    ...lget(5), ...lget(6), ...i32x4Add(), ...lset(5),
    ...lget(4), ...i32c(4), OP.i32_add, ...lset(4),
    OP.br, 0,
    OP.end,
    OP.end,

    ...i32c(-1),
    OP.end,
  ];

  // --- Func 2: mineBlake3Batch(startNonce: 0, stride: 1, count: 2, threshTop32: 3) -> matchedIterOrMinus1 ---
  // Locals i32 (4..4): 4=iter
  // Locals v128 (5..27):
  //   5=vecNonces, 6=vecStride4, 7=vecThresh, 8=hit4, 9=zeroVec
  //   10..25 = s0..s15
  //   26=tmpVec, 27=mTmp
  const b3G = (a: number, b: number, c: number, d: number, mxOff: number, myOff: number): number[] => {
    const sa = 10 + a;
    const sb = 10 + b;
    const sc = 10 + c;
    const sd = 10 + d;
    return [
      // va = s[a] + s[b] + mx
      ...lget(sa), ...lget(sb), ...i32x4Add(), ...i32c(PTR_B3_MSG), ...ld128(mxOff * 16), ...i32x4Add(), ...lset(sa),
      // vd = rotr(s[d] ^ va, 16)
      ...lget(sd), ...lget(sa), ...vxor(), ...lset(26),
      ...rotr32x4(26, 16), ...lset(sd),
      // vc = s[c] + vd
      ...lget(sc), ...lget(sd), ...i32x4Add(), ...lset(sc),
      // vb = rotr(s[b] ^ vc, 12)
      ...lget(sb), ...lget(sc), ...vxor(), ...lset(26),
      ...rotr32x4(26, 12), ...lset(sb),
      // va = va + vb + my
      ...lget(sa), ...lget(sb), ...i32x4Add(), ...i32c(PTR_B3_MSG), ...ld128(myOff * 16), ...i32x4Add(), ...lset(sa),
      // vd = rotr(vd ^ va, 8)
      ...lget(sd), ...lget(sa), ...vxor(), ...lset(26),
      ...rotr32x4(26, 8), ...lset(sd),
      // vc = vc + vd
      ...lget(sc), ...lget(sd), ...i32x4Add(), ...lset(sc),
      // vb = rotr(vb ^ vc, 7)
      ...lget(sb), ...lget(sc), ...vxor(), ...lset(26),
      ...rotr32x4(26, 7), ...lset(sb),
    ];
  };

  const b3RoundsBody = (): number[] => {
    const ops: number[] = [];
    for (let round = 0; round < 7; round++) {
      ops.push(
        ...b3G(0, 4, 8, 12, 0, 1),
        ...b3G(1, 5, 9, 13, 2, 3),
        ...b3G(2, 6, 10, 14, 4, 5),
        ...b3G(3, 7, 11, 15, 6, 7),
        ...b3G(0, 5, 10, 15, 8, 9),
        ...b3G(1, 6, 11, 12, 10, 11),
        ...b3G(2, 7, 8, 13, 12, 13),
        ...b3G(3, 4, 9, 14, 14, 15),
      );
      if (round < 6) {
        for (let i = 0; i < 16; i++) {
          ops.push(...i32c(PTR_B3_TMP), ...i32c(PTR_B3_MSG), ...ld128(BLAKE3_MSG_PERM[i] * 16), ...st128(i * 16));
        }
        for (let i = 0; i < 16; i++) {
          ops.push(...i32c(PTR_B3_MSG), ...i32c(PTR_B3_TMP), ...ld128(i * 16), ...st128(i * 16));
        }
      }
    }
    return ops;
  };

  const f2: number[] = [
    ...uleb(2),
    ...uleb(1), I32,
    ...uleb(22), V128,

    ...vconst(new Array(16).fill(0)), ...lset(9),
    ...lget(3), ...i32x4Splat(), ...lset(7),
    ...lget(0), ...i32x4Splat(),
    ...vconst(u32leBytes([0, 1, 2, 3])),
    ...lget(1), ...i32x4Splat(),
    ...i32x4Mul(),
    ...i32x4Add(),
    ...lset(5),
    ...lget(1), ...i32c(2), OP.i32_shl, ...i32x4Splat(), ...lset(6),

    ...i32c(0), ...lset(4),
    OP.block, VOID,
    OP.loop, VOID,
    ...lget(4), ...lget(2), OP.i32_ge_u, OP.br_if, 1,

    // Setup PTR_B3_MSG[0..15]
    ...i32c(PTR_B3_MSG), ...i32c(HASH_PTR_TAIL3 + 0), ...ld32Splat(0), ...st128(0),
    ...i32c(PTR_B3_MSG), ...i32c(HASH_PTR_TAIL3 + 4), ...ld32Splat(0), ...st128(16),
    ...i32c(PTR_B3_MSG), ...i32c(HASH_PTR_TAIL3 + 8), ...ld32Splat(0), ...st128(32),
    ...i32c(PTR_B3_MSG), ...lget(5), ...st128(48),
    ...(() => {
      const ops: number[] = [];
      for (let i = 4; i < 16; i++) ops.push(...i32c(PTR_B3_MSG), ...lget(9), ...st128(i * 16));
      return ops;
    })(),

    // Init state s0..s15 (locals 10..25)
    ...(() => {
      const ops: number[] = [];
      for (let i = 0; i < 8; i++) ops.push(...i32c(HASH_PTR_MIDSTATE + i * 4), ...ld32Splat(0), ...lset(10 + i));
      for (let i = 0; i < 4; i++) ops.push(...i32c(PTR_IV + i * 4), ...ld32Splat(0), ...lset(18 + i));
      ops.push(...lget(9), ...lset(22));
      ops.push(...lget(9), ...lset(23));
      ops.push(...i32c(16), ...i32x4Splat(), ...lset(24));
      ops.push(...i32c(10), ...i32x4Splat(), ...lset(25));
      return ops;
    })(),

    ...b3RoundsBody(),

    // w0 = s0 ^ s8 (locals 10 ^ 18)
    ...lget(10), ...lget(18), ...vxor(), ...ltee(26),
    ...lget(7),
    ...i32x4LeU(),
    ...ltee(8),
    ...vanyTrue(),
    OP.if_, VOID,
      ...(() => {
        const laneChecks: number[] = [];
        for (let lane = 0; lane < 4; lane++) {
          const writeAndRet: number[] = [];
          for (let j = 0; j < 8; j++) {
            writeAndRet.push(
              ...i32c(HASH_PTR_OUT + j * 4),
              ...lget(10 + j), ...lget(18 + j), ...vxor(), ...lane32(lane),
              ...st32(0)
            );
          }
          writeAndRet.push(...lget(4), ...i32c(lane), OP.i32_add, OP.return_);
          laneChecks.push(
            ...lget(8), ...lane32(lane),
            OP.if_, VOID,
            ...writeAndRet,
            OP.end
          );
        }
        return laneChecks;
      })(),
    OP.end,

    ...lget(5), ...lget(6), ...i32x4Add(), ...lset(5),
    ...lget(4), ...i32c(4), OP.i32_add, ...lset(4),
    OP.br, 0,
    OP.end,
    OP.end,

    ...i32c(-1),
    OP.end,
  ];

  const bodies = [f0, f1, f2];
  const codeBody: number[] = [...uleb(bodies.length)];
  for (const b of bodies) {
    codeBody.push(...uleb(b.length), ...b);
  }
  const codeSec = section(10, codeBody);

  const constBytes = u32leBytes([...SHA256_K_U32, ...SHA256_IV_U32]);
  const dataSec = section(11, [
    ...uleb(1),
    0x00, ...i32c(PTR_K), OP.end,
    ...uleb(constBytes.length), ...constBytes,
  ]);

  return new Uint8Array([
    0x00, 0x61, 0x73, 0x6d,
    0x01, 0x00, 0x00, 0x00,
    ...typeSec,
    ...funcSec,
    ...memSec,
    ...exportSec,
    ...codeSec,
    ...dataSec,
  ]);
}

export interface HashSimdWasmInstance {
  memU8: Uint8Array;
  memU32: Uint32Array;
  mineSha256dBatch: (startNonce: number, stride: number, count: number, threshTop32: number) => number;
  mineBlake3Batch: (startNonce: number, stride: number, count: number, threshTop32: number) => number;
}

let cachedHashSimdModule: WebAssembly.Module | null = null;

export function createHashSimdWasm(): HashSimdWasmInstance | null {
  try {
    if (typeof WebAssembly === 'undefined') return null;
    if (!cachedHashSimdModule) {
      const bytes = buildHashSimdWasmBytes();
      if (!WebAssembly.validate(bytes as unknown as BufferSource)) {
        return null;
      }
      cachedHashSimdModule = new WebAssembly.Module(bytes as unknown as BufferSource);
    }
    const instance = new WebAssembly.Instance(cachedHashSimdModule);
    const memory = instance.exports.memory as WebAssembly.Memory;
    return {
      memU8: new Uint8Array(memory.buffer),
      memU32: new Uint32Array(memory.buffer),
      mineSha256dBatch: instance.exports.mineSha256dBatch as HashSimdWasmInstance['mineSha256dBatch'],
      mineBlake3Batch: instance.exports.mineBlake3Batch as HashSimdWasmInstance['mineBlake3Batch'],
    };
  } catch {
    return null;
  }
}
