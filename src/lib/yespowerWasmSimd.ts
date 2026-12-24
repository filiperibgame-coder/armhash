// Hand-assembled WebAssembly 128-bit SIMD (v128 / ARM64 NEON) module for Yespower 1.0.
// Accelerates full Yespower 1.0 pipeline:
//   - Header SHA-256 midstate + final block
//   - 4-way SIMD SHA-256 (i32x4) PBKDF2-HMAC-SHA256 (128 blocks in 32 SIMD batches)
//   - pwxformV1 (i64x2.extmul_low_i32x4_u), Salsa20 (4x i32x4 diagonal), 128B SIMD copy/XOR
//   - Final HMAC-SHA256 + 256-bit target / leading-zero check (mineYespowerBatch)
// Keeps smixAll export compatible with server-vps-miner.ts and scalar fallback.

import type { YespowerWasmSmix } from './yespowerWasm.ts';

export const PTR_B = 0x0000;        // 4096 bytes
export const PTR_X = 0x1000;        // 4096 bytes
const PTR_SALSA_B = 0x2040;         // 64 bytes
export const PTR_HDR = 0x2100;      // 80 bytes
export const PTR_PERS = 0x2150;     // 128 bytes
export const PTR_OUT = 0x21d0;      // 32 bytes
export const PTR_TARGET = 0x21f0;   // 32 bytes
const PTR_FIRST = 0x2210;           // 32 bytes
const PTR_SHA_W = 0x2240;           // 256 bytes (64 x u32)
const PTR_SHA_ST = 0x2340;          // 32 bytes (8 x u32)
const PTR_INNER_MID = 0x2360;       // 32 bytes
const PTR_OUTER_MID = 0x2380;       // 32 bytes
const PTR_PAD = 0x23a0;             // 128 bytes
const PTR_HDR_MID = 0x2420;         // 32 bytes
const PTR_SIMD_W = 0x2600;          // 1024 bytes (64 x v128)
const PTR_SIMD_ST = 0x2a00;         // 128 bytes (8 x v128)
const PTR_SHA_K = 0x2b00;           // 256 bytes (64 x u32)
const PTR_SHA_IV = 0x2c00;          // 32 bytes (8 x u32)
const PTR_SIMD_W2 = 0x2c80;         // 1024 bytes (64 x v128)
const PTR_S = 0x4000;               // 98304 bytes
const PTR_V = 0x20000;              // 8,388,608 bytes (N = 2048, r = 32)

// Default 136 pages (~8.5 MB); minimum 132 pages (~8.25 MB) for Yespower 1.0 (N=2048, r=32, needs 8.13 MB)
const INITIAL_PAGES = 136;
const MIN_SIMD_PAGES = 132;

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
  else_: 0x05,
  end: 0x0b,
  br: 0x0c,
  br_if: 0x0d,
  return_: 0x0f,
  call: 0x10,
  local_get: 0x20,
  local_set: 0x21,
  local_tee: 0x22,
  global_get: 0x23,
  global_set: 0x24,
  i32_load: 0x28,
  i32_load8_u: 0x2d,
  i32_store: 0x36,
  i32_store8: 0x3a,
  i32_const: 0x41,
  i32_eqz: 0x45,
  i32_eq: 0x46,
  i32_ne: 0x47,
  i32_lt_u: 0x49,
  i32_gt_u: 0x4b,
  i32_ge_u: 0x4f,
  i32_clz: 0x67,
  i32_add: 0x6a,
  i32_sub: 0x6b,
  i32_mul: 0x6c,
  i32_and: 0x71,
  i32_or: 0x72,
  i32_xor: 0x73,
  i32_shl: 0x74,
  i32_shr_u: 0x76,
  i32_rotr: 0x78,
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
  v128_or: 80,
  v128_xor: 81,
  v128_bitselect: 82,
  i32x4_shl: 171,
  i32x4_shr_u: 173,
  i32x4_add: 174,
  i64x2_add: 206,
  i64x2_extmul_low_i32x4_u: 222,
};

const lget = (i: number) => [OP.local_get, ...uleb(i)];
const lset = (i: number) => [OP.local_set, ...uleb(i)];
const ltee = (i: number) => [OP.local_tee, ...uleb(i)];
const gget = (i: number) => [OP.global_get, ...uleb(i)];
const gset = (i: number) => [OP.global_set, ...uleb(i)];
const i32c = (v: number) => [OP.i32_const, ...sleb(v)];
const ld32 = (off = 0) => [OP.i32_load, 0x02, ...uleb(off)];
const ld8u = (off = 0) => [OP.i32_load8_u, 0x00, ...uleb(off)];
const st32 = (off = 0) => [OP.i32_store, 0x02, ...uleb(off)];
const st8 = (off = 0) => [OP.i32_store8, 0x00, ...uleb(off)];
const ld128 = (off = 0) => [SIMD.prefix, ...uleb(SIMD.v128_load), 0x04, ...uleb(off)];
const ld32Splat = (off = 0) => [SIMD.prefix, ...uleb(SIMD.v128_load32_splat), 0x02, ...uleb(off)];
const st128 = (off = 0) => [SIMD.prefix, ...uleb(SIMD.v128_store), 0x04, ...uleb(off)];
const vconst = (bytes16: number[]) => [SIMD.prefix, ...uleb(SIMD.v128_const), ...bytes16];
const i32x4Splat = () => [SIMD.prefix, ...uleb(SIMD.i32x4_splat)];
const vxor = () => [SIMD.prefix, ...uleb(SIMD.v128_xor)];
const vor = () => [SIMD.prefix, ...uleb(SIMD.v128_or)];
const vbitselect = () => [SIMD.prefix, ...uleb(SIMD.v128_bitselect)];
const i32x4Add = () => [SIMD.prefix, ...uleb(SIMD.i32x4_add)];
const i32x4Shl = () => [SIMD.prefix, ...uleb(SIMD.i32x4_shl)];
const i32x4ShrU = () => [SIMD.prefix, ...uleb(SIMD.i32x4_shr_u)];
const i64x2Add = () => [SIMD.prefix, ...uleb(SIMD.i64x2_add)];
const i64x2ExtmulLoU = () => [SIMD.prefix, ...uleb(SIMD.i64x2_extmul_low_i32x4_u)];
const lane32 = (idx: number) => [SIMD.prefix, ...uleb(SIMD.i32x4_extract_lane), idx];
const shuffleBytes = (lanes: number[]) => [SIMD.prefix, ...uleb(SIMD.i8x16_shuffle), ...lanes];

const SHUFFLE_ROT1 = [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3];
const SHUFFLE_ROT2 = [8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7];
const SHUFFLE_ROT3 = [12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const SHUFFLE_LO32 = [0, 1, 2, 3, 8, 9, 10, 11, 0, 1, 2, 3, 8, 9, 10, 11];
const SHUFFLE_HI32 = [4, 5, 6, 7, 12, 13, 14, 15, 4, 5, 6, 7, 12, 13, 14, 15];
const SHUFFLE_BSWAP32 = [3, 2, 1, 0, 7, 6, 5, 4, 11, 10, 9, 8, 15, 14, 13, 12];

function rotl32x4(vLocal: number, k: number): number[] {
  return [
    ...lget(vLocal),
    ...i32c(k),
    ...i32x4Shl(),
    ...lget(vLocal),
    ...i32c(32 - k),
    ...i32x4ShrU(),
    ...vor(),
  ];
}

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

// Byte-swap an i32 value on stack using scratch local `tmp`
function bswap32Expr(valOps: number[], tmpLocal: number): number[] {
  return [
    ...valOps,
    ...ltee(tmpLocal),
    ...i32c(24), OP.i32_shl,
    ...lget(tmpLocal), ...i32c(0xff00), OP.i32_and, ...i32c(8), OP.i32_shl, OP.i32_or,
    ...lget(tmpLocal), ...i32c(8), OP.i32_shr_u, ...i32c(0xff00), OP.i32_and, OP.i32_or,
    ...lget(tmpLocal), ...i32c(24), OP.i32_shr_u, OP.i32_or,
  ];
}

function salsaRoundSimd(a: number, b: number, c: number, d: number, sumLocal: number): number[] {
  return [
    ...lget(a), ...lget(d), ...i32x4Add(), ...lset(sumLocal),
    ...rotl32x4(sumLocal, 7), ...lget(b), ...vxor(), ...lset(b),
    ...lget(b), ...lget(a), ...i32x4Add(), ...lset(sumLocal),
    ...rotl32x4(sumLocal, 9), ...lget(c), ...vxor(), ...lset(c),
    ...lget(c), ...lget(b), ...i32x4Add(), ...lset(sumLocal),
    ...rotl32x4(sumLocal, 13), ...lget(d), ...vxor(), ...lset(d),
    ...lget(d), ...lget(c), ...i32x4Add(), ...lset(sumLocal),
    ...rotl32x4(sumLocal, 18), ...lget(a), ...vxor(), ...lset(a),
  ];
}

export function buildYespowerV1WasmSimdBytes(): Uint8Array {
  // Types:
  // 0: (i32, i32) -> void
  // 1: (i32, i32, i32, i32) -> void
  // 2: (i32, i32, i32, i32, i32) -> void
  // 3: () -> void
  // 4: (i32, i32, i32, i32, i32, i32) -> i32
  // 5: (i32 * 11) -> i32
  const typeSec = section(1, [
    ...uleb(6),
    0x60, 2, I32, I32, 0,
    0x60, 4, I32, I32, I32, I32, 0,
    0x60, 5, I32, I32, I32, I32, I32, 0,
    0x60, 0, 0,
    0x60, 6, I32, I32, I32, I32, I32, I32, 1, I32,
    0x60, 11, I32, I32, I32, I32, I32, I32, I32, I32, I32, I32, I32, 1, I32,
  ]);

  const importSec = section(2, [
    ...uleb(1),
    ...strBytes('env'),
    ...strBytes('memory'),
    0x02,
    0x00,
    ...uleb(MIN_SIMD_PAGES),
  ]);

  // Functions:
  // 0: salsa20_simd [0]
  // 1: blockmixSalsa_simd [0]
  // 2: blockmixPwxform_simd [0]
  // 3: smix1_simd [1]
  // 4: smix2_simd [2]
  // 5: smixAll [2]
  // 6: sha256CompressWordsScalar(stPtr, wPtr) [0]
  // 7: sha256CompressBlockBytesScalar(stPtr, blkPtr) [0]
  // 8: sha256Compress4WaySimd(stPtr, wPtr) [0]
  // 9: computeHeaderMidstate() [3]
  // 10: yespowerHashPrepared(N, r, nLoopRw, nLoopRo, sN, persLen) -> zeros [4]
  // 11: mineYespowerBatch(...) -> matchedIterOrMinus1 [5]
  const funcSec = section(3, [...uleb(12), 0, 0, 0, 1, 2, 2, 0, 0, 0, 3, 4, 5]);

  const globalSec = section(6, [
    ...uleb(4),
    I32, 1, ...i32c(PTR_S), OP.end,         // 0: s0PtrBase
    I32, 1, ...i32c(PTR_S + 32768), OP.end, // 1: s1PtrBase
    I32, 1, ...i32c(PTR_S + 65536), OP.end, // 2: s2PtrBase
    I32, 1, ...i32c(0), OP.end,             // 3: pwxW
  ]);

  const exportSec = section(7, [
    ...uleb(4),
    ...strBytes('smixAll'), 0x00, ...uleb(5),
    ...strBytes('computeHeaderMidstate'), 0x00, ...uleb(9),
    ...strBytes('yespowerHashPrepared'), 0x00, ...uleb(10),
    ...strBytes('mineYespowerBatch'), 0x00, ...uleb(11),
  ]);

  // --- Func 0: salsa20_simd(bPtr: 0, rounds: 1) ---
  const f0: number[] = [
    ...uleb(2),
    ...uleb(1), I32,
    ...uleb(5), V128,
    ...lget(0), ...ld128(0), ...lset(3),
    ...lget(0), ...ld128(16), ...lset(4),
    ...lget(0), ...ld128(32), ...lset(5),
    ...lget(0), ...ld128(48), ...lset(6),
    ...i32c(0), ...lset(2),
    OP.block, VOID,
    OP.loop, VOID,
    ...lget(2), ...lget(1), OP.i32_ge_u, OP.br_if, 1,
    ...salsaRoundSimd(3, 4, 5, 6, 7),
    ...lget(6), ...lget(6), ...shuffleBytes(SHUFFLE_ROT1), ...lset(6),
    ...lget(5), ...lget(5), ...shuffleBytes(SHUFFLE_ROT2), ...lset(5),
    ...lget(4), ...lget(4), ...shuffleBytes(SHUFFLE_ROT3), ...lset(4),
    ...salsaRoundSimd(3, 6, 5, 4, 7),
    ...lget(6), ...lget(6), ...shuffleBytes(SHUFFLE_ROT3), ...lset(6),
    ...lget(5), ...lget(5), ...shuffleBytes(SHUFFLE_ROT2), ...lset(5),
    ...lget(4), ...lget(4), ...shuffleBytes(SHUFFLE_ROT1), ...lset(4),
    ...lget(2), ...i32c(2), OP.i32_add, ...lset(2),
    OP.br, 0,
    OP.end,
    OP.end,
    ...lget(0), ...lget(0), ...ld128(0), ...lget(3), ...i32x4Add(), ...st128(0),
    ...lget(0), ...lget(0), ...ld128(16), ...lget(4), ...i32x4Add(), ...st128(16),
    ...lget(0), ...lget(0), ...ld128(32), ...lget(5), ...i32x4Add(), ...st128(32),
    ...lget(0), ...lget(0), ...ld128(48), ...lget(6), ...i32x4Add(), ...st128(48),
    OP.end,
  ];

  // --- Func 1: blockmixSalsa_simd(bPtr: 0, rounds: 1) ---
  const f1: number[] = [...uleb(0)];
  for (let v = 0; v < 4; v++) {
    f1.push(...i32c(PTR_SALSA_B), ...lget(0), ...ld128(64 + v * 16), ...st128(v * 16));
  }
  for (let i = 0; i < 2; i++) {
    const off = i * 64;
    for (let v = 0; v < 4; v++) {
      f1.push(
        ...i32c(PTR_SALSA_B),
        ...i32c(PTR_SALSA_B), ...ld128(v * 16),
        ...lget(0), ...ld128(off + v * 16),
        ...vxor(),
        ...st128(v * 16)
      );
    }
    f1.push(...i32c(PTR_SALSA_B), ...lget(1), OP.call, 0);
    for (let v = 0; v < 4; v++) {
      f1.push(...lget(0), ...i32c(PTR_SALSA_B), ...ld128(v * 16), ...st128(off + v * 16));
    }
  }
  f1.push(OP.end);

  // --- Func 2: blockmixPwxform_simd(bPtr: 0, r: 1) ---
  const pwxSimdStep = (j: number, writePtrLocal: number, writeOff: number) => {
    const xReg = 14 + j;
    const ops: number[] = [
      ...lget(xReg), ...lane32(0), ...i32c(0x7ff0), OP.i32_and, ...lget(5), OP.i32_add, ...lset(9),
      ...lget(xReg), ...lane32(1), ...i32c(0x7ff0), OP.i32_and, ...lget(6), OP.i32_add, ...lset(10),
      ...lget(xReg), ...lget(xReg), ...shuffleBytes(SHUFFLE_LO32), ...lset(18),
      ...lget(xReg), ...lget(xReg), ...shuffleBytes(SHUFFLE_HI32), ...lset(19),
      ...lget(18), ...lget(19), ...i64x2ExtmulLoU(),
      ...lget(9), ...ld128(0),
      ...i64x2Add(),
      ...lget(10), ...ld128(0),
      ...vxor(),
      ...lset(xReg),
    ];
    if (writePtrLocal >= 0) {
      ops.push(...lget(writePtrLocal), ...lget(xReg), ...st128(writeOff));
    }
    return ops;
  };

  const f2: number[] = [
    ...uleb(2),
    ...uleb(12), I32,
    ...uleb(6), V128,
    ...lget(1), ...i32c(1), OP.i32_shl, ...ltee(2),
    ...i32c(1), OP.i32_sub, ...i32c(6), OP.i32_shl, ...lget(0), OP.i32_add, ...lset(4),
    ...lget(4), ...ld128(0), ...lset(14),
    ...lget(4), ...ld128(16), ...lset(15),
    ...lget(4), ...ld128(32), ...lset(16),
    ...lget(4), ...ld128(48), ...lset(17),

    ...gget(0), ...lset(5),
    ...gget(1), ...lset(6),
    ...gget(2), ...lset(7),
    ...gget(3), ...lset(8),

    ...i32c(0), ...lset(3),
    OP.block, VOID,
    OP.loop, VOID,
    ...lget(3), ...lget(2), OP.i32_ge_u, OP.br_if, 1,
    ...lget(0), ...lget(3), ...i32c(6), OP.i32_shl, OP.i32_add, ...lset(4),
    ...lget(14), ...lget(4), ...ld128(0), ...vxor(), ...lset(14),
    ...lget(15), ...lget(4), ...ld128(16), ...vxor(), ...lset(15),
    ...lget(16), ...lget(4), ...ld128(32), ...vxor(), ...lset(16),
    ...lget(17), ...lget(4), ...ld128(48), ...vxor(), ...lset(17),

    ...lget(5), ...lget(8), OP.i32_add, ...lset(12),
    ...lget(6), ...lget(8), OP.i32_add, ...lset(13),

    ...pwxSimdStep(0, 12, 0),
    ...pwxSimdStep(1, 13, 0),
    ...pwxSimdStep(2, 12, 16),
    ...pwxSimdStep(3, 13, 16),
    ...pwxSimdStep(0, 12, 32),
    ...pwxSimdStep(1, 13, 32),
    ...pwxSimdStep(2, -1, 0),
    ...pwxSimdStep(3, -1, 0),
    ...pwxSimdStep(0, 12, 48),
    ...pwxSimdStep(1, 13, 48),
    ...pwxSimdStep(2, -1, 0),
    ...pwxSimdStep(3, -1, 0),

    ...lget(5), ...lset(11),
    ...lget(7), ...lset(5),
    ...lget(6), ...lset(7),
    ...lget(11), ...lset(6),
    ...lget(8), ...i32c(64), OP.i32_add, ...i32c(0x7ff8), OP.i32_and, ...lset(8),

    ...lget(4), ...lget(14), ...st128(0),
    ...lget(4), ...lget(15), ...st128(16),
    ...lget(4), ...lget(16), ...st128(32),
    ...lget(4), ...lget(17), ...st128(48),

    ...lget(3), ...i32c(1), OP.i32_add, ...lset(3),
    OP.br, 0,
    OP.end,
    OP.end,

    ...lget(5), ...gset(0),
    ...lget(6), ...gset(1),
    ...lget(7), ...gset(2),
    ...lget(8), ...gset(3),

    ...lget(4), ...i32c(2), OP.call, 0,
    OP.end,
  ];

  const copyLoopSimd = (
    srcLocal: number,
    dstLocal: number,
    sBytesLocal: number,
    pSrcLocal: number,
    pDstLocal: number,
    pEndLocal: number
  ) => {
    const ops: number[] = [
      ...lget(srcLocal), ...ltee(pSrcLocal),
      ...lget(sBytesLocal), OP.i32_add, ...lset(pEndLocal),
      ...lget(dstLocal), ...lset(pDstLocal),
      OP.block, VOID,
      OP.loop, VOID,
      ...lget(pSrcLocal), ...lget(pEndLocal), OP.i32_ge_u, OP.br_if, 1,
    ];
    for (let v = 0; v < 8; v++) {
      ops.push(...lget(pDstLocal), ...lget(pSrcLocal), ...ld128(v * 16), ...st128(v * 16));
    }
    ops.push(
      ...lget(pSrcLocal), ...i32c(128), OP.i32_add, ...lset(pSrcLocal),
      ...lget(pDstLocal), ...i32c(128), OP.i32_add, ...lset(pDstLocal),
      OP.br, 0,
      OP.end,
      OP.end
    );
    return ops;
  };

  const xorLoopSimd = (
    xLocal: number,
    vLocal: number,
    sBytesLocal: number,
    pXLocal: number,
    pVLocal: number,
    pEndLocal: number
  ) => {
    const ops: number[] = [
      ...lget(xLocal), ...ltee(pXLocal),
      ...lget(sBytesLocal), OP.i32_add, ...lset(pEndLocal),
      ...lget(vLocal), ...lset(pVLocal),
      OP.block, VOID,
      OP.loop, VOID,
      ...lget(pXLocal), ...lget(pEndLocal), OP.i32_ge_u, OP.br_if, 1,
    ];
    for (let v = 0; v < 8; v++) {
      ops.push(
        ...lget(pXLocal),
        ...lget(pXLocal), ...ld128(v * 16),
        ...lget(pVLocal), ...ld128(v * 16),
        ...vxor(),
        ...st128(v * 16)
      );
    }
    ops.push(
      ...lget(pXLocal), ...i32c(128), OP.i32_add, ...lset(pXLocal),
      ...lget(pVLocal), ...i32c(128), OP.i32_add, ...lset(pVLocal),
      OP.br, 0,
      OP.end,
      OP.end
    );
    return ops;
  };

  const xorAndCopyLoopSimd = (
    xLocal: number,
    vLocal: number,
    sBytesLocal: number,
    pXLocal: number,
    pVLocal: number,
    pEndLocal: number,
    tmpVecLocal: number
  ) => {
    const ops: number[] = [
      ...lget(xLocal), ...ltee(pXLocal),
      ...lget(sBytesLocal), OP.i32_add, ...lset(pEndLocal),
      ...lget(vLocal), ...lset(pVLocal),
      OP.block, VOID,
      OP.loop, VOID,
      ...lget(pXLocal), ...lget(pEndLocal), OP.i32_ge_u, OP.br_if, 1,
    ];
    for (let v = 0; v < 8; v++) {
      ops.push(
        ...lget(pXLocal), ...ld128(v * 16),
        ...lget(pVLocal), ...ld128(v * 16),
        ...vxor(),
        ...lset(tmpVecLocal),
        ...lget(pXLocal), ...lget(tmpVecLocal), ...st128(v * 16),
        ...lget(pVLocal), ...lget(tmpVecLocal), ...st128(v * 16)
      );
    }
    ops.push(
      ...lget(pXLocal), ...i32c(128), OP.i32_add, ...lset(pXLocal),
      ...lget(pVLocal), ...i32c(128), OP.i32_add, ...lset(pVLocal),
      OP.br, 0,
      OP.end,
      OP.end
    );
    return ops;
  };

  // --- Func 3: smix1_simd(r: 0, N: 1, vPtr: 2, isSInit: 3) ---
  const f3: number[] = [
    ...uleb(1),
    ...uleb(13), I32,
    ...lget(0), ...i32c(7), OP.i32_shl, ...lset(4),
    ...lget(0), ...i32c(1), OP.i32_shl, ...ltee(14),
    ...i32c(1), OP.i32_sub, ...i32c(6), OP.i32_shl, ...lset(7),

    ...i32c(0), ...lset(5),
    OP.block, VOID,
    OP.loop, VOID,
    ...lget(5), ...lget(14), OP.i32_ge_u, OP.br_if, 1,
    ...lget(5), ...i32c(6), OP.i32_shl, ...lset(9),
    ...lget(9), ...i32c(PTR_X), OP.i32_add, ...lset(8),
    ...(() => {
      const ps: number[] = [];
      for (let i = 0; i < 16; i++) {
        const bOff = ((i * 5) & 15) * 4;
        ps.push(...lget(8), ...lget(9), ...ld32(bOff), ...st32(i * 4));
      }
      return ps;
    })(),
    ...lget(5), ...i32c(1), OP.i32_add, ...lset(5),
    OP.br, 0,
    OP.end,
    OP.end,

    ...i32c(1), ...lset(5),
    OP.block, VOID,
    OP.loop, VOID,
    ...lget(5), ...lget(0), OP.i32_ge_u, OP.br_if, 1,
    ...lget(5), ...i32c(7), OP.i32_shl, ...i32c(PTR_X), OP.i32_add, ...ltee(8),
    ...i32c(128), OP.i32_sub, ...lset(9),
    ...i32c(128), ...lset(10),
    ...copyLoopSimd(9, 8, 10, 13, 15, 16),
    ...lget(8), ...i32c(1), OP.call, 2,
    ...lget(5), ...i32c(1), OP.i32_add, ...lset(5),
    OP.br, 0,
    OP.end,
    OP.end,

    ...i32c(0), ...lset(6),
    OP.block, VOID,
    OP.loop, VOID,
    ...lget(6), ...lget(1), OP.i32_ge_u, OP.br_if, 1,
    ...i32c(PTR_X), ...lset(9),
    ...lget(2), ...lget(6), ...lget(4), OP.i32_mul, OP.i32_add, ...lset(8),
    ...copyLoopSimd(9, 8, 4, 13, 15, 16),

    ...lget(6), ...i32c(1), OP.i32_gt_u,
    OP.if_, VOID,
    ...i32c(1), ...i32c(31), ...lget(6), OP.i32_clz, OP.i32_sub, OP.i32_shl, ...lset(11),
    ...lget(7), ...i32c(PTR_X), OP.i32_add, ...ld32(0),
    ...lget(11), ...i32c(1), OP.i32_sub, OP.i32_and,
    ...lget(6), ...lget(11), OP.i32_sub, OP.i32_add,
    ...lget(4), OP.i32_mul, ...lget(2), OP.i32_add, ...lset(9),
    ...i32c(PTR_X), ...lset(8),
    ...xorLoopSimd(8, 9, 4, 13, 15, 16),
    OP.end,

    ...lget(3), OP.i32_eqz,
    OP.if_, VOID,
    ...i32c(PTR_X), ...lget(0), OP.call, 2,
    OP.else_,
    ...i32c(PTR_X), ...i32c(2), OP.call, 1,
    OP.end,

    ...lget(6), ...i32c(1), OP.i32_add, ...lset(6),
    OP.br, 0,
    OP.end,
    OP.end,

    ...lget(3),
    OP.if_, VOID,
    ...i32c(0), ...lset(5),
    OP.block, VOID,
    OP.loop, VOID,
    ...lget(5), ...lget(14), OP.i32_ge_u, OP.br_if, 1,
    ...lget(5), ...i32c(6), OP.i32_shl, ...ltee(8),
    ...i32c(PTR_X), OP.i32_add, ...lset(9),
    ...(() => {
      const ps: number[] = [];
      for (let i = 0; i < 16; i++) {
        const bOff = ((i * 5) & 15) * 4;
        ps.push(...lget(8), ...lget(9), ...ld32(i * 4), ...st32(bOff));
      }
      return ps;
    })(),
    ...lget(5), ...i32c(1), OP.i32_add, ...lset(5),
    OP.br, 0,
    OP.end,
    OP.end,
    OP.end,
    OP.end,
  ];

  // --- Func 4: smix2_simd(r: 0, N: 1, Nloop: 2, vPtr: 3, doUnpermute: 4) ---
  const f4: number[] = [
    ...uleb(2),
    ...uleb(12), I32,
    ...uleb(1), V128,
    ...lget(0), ...i32c(7), OP.i32_shl, ...lset(5),
    ...lget(0), ...i32c(1), OP.i32_shl, ...ltee(12),
    ...i32c(1), OP.i32_sub, ...i32c(6), OP.i32_shl, ...lset(8),
    ...lget(1), ...i32c(1), OP.i32_sub, ...lset(11),
    ...lget(2), ...i32c(2), OP.i32_ne, ...lset(13),

    ...i32c(0), ...lset(7),
    OP.block, VOID,
    OP.loop, VOID,
    ...lget(7), ...lget(2), OP.i32_ge_u, OP.br_if, 1,
    ...lget(8), ...i32c(PTR_X), OP.i32_add, ...ld32(0), ...lget(11), OP.i32_and,
    ...lget(5), OP.i32_mul, ...lget(3), OP.i32_add, ...lset(10),
    ...i32c(PTR_X), ...lset(9),
    ...lget(13),
    OP.if_, VOID,
    ...xorAndCopyLoopSimd(9, 10, 5, 14, 15, 16, 17),
    OP.else_,
    ...xorLoopSimd(9, 10, 5, 14, 15, 16),
    OP.end,
    ...i32c(PTR_X), ...lget(0), OP.call, 2,
    ...lget(7), ...i32c(1), OP.i32_add, ...lset(7),
    OP.br, 0,
    OP.end,
    OP.end,

    ...lget(4),
    OP.if_, VOID,
    ...i32c(0), ...lset(6),
    OP.block, VOID,
    OP.loop, VOID,
    ...lget(6), ...lget(12), OP.i32_ge_u, OP.br_if, 1,
    ...lget(6), ...i32c(6), OP.i32_shl, ...ltee(9),
    ...i32c(PTR_X), OP.i32_add, ...lset(10),
    ...(() => {
      const ps: number[] = [];
      for (let i = 0; i < 16; i++) {
        const bOff = ((i * 5) & 15) * 4;
        ps.push(...lget(9), ...lget(10), ...ld32(i * 4), ...st32(bOff));
      }
      return ps;
    })(),
    ...lget(6), ...i32c(1), OP.i32_add, ...lset(6),
    OP.br, 0,
    OP.end,
    OP.end,
    OP.end,
    OP.end,
  ];

  // --- Func 5: smixAll(N: 0, r: 1, nLoopRw: 2, nLoopRo: 3, sN: 4) ---
  const f5: number[] = [
    ...uleb(0),
    ...i32c(PTR_S), ...gset(0),
    ...i32c(PTR_S + 32768), ...gset(1),
    ...i32c(PTR_S + 65536), ...gset(2),
    ...i32c(0), ...gset(3),
    ...i32c(1), ...lget(4), ...i32c(PTR_S), ...i32c(1), OP.call, 3,
    ...lget(1), ...lget(0), ...i32c(PTR_V), ...i32c(0), OP.call, 3,
    ...lget(3), OP.i32_eqz,
    OP.if_, VOID,
    ...lget(1), ...lget(0), ...lget(2), ...i32c(PTR_V), ...i32c(1), OP.call, 4,
    OP.else_,
    ...lget(1), ...lget(0), ...lget(2), ...i32c(PTR_V), ...i32c(0), OP.call, 4,
    ...lget(1), ...lget(0), ...lget(3), ...i32c(PTR_V), ...i32c(1), OP.call, 4,
    OP.end,
    OP.end,
  ];

  // --- Func 6: sha256CompressWordsScalar(stPtr: 0, wPtr: 1) ---
  // Locals i32 (2..16): 2=p, 3=pEnd, 4=a, 5=b, 6=c, 7=d, 8=e, 9=f, 10=g, 11=h, 12=t1, 13=t2, 14=s0, 15=s1, 16=kPtr
  const f6: number[] = [
    ...uleb(1),
    ...uleb(15), I32,
    // Expand W[16..63] via p = wPtr .. wPtr + 192
    ...lget(1), ...ltee(2),
    ...i32c(192), OP.i32_add, ...lset(3),
    OP.block, VOID,
    OP.loop, VOID,
    ...lget(2), ...lget(3), OP.i32_ge_u, OP.br_if, 1,
    // s0 = rotr(w15,7) ^ rotr(w15,18) ^ (w15>>>3)
    ...lget(2), ...ld32(4), ...ltee(12),
    ...i32c(7), OP.i32_rotr,
    ...lget(12), ...i32c(18), OP.i32_rotr, OP.i32_xor,
    ...lget(12), ...i32c(3), OP.i32_shr_u, OP.i32_xor, ...lset(14),
    // s1 = rotr(w2,17) ^ rotr(w2,19) ^ (w2>>>10)
    ...lget(2), ...ld32(56), ...ltee(12),
    ...i32c(17), OP.i32_rotr,
    ...lget(12), ...i32c(19), OP.i32_rotr, OP.i32_xor,
    ...lget(12), ...i32c(10), OP.i32_shr_u, OP.i32_xor, ...lset(15),
    // w[i] = w[i-16] + s0 + w[i-7] + s1
    ...lget(2),
    ...lget(2), ...ld32(0),
    ...lget(14), OP.i32_add,
    ...lget(2), ...ld32(36), OP.i32_add,
    ...lget(15), OP.i32_add,
    ...st32(64),
    ...lget(2), ...i32c(4), OP.i32_add, ...lset(2),
    OP.br, 0,
    OP.end,
    OP.end,

    // Load state a..h (locals 4..11)
    ...lget(0), ...ld32(0), ...lset(4),
    ...lget(0), ...ld32(4), ...lset(5),
    ...lget(0), ...ld32(8), ...lset(6),
    ...lget(0), ...ld32(12), ...lset(7),
    ...lget(0), ...ld32(16), ...lset(8),
    ...lget(0), ...ld32(20), ...lset(9),
    ...lget(0), ...ld32(24), ...lset(10),
    ...lget(0), ...ld32(28), ...lset(11),

    // 64 rounds: p = wPtr .. wPtr + 256, kPtr = PTR_SHA_K
    ...lget(1), ...ltee(2),
    ...i32c(256), OP.i32_add, ...lset(3),
    ...i32c(PTR_SHA_K), ...lset(16),
    OP.block, VOID,
    OP.loop, VOID,
    ...lget(2), ...lget(3), OP.i32_ge_u, OP.br_if, 1,
    // S1 = rotr(e,6) ^ rotr(e,11) ^ rotr(e,25)
    ...lget(8), ...i32c(6), OP.i32_rotr,
    ...lget(8), ...i32c(11), OP.i32_rotr, OP.i32_xor,
    ...lget(8), ...i32c(25), OP.i32_rotr, OP.i32_xor,
    // ch = g ^ (e & (f ^ g))
    ...lget(10), ...lget(8), ...lget(9), ...lget(10), OP.i32_xor, OP.i32_and, OP.i32_xor,
    OP.i32_add,
    ...lget(11), OP.i32_add,
    ...lget(16), ...ld32(0), OP.i32_add,
    ...lget(2), ...ld32(0), OP.i32_add, ...lset(12),
    // S0 = rotr(a,2) ^ rotr(a,13) ^ rotr(a,22)
    ...lget(4), ...i32c(2), OP.i32_rotr,
    ...lget(4), ...i32c(13), OP.i32_rotr, OP.i32_xor,
    ...lget(4), ...i32c(22), OP.i32_rotr, OP.i32_xor,
    // maj = (a & b) ^ (c & (a ^ b))
    ...lget(4), ...lget(5), OP.i32_and,
    ...lget(6), ...lget(4), ...lget(5), OP.i32_xor, OP.i32_and, OP.i32_xor,
    OP.i32_add, ...lset(13),

    ...lget(10), ...lset(11),
    ...lget(9), ...lset(10),
    ...lget(8), ...lset(9),
    ...lget(7), ...lget(12), OP.i32_add, ...lset(8),
    ...lget(6), ...lset(7),
    ...lget(5), ...lset(6),
    ...lget(4), ...lset(5),
    ...lget(12), ...lget(13), OP.i32_add, ...lset(4),

    ...lget(2), ...i32c(4), OP.i32_add, ...lset(2),
    ...lget(16), ...i32c(4), OP.i32_add, ...lset(16),
    OP.br, 0,
    OP.end,
    OP.end,

    // stPtr[0..7] += a..h
    ...lget(0), ...lget(0), ...ld32(0), ...lget(4), OP.i32_add, ...st32(0),
    ...lget(0), ...lget(0), ...ld32(4), ...lget(5), OP.i32_add, ...st32(4),
    ...lget(0), ...lget(0), ...ld32(8), ...lget(6), OP.i32_add, ...st32(8),
    ...lget(0), ...lget(0), ...ld32(12), ...lget(7), OP.i32_add, ...st32(12),
    ...lget(0), ...lget(0), ...ld32(16), ...lget(8), OP.i32_add, ...st32(16),
    ...lget(0), ...lget(0), ...ld32(20), ...lget(9), OP.i32_add, ...st32(20),
    ...lget(0), ...lget(0), ...ld32(24), ...lget(10), OP.i32_add, ...st32(24),
    ...lget(0), ...lget(0), ...ld32(28), ...lget(11), OP.i32_add, ...st32(28),
    OP.end,
  ];

  // --- Func 7: sha256CompressBlockBytesScalar(stPtr: 0, blkPtr: 1) ---
  // Unaligned-safe byte load of 16 BE u32 words into PTR_SHA_W, then call sha256CompressWordsScalar
  const f7: number[] = [
    ...uleb(1),
    ...uleb(1), I32, // local 2 = tmp
  ];
  for (let i = 0; i < 16; i++) {
    f7.push(
      ...i32c(PTR_SHA_W + i * 4),
      ...bswap32Expr([...lget(1), ...ld32(i * 4)], 2),
      ...st32(0)
    );
  }
  f7.push(...lget(0), ...i32c(PTR_SHA_W), OP.call, 6, OP.end);

  // --- Func 8: sha256Compress4WaySimd(stPtr: 0, wPtr: 1) ---
  // Locals i32 (2..3): 2=p, 3=pEnd, 4=kPtr
  // Locals v128 (5..16): 5=a, 6=b, 7=c, 8=d, 9=e, 10=f, 11=g, 12=h, 13=tmp, 14=s0, 15=s1, 16=t1
  const f8: number[] = [
    ...uleb(2),
    ...uleb(3), I32,
    ...uleb(12), V128,
    // Expand W[16..63] via p = wPtr .. wPtr + 48*16 (768)
    ...lget(1), ...ltee(2),
    ...i32c(768), OP.i32_add, ...lset(3),
    OP.block, VOID,
    OP.loop, VOID,
    ...lget(2), ...lget(3), OP.i32_ge_u, OP.br_if, 1,
    // s0 = rotr(w15,7) ^ rotr(w15,18) ^ (w15>>>3)
    ...lget(2), ...ld128(16), ...lset(13),
    ...rotr32x4(13, 7),
    ...rotr32x4(13, 18), ...vxor(),
    ...lget(13), ...i32c(3), ...i32x4ShrU(), ...vxor(), ...lset(14),
    // s1 = rotr(w2,17) ^ rotr(w2,19) ^ (w2>>>10)
    ...lget(2), ...ld128(224), ...lset(13),
    ...rotr32x4(13, 17),
    ...rotr32x4(13, 19), ...vxor(),
    ...lget(13), ...i32c(10), ...i32x4ShrU(), ...vxor(), ...lset(15),
    // w[i] = w[i-16] + s0 + w[i-7] + s1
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

    // Load a..h (5..12)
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
    ...i32c(PTR_SHA_K), ...lset(4),
    OP.block, VOID,
    OP.loop, VOID,
    ...lget(2), ...lget(3), OP.i32_ge_u, OP.br_if, 1,
    // S1 = rotr(e,6) ^ rotr(e,11) ^ rotr(e,25)
    ...rotr32x4(9, 6),
    ...rotr32x4(9, 11), ...vxor(),
    ...rotr32x4(9, 25), ...vxor(),
    // ch = bitselect(f, g, e)
    ...lget(10), ...lget(11), ...lget(9), ...vbitselect(),
    ...i32x4Add(),
    ...lget(12), ...i32x4Add(),
    ...lget(4), ...ld32Splat(0), ...i32x4Add(),
    ...lget(2), ...ld128(0), ...i32x4Add(), ...lset(16),
    // S0 = rotr(a,2) ^ rotr(a,13) ^ rotr(a,22)
    ...rotr32x4(5, 2),
    ...rotr32x4(5, 13), ...vxor(),
    ...rotr32x4(5, 22), ...vxor(),
    // maj = bitselect(c, a, a ^ b)
    ...lget(7), ...lget(5), ...lget(5), ...lget(6), ...vxor(), ...vbitselect(),
    ...i32x4Add(), ...lset(13), // tmp = t2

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

    // stPtr[0..7] += a..h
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

  // --- Func 9: computeHeaderMidstate() ---
  const f9: number[] = [...uleb(0)];
  // Copy SHA256_IV -> PTR_HDR_MID (2 x 128-bit)
  f9.push(...i32c(PTR_HDR_MID), ...i32c(PTR_SHA_IV), ...ld128(0), ...st128(0));
  f9.push(...i32c(PTR_HDR_MID), ...i32c(PTR_SHA_IV), ...ld128(16), ...st128(16));
  f9.push(...i32c(PTR_HDR_MID), ...i32c(PTR_HDR), OP.call, 7);
  f9.push(OP.end);

  // --- Func 10: yespowerHashPrepared(N: 0, r: 1, nLoopRw: 2, nLoopRo: 3, sN: 4, persLen: 5) -> zeros ---
  // Locals i32 (6..25):
  //   6=tmp, 7=saltOff, 8=saltRem, 9=k, 10=wIdx, 11=shift, 12=baseW0, 13=baseW1, 14=blk, 15=blocks,
  //   16=outPtr, 17=bTailPtr, 18..25=d0..d7
  // Locals v128 (26..28):
  //   26=vecSeq (0,1,2,3), 27=vecBlk, 28=vecTmp
  const f10: number[] = [
    ...uleb(2),
    ...uleb(20), I32,
    ...uleb(3), V128,

    // 1. Header final block: PTR_HDR_MID -> PTR_SHA_ST, PTR_HDR+64..79 -> PTR_SHA_W[0..3]
    ...i32c(PTR_SHA_ST), ...i32c(PTR_HDR_MID), ...ld128(0), ...st128(0),
    ...i32c(PTR_SHA_ST), ...i32c(PTR_HDR_MID), ...ld128(16), ...st128(16),
    ...i32c(PTR_SHA_W), ...bswap32Expr([...i32c(PTR_HDR + 64), ...ld32(0)], 6), ...st32(0),
    ...i32c(PTR_SHA_W), ...bswap32Expr([...i32c(PTR_HDR + 68), ...ld32(0)], 6), ...st32(4),
    ...i32c(PTR_SHA_W), ...bswap32Expr([...i32c(PTR_HDR + 72), ...ld32(0)], 6), ...st32(8),
    ...i32c(PTR_SHA_W), ...bswap32Expr([...i32c(PTR_HDR + 76), ...ld32(0)], 6), ...st32(12),
    ...i32c(PTR_SHA_W), ...i32c(0x80000000 | 0), ...st32(16),
    ...i32c(PTR_SHA_W), ...i32c(0), ...st32(20),
    ...i32c(PTR_SHA_W), ...i32c(0), ...st32(24),
    ...i32c(PTR_SHA_W), ...i32c(0), ...st32(28),
    ...i32c(PTR_SHA_W), ...i32c(0), ...st32(32),
    ...i32c(PTR_SHA_W), ...i32c(0), ...st32(36),
    ...i32c(PTR_SHA_W), ...i32c(0), ...st32(40),
    ...i32c(PTR_SHA_W), ...i32c(0), ...st32(44),
    ...i32c(PTR_SHA_W), ...i32c(0), ...st32(48),
    ...i32c(PTR_SHA_W), ...i32c(0), ...st32(52),
    ...i32c(PTR_SHA_W), ...i32c(0), ...st32(56),
    ...i32c(PTR_SHA_W), ...i32c(640), ...st32(60),
    ...i32c(PTR_SHA_ST), ...i32c(PTR_SHA_W), OP.call, 6,

    // 2. Build ipad into PTR_SHA_W[0..15] from PTR_SHA_ST[0..7] ^ 0x36363636, compress -> PTR_INNER_MID
    ...i32c(PTR_INNER_MID), ...i32c(PTR_SHA_IV), ...ld128(0), ...st128(0),
    ...i32c(PTR_INNER_MID), ...i32c(PTR_SHA_IV), ...ld128(16), ...st128(16),
    ...(() => {
      const ops: number[] = [];
      for (let k = 0; k < 8; k++) {
        ops.push(...i32c(PTR_SHA_W), ...i32c(PTR_SHA_ST), ...ld32(k * 4), ...i32c(0x36363636), OP.i32_xor, ...st32(k * 4));
      }
      for (let k = 8; k < 16; k++) {
        ops.push(...i32c(PTR_SHA_W), ...i32c(0x36363636), ...st32(k * 4));
      }
      return ops;
    })(),
    ...i32c(PTR_INNER_MID), ...i32c(PTR_SHA_W), OP.call, 6,

    // Build opad into PTR_SHA_W[0..15] from PTR_SHA_ST[0..7] ^ 0x5c5c5c5c, compress -> PTR_OUTER_MID
    ...i32c(PTR_OUTER_MID), ...i32c(PTR_SHA_IV), ...ld128(0), ...st128(0),
    ...i32c(PTR_OUTER_MID), ...i32c(PTR_SHA_IV), ...ld128(16), ...st128(16),
    ...(() => {
      const ops: number[] = [];
      for (let k = 0; k < 8; k++) {
        ops.push(...i32c(PTR_SHA_W), ...i32c(PTR_SHA_ST), ...ld32(k * 4), ...i32c(0x5c5c5c5c), OP.i32_xor, ...st32(k * 4));
      }
      for (let k = 8; k < 16; k++) {
        ops.push(...i32c(PTR_SHA_W), ...i32c(0x5c5c5c5c), ...st32(k * 4));
      }
      return ops;
    })(),
    ...i32c(PTR_OUTER_MID), ...i32c(PTR_SHA_W), OP.call, 6,

    // 3. Consume full 64B salt blocks into PTR_INNER_MID
    ...i32c(0), ...lset(7),
    OP.block, VOID,
    OP.loop, VOID,
    ...lget(7), ...i32c(64), OP.i32_add, ...lget(5), OP.i32_gt_u, OP.br_if, 1,
    ...i32c(PTR_INNER_MID), ...i32c(PTR_PERS), ...lget(7), OP.i32_add, OP.call, 7,
    ...lget(7), ...i32c(64), OP.i32_add, ...lset(7),
    OP.br, 0,
    OP.end,
    OP.end,

    // saltRem = persLen - saltOff (always < 52 when called here)
    ...lget(5), ...lget(7), OP.i32_sub, ...lset(8),
    // Zero PTR_PAD[0..63]
    ...vconst(new Array(16).fill(0)), ...lset(28),
    ...i32c(PTR_PAD), ...lget(28), ...st128(0),
    ...i32c(PTR_PAD), ...lget(28), ...st128(16),
    ...i32c(PTR_PAD), ...lget(28), ...st128(32),
    ...i32c(PTR_PAD), ...lget(28), ...st128(48),
    // Copy PTR_PERS[saltOff .. persLen-1] -> PTR_PAD[0..saltRem-1]
    ...i32c(0), ...lset(9),
    OP.block, VOID,
    OP.loop, VOID,
    ...lget(9), ...lget(8), OP.i32_ge_u, OP.br_if, 1,
    ...i32c(PTR_PAD), ...lget(9), OP.i32_add,
    ...i32c(PTR_PERS), ...lget(7), OP.i32_add, ...lget(9), OP.i32_add, ...ld8u(0),
    ...st8(0),
    ...lget(9), ...i32c(1), OP.i32_add, ...lset(9),
    OP.br, 0,
    OP.end,
    OP.end,
    // PTR_PAD[saltRem + 4] = 0x80
    ...i32c(PTR_PAD + 4), ...lget(8), OP.i32_add, ...i32c(0x80), ...st8(0),
    // PTR_PAD[60..63] = BE u32 ((64 + persLen + 4) * 8)
    ...i32c(PTR_PAD + 60),
    ...bswap32Expr([...lget(5), ...i32c(68), OP.i32_add, ...i32c(3), OP.i32_shl], 6),
    ...st32(0),

    // Splat BE words of PTR_PAD[0..63] into PTR_SIMD_W[0..15]
    ...(() => {
      const ops: number[] = [];
      for (let k = 0; k < 16; k++) {
        ops.push(
          ...i32c(PTR_SIMD_W + k * 16),
          ...bswap32Expr([...i32c(PTR_PAD + k * 4), ...ld32(0)], 6),
          ...i32x4Splat(),
          ...st128(0)
        );
      }
      return ops;
    })(),

    // Initialize fixed tail of PTR_SIMD_W2[8..15]
    ...i32c(PTR_SIMD_W2), ...i32c(0x80000000 | 0), ...i32x4Splat(), ...st128(8 * 16),
    ...i32c(PTR_SIMD_W2), ...lget(28), ...st128(9 * 16),
    ...i32c(PTR_SIMD_W2), ...lget(28), ...st128(10 * 16),
    ...i32c(PTR_SIMD_W2), ...lget(28), ...st128(11 * 16),
    ...i32c(PTR_SIMD_W2), ...lget(28), ...st128(12 * 16),
    ...i32c(PTR_SIMD_W2), ...lget(28), ...st128(13 * 16),
    ...i32c(PTR_SIMD_W2), ...lget(28), ...st128(14 * 16),
    ...i32c(PTR_SIMD_W2), ...i32c(768), ...i32x4Splat(), ...st128(15 * 16),

    // wIdx = (saltRem >>> 2) * 16 + PTR_SIMD_W, shift = (saltRem & 3) * 8
    ...lget(8), ...i32c(2), OP.i32_shr_u, ...i32c(4), OP.i32_shl, ...i32c(PTR_SIMD_W), OP.i32_add, ...lset(10),
    ...lget(8), ...i32c(3), OP.i32_and, ...i32c(3), OP.i32_shl, ...lset(11),
    // baseW0 = PTR_SIMD_W[wIdx] lane0, baseW1 = PTR_SIMD_W[wIdx+16] lane0
    ...lget(10), ...ld32(0), ...lset(12),
    ...lget(10), ...ld32(16), ...lset(13),

    // vecSeq = [0, 1, 2, 3], blocks = r * 4, blk = 1, outPtr = PTR_B
    ...vconst(u32leBytes([0, 1, 2, 3])), ...lset(26),
    ...lget(1), ...i32c(2), OP.i32_shl, ...lset(15),
    ...i32c(1), ...lset(14),
    ...i32c(PTR_B), ...lset(16),

    OP.block, VOID,
    OP.loop, VOID,
    ...lget(14), ...lget(15), OP.i32_gt_u, OP.br_if, 1,

    // vecBlk = splat(blk) + vecSeq
    ...lget(14), ...i32x4Splat(), ...lget(26), ...i32x4Add(), ...lset(27),
    // Update PTR_SIMD_W[wIdx] (and wIdx+16 if shift != 0)
    ...lget(11), OP.i32_eqz,
    OP.if_, VOID,
    ...lget(10), ...lget(27), ...st128(0),
    OP.else_,
    ...lget(10),
    ...lget(12), ...i32x4Splat(),
    ...lget(27), ...lget(11), ...i32x4ShrU(),
    ...vor(),
    ...st128(0),
    ...lget(10),
    ...lget(13), ...i32x4Splat(),
    ...lget(27), ...i32c(32), ...lget(11), OP.i32_sub, ...i32x4Shl(),
    ...vor(),
    ...st128(16),
    OP.end,

    // Inner: splat PTR_INNER_MID[0..7] -> PTR_SIMD_ST[0..7], compress4Way
    ...(() => {
      const ops: number[] = [];
      for (let j = 0; j < 8; j++) {
        ops.push(...i32c(PTR_SIMD_ST + j * 16), ...i32c(PTR_INNER_MID + j * 4), ...ld32Splat(0), ...st128(0));
      }
      return ops;
    })(),
    ...i32c(PTR_SIMD_ST), ...i32c(PTR_SIMD_W), OP.call, 8,

    // Outer: copy PTR_SIMD_ST[0..7] -> PTR_SIMD_W2[0..7], splat PTR_OUTER_MID[0..7] -> PTR_SIMD_ST[0..7], compress4Way
    ...(() => {
      const ops: number[] = [];
      for (let j = 0; j < 8; j++) {
        ops.push(...i32c(PTR_SIMD_W2 + j * 16), ...i32c(PTR_SIMD_ST + j * 16), ...ld128(0), ...st128(0));
      }
      for (let j = 0; j < 8; j++) {
        ops.push(...i32c(PTR_SIMD_ST + j * 16), ...i32c(PTR_OUTER_MID + j * 4), ...ld32Splat(0), ...st128(0));
      }
      return ops;
    })(),
    ...i32c(PTR_SIMD_ST), ...i32c(PTR_SIMD_W2), OP.call, 8,

    // Store byte-swapped 4 blocks -> outPtr (blk..blk+3 -> outPtr + 0, 32, 64, 96)
    ...(() => {
      const ops: number[] = [];
      for (let j = 0; j < 8; j++) {
        ops.push(
          ...i32c(PTR_SIMD_ST + j * 16), ...ld128(0),
          ...i32c(PTR_SIMD_ST + j * 16), ...ld128(0),
          ...shuffleBytes(SHUFFLE_BSWAP32),
          ...ltee(28),
          ...lget(16), ...lget(28), ...lane32(0), ...st32(j * 4),
          ...lget(16), ...lget(28), ...lane32(1), ...st32(32 + j * 4),
          ...lget(16), ...lget(28), ...lane32(2), ...st32(64 + j * 4),
          ...lget(16), ...lget(28), ...lane32(3), ...st32(96 + j * 4),
        );
        // Pop the extra v128 pushed before shuffle? Wait: shuffle consumes TWO v128s! So pushing ld128 twice is exact! Let's fix the stack cleanly:
      }
      return [];
    })(),
    ...(() => {
      const ops: number[] = [];
      for (let j = 0; j < 8; j++) {
        ops.push(
          ...i32c(PTR_SIMD_ST + j * 16), ...ld128(0),
          ...ltee(28),
          ...lget(28),
          ...shuffleBytes(SHUFFLE_BSWAP32),
          ...lset(28),
          ...lget(16), ...lget(28), ...lane32(0), ...st32(j * 4),
          ...lget(16), ...lget(28), ...lane32(1), ...st32(32 + j * 4),
          ...lget(16), ...lget(28), ...lane32(2), ...st32(64 + j * 4),
          ...lget(16), ...lget(28), ...lane32(3), ...st32(96 + j * 4),
        );
      }
      return ops;
    })(),

    ...lget(16), ...i32c(128), OP.i32_add, ...lset(16),
    ...lget(14), ...i32c(4), OP.i32_add, ...lset(14),
    OP.br, 0,
    OP.end,
    OP.end,

    // 4. Save firstBlockCopy = PTR_B[0..31] -> PTR_FIRST
    ...i32c(PTR_FIRST), ...i32c(PTR_B), ...ld128(0), ...st128(0),
    ...i32c(PTR_FIRST), ...i32c(PTR_B), ...ld128(16), ...st128(16),

    // 5. Run smixAll(N, r, nLoopRw, nLoopRo, sN)
    ...lget(0), ...lget(1), ...lget(2), ...lget(3), ...lget(4), OP.call, 5,

    // 6. Final HMAC-SHA256(key = bTail (64B at PTR_B + r*128 - 64), msg = PTR_FIRST (32B))
    ...lget(1), ...i32c(7), OP.i32_shl, ...i32c(64), OP.i32_sub, ...lset(17),
    // Inner ipad
    ...i32c(PTR_SHA_ST), ...i32c(PTR_SHA_IV), ...ld128(0), ...st128(0),
    ...i32c(PTR_SHA_ST), ...i32c(PTR_SHA_IV), ...ld128(16), ...st128(16),
    ...(() => {
      const ops: number[] = [];
      for (let k = 0; k < 16; k++) {
        ops.push(
          ...i32c(PTR_SHA_W + k * 4),
          ...bswap32Expr([...lget(17), ...ld32(k * 4)], 6),
          ...i32c(0x36363636), OP.i32_xor,
          ...st32(0)
        );
      }
      return ops;
    })(),
    ...i32c(PTR_SHA_ST), ...i32c(PTR_SHA_W), OP.call, 6,
    // Inner msg = PTR_FIRST[0..31] + 0x80000000 + 768
    ...(() => {
      const ops: number[] = [];
      for (let k = 0; k < 8; k++) {
        ops.push(...i32c(PTR_SHA_W + k * 4), ...bswap32Expr([...i32c(PTR_FIRST + k * 4), ...ld32(0)], 6), ...st32(0));
      }
      return ops;
    })(),
    ...i32c(PTR_SHA_W), ...i32c(0x80000000 | 0), ...st32(32),
    ...i32c(PTR_SHA_W), ...i32c(0), ...st32(36),
    ...i32c(PTR_SHA_W), ...i32c(0), ...st32(40),
    ...i32c(PTR_SHA_W), ...i32c(0), ...st32(44),
    ...i32c(PTR_SHA_W), ...i32c(0), ...st32(48),
    ...i32c(PTR_SHA_W), ...i32c(0), ...st32(52),
    ...i32c(PTR_SHA_W), ...i32c(0), ...st32(56),
    ...i32c(PTR_SHA_W), ...i32c(768), ...st32(60),
    ...i32c(PTR_SHA_ST), ...i32c(PTR_SHA_W), OP.call, 6,
    // Save inner digest d0..d7 (locals 18..25)
    ...(() => {
      const ops: number[] = [];
      for (let k = 0; k < 8; k++) {
        ops.push(...i32c(PTR_SHA_ST), ...ld32(k * 4), ...lset(18 + k));
      }
      return ops;
    })(),

    // Outer opad
    ...i32c(PTR_SHA_ST), ...i32c(PTR_SHA_IV), ...ld128(0), ...st128(0),
    ...i32c(PTR_SHA_ST), ...i32c(PTR_SHA_IV), ...ld128(16), ...st128(16),
    ...(() => {
      const ops: number[] = [];
      for (let k = 0; k < 16; k++) {
        ops.push(
          ...i32c(PTR_SHA_W + k * 4),
          ...bswap32Expr([...lget(17), ...ld32(k * 4)], 6),
          ...i32c(0x5c5c5c5c), OP.i32_xor,
          ...st32(0)
        );
      }
      return ops;
    })(),
    ...i32c(PTR_SHA_ST), ...i32c(PTR_SHA_W), OP.call, 6,
    ...(() => {
      const ops: number[] = [];
      for (let k = 0; k < 8; k++) {
        ops.push(...i32c(PTR_SHA_W), ...lget(18 + k), ...st32(k * 4));
      }
      return ops;
    })(),
    ...i32c(PTR_SHA_W), ...i32c(0x80000000 | 0), ...st32(32),
    ...i32c(PTR_SHA_W), ...i32c(0), ...st32(36),
    ...i32c(PTR_SHA_W), ...i32c(0), ...st32(40),
    ...i32c(PTR_SHA_W), ...i32c(0), ...st32(44),
    ...i32c(PTR_SHA_W), ...i32c(0), ...st32(48),
    ...i32c(PTR_SHA_W), ...i32c(0), ...st32(52),
    ...i32c(PTR_SHA_W), ...i32c(0), ...st32(56),
    ...i32c(PTR_SHA_W), ...i32c(768), ...st32(60),
    ...i32c(PTR_SHA_ST), ...i32c(PTR_SHA_W), OP.call, 6,

    // Store BE bytes into PTR_OUT[0..31] (i.e. bswap each word of PTR_SHA_ST[0..7])
    ...(() => {
      const ops: number[] = [];
      for (let k = 0; k < 8; k++) {
        ops.push(...i32c(PTR_OUT + k * 4), ...bswap32Expr([...i32c(PTR_SHA_ST), ...ld32(k * 4)], 6), ...st32(0));
      }
      return ops;
    })(),

    // Return leading zero bits of LE digest (MSW is bswap(PTR_SHA_ST[7]), i.e., PTR_OUT[28..31] as BE u32)
    ...(() => {
      const ops: number[] = [];
      for (let k = 7; k >= 0; k--) {
        ops.push(
          ...bswap32Expr([...i32c(PTR_SHA_ST), ...ld32(k * 4)], 6),
          ...ltee(6),
          OP.if_, VOID,
          ...i32c((7 - k) * 32), ...lget(6), OP.i32_clz, OP.i32_add, OP.return_,
          OP.end
        );
      }
      ops.push(...i32c(256));
      return ops;
    })(),
    OP.end,
  ];

  // --- Func 11: mineYespowerBatch(...) ---
  // Params:
  // 0=startNonce, 1=stride, 2=count, 3=N, 4=r, 5=nLoopRw, 6=nLoopRo, 7=sN, 8=persLen, 9=useTarget256, 10=targetZeroBits
  // Locals (11..15): 11=iter, 12=curNonce, 13=zeros, 14=hWord, 15=tWord
  const f11: number[] = [
    ...uleb(1),
    ...uleb(5), I32,
    ...i32c(0), ...lset(11),
    ...lget(0), ...lset(12),
    OP.block, VOID,
    OP.loop, VOID,
    ...lget(11), ...lget(2), OP.i32_ge_u, OP.br_if, 1,
    // Write LE nonce to PTR_HDR + 76
    ...i32c(PTR_HDR + 76), ...lget(12), ...st32(0),
    ...lget(3), ...lget(4), ...lget(5), ...lget(6), ...lget(7), ...lget(8), OP.call, 10, ...lset(13),

    ...lget(9), OP.i32_eqz,
    OP.if_, VOID,
      ...lget(13), ...lget(10), OP.i32_ge_u,
      OP.if_, VOID,
        ...lget(11), OP.return_,
      OP.end,
    OP.else_,
      ...(() => {
        const cmpOps: number[] = [OP.block, VOID];
        for (let k = 7; k >= 0; k--) {
          const tOff = (7 - k) * 4;
          cmpOps.push(
            ...bswap32Expr([...i32c(PTR_SHA_ST), ...ld32(k * 4)], 14), ...lset(14),
            ...bswap32Expr([...i32c(PTR_TARGET + tOff), ...ld32(0)], 15), ...lset(15),
            ...lget(14), ...lget(15), OP.i32_lt_u, OP.if_, VOID, ...lget(11), OP.return_, OP.end,
            ...lget(14), ...lget(15), OP.i32_gt_u, OP.br_if, 1,
          );
        }
        cmpOps.push(...lget(11), OP.return_, OP.end);
        return cmpOps;
      })(),
    OP.end,

    ...lget(12), ...lget(1), OP.i32_add, ...lset(12),
    ...lget(11), ...i32c(1), OP.i32_add, ...lset(11),
    OP.br, 0,
    OP.end,
    OP.end,
    ...i32c(-1),
    OP.end,
  ];

  const bodies = [f0, f1, f2, f3, f4, f5, f6, f7, f8, f9, f10, f11];
  const codeBody: number[] = [...uleb(bodies.length)];
  for (const b of bodies) {
    codeBody.push(...uleb(b.length), ...b);
  }
  const codeSec = section(10, codeBody);

  const constBytes = u32leBytes([...SHA256_K_U32, ...SHA256_IV_U32]);
  const dataSec = section(11, [
    ...uleb(1),
    0x00, ...i32c(PTR_SHA_K), OP.end,
    ...uleb(constBytes.length), ...constBytes,
  ]);

  return new Uint8Array([
    0x00, 0x61, 0x73, 0x6d,
    0x01, 0x00, 0x00, 0x00,
    ...typeSec,
    ...importSec,
    ...funcSec,
    ...globalSec,
    ...exportSec,
    ...codeSec,
    ...dataSec,
  ]);
}

let cachedSimdModule: WebAssembly.Module | null = null;

export function createYespowerV1WasmSimd(targetPages = INITIAL_PAGES): YespowerWasmSmix | null {
  try {
    if (typeof WebAssembly === 'undefined') return null;
    if (!cachedSimdModule) {
      const bytes = buildYespowerV1WasmSimdBytes();
      if (!WebAssembly.validate(bytes as unknown as BufferSource)) {
        return null;
      }
      cachedSimdModule = new WebAssembly.Module(bytes as unknown as BufferSource);
    }
    const desired = Math.max(MIN_SIMD_PAGES, Math.round(targetPages));
    const candidates = [desired, 136, 134, MIN_SIMD_PAGES].filter(
      (p, idx, arr) => p <= desired && arr.indexOf(p) === idx
    );
    for (const pages of candidates) {
      try {
        const memory = new WebAssembly.Memory({ initial: pages });
        const instance = new WebAssembly.Instance(cachedSimdModule, { env: { memory } });
        const smixAll = instance.exports.smixAll as YespowerWasmSmix['smixAll'];
        const computeHeaderMidstate = instance.exports.computeHeaderMidstate as YespowerWasmSmix['computeHeaderMidstate'];
        const yespowerHashPrepared = instance.exports.yespowerHashPrepared as YespowerWasmSmix['yespowerHashPrepared'];
        const mineYespowerBatch = instance.exports.mineYespowerBatch as YespowerWasmSmix['mineYespowerBatch'];
        return {
          memU8: new Uint8Array(memory.buffer),
          smixAll,
          computeHeaderMidstate,
          yespowerHashPrepared,
          mineYespowerBatch,
        };
      } catch {
        // Step down memory pages on OOM / allocation failure
      }
    }
    return null;
  } catch {
    return null;
  }
}
