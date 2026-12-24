// server.ts
import express from "express";
import http from "node:http";
import https from "node:https";
import net2 from "node:net";
import tls2 from "node:tls";
import crypto2 from "node:crypto";
import fs2 from "node:fs";
import path2 from "node:path";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";

// src/lib/yespowerWasm.ts
var PTR_X = 4096;
var PTR_SALSA_B = 8256;
var PTR_PWX = 8320;
var PTR_S = 16384;
var PTR_V = 131072;
var INITIAL_PAGES = 140;
var MIN_PAGES = 132;
function uleb(n) {
  const out = [];
  let v = n >>> 0;
  do {
    let b = v & 127;
    v >>>= 7;
    if (v !== 0) b |= 128;
    out.push(b);
  } while (v !== 0);
  return out;
}
function sleb(n) {
  const out = [];
  let v = n | 0;
  let more = true;
  while (more) {
    let b = v & 127;
    v >>= 7;
    if (v === 0 && (b & 64) === 0 || v === -1 && (b & 64) !== 0) {
      more = false;
    } else {
      b |= 128;
    }
    out.push(b);
  }
  return out;
}
function sleb64(n) {
  const out = [];
  let v = n;
  let more = true;
  while (more) {
    let b = Number(v & 0x7fn);
    v >>= 7n;
    if (v === 0n && (b & 64) === 0 || v === -1n && (b & 64) !== 0) {
      more = false;
    } else {
      b |= 128;
    }
    out.push(b);
  }
  return out;
}
function strBytes(s) {
  const arr = new TextEncoder().encode(s);
  return [...uleb(arr.length), ...arr];
}
function section(id, body) {
  return [id, ...uleb(body.length), ...body];
}
var OP = {
  unreachable: 0,
  block: 2,
  loop: 3,
  if_: 4,
  else_: 5,
  end: 11,
  br: 12,
  br_if: 13,
  call: 16,
  local_get: 32,
  local_set: 33,
  local_tee: 34,
  global_get: 35,
  global_set: 36,
  i32_load: 40,
  i64_load: 41,
  i32_store: 54,
  i64_store: 55,
  i32_const: 65,
  i64_const: 66,
  i32_eqz: 69,
  i32_eq: 70,
  i32_ne: 71,
  i32_lt_u: 73,
  i32_gt_u: 75,
  i32_le_u: 77,
  i32_ge_u: 79,
  i32_add: 106,
  i32_sub: 107,
  i32_mul: 108,
  i32_and: 113,
  i32_or: 114,
  i32_xor: 115,
  i32_shl: 116,
  i32_shr_u: 118,
  i32_rotl: 119,
  i64_add: 124,
  i64_mul: 126,
  i64_and: 131,
  i64_or: 132,
  i64_xor: 133,
  i64_shl: 134,
  i64_shr_u: 136,
  i32_wrap_i64: 167,
  i64_extend_i32_u: 173
};
var VOID = 64;
var I32 = 127;
var I64 = 126;
var i32c = (n) => [OP.i32_const, ...sleb(n)];
var i64c = (n) => [OP.i64_const, ...sleb64(n)];
var lget = (i) => [OP.local_get, ...uleb(i)];
var lset = (i) => [OP.local_set, ...uleb(i)];
var ltee = (i) => [OP.local_tee, ...uleb(i)];
var gget = (i) => [OP.global_get, ...uleb(i)];
var gset = (i) => [OP.global_set, ...uleb(i)];
var ld32 = (off = 0) => [OP.i32_load, 2, ...uleb(off)];
var st32 = (off = 0) => [OP.i32_store, 2, ...uleb(off)];
var ld64 = (off = 0) => [OP.i64_load, 3, ...uleb(off)];
var st64 = (off = 0) => [OP.i64_store, 3, ...uleb(off)];
function buildYespowerV1WasmBytes() {
  const typeSec = section(1, [
    ...uleb(4),
    96,
    2,
    I32,
    I32,
    0,
    96,
    1,
    I32,
    0,
    96,
    4,
    I32,
    I32,
    I32,
    I32,
    0,
    96,
    5,
    I32,
    I32,
    I32,
    I32,
    I32,
    0
  ]);
  const importSec = section(2, [
    ...uleb(1),
    ...strBytes("env"),
    ...strBytes("memory"),
    2,
    // mem
    0,
    // min only
    ...uleb(MIN_PAGES)
  ]);
  const funcSec = section(3, [...uleb(7), 0, 0, 1, 0, 2, 2, 3]);
  const globalSec = section(6, [
    ...uleb(6),
    I32,
    1,
    ...i32c(0),
    OP.end,
    I32,
    1,
    ...i32c(32768),
    OP.end,
    I32,
    1,
    ...i32c(65536),
    OP.end,
    I32,
    1,
    ...i32c(0),
    OP.end,
    I32,
    1,
    ...i32c(32752),
    OP.end,
    I32,
    1,
    ...i32c(32760),
    OP.end
  ]);
  const exportSec = section(7, [
    ...uleb(1),
    ...strBytes("smixAll"),
    0,
    ...uleb(6)
  ]);
  const f0 = [
    ...uleb(1),
    ...uleb(18),
    I32
  ];
  for (let i = 0; i < 16; i++) {
    const xi = 2 + (i * 5 & 15);
    f0.push(...lget(0), ...ld32(i * 4), ...lset(xi));
  }
  const qr = (a, b, c, d) => {
    const la = 2 + a, lb = 2 + b, lc = 2 + c, ld = 2 + d;
    return [
      ...lget(la),
      ...lget(ld),
      OP.i32_add,
      i32c(7)[0],
      i32c(7)[1],
      OP.i32_rotl,
      ...lget(lb),
      OP.i32_xor,
      ...lset(lb),
      ...lget(lb),
      ...lget(la),
      OP.i32_add,
      ...i32c(9),
      OP.i32_rotl,
      ...lget(lc),
      OP.i32_xor,
      ...lset(lc),
      ...lget(lc),
      ...lget(lb),
      OP.i32_add,
      ...i32c(13),
      OP.i32_rotl,
      ...lget(ld),
      OP.i32_xor,
      ...lset(ld),
      ...lget(ld),
      ...lget(lc),
      OP.i32_add,
      ...i32c(18),
      OP.i32_rotl,
      ...lget(la),
      OP.i32_xor,
      ...lset(la)
    ];
  };
  f0.push(
    ...i32c(0),
    ...lset(18),
    OP.block,
    VOID,
    OP.loop,
    VOID,
    ...lget(18),
    ...lget(1),
    OP.i32_ge_u,
    OP.br_if,
    1,
    ...qr(0, 4, 8, 12),
    ...qr(5, 9, 13, 1),
    ...qr(10, 14, 2, 6),
    ...qr(15, 3, 7, 11),
    ...qr(0, 1, 2, 3),
    ...qr(5, 6, 7, 4),
    ...qr(10, 11, 8, 9),
    ...qr(15, 12, 13, 14),
    ...lget(18),
    ...i32c(2),
    OP.i32_add,
    ...lset(18),
    OP.br,
    0,
    OP.end,
    OP.end
  );
  for (let i = 0; i < 16; i++) {
    const xi = 2 + (i * 5 & 15);
    f0.push(...lget(0), ...lget(0), ...ld32(i * 4), ...lget(xi), OP.i32_add, ...st32(i * 4));
  }
  f0.push(OP.end);
  const f1 = [
    ...uleb(1),
    ...uleb(3),
    I32
  ];
  for (let w = 0; w < 8; w++) {
    f1.push(...i32c(PTR_SALSA_B), ...lget(0), ...ld64(64 + w * 8), ...st64(w * 8));
  }
  for (let i = 0; i < 2; i++) {
    const off = i * 64;
    for (let w = 0; w < 8; w++) {
      f1.push(
        ...i32c(PTR_SALSA_B),
        ...i32c(PTR_SALSA_B),
        ...ld64(w * 8),
        ...lget(0),
        ...ld64(off + w * 8),
        OP.i64_xor,
        ...st64(w * 8)
      );
    }
    f1.push(...i32c(PTR_SALSA_B), ...lget(1), OP.call, 0);
    for (let w = 0; w < 8; w++) {
      f1.push(...lget(0), ...i32c(PTR_SALSA_B), ...ld64(w * 8), ...st64(off + w * 8));
    }
  }
  f1.push(OP.end);
  const f2 = [
    ...uleb(2),
    ...uleb(7),
    I32,
    ...uleb(12),
    I64,
    ...gget(0),
    ...i32c(PTR_S),
    OP.i32_add,
    ...lset(1),
    ...gget(1),
    ...i32c(PTR_S),
    OP.i32_add,
    ...lset(2),
    ...gget(4),
    ...lset(3),
    ...gget(3),
    ...lset(4)
  ];
  for (let w = 0; w < 8; w++) {
    f2.push(...lget(0), ...ld64(w * 8), ...lset(8 + w));
  }
  const pwxStep = (j, doWrite) => {
    const xBase = 8 + j * 2;
    const out = [
      // p0Byte = i32_wrap(xBase) & sMask; s0Ptr = sOff0 + p0Byte
      ...lget(xBase),
      OP.i32_wrap_i64,
      ...lget(3),
      OP.i32_and,
      ...lget(1),
      OP.i32_add,
      ...lset(6),
      // p1Byte = i32_wrap(xBase >> 32) & sMask; s1Ptr = sOff1 + p1Byte
      ...lget(xBase),
      ...i64c(32n),
      OP.i64_shr_u,
      OP.i32_wrap_i64,
      ...lget(3),
      OP.i32_and,
      ...lget(2),
      OP.i32_add,
      ...lset(7)
    ];
    for (let k = 0; k < 2; k++) {
      const xk = xBase + k;
      const sOff = k * 8;
      out.push(
        ...lget(xk),
        ...i64c(0xffffffffn),
        OP.i64_and,
        ...lget(xk),
        ...i64c(32n),
        OP.i64_shr_u,
        OP.i64_mul,
        ...lget(6),
        ...ld64(sOff),
        OP.i64_add,
        ...lget(7),
        ...ld64(sOff),
        OP.i64_xor,
        ...lset(xk)
      );
    }
    if (doWrite) {
      if ((j & 1) === 0) {
        out.push(
          ...lget(1),
          ...lget(4),
          OP.i32_add,
          ...lget(xBase),
          ...st64(0),
          ...lget(1),
          ...lget(4),
          OP.i32_add,
          ...lget(xBase + 1),
          ...st64(8)
        );
      } else {
        out.push(
          ...lget(2),
          ...lget(4),
          OP.i32_add,
          ...lget(xBase),
          ...st64(0),
          ...lget(2),
          ...lget(4),
          OP.i32_add,
          ...lget(xBase + 1),
          ...st64(8),
          ...lget(4),
          ...i32c(16),
          OP.i32_add,
          ...lset(4)
        );
      }
    }
    return out;
  };
  f2.push(
    ...pwxStep(0, true),
    ...pwxStep(1, true),
    ...pwxStep(2, true),
    ...pwxStep(3, true),
    ...pwxStep(0, true),
    ...pwxStep(1, true),
    ...pwxStep(2, false),
    ...pwxStep(3, false),
    ...pwxStep(0, true),
    ...pwxStep(1, true),
    ...pwxStep(2, false),
    ...pwxStep(3, false)
  );
  for (let w = 0; w < 8; w++) {
    f2.push(...lget(0), ...lget(8 + w), ...st64(w * 8));
  }
  f2.push(
    ...gget(0),
    ...gget(2),
    ...gset(0),
    ...gget(1),
    ...gset(2),
    ...gset(1),
    ...lget(4),
    ...gget(5),
    OP.i32_and,
    ...gset(3),
    OP.end
  );
  const f3 = [
    ...uleb(1),
    ...uleb(5),
    I32,
    // r1 = 2 * r (since 128 * r / 64 = 2 * r)
    ...lget(1),
    ...i32c(1),
    OP.i32_shl,
    ...ltee(2),
    // curOff = bPtr + (r1 - 1) * 64
    ...i32c(1),
    OP.i32_sub,
    ...i32c(6),
    OP.i32_shl,
    ...lget(0),
    OP.i32_add,
    ...lset(4)
  ];
  for (let w = 0; w < 8; w++) {
    f3.push(...i32c(PTR_PWX), ...lget(4), ...ld64(w * 8), ...st64(w * 8));
  }
  f3.push(
    ...i32c(0),
    ...lset(3),
    OP.block,
    VOID,
    OP.loop,
    VOID,
    ...lget(3),
    ...lget(2),
    OP.i32_ge_u,
    OP.br_if,
    1,
    ...lget(0),
    ...lget(3),
    ...i32c(6),
    OP.i32_shl,
    OP.i32_add,
    ...lset(4),
    ...lget(2),
    ...i32c(1),
    OP.i32_gt_u,
    OP.if_,
    VOID,
    ...(() => {
      const xs = [];
      for (let w = 0; w < 8; w++) {
        xs.push(
          ...i32c(PTR_PWX),
          ...i32c(PTR_PWX),
          ...ld64(w * 8),
          ...lget(4),
          ...ld64(w * 8),
          OP.i64_xor,
          ...st64(w * 8)
        );
      }
      return xs;
    })(),
    OP.end,
    ...i32c(PTR_PWX),
    OP.call,
    2,
    ...(() => {
      const ws = [];
      for (let w = 0; w < 8; w++) {
        ws.push(...lget(4), ...i32c(PTR_PWX), ...ld64(w * 8), ...st64(w * 8));
      }
      return ws;
    })(),
    ...lget(3),
    ...i32c(1),
    OP.i32_add,
    ...lset(3),
    OP.br,
    0,
    OP.end,
    OP.end,
    ...lget(2),
    ...i32c(1),
    OP.i32_sub,
    ...ltee(3),
    ...i32c(6),
    OP.i32_shl,
    ...lget(0),
    OP.i32_add,
    ...i32c(2),
    OP.call,
    0,
    ...lget(2),
    ...lset(6),
    ...lget(3),
    ...i32c(1),
    OP.i32_add,
    ...lset(3),
    OP.block,
    VOID,
    OP.loop,
    VOID,
    ...lget(3),
    ...lget(6),
    OP.i32_ge_u,
    OP.br_if,
    1,
    ...lget(0),
    ...lget(3),
    ...i32c(6),
    OP.i32_shl,
    OP.i32_add,
    ...lset(4),
    ...(() => {
      const xs = [];
      for (let w = 0; w < 8; w++) {
        xs.push(
          ...lget(4),
          ...lget(4),
          ...ld64(w * 8),
          ...lget(4),
          ...i32c(64),
          OP.i32_sub,
          ...ld64(w * 8),
          OP.i64_xor,
          ...st64(w * 8)
        );
      }
      return xs;
    })(),
    ...lget(4),
    ...i32c(2),
    OP.call,
    0,
    ...lget(3),
    ...i32c(1),
    OP.i32_add,
    ...lset(3),
    OP.br,
    0,
    OP.end,
    OP.end,
    OP.end
  );
  const copyLoop = (srcLocal, dstLocal, sBytesLocal, idxLocal) => {
    const ops = [
      ...i32c(0),
      ...lset(idxLocal),
      OP.block,
      VOID,
      OP.loop,
      VOID,
      ...lget(idxLocal),
      ...lget(sBytesLocal),
      OP.i32_ge_u,
      OP.br_if,
      1
    ];
    for (let w = 0; w < 8; w++) {
      ops.push(
        ...lget(dstLocal),
        ...lget(idxLocal),
        OP.i32_add,
        ...lget(srcLocal),
        ...lget(idxLocal),
        OP.i32_add,
        ...ld64(w * 8),
        ...st64(w * 8)
      );
    }
    ops.push(
      ...lget(idxLocal),
      ...i32c(64),
      OP.i32_add,
      ...lset(idxLocal),
      OP.br,
      0,
      OP.end,
      OP.end
    );
    return ops;
  };
  const xorLoop = (dstLocal, srcLocal, sBytesLocal, idxLocal) => {
    const ops = [
      ...i32c(0),
      ...lset(idxLocal),
      OP.block,
      VOID,
      OP.loop,
      VOID,
      ...lget(idxLocal),
      ...lget(sBytesLocal),
      OP.i32_ge_u,
      OP.br_if,
      1
    ];
    for (let w = 0; w < 8; w++) {
      ops.push(
        ...lget(dstLocal),
        ...lget(idxLocal),
        OP.i32_add,
        ...lget(dstLocal),
        ...lget(idxLocal),
        OP.i32_add,
        ...ld64(w * 8),
        ...lget(srcLocal),
        ...lget(idxLocal),
        OP.i32_add,
        ...ld64(w * 8),
        OP.i64_xor,
        ...st64(w * 8)
      );
    }
    ops.push(
      ...lget(idxLocal),
      ...i32c(64),
      OP.i32_add,
      ...lset(idxLocal),
      OP.br,
      0,
      OP.end,
      OP.end
    );
    return ops;
  };
  const f4 = [
    ...uleb(1),
    ...uleb(11),
    I32,
    ...lget(0),
    ...i32c(7),
    OP.i32_shl,
    ...lset(4),
    // sBytes = 128 * r
    ...lget(0),
    ...i32c(1),
    OP.i32_shl,
    ...ltee(14),
    // r2 = 2 * r
    ...i32c(1),
    OP.i32_sub,
    ...i32c(6),
    OP.i32_shl,
    ...lset(7),
    // intByteOff = (2*r - 1) * 64
    // Permute B -> X: for k=0..2*r-1, for i=0..15: X[k*64 + i*4] = B[k*64 + ((i*5)&15)*4]
    ...i32c(0),
    ...lset(5),
    OP.block,
    VOID,
    OP.loop,
    VOID,
    ...lget(5),
    ...lget(14),
    OP.i32_ge_u,
    OP.br_if,
    1,
    ...lget(5),
    ...i32c(6),
    OP.i32_shl,
    ...lset(9),
    // srcBase = k*64
    ...lget(9),
    ...i32c(PTR_X),
    OP.i32_add,
    ...lset(8),
    ...(() => {
      const ps = [];
      for (let i = 0; i < 16; i++) {
        const bOff = (i * 5 & 15) * 4;
        ps.push(...lget(8), ...lget(9), ...ld32(bOff), ...st32(i * 4));
      }
      return ps;
    })(),
    ...lget(5),
    ...i32c(1),
    OP.i32_add,
    ...lset(5),
    OP.br,
    0,
    OP.end,
    OP.end,
    // Version 10 initial r expansion: for k=1..r-1: X[k*128 ..] = X[(k-1)*128..]; blockmixPwxform(X + k*128, 1)
    ...i32c(1),
    ...lset(5),
    OP.block,
    VOID,
    OP.loop,
    VOID,
    ...lget(5),
    ...lget(0),
    OP.i32_ge_u,
    OP.br_if,
    1,
    ...lget(5),
    ...i32c(7),
    OP.i32_shl,
    ...i32c(PTR_X),
    OP.i32_add,
    ...ltee(8),
    ...i32c(128),
    OP.i32_sub,
    ...lset(9),
    ...i32c(128),
    ...lset(10),
    // 128 bytes
    ...copyLoop(9, 8, 10, 6),
    ...lget(8),
    ...i32c(1),
    OP.call,
    3,
    ...lget(5),
    ...i32c(1),
    OP.i32_add,
    ...lset(5),
    OP.br,
    0,
    OP.end,
    OP.end,
    // Main N loop: for i = 0..N-1
    ...i32c(0),
    ...lset(6),
    OP.block,
    VOID,
    OP.loop,
    VOID,
    ...lget(6),
    ...lget(1),
    OP.i32_ge_u,
    OP.br_if,
    1,
    // V[i * sBytes] = X
    ...i32c(PTR_X),
    ...lset(9),
    ...lget(2),
    ...lget(6),
    ...lget(4),
    OP.i32_mul,
    OP.i32_add,
    ...lset(8),
    ...copyLoop(9, 8, 4, 5),
    // if (i > 1)
    ...lget(6),
    ...i32c(1),
    OP.i32_gt_u,
    OP.if_,
    VOID,
    // j = wrap(X[intByteOff], i)
    ...lget(6),
    ...lset(11),
    OP.block,
    VOID,
    OP.loop,
    VOID,
    ...lget(11),
    ...lget(11),
    ...i32c(1),
    OP.i32_sub,
    OP.i32_and,
    ...ltee(12),
    OP.i32_eqz,
    OP.br_if,
    1,
    ...lget(12),
    ...lset(11),
    OP.br,
    0,
    OP.end,
    OP.end,
    // j = (X[intByteOff] & (nTmp - 1)) + (i - nTmp)
    ...lget(7),
    ...i32c(PTR_X),
    OP.i32_add,
    ...ld32(0),
    ...lget(11),
    ...i32c(1),
    OP.i32_sub,
    OP.i32_and,
    ...lget(6),
    ...lget(11),
    OP.i32_sub,
    OP.i32_add,
    // srcPtr = vPtr + j * sBytes
    ...lget(4),
    OP.i32_mul,
    ...lget(2),
    OP.i32_add,
    ...lset(9),
    ...i32c(PTR_X),
    ...lset(8),
    ...xorLoop(8, 9, 4, 5),
    OP.end,
    // if (!isSInit) blockmixPwxform(PTR_X, r) else blockmixSalsa(PTR_X, 2)
    ...lget(3),
    OP.i32_eqz,
    OP.if_,
    VOID,
    ...i32c(PTR_X),
    ...lget(0),
    OP.call,
    3,
    OP.else_,
    ...i32c(PTR_X),
    ...i32c(2),
    OP.call,
    1,
    OP.end,
    ...lget(6),
    ...i32c(1),
    OP.i32_add,
    ...lset(6),
    OP.br,
    0,
    OP.end,
    OP.end,
    // Unpermute X -> B
    ...i32c(0),
    ...lset(5),
    OP.block,
    VOID,
    OP.loop,
    VOID,
    ...lget(5),
    ...lget(14),
    OP.i32_ge_u,
    OP.br_if,
    1,
    ...lget(5),
    ...i32c(6),
    OP.i32_shl,
    ...ltee(8),
    ...i32c(PTR_X),
    OP.i32_add,
    ...lset(9),
    ...(() => {
      const ps = [];
      for (let i = 0; i < 16; i++) {
        const bOff = (i * 5 & 15) * 4;
        ps.push(...lget(8), ...lget(9), ...ld32(i * 4), ...st32(bOff));
      }
      return ps;
    })(),
    ...lget(5),
    ...i32c(1),
    OP.i32_add,
    ...lset(5),
    OP.br,
    0,
    OP.end,
    OP.end,
    OP.end
  ];
  const f5 = [
    ...uleb(1),
    ...uleb(9),
    I32,
    ...lget(0),
    ...i32c(7),
    OP.i32_shl,
    ...lset(4),
    ...lget(0),
    ...i32c(1),
    OP.i32_shl,
    ...ltee(11),
    ...i32c(1),
    OP.i32_sub,
    ...i32c(6),
    OP.i32_shl,
    ...lset(7),
    ...lget(1),
    ...i32c(1),
    OP.i32_sub,
    ...lset(10),
    ...lget(2),
    ...i32c(2),
    OP.i32_ne,
    ...lset(12),
    // Permute B -> X
    ...i32c(0),
    ...lset(5),
    OP.block,
    VOID,
    OP.loop,
    VOID,
    ...lget(5),
    ...lget(11),
    OP.i32_ge_u,
    OP.br_if,
    1,
    ...lget(5),
    ...i32c(6),
    OP.i32_shl,
    ...lset(9),
    ...lget(9),
    ...i32c(PTR_X),
    OP.i32_add,
    ...lset(8),
    ...(() => {
      const ps = [];
      for (let i = 0; i < 16; i++) {
        const bOff = (i * 5 & 15) * 4;
        ps.push(...lget(8), ...lget(9), ...ld32(bOff), ...st32(i * 4));
      }
      return ps;
    })(),
    ...lget(5),
    ...i32c(1),
    OP.i32_add,
    ...lset(5),
    OP.br,
    0,
    OP.end,
    OP.end,
    // for i = 0..Nloop-1
    ...i32c(0),
    ...lset(6),
    OP.block,
    VOID,
    OP.loop,
    VOID,
    ...lget(6),
    ...lget(2),
    OP.i32_ge_u,
    OP.br_if,
    1,
    // j = X[intByteOff] & nMask; srcPtr = vPtr + j * sBytes
    ...lget(7),
    ...i32c(PTR_X),
    OP.i32_add,
    ...ld32(0),
    ...lget(10),
    OP.i32_and,
    ...lget(4),
    OP.i32_mul,
    ...lget(3),
    OP.i32_add,
    ...lset(9),
    ...i32c(PTR_X),
    ...lset(8),
    ...xorLoop(8, 9, 4, 5),
    ...lget(12),
    OP.if_,
    VOID,
    ...copyLoop(8, 9, 4, 5),
    OP.end,
    ...i32c(PTR_X),
    ...lget(0),
    OP.call,
    3,
    ...lget(6),
    ...i32c(1),
    OP.i32_add,
    ...lset(6),
    OP.br,
    0,
    OP.end,
    OP.end,
    // Unpermute X -> B
    ...i32c(0),
    ...lset(5),
    OP.block,
    VOID,
    OP.loop,
    VOID,
    ...lget(5),
    ...lget(11),
    OP.i32_ge_u,
    OP.br_if,
    1,
    ...lget(5),
    ...i32c(6),
    OP.i32_shl,
    ...ltee(8),
    ...i32c(PTR_X),
    OP.i32_add,
    ...lset(9),
    ...(() => {
      const ps = [];
      for (let i = 0; i < 16; i++) {
        const bOff = (i * 5 & 15) * 4;
        ps.push(...lget(8), ...lget(9), ...ld32(i * 4), ...st32(bOff));
      }
      return ps;
    })(),
    ...lget(5),
    ...i32c(1),
    OP.i32_add,
    ...lset(5),
    OP.br,
    0,
    OP.end,
    OP.end,
    OP.end
  ];
  const f6 = [
    ...uleb(0),
    // Reset pwx state globals
    ...i32c(0),
    ...gset(0),
    ...i32c(32768),
    ...gset(1),
    ...i32c(65536),
    ...gset(2),
    ...i32c(0),
    ...gset(3),
    // smix1(1, sN, PTR_S, 1)
    ...i32c(1),
    ...lget(4),
    ...i32c(PTR_S),
    ...i32c(1),
    OP.call,
    4,
    // smix1(r, N, PTR_V, 0)
    ...lget(1),
    ...lget(0),
    ...i32c(PTR_V),
    ...i32c(0),
    OP.call,
    4,
    // smix2(r, N, nLoopRw, PTR_V)
    ...lget(1),
    ...lget(0),
    ...lget(2),
    ...i32c(PTR_V),
    OP.call,
    5,
    // smix2(r, N, nLoopRo, PTR_V)
    ...lget(1),
    ...lget(0),
    ...lget(3),
    ...i32c(PTR_V),
    OP.call,
    5,
    OP.end
  ];
  const bodies = [f0, f1, f2, f3, f4, f5, f6];
  const codeBody = [...uleb(bodies.length)];
  for (const b of bodies) {
    codeBody.push(...uleb(b.length), ...b);
  }
  const codeSec = section(10, codeBody);
  return new Uint8Array([
    0,
    97,
    115,
    109,
    // \0asm
    1,
    0,
    0,
    0,
    // version 1
    ...typeSec,
    ...importSec,
    ...funcSec,
    ...globalSec,
    ...exportSec,
    ...codeSec
  ]);
}
var cachedModule = null;
function createYespowerV1Wasm(targetPages = INITIAL_PAGES) {
  try {
    if (typeof WebAssembly === "undefined") return null;
    if (!cachedModule) {
      const bytes = buildYespowerV1WasmBytes();
      cachedModule = new WebAssembly.Module(bytes);
    }
    const desired = Math.max(MIN_PAGES, Math.round(targetPages));
    const candidates = [desired, MIN_PAGES].filter(
      (p, idx, arr) => p <= desired && arr.indexOf(p) === idx
    );
    for (const pages of candidates) {
      try {
        const memory = new WebAssembly.Memory({ initial: pages });
        const instance = new WebAssembly.Instance(cachedModule, { env: { memory } });
        const smixAll = instance.exports.smixAll;
        return {
          memU8: new Uint8Array(memory.buffer),
          smixAll
        };
      } catch {
      }
    }
    return null;
  } catch {
    return null;
  }
}

// src/lib/yespowerWasmSimd.ts
var PTR_B = 0;
var PTR_X2 = 4096;
var PTR_SALSA_B2 = 8256;
var PTR_HDR = 8448;
var PTR_PERS = 8528;
var PTR_OUT = 8656;
var PTR_TARGET = 8688;
var PTR_FIRST = 8720;
var PTR_SHA_W = 8768;
var PTR_SHA_ST = 9024;
var PTR_INNER_MID = 9056;
var PTR_OUTER_MID = 9088;
var PTR_PAD = 9120;
var PTR_HDR_MID = 9248;
var PTR_SIMD_W = 9728;
var PTR_SIMD_ST = 10752;
var PTR_SHA_K = 11008;
var PTR_SHA_IV = 11264;
var PTR_SIMD_W2 = 11392;
var PTR_S2 = 16384;
var PTR_V2 = 131072;
var INITIAL_PAGES2 = 136;
var MIN_SIMD_PAGES = 132;
var SHA256_K_U32 = [
  1116352408,
  1899447441,
  3049323471,
  3921009573,
  961987163,
  1508970993,
  2453635748,
  2870763221,
  3624381080,
  310598401,
  607225278,
  1426881987,
  1925078388,
  2162078206,
  2614888103,
  3248222580,
  3835390401,
  4022224774,
  264347078,
  604807628,
  770255983,
  1249150122,
  1555081692,
  1996064986,
  2554220882,
  2821834349,
  2952996808,
  3210313671,
  3336571891,
  3584528711,
  113926993,
  338241895,
  666307205,
  773529912,
  1294757372,
  1396182291,
  1695183700,
  1986661051,
  2177026350,
  2456956037,
  2730485921,
  2820302411,
  3259730800,
  3345764771,
  3516065817,
  3600352804,
  4094571909,
  275423344,
  430227734,
  506948616,
  659060556,
  883997877,
  958139571,
  1322822218,
  1537002063,
  1747873779,
  1955562222,
  2024104815,
  2227730452,
  2361852424,
  2428436474,
  2756734187,
  3204031479,
  3329325298
];
var SHA256_IV_U32 = [
  1779033703,
  3144134277,
  1013904242,
  2773480762,
  1359893119,
  2600822924,
  528734635,
  1541459225
];
function uleb2(n) {
  const out = [];
  let v = n >>> 0;
  do {
    let b = v & 127;
    v >>>= 7;
    if (v !== 0) b |= 128;
    out.push(b);
  } while (v !== 0);
  return out;
}
function sleb2(n) {
  const out = [];
  let v = n | 0;
  let more = true;
  while (more) {
    let b = v & 127;
    v >>= 7;
    if (v === 0 && (b & 64) === 0 || v === -1 && (b & 64) !== 0) {
      more = false;
    } else {
      b |= 128;
    }
    out.push(b);
  }
  return out;
}
function section2(id, body) {
  return [id, ...uleb2(body.length), ...body];
}
function strBytes2(s) {
  const bytes = Array.from(new TextEncoder().encode(s));
  return [...uleb2(bytes.length), ...bytes];
}
function u32leBytes(words) {
  const out = [];
  for (const w of words) {
    out.push(w & 255, w >>> 8 & 255, w >>> 16 & 255, w >>> 24 & 255);
  }
  return out;
}
var I322 = 127;
var V128 = 123;
var VOID2 = 64;
var OP2 = {
  block: 2,
  loop: 3,
  if_: 4,
  else_: 5,
  end: 11,
  br: 12,
  br_if: 13,
  return_: 15,
  call: 16,
  local_get: 32,
  local_set: 33,
  local_tee: 34,
  global_get: 35,
  global_set: 36,
  i32_load: 40,
  i32_load8_u: 45,
  i32_store: 54,
  i32_store8: 58,
  i32_const: 65,
  i32_eqz: 69,
  i32_eq: 70,
  i32_ne: 71,
  i32_lt_u: 73,
  i32_gt_u: 75,
  i32_ge_u: 79,
  i32_clz: 103,
  i32_add: 106,
  i32_sub: 107,
  i32_mul: 108,
  i32_and: 113,
  i32_or: 114,
  i32_xor: 115,
  i32_shl: 116,
  i32_shr_u: 118,
  i32_rotr: 120
};
var SIMD = {
  prefix: 253,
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
  i64x2_extmul_low_i32x4_u: 222
};
var lget2 = (i) => [OP2.local_get, ...uleb2(i)];
var lset2 = (i) => [OP2.local_set, ...uleb2(i)];
var ltee2 = (i) => [OP2.local_tee, ...uleb2(i)];
var gget2 = (i) => [OP2.global_get, ...uleb2(i)];
var gset2 = (i) => [OP2.global_set, ...uleb2(i)];
var i32c2 = (v) => [OP2.i32_const, ...sleb2(v)];
var ld322 = (off = 0) => [OP2.i32_load, 2, ...uleb2(off)];
var ld8u = (off = 0) => [OP2.i32_load8_u, 0, ...uleb2(off)];
var st322 = (off = 0) => [OP2.i32_store, 2, ...uleb2(off)];
var st8 = (off = 0) => [OP2.i32_store8, 0, ...uleb2(off)];
var ld128 = (off = 0) => [SIMD.prefix, ...uleb2(SIMD.v128_load), 4, ...uleb2(off)];
var ld32Splat = (off = 0) => [SIMD.prefix, ...uleb2(SIMD.v128_load32_splat), 2, ...uleb2(off)];
var st128 = (off = 0) => [SIMD.prefix, ...uleb2(SIMD.v128_store), 4, ...uleb2(off)];
var vconst = (bytes16) => [SIMD.prefix, ...uleb2(SIMD.v128_const), ...bytes16];
var i32x4Splat = () => [SIMD.prefix, ...uleb2(SIMD.i32x4_splat)];
var vxor = () => [SIMD.prefix, ...uleb2(SIMD.v128_xor)];
var vor = () => [SIMD.prefix, ...uleb2(SIMD.v128_or)];
var vbitselect = () => [SIMD.prefix, ...uleb2(SIMD.v128_bitselect)];
var i32x4Add = () => [SIMD.prefix, ...uleb2(SIMD.i32x4_add)];
var i32x4Shl = () => [SIMD.prefix, ...uleb2(SIMD.i32x4_shl)];
var i32x4ShrU = () => [SIMD.prefix, ...uleb2(SIMD.i32x4_shr_u)];
var i64x2Add = () => [SIMD.prefix, ...uleb2(SIMD.i64x2_add)];
var i64x2ExtmulLoU = () => [SIMD.prefix, ...uleb2(SIMD.i64x2_extmul_low_i32x4_u)];
var lane32 = (idx) => [SIMD.prefix, ...uleb2(SIMD.i32x4_extract_lane), idx];
var shuffleBytes = (lanes) => [SIMD.prefix, ...uleb2(SIMD.i8x16_shuffle), ...lanes];
var SHUFFLE_ROT1 = [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3];
var SHUFFLE_ROT2 = [8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7];
var SHUFFLE_ROT3 = [12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
var SHUFFLE_LO32 = [0, 1, 2, 3, 8, 9, 10, 11, 0, 1, 2, 3, 8, 9, 10, 11];
var SHUFFLE_HI32 = [4, 5, 6, 7, 12, 13, 14, 15, 4, 5, 6, 7, 12, 13, 14, 15];
var SHUFFLE_BSWAP32 = [3, 2, 1, 0, 7, 6, 5, 4, 11, 10, 9, 8, 15, 14, 13, 12];
function rotl32x4(vLocal, k) {
  return [
    ...lget2(vLocal),
    ...i32c2(k),
    ...i32x4Shl(),
    ...lget2(vLocal),
    ...i32c2(32 - k),
    ...i32x4ShrU(),
    ...vor()
  ];
}
function rotr32x4(vLocal, k) {
  return [
    ...lget2(vLocal),
    ...i32c2(k),
    ...i32x4ShrU(),
    ...lget2(vLocal),
    ...i32c2(32 - k),
    ...i32x4Shl(),
    ...vor()
  ];
}
function bswap32Expr(valOps, tmpLocal) {
  return [
    ...valOps,
    ...ltee2(tmpLocal),
    ...i32c2(24),
    OP2.i32_shl,
    ...lget2(tmpLocal),
    ...i32c2(65280),
    OP2.i32_and,
    ...i32c2(8),
    OP2.i32_shl,
    OP2.i32_or,
    ...lget2(tmpLocal),
    ...i32c2(8),
    OP2.i32_shr_u,
    ...i32c2(65280),
    OP2.i32_and,
    OP2.i32_or,
    ...lget2(tmpLocal),
    ...i32c2(24),
    OP2.i32_shr_u,
    OP2.i32_or
  ];
}
function salsaRoundSimd(a, b, c, d, sumLocal) {
  return [
    ...lget2(a),
    ...lget2(d),
    ...i32x4Add(),
    ...lset2(sumLocal),
    ...rotl32x4(sumLocal, 7),
    ...lget2(b),
    ...vxor(),
    ...lset2(b),
    ...lget2(b),
    ...lget2(a),
    ...i32x4Add(),
    ...lset2(sumLocal),
    ...rotl32x4(sumLocal, 9),
    ...lget2(c),
    ...vxor(),
    ...lset2(c),
    ...lget2(c),
    ...lget2(b),
    ...i32x4Add(),
    ...lset2(sumLocal),
    ...rotl32x4(sumLocal, 13),
    ...lget2(d),
    ...vxor(),
    ...lset2(d),
    ...lget2(d),
    ...lget2(c),
    ...i32x4Add(),
    ...lset2(sumLocal),
    ...rotl32x4(sumLocal, 18),
    ...lget2(a),
    ...vxor(),
    ...lset2(a)
  ];
}
function buildYespowerV1WasmSimdBytes() {
  const typeSec = section2(1, [
    ...uleb2(6),
    96,
    2,
    I322,
    I322,
    0,
    96,
    4,
    I322,
    I322,
    I322,
    I322,
    0,
    96,
    5,
    I322,
    I322,
    I322,
    I322,
    I322,
    0,
    96,
    0,
    0,
    96,
    6,
    I322,
    I322,
    I322,
    I322,
    I322,
    I322,
    1,
    I322,
    96,
    11,
    I322,
    I322,
    I322,
    I322,
    I322,
    I322,
    I322,
    I322,
    I322,
    I322,
    I322,
    1,
    I322
  ]);
  const importSec = section2(2, [
    ...uleb2(1),
    ...strBytes2("env"),
    ...strBytes2("memory"),
    2,
    0,
    ...uleb2(MIN_SIMD_PAGES)
  ]);
  const funcSec = section2(3, [...uleb2(12), 0, 0, 0, 1, 2, 2, 0, 0, 0, 3, 4, 5]);
  const globalSec = section2(6, [
    ...uleb2(4),
    I322,
    1,
    ...i32c2(PTR_S2),
    OP2.end,
    // 0: s0PtrBase
    I322,
    1,
    ...i32c2(PTR_S2 + 32768),
    OP2.end,
    // 1: s1PtrBase
    I322,
    1,
    ...i32c2(PTR_S2 + 65536),
    OP2.end,
    // 2: s2PtrBase
    I322,
    1,
    ...i32c2(0),
    OP2.end
    // 3: pwxW
  ]);
  const exportSec = section2(7, [
    ...uleb2(4),
    ...strBytes2("smixAll"),
    0,
    ...uleb2(5),
    ...strBytes2("computeHeaderMidstate"),
    0,
    ...uleb2(9),
    ...strBytes2("yespowerHashPrepared"),
    0,
    ...uleb2(10),
    ...strBytes2("mineYespowerBatch"),
    0,
    ...uleb2(11)
  ]);
  const f0 = [
    ...uleb2(2),
    ...uleb2(1),
    I322,
    ...uleb2(5),
    V128,
    ...lget2(0),
    ...ld128(0),
    ...lset2(3),
    ...lget2(0),
    ...ld128(16),
    ...lset2(4),
    ...lget2(0),
    ...ld128(32),
    ...lset2(5),
    ...lget2(0),
    ...ld128(48),
    ...lset2(6),
    ...i32c2(0),
    ...lset2(2),
    OP2.block,
    VOID2,
    OP2.loop,
    VOID2,
    ...lget2(2),
    ...lget2(1),
    OP2.i32_ge_u,
    OP2.br_if,
    1,
    ...salsaRoundSimd(3, 4, 5, 6, 7),
    ...lget2(6),
    ...lget2(6),
    ...shuffleBytes(SHUFFLE_ROT1),
    ...lset2(6),
    ...lget2(5),
    ...lget2(5),
    ...shuffleBytes(SHUFFLE_ROT2),
    ...lset2(5),
    ...lget2(4),
    ...lget2(4),
    ...shuffleBytes(SHUFFLE_ROT3),
    ...lset2(4),
    ...salsaRoundSimd(3, 6, 5, 4, 7),
    ...lget2(6),
    ...lget2(6),
    ...shuffleBytes(SHUFFLE_ROT3),
    ...lset2(6),
    ...lget2(5),
    ...lget2(5),
    ...shuffleBytes(SHUFFLE_ROT2),
    ...lset2(5),
    ...lget2(4),
    ...lget2(4),
    ...shuffleBytes(SHUFFLE_ROT1),
    ...lset2(4),
    ...lget2(2),
    ...i32c2(2),
    OP2.i32_add,
    ...lset2(2),
    OP2.br,
    0,
    OP2.end,
    OP2.end,
    ...lget2(0),
    ...lget2(0),
    ...ld128(0),
    ...lget2(3),
    ...i32x4Add(),
    ...st128(0),
    ...lget2(0),
    ...lget2(0),
    ...ld128(16),
    ...lget2(4),
    ...i32x4Add(),
    ...st128(16),
    ...lget2(0),
    ...lget2(0),
    ...ld128(32),
    ...lget2(5),
    ...i32x4Add(),
    ...st128(32),
    ...lget2(0),
    ...lget2(0),
    ...ld128(48),
    ...lget2(6),
    ...i32x4Add(),
    ...st128(48),
    OP2.end
  ];
  const f1 = [...uleb2(0)];
  for (let v = 0; v < 4; v++) {
    f1.push(...i32c2(PTR_SALSA_B2), ...lget2(0), ...ld128(64 + v * 16), ...st128(v * 16));
  }
  for (let i = 0; i < 2; i++) {
    const off = i * 64;
    for (let v = 0; v < 4; v++) {
      f1.push(
        ...i32c2(PTR_SALSA_B2),
        ...i32c2(PTR_SALSA_B2),
        ...ld128(v * 16),
        ...lget2(0),
        ...ld128(off + v * 16),
        ...vxor(),
        ...st128(v * 16)
      );
    }
    f1.push(...i32c2(PTR_SALSA_B2), ...lget2(1), OP2.call, 0);
    for (let v = 0; v < 4; v++) {
      f1.push(...lget2(0), ...i32c2(PTR_SALSA_B2), ...ld128(v * 16), ...st128(off + v * 16));
    }
  }
  f1.push(OP2.end);
  const pwxSimdStep = (j, writePtrLocal, writeOff) => {
    const xReg = 14 + j;
    const ops = [
      ...lget2(xReg),
      ...lane32(0),
      ...i32c2(32752),
      OP2.i32_and,
      ...lget2(5),
      OP2.i32_add,
      ...lset2(9),
      ...lget2(xReg),
      ...lane32(1),
      ...i32c2(32752),
      OP2.i32_and,
      ...lget2(6),
      OP2.i32_add,
      ...lset2(10),
      ...lget2(xReg),
      ...lget2(xReg),
      ...shuffleBytes(SHUFFLE_LO32),
      ...lset2(18),
      ...lget2(xReg),
      ...lget2(xReg),
      ...shuffleBytes(SHUFFLE_HI32),
      ...lset2(19),
      ...lget2(18),
      ...lget2(19),
      ...i64x2ExtmulLoU(),
      ...lget2(9),
      ...ld128(0),
      ...i64x2Add(),
      ...lget2(10),
      ...ld128(0),
      ...vxor(),
      ...lset2(xReg)
    ];
    if (writePtrLocal >= 0) {
      ops.push(...lget2(writePtrLocal), ...lget2(xReg), ...st128(writeOff));
    }
    return ops;
  };
  const f2 = [
    ...uleb2(2),
    ...uleb2(12),
    I322,
    ...uleb2(6),
    V128,
    ...lget2(1),
    ...i32c2(1),
    OP2.i32_shl,
    ...ltee2(2),
    ...i32c2(1),
    OP2.i32_sub,
    ...i32c2(6),
    OP2.i32_shl,
    ...lget2(0),
    OP2.i32_add,
    ...lset2(4),
    ...lget2(4),
    ...ld128(0),
    ...lset2(14),
    ...lget2(4),
    ...ld128(16),
    ...lset2(15),
    ...lget2(4),
    ...ld128(32),
    ...lset2(16),
    ...lget2(4),
    ...ld128(48),
    ...lset2(17),
    ...gget2(0),
    ...lset2(5),
    ...gget2(1),
    ...lset2(6),
    ...gget2(2),
    ...lset2(7),
    ...gget2(3),
    ...lset2(8),
    ...i32c2(0),
    ...lset2(3),
    OP2.block,
    VOID2,
    OP2.loop,
    VOID2,
    ...lget2(3),
    ...lget2(2),
    OP2.i32_ge_u,
    OP2.br_if,
    1,
    ...lget2(0),
    ...lget2(3),
    ...i32c2(6),
    OP2.i32_shl,
    OP2.i32_add,
    ...lset2(4),
    ...lget2(14),
    ...lget2(4),
    ...ld128(0),
    ...vxor(),
    ...lset2(14),
    ...lget2(15),
    ...lget2(4),
    ...ld128(16),
    ...vxor(),
    ...lset2(15),
    ...lget2(16),
    ...lget2(4),
    ...ld128(32),
    ...vxor(),
    ...lset2(16),
    ...lget2(17),
    ...lget2(4),
    ...ld128(48),
    ...vxor(),
    ...lset2(17),
    ...lget2(5),
    ...lget2(8),
    OP2.i32_add,
    ...lset2(12),
    ...lget2(6),
    ...lget2(8),
    OP2.i32_add,
    ...lset2(13),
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
    ...lget2(5),
    ...lset2(11),
    ...lget2(7),
    ...lset2(5),
    ...lget2(6),
    ...lset2(7),
    ...lget2(11),
    ...lset2(6),
    ...lget2(8),
    ...i32c2(64),
    OP2.i32_add,
    ...i32c2(32760),
    OP2.i32_and,
    ...lset2(8),
    ...lget2(4),
    ...lget2(14),
    ...st128(0),
    ...lget2(4),
    ...lget2(15),
    ...st128(16),
    ...lget2(4),
    ...lget2(16),
    ...st128(32),
    ...lget2(4),
    ...lget2(17),
    ...st128(48),
    ...lget2(3),
    ...i32c2(1),
    OP2.i32_add,
    ...lset2(3),
    OP2.br,
    0,
    OP2.end,
    OP2.end,
    ...lget2(5),
    ...gset2(0),
    ...lget2(6),
    ...gset2(1),
    ...lget2(7),
    ...gset2(2),
    ...lget2(8),
    ...gset2(3),
    ...lget2(4),
    ...i32c2(2),
    OP2.call,
    0,
    OP2.end
  ];
  const copyLoopSimd = (srcLocal, dstLocal, sBytesLocal, pSrcLocal, pDstLocal, pEndLocal) => {
    const ops = [
      ...lget2(srcLocal),
      ...ltee2(pSrcLocal),
      ...lget2(sBytesLocal),
      OP2.i32_add,
      ...lset2(pEndLocal),
      ...lget2(dstLocal),
      ...lset2(pDstLocal),
      OP2.block,
      VOID2,
      OP2.loop,
      VOID2,
      ...lget2(pSrcLocal),
      ...lget2(pEndLocal),
      OP2.i32_ge_u,
      OP2.br_if,
      1
    ];
    for (let v = 0; v < 8; v++) {
      ops.push(...lget2(pDstLocal), ...lget2(pSrcLocal), ...ld128(v * 16), ...st128(v * 16));
    }
    ops.push(
      ...lget2(pSrcLocal),
      ...i32c2(128),
      OP2.i32_add,
      ...lset2(pSrcLocal),
      ...lget2(pDstLocal),
      ...i32c2(128),
      OP2.i32_add,
      ...lset2(pDstLocal),
      OP2.br,
      0,
      OP2.end,
      OP2.end
    );
    return ops;
  };
  const xorLoopSimd = (xLocal, vLocal, sBytesLocal, pXLocal, pVLocal, pEndLocal) => {
    const ops = [
      ...lget2(xLocal),
      ...ltee2(pXLocal),
      ...lget2(sBytesLocal),
      OP2.i32_add,
      ...lset2(pEndLocal),
      ...lget2(vLocal),
      ...lset2(pVLocal),
      OP2.block,
      VOID2,
      OP2.loop,
      VOID2,
      ...lget2(pXLocal),
      ...lget2(pEndLocal),
      OP2.i32_ge_u,
      OP2.br_if,
      1
    ];
    for (let v = 0; v < 8; v++) {
      ops.push(
        ...lget2(pXLocal),
        ...lget2(pXLocal),
        ...ld128(v * 16),
        ...lget2(pVLocal),
        ...ld128(v * 16),
        ...vxor(),
        ...st128(v * 16)
      );
    }
    ops.push(
      ...lget2(pXLocal),
      ...i32c2(128),
      OP2.i32_add,
      ...lset2(pXLocal),
      ...lget2(pVLocal),
      ...i32c2(128),
      OP2.i32_add,
      ...lset2(pVLocal),
      OP2.br,
      0,
      OP2.end,
      OP2.end
    );
    return ops;
  };
  const xorAndCopyLoopSimd = (xLocal, vLocal, sBytesLocal, pXLocal, pVLocal, pEndLocal, tmpVecLocal) => {
    const ops = [
      ...lget2(xLocal),
      ...ltee2(pXLocal),
      ...lget2(sBytesLocal),
      OP2.i32_add,
      ...lset2(pEndLocal),
      ...lget2(vLocal),
      ...lset2(pVLocal),
      OP2.block,
      VOID2,
      OP2.loop,
      VOID2,
      ...lget2(pXLocal),
      ...lget2(pEndLocal),
      OP2.i32_ge_u,
      OP2.br_if,
      1
    ];
    for (let v = 0; v < 8; v++) {
      ops.push(
        ...lget2(pXLocal),
        ...ld128(v * 16),
        ...lget2(pVLocal),
        ...ld128(v * 16),
        ...vxor(),
        ...lset2(tmpVecLocal),
        ...lget2(pXLocal),
        ...lget2(tmpVecLocal),
        ...st128(v * 16),
        ...lget2(pVLocal),
        ...lget2(tmpVecLocal),
        ...st128(v * 16)
      );
    }
    ops.push(
      ...lget2(pXLocal),
      ...i32c2(128),
      OP2.i32_add,
      ...lset2(pXLocal),
      ...lget2(pVLocal),
      ...i32c2(128),
      OP2.i32_add,
      ...lset2(pVLocal),
      OP2.br,
      0,
      OP2.end,
      OP2.end
    );
    return ops;
  };
  const f3 = [
    ...uleb2(1),
    ...uleb2(13),
    I322,
    ...lget2(0),
    ...i32c2(7),
    OP2.i32_shl,
    ...lset2(4),
    ...lget2(0),
    ...i32c2(1),
    OP2.i32_shl,
    ...ltee2(14),
    ...i32c2(1),
    OP2.i32_sub,
    ...i32c2(6),
    OP2.i32_shl,
    ...lset2(7),
    ...i32c2(0),
    ...lset2(5),
    OP2.block,
    VOID2,
    OP2.loop,
    VOID2,
    ...lget2(5),
    ...lget2(14),
    OP2.i32_ge_u,
    OP2.br_if,
    1,
    ...lget2(5),
    ...i32c2(6),
    OP2.i32_shl,
    ...lset2(9),
    ...lget2(9),
    ...i32c2(PTR_X2),
    OP2.i32_add,
    ...lset2(8),
    ...(() => {
      const ps = [];
      for (let i = 0; i < 16; i++) {
        const bOff = (i * 5 & 15) * 4;
        ps.push(...lget2(8), ...lget2(9), ...ld322(bOff), ...st322(i * 4));
      }
      return ps;
    })(),
    ...lget2(5),
    ...i32c2(1),
    OP2.i32_add,
    ...lset2(5),
    OP2.br,
    0,
    OP2.end,
    OP2.end,
    ...i32c2(1),
    ...lset2(5),
    OP2.block,
    VOID2,
    OP2.loop,
    VOID2,
    ...lget2(5),
    ...lget2(0),
    OP2.i32_ge_u,
    OP2.br_if,
    1,
    ...lget2(5),
    ...i32c2(7),
    OP2.i32_shl,
    ...i32c2(PTR_X2),
    OP2.i32_add,
    ...ltee2(8),
    ...i32c2(128),
    OP2.i32_sub,
    ...lset2(9),
    ...i32c2(128),
    ...lset2(10),
    ...copyLoopSimd(9, 8, 10, 13, 15, 16),
    ...lget2(8),
    ...i32c2(1),
    OP2.call,
    2,
    ...lget2(5),
    ...i32c2(1),
    OP2.i32_add,
    ...lset2(5),
    OP2.br,
    0,
    OP2.end,
    OP2.end,
    ...i32c2(0),
    ...lset2(6),
    OP2.block,
    VOID2,
    OP2.loop,
    VOID2,
    ...lget2(6),
    ...lget2(1),
    OP2.i32_ge_u,
    OP2.br_if,
    1,
    ...i32c2(PTR_X2),
    ...lset2(9),
    ...lget2(2),
    ...lget2(6),
    ...lget2(4),
    OP2.i32_mul,
    OP2.i32_add,
    ...lset2(8),
    ...copyLoopSimd(9, 8, 4, 13, 15, 16),
    ...lget2(6),
    ...i32c2(1),
    OP2.i32_gt_u,
    OP2.if_,
    VOID2,
    ...i32c2(1),
    ...i32c2(31),
    ...lget2(6),
    OP2.i32_clz,
    OP2.i32_sub,
    OP2.i32_shl,
    ...lset2(11),
    ...lget2(7),
    ...i32c2(PTR_X2),
    OP2.i32_add,
    ...ld322(0),
    ...lget2(11),
    ...i32c2(1),
    OP2.i32_sub,
    OP2.i32_and,
    ...lget2(6),
    ...lget2(11),
    OP2.i32_sub,
    OP2.i32_add,
    ...lget2(4),
    OP2.i32_mul,
    ...lget2(2),
    OP2.i32_add,
    ...lset2(9),
    ...i32c2(PTR_X2),
    ...lset2(8),
    ...xorLoopSimd(8, 9, 4, 13, 15, 16),
    OP2.end,
    ...lget2(3),
    OP2.i32_eqz,
    OP2.if_,
    VOID2,
    ...i32c2(PTR_X2),
    ...lget2(0),
    OP2.call,
    2,
    OP2.else_,
    ...i32c2(PTR_X2),
    ...i32c2(2),
    OP2.call,
    1,
    OP2.end,
    ...lget2(6),
    ...i32c2(1),
    OP2.i32_add,
    ...lset2(6),
    OP2.br,
    0,
    OP2.end,
    OP2.end,
    ...lget2(3),
    OP2.if_,
    VOID2,
    ...i32c2(0),
    ...lset2(5),
    OP2.block,
    VOID2,
    OP2.loop,
    VOID2,
    ...lget2(5),
    ...lget2(14),
    OP2.i32_ge_u,
    OP2.br_if,
    1,
    ...lget2(5),
    ...i32c2(6),
    OP2.i32_shl,
    ...ltee2(8),
    ...i32c2(PTR_X2),
    OP2.i32_add,
    ...lset2(9),
    ...(() => {
      const ps = [];
      for (let i = 0; i < 16; i++) {
        const bOff = (i * 5 & 15) * 4;
        ps.push(...lget2(8), ...lget2(9), ...ld322(i * 4), ...st322(bOff));
      }
      return ps;
    })(),
    ...lget2(5),
    ...i32c2(1),
    OP2.i32_add,
    ...lset2(5),
    OP2.br,
    0,
    OP2.end,
    OP2.end,
    OP2.end,
    OP2.end
  ];
  const f4 = [
    ...uleb2(2),
    ...uleb2(12),
    I322,
    ...uleb2(1),
    V128,
    ...lget2(0),
    ...i32c2(7),
    OP2.i32_shl,
    ...lset2(5),
    ...lget2(0),
    ...i32c2(1),
    OP2.i32_shl,
    ...ltee2(12),
    ...i32c2(1),
    OP2.i32_sub,
    ...i32c2(6),
    OP2.i32_shl,
    ...lset2(8),
    ...lget2(1),
    ...i32c2(1),
    OP2.i32_sub,
    ...lset2(11),
    ...lget2(2),
    ...i32c2(2),
    OP2.i32_ne,
    ...lset2(13),
    ...i32c2(0),
    ...lset2(7),
    OP2.block,
    VOID2,
    OP2.loop,
    VOID2,
    ...lget2(7),
    ...lget2(2),
    OP2.i32_ge_u,
    OP2.br_if,
    1,
    ...lget2(8),
    ...i32c2(PTR_X2),
    OP2.i32_add,
    ...ld322(0),
    ...lget2(11),
    OP2.i32_and,
    ...lget2(5),
    OP2.i32_mul,
    ...lget2(3),
    OP2.i32_add,
    ...lset2(10),
    ...i32c2(PTR_X2),
    ...lset2(9),
    ...lget2(13),
    OP2.if_,
    VOID2,
    ...xorAndCopyLoopSimd(9, 10, 5, 14, 15, 16, 17),
    OP2.else_,
    ...xorLoopSimd(9, 10, 5, 14, 15, 16),
    OP2.end,
    ...i32c2(PTR_X2),
    ...lget2(0),
    OP2.call,
    2,
    ...lget2(7),
    ...i32c2(1),
    OP2.i32_add,
    ...lset2(7),
    OP2.br,
    0,
    OP2.end,
    OP2.end,
    ...lget2(4),
    OP2.if_,
    VOID2,
    ...i32c2(0),
    ...lset2(6),
    OP2.block,
    VOID2,
    OP2.loop,
    VOID2,
    ...lget2(6),
    ...lget2(12),
    OP2.i32_ge_u,
    OP2.br_if,
    1,
    ...lget2(6),
    ...i32c2(6),
    OP2.i32_shl,
    ...ltee2(9),
    ...i32c2(PTR_X2),
    OP2.i32_add,
    ...lset2(10),
    ...(() => {
      const ps = [];
      for (let i = 0; i < 16; i++) {
        const bOff = (i * 5 & 15) * 4;
        ps.push(...lget2(9), ...lget2(10), ...ld322(i * 4), ...st322(bOff));
      }
      return ps;
    })(),
    ...lget2(6),
    ...i32c2(1),
    OP2.i32_add,
    ...lset2(6),
    OP2.br,
    0,
    OP2.end,
    OP2.end,
    OP2.end,
    OP2.end
  ];
  const f5 = [
    ...uleb2(0),
    ...i32c2(PTR_S2),
    ...gset2(0),
    ...i32c2(PTR_S2 + 32768),
    ...gset2(1),
    ...i32c2(PTR_S2 + 65536),
    ...gset2(2),
    ...i32c2(0),
    ...gset2(3),
    ...i32c2(1),
    ...lget2(4),
    ...i32c2(PTR_S2),
    ...i32c2(1),
    OP2.call,
    3,
    ...lget2(1),
    ...lget2(0),
    ...i32c2(PTR_V2),
    ...i32c2(0),
    OP2.call,
    3,
    ...lget2(3),
    OP2.i32_eqz,
    OP2.if_,
    VOID2,
    ...lget2(1),
    ...lget2(0),
    ...lget2(2),
    ...i32c2(PTR_V2),
    ...i32c2(1),
    OP2.call,
    4,
    OP2.else_,
    ...lget2(1),
    ...lget2(0),
    ...lget2(2),
    ...i32c2(PTR_V2),
    ...i32c2(0),
    OP2.call,
    4,
    ...lget2(1),
    ...lget2(0),
    ...lget2(3),
    ...i32c2(PTR_V2),
    ...i32c2(1),
    OP2.call,
    4,
    OP2.end,
    OP2.end
  ];
  const f6 = [
    ...uleb2(1),
    ...uleb2(15),
    I322,
    // Expand W[16..63] via p = wPtr .. wPtr + 192
    ...lget2(1),
    ...ltee2(2),
    ...i32c2(192),
    OP2.i32_add,
    ...lset2(3),
    OP2.block,
    VOID2,
    OP2.loop,
    VOID2,
    ...lget2(2),
    ...lget2(3),
    OP2.i32_ge_u,
    OP2.br_if,
    1,
    // s0 = rotr(w15,7) ^ rotr(w15,18) ^ (w15>>>3)
    ...lget2(2),
    ...ld322(4),
    ...ltee2(12),
    ...i32c2(7),
    OP2.i32_rotr,
    ...lget2(12),
    ...i32c2(18),
    OP2.i32_rotr,
    OP2.i32_xor,
    ...lget2(12),
    ...i32c2(3),
    OP2.i32_shr_u,
    OP2.i32_xor,
    ...lset2(14),
    // s1 = rotr(w2,17) ^ rotr(w2,19) ^ (w2>>>10)
    ...lget2(2),
    ...ld322(56),
    ...ltee2(12),
    ...i32c2(17),
    OP2.i32_rotr,
    ...lget2(12),
    ...i32c2(19),
    OP2.i32_rotr,
    OP2.i32_xor,
    ...lget2(12),
    ...i32c2(10),
    OP2.i32_shr_u,
    OP2.i32_xor,
    ...lset2(15),
    // w[i] = w[i-16] + s0 + w[i-7] + s1
    ...lget2(2),
    ...lget2(2),
    ...ld322(0),
    ...lget2(14),
    OP2.i32_add,
    ...lget2(2),
    ...ld322(36),
    OP2.i32_add,
    ...lget2(15),
    OP2.i32_add,
    ...st322(64),
    ...lget2(2),
    ...i32c2(4),
    OP2.i32_add,
    ...lset2(2),
    OP2.br,
    0,
    OP2.end,
    OP2.end,
    // Load state a..h (locals 4..11)
    ...lget2(0),
    ...ld322(0),
    ...lset2(4),
    ...lget2(0),
    ...ld322(4),
    ...lset2(5),
    ...lget2(0),
    ...ld322(8),
    ...lset2(6),
    ...lget2(0),
    ...ld322(12),
    ...lset2(7),
    ...lget2(0),
    ...ld322(16),
    ...lset2(8),
    ...lget2(0),
    ...ld322(20),
    ...lset2(9),
    ...lget2(0),
    ...ld322(24),
    ...lset2(10),
    ...lget2(0),
    ...ld322(28),
    ...lset2(11),
    // 64 rounds: p = wPtr .. wPtr + 256, kPtr = PTR_SHA_K
    ...lget2(1),
    ...ltee2(2),
    ...i32c2(256),
    OP2.i32_add,
    ...lset2(3),
    ...i32c2(PTR_SHA_K),
    ...lset2(16),
    OP2.block,
    VOID2,
    OP2.loop,
    VOID2,
    ...lget2(2),
    ...lget2(3),
    OP2.i32_ge_u,
    OP2.br_if,
    1,
    // S1 = rotr(e,6) ^ rotr(e,11) ^ rotr(e,25)
    ...lget2(8),
    ...i32c2(6),
    OP2.i32_rotr,
    ...lget2(8),
    ...i32c2(11),
    OP2.i32_rotr,
    OP2.i32_xor,
    ...lget2(8),
    ...i32c2(25),
    OP2.i32_rotr,
    OP2.i32_xor,
    // ch = g ^ (e & (f ^ g))
    ...lget2(10),
    ...lget2(8),
    ...lget2(9),
    ...lget2(10),
    OP2.i32_xor,
    OP2.i32_and,
    OP2.i32_xor,
    OP2.i32_add,
    ...lget2(11),
    OP2.i32_add,
    ...lget2(16),
    ...ld322(0),
    OP2.i32_add,
    ...lget2(2),
    ...ld322(0),
    OP2.i32_add,
    ...lset2(12),
    // S0 = rotr(a,2) ^ rotr(a,13) ^ rotr(a,22)
    ...lget2(4),
    ...i32c2(2),
    OP2.i32_rotr,
    ...lget2(4),
    ...i32c2(13),
    OP2.i32_rotr,
    OP2.i32_xor,
    ...lget2(4),
    ...i32c2(22),
    OP2.i32_rotr,
    OP2.i32_xor,
    // maj = (a & b) ^ (c & (a ^ b))
    ...lget2(4),
    ...lget2(5),
    OP2.i32_and,
    ...lget2(6),
    ...lget2(4),
    ...lget2(5),
    OP2.i32_xor,
    OP2.i32_and,
    OP2.i32_xor,
    OP2.i32_add,
    ...lset2(13),
    ...lget2(10),
    ...lset2(11),
    ...lget2(9),
    ...lset2(10),
    ...lget2(8),
    ...lset2(9),
    ...lget2(7),
    ...lget2(12),
    OP2.i32_add,
    ...lset2(8),
    ...lget2(6),
    ...lset2(7),
    ...lget2(5),
    ...lset2(6),
    ...lget2(4),
    ...lset2(5),
    ...lget2(12),
    ...lget2(13),
    OP2.i32_add,
    ...lset2(4),
    ...lget2(2),
    ...i32c2(4),
    OP2.i32_add,
    ...lset2(2),
    ...lget2(16),
    ...i32c2(4),
    OP2.i32_add,
    ...lset2(16),
    OP2.br,
    0,
    OP2.end,
    OP2.end,
    // stPtr[0..7] += a..h
    ...lget2(0),
    ...lget2(0),
    ...ld322(0),
    ...lget2(4),
    OP2.i32_add,
    ...st322(0),
    ...lget2(0),
    ...lget2(0),
    ...ld322(4),
    ...lget2(5),
    OP2.i32_add,
    ...st322(4),
    ...lget2(0),
    ...lget2(0),
    ...ld322(8),
    ...lget2(6),
    OP2.i32_add,
    ...st322(8),
    ...lget2(0),
    ...lget2(0),
    ...ld322(12),
    ...lget2(7),
    OP2.i32_add,
    ...st322(12),
    ...lget2(0),
    ...lget2(0),
    ...ld322(16),
    ...lget2(8),
    OP2.i32_add,
    ...st322(16),
    ...lget2(0),
    ...lget2(0),
    ...ld322(20),
    ...lget2(9),
    OP2.i32_add,
    ...st322(20),
    ...lget2(0),
    ...lget2(0),
    ...ld322(24),
    ...lget2(10),
    OP2.i32_add,
    ...st322(24),
    ...lget2(0),
    ...lget2(0),
    ...ld322(28),
    ...lget2(11),
    OP2.i32_add,
    ...st322(28),
    OP2.end
  ];
  const f7 = [
    ...uleb2(1),
    ...uleb2(1),
    I322
    // local 2 = tmp
  ];
  for (let i = 0; i < 16; i++) {
    f7.push(
      ...i32c2(PTR_SHA_W + i * 4),
      ...bswap32Expr([...lget2(1), ...ld322(i * 4)], 2),
      ...st322(0)
    );
  }
  f7.push(...lget2(0), ...i32c2(PTR_SHA_W), OP2.call, 6, OP2.end);
  const f8 = [
    ...uleb2(2),
    ...uleb2(3),
    I322,
    ...uleb2(12),
    V128,
    // Expand W[16..63] via p = wPtr .. wPtr + 48*16 (768)
    ...lget2(1),
    ...ltee2(2),
    ...i32c2(768),
    OP2.i32_add,
    ...lset2(3),
    OP2.block,
    VOID2,
    OP2.loop,
    VOID2,
    ...lget2(2),
    ...lget2(3),
    OP2.i32_ge_u,
    OP2.br_if,
    1,
    // s0 = rotr(w15,7) ^ rotr(w15,18) ^ (w15>>>3)
    ...lget2(2),
    ...ld128(16),
    ...lset2(13),
    ...rotr32x4(13, 7),
    ...rotr32x4(13, 18),
    ...vxor(),
    ...lget2(13),
    ...i32c2(3),
    ...i32x4ShrU(),
    ...vxor(),
    ...lset2(14),
    // s1 = rotr(w2,17) ^ rotr(w2,19) ^ (w2>>>10)
    ...lget2(2),
    ...ld128(224),
    ...lset2(13),
    ...rotr32x4(13, 17),
    ...rotr32x4(13, 19),
    ...vxor(),
    ...lget2(13),
    ...i32c2(10),
    ...i32x4ShrU(),
    ...vxor(),
    ...lset2(15),
    // w[i] = w[i-16] + s0 + w[i-7] + s1
    ...lget2(2),
    ...lget2(2),
    ...ld128(0),
    ...lget2(14),
    ...i32x4Add(),
    ...lget2(2),
    ...ld128(144),
    ...i32x4Add(),
    ...lget2(15),
    ...i32x4Add(),
    ...st128(256),
    ...lget2(2),
    ...i32c2(16),
    OP2.i32_add,
    ...lset2(2),
    OP2.br,
    0,
    OP2.end,
    OP2.end,
    // Load a..h (5..12)
    ...lget2(0),
    ...ld128(0),
    ...lset2(5),
    ...lget2(0),
    ...ld128(16),
    ...lset2(6),
    ...lget2(0),
    ...ld128(32),
    ...lset2(7),
    ...lget2(0),
    ...ld128(48),
    ...lset2(8),
    ...lget2(0),
    ...ld128(64),
    ...lset2(9),
    ...lget2(0),
    ...ld128(80),
    ...lset2(10),
    ...lget2(0),
    ...ld128(96),
    ...lset2(11),
    ...lget2(0),
    ...ld128(112),
    ...lset2(12),
    ...lget2(1),
    ...ltee2(2),
    ...i32c2(1024),
    OP2.i32_add,
    ...lset2(3),
    ...i32c2(PTR_SHA_K),
    ...lset2(4),
    OP2.block,
    VOID2,
    OP2.loop,
    VOID2,
    ...lget2(2),
    ...lget2(3),
    OP2.i32_ge_u,
    OP2.br_if,
    1,
    // S1 = rotr(e,6) ^ rotr(e,11) ^ rotr(e,25)
    ...rotr32x4(9, 6),
    ...rotr32x4(9, 11),
    ...vxor(),
    ...rotr32x4(9, 25),
    ...vxor(),
    // ch = bitselect(f, g, e)
    ...lget2(10),
    ...lget2(11),
    ...lget2(9),
    ...vbitselect(),
    ...i32x4Add(),
    ...lget2(12),
    ...i32x4Add(),
    ...lget2(4),
    ...ld32Splat(0),
    ...i32x4Add(),
    ...lget2(2),
    ...ld128(0),
    ...i32x4Add(),
    ...lset2(16),
    // S0 = rotr(a,2) ^ rotr(a,13) ^ rotr(a,22)
    ...rotr32x4(5, 2),
    ...rotr32x4(5, 13),
    ...vxor(),
    ...rotr32x4(5, 22),
    ...vxor(),
    // maj = bitselect(c, a, a ^ b)
    ...lget2(7),
    ...lget2(5),
    ...lget2(5),
    ...lget2(6),
    ...vxor(),
    ...vbitselect(),
    ...i32x4Add(),
    ...lset2(13),
    // tmp = t2
    ...lget2(11),
    ...lset2(12),
    ...lget2(10),
    ...lset2(11),
    ...lget2(9),
    ...lset2(10),
    ...lget2(8),
    ...lget2(16),
    ...i32x4Add(),
    ...lset2(9),
    ...lget2(7),
    ...lset2(8),
    ...lget2(6),
    ...lset2(7),
    ...lget2(5),
    ...lset2(6),
    ...lget2(16),
    ...lget2(13),
    ...i32x4Add(),
    ...lset2(5),
    ...lget2(2),
    ...i32c2(16),
    OP2.i32_add,
    ...lset2(2),
    ...lget2(4),
    ...i32c2(4),
    OP2.i32_add,
    ...lset2(4),
    OP2.br,
    0,
    OP2.end,
    OP2.end,
    // stPtr[0..7] += a..h
    ...lget2(0),
    ...lget2(0),
    ...ld128(0),
    ...lget2(5),
    ...i32x4Add(),
    ...st128(0),
    ...lget2(0),
    ...lget2(0),
    ...ld128(16),
    ...lget2(6),
    ...i32x4Add(),
    ...st128(16),
    ...lget2(0),
    ...lget2(0),
    ...ld128(32),
    ...lget2(7),
    ...i32x4Add(),
    ...st128(32),
    ...lget2(0),
    ...lget2(0),
    ...ld128(48),
    ...lget2(8),
    ...i32x4Add(),
    ...st128(48),
    ...lget2(0),
    ...lget2(0),
    ...ld128(64),
    ...lget2(9),
    ...i32x4Add(),
    ...st128(64),
    ...lget2(0),
    ...lget2(0),
    ...ld128(80),
    ...lget2(10),
    ...i32x4Add(),
    ...st128(80),
    ...lget2(0),
    ...lget2(0),
    ...ld128(96),
    ...lget2(11),
    ...i32x4Add(),
    ...st128(96),
    ...lget2(0),
    ...lget2(0),
    ...ld128(112),
    ...lget2(12),
    ...i32x4Add(),
    ...st128(112),
    OP2.end
  ];
  const f9 = [...uleb2(0)];
  f9.push(...i32c2(PTR_HDR_MID), ...i32c2(PTR_SHA_IV), ...ld128(0), ...st128(0));
  f9.push(...i32c2(PTR_HDR_MID), ...i32c2(PTR_SHA_IV), ...ld128(16), ...st128(16));
  f9.push(...i32c2(PTR_HDR_MID), ...i32c2(PTR_HDR), OP2.call, 7);
  f9.push(OP2.end);
  const f10 = [
    ...uleb2(2),
    ...uleb2(20),
    I322,
    ...uleb2(3),
    V128,
    // 1. Header final block: PTR_HDR_MID -> PTR_SHA_ST, PTR_HDR+64..79 -> PTR_SHA_W[0..3]
    ...i32c2(PTR_SHA_ST),
    ...i32c2(PTR_HDR_MID),
    ...ld128(0),
    ...st128(0),
    ...i32c2(PTR_SHA_ST),
    ...i32c2(PTR_HDR_MID),
    ...ld128(16),
    ...st128(16),
    ...i32c2(PTR_SHA_W),
    ...bswap32Expr([...i32c2(PTR_HDR + 64), ...ld322(0)], 6),
    ...st322(0),
    ...i32c2(PTR_SHA_W),
    ...bswap32Expr([...i32c2(PTR_HDR + 68), ...ld322(0)], 6),
    ...st322(4),
    ...i32c2(PTR_SHA_W),
    ...bswap32Expr([...i32c2(PTR_HDR + 72), ...ld322(0)], 6),
    ...st322(8),
    ...i32c2(PTR_SHA_W),
    ...bswap32Expr([...i32c2(PTR_HDR + 76), ...ld322(0)], 6),
    ...st322(12),
    ...i32c2(PTR_SHA_W),
    ...i32c2(2147483648 | 0),
    ...st322(16),
    ...i32c2(PTR_SHA_W),
    ...i32c2(0),
    ...st322(20),
    ...i32c2(PTR_SHA_W),
    ...i32c2(0),
    ...st322(24),
    ...i32c2(PTR_SHA_W),
    ...i32c2(0),
    ...st322(28),
    ...i32c2(PTR_SHA_W),
    ...i32c2(0),
    ...st322(32),
    ...i32c2(PTR_SHA_W),
    ...i32c2(0),
    ...st322(36),
    ...i32c2(PTR_SHA_W),
    ...i32c2(0),
    ...st322(40),
    ...i32c2(PTR_SHA_W),
    ...i32c2(0),
    ...st322(44),
    ...i32c2(PTR_SHA_W),
    ...i32c2(0),
    ...st322(48),
    ...i32c2(PTR_SHA_W),
    ...i32c2(0),
    ...st322(52),
    ...i32c2(PTR_SHA_W),
    ...i32c2(0),
    ...st322(56),
    ...i32c2(PTR_SHA_W),
    ...i32c2(640),
    ...st322(60),
    ...i32c2(PTR_SHA_ST),
    ...i32c2(PTR_SHA_W),
    OP2.call,
    6,
    // 2. Build ipad into PTR_SHA_W[0..15] from PTR_SHA_ST[0..7] ^ 0x36363636, compress -> PTR_INNER_MID
    ...i32c2(PTR_INNER_MID),
    ...i32c2(PTR_SHA_IV),
    ...ld128(0),
    ...st128(0),
    ...i32c2(PTR_INNER_MID),
    ...i32c2(PTR_SHA_IV),
    ...ld128(16),
    ...st128(16),
    ...(() => {
      const ops = [];
      for (let k = 0; k < 8; k++) {
        ops.push(...i32c2(PTR_SHA_W), ...i32c2(PTR_SHA_ST), ...ld322(k * 4), ...i32c2(909522486), OP2.i32_xor, ...st322(k * 4));
      }
      for (let k = 8; k < 16; k++) {
        ops.push(...i32c2(PTR_SHA_W), ...i32c2(909522486), ...st322(k * 4));
      }
      return ops;
    })(),
    ...i32c2(PTR_INNER_MID),
    ...i32c2(PTR_SHA_W),
    OP2.call,
    6,
    // Build opad into PTR_SHA_W[0..15] from PTR_SHA_ST[0..7] ^ 0x5c5c5c5c, compress -> PTR_OUTER_MID
    ...i32c2(PTR_OUTER_MID),
    ...i32c2(PTR_SHA_IV),
    ...ld128(0),
    ...st128(0),
    ...i32c2(PTR_OUTER_MID),
    ...i32c2(PTR_SHA_IV),
    ...ld128(16),
    ...st128(16),
    ...(() => {
      const ops = [];
      for (let k = 0; k < 8; k++) {
        ops.push(...i32c2(PTR_SHA_W), ...i32c2(PTR_SHA_ST), ...ld322(k * 4), ...i32c2(1549556828), OP2.i32_xor, ...st322(k * 4));
      }
      for (let k = 8; k < 16; k++) {
        ops.push(...i32c2(PTR_SHA_W), ...i32c2(1549556828), ...st322(k * 4));
      }
      return ops;
    })(),
    ...i32c2(PTR_OUTER_MID),
    ...i32c2(PTR_SHA_W),
    OP2.call,
    6,
    // 3. Consume full 64B salt blocks into PTR_INNER_MID
    ...i32c2(0),
    ...lset2(7),
    OP2.block,
    VOID2,
    OP2.loop,
    VOID2,
    ...lget2(7),
    ...i32c2(64),
    OP2.i32_add,
    ...lget2(5),
    OP2.i32_gt_u,
    OP2.br_if,
    1,
    ...i32c2(PTR_INNER_MID),
    ...i32c2(PTR_PERS),
    ...lget2(7),
    OP2.i32_add,
    OP2.call,
    7,
    ...lget2(7),
    ...i32c2(64),
    OP2.i32_add,
    ...lset2(7),
    OP2.br,
    0,
    OP2.end,
    OP2.end,
    // saltRem = persLen - saltOff (always < 52 when called here)
    ...lget2(5),
    ...lget2(7),
    OP2.i32_sub,
    ...lset2(8),
    // Zero PTR_PAD[0..63]
    ...vconst(new Array(16).fill(0)),
    ...lset2(28),
    ...i32c2(PTR_PAD),
    ...lget2(28),
    ...st128(0),
    ...i32c2(PTR_PAD),
    ...lget2(28),
    ...st128(16),
    ...i32c2(PTR_PAD),
    ...lget2(28),
    ...st128(32),
    ...i32c2(PTR_PAD),
    ...lget2(28),
    ...st128(48),
    // Copy PTR_PERS[saltOff .. persLen-1] -> PTR_PAD[0..saltRem-1]
    ...i32c2(0),
    ...lset2(9),
    OP2.block,
    VOID2,
    OP2.loop,
    VOID2,
    ...lget2(9),
    ...lget2(8),
    OP2.i32_ge_u,
    OP2.br_if,
    1,
    ...i32c2(PTR_PAD),
    ...lget2(9),
    OP2.i32_add,
    ...i32c2(PTR_PERS),
    ...lget2(7),
    OP2.i32_add,
    ...lget2(9),
    OP2.i32_add,
    ...ld8u(0),
    ...st8(0),
    ...lget2(9),
    ...i32c2(1),
    OP2.i32_add,
    ...lset2(9),
    OP2.br,
    0,
    OP2.end,
    OP2.end,
    // PTR_PAD[saltRem + 4] = 0x80
    ...i32c2(PTR_PAD + 4),
    ...lget2(8),
    OP2.i32_add,
    ...i32c2(128),
    ...st8(0),
    // PTR_PAD[60..63] = BE u32 ((64 + persLen + 4) * 8)
    ...i32c2(PTR_PAD + 60),
    ...bswap32Expr([...lget2(5), ...i32c2(68), OP2.i32_add, ...i32c2(3), OP2.i32_shl], 6),
    ...st322(0),
    // Splat BE words of PTR_PAD[0..63] into PTR_SIMD_W[0..15]
    ...(() => {
      const ops = [];
      for (let k = 0; k < 16; k++) {
        ops.push(
          ...i32c2(PTR_SIMD_W + k * 16),
          ...bswap32Expr([...i32c2(PTR_PAD + k * 4), ...ld322(0)], 6),
          ...i32x4Splat(),
          ...st128(0)
        );
      }
      return ops;
    })(),
    // Initialize fixed tail of PTR_SIMD_W2[8..15]
    ...i32c2(PTR_SIMD_W2),
    ...i32c2(2147483648 | 0),
    ...i32x4Splat(),
    ...st128(8 * 16),
    ...i32c2(PTR_SIMD_W2),
    ...lget2(28),
    ...st128(9 * 16),
    ...i32c2(PTR_SIMD_W2),
    ...lget2(28),
    ...st128(10 * 16),
    ...i32c2(PTR_SIMD_W2),
    ...lget2(28),
    ...st128(11 * 16),
    ...i32c2(PTR_SIMD_W2),
    ...lget2(28),
    ...st128(12 * 16),
    ...i32c2(PTR_SIMD_W2),
    ...lget2(28),
    ...st128(13 * 16),
    ...i32c2(PTR_SIMD_W2),
    ...lget2(28),
    ...st128(14 * 16),
    ...i32c2(PTR_SIMD_W2),
    ...i32c2(768),
    ...i32x4Splat(),
    ...st128(15 * 16),
    // wIdx = (saltRem >>> 2) * 16 + PTR_SIMD_W, shift = (saltRem & 3) * 8
    ...lget2(8),
    ...i32c2(2),
    OP2.i32_shr_u,
    ...i32c2(4),
    OP2.i32_shl,
    ...i32c2(PTR_SIMD_W),
    OP2.i32_add,
    ...lset2(10),
    ...lget2(8),
    ...i32c2(3),
    OP2.i32_and,
    ...i32c2(3),
    OP2.i32_shl,
    ...lset2(11),
    // baseW0 = PTR_SIMD_W[wIdx] lane0, baseW1 = PTR_SIMD_W[wIdx+16] lane0
    ...lget2(10),
    ...ld322(0),
    ...lset2(12),
    ...lget2(10),
    ...ld322(16),
    ...lset2(13),
    // vecSeq = [0, 1, 2, 3], blocks = r * 4, blk = 1, outPtr = PTR_B
    ...vconst(u32leBytes([0, 1, 2, 3])),
    ...lset2(26),
    ...lget2(1),
    ...i32c2(2),
    OP2.i32_shl,
    ...lset2(15),
    ...i32c2(1),
    ...lset2(14),
    ...i32c2(PTR_B),
    ...lset2(16),
    OP2.block,
    VOID2,
    OP2.loop,
    VOID2,
    ...lget2(14),
    ...lget2(15),
    OP2.i32_gt_u,
    OP2.br_if,
    1,
    // vecBlk = splat(blk) + vecSeq
    ...lget2(14),
    ...i32x4Splat(),
    ...lget2(26),
    ...i32x4Add(),
    ...lset2(27),
    // Update PTR_SIMD_W[wIdx] (and wIdx+16 if shift != 0)
    ...lget2(11),
    OP2.i32_eqz,
    OP2.if_,
    VOID2,
    ...lget2(10),
    ...lget2(27),
    ...st128(0),
    OP2.else_,
    ...lget2(10),
    ...lget2(12),
    ...i32x4Splat(),
    ...lget2(27),
    ...lget2(11),
    ...i32x4ShrU(),
    ...vor(),
    ...st128(0),
    ...lget2(10),
    ...lget2(13),
    ...i32x4Splat(),
    ...lget2(27),
    ...i32c2(32),
    ...lget2(11),
    OP2.i32_sub,
    ...i32x4Shl(),
    ...vor(),
    ...st128(16),
    OP2.end,
    // Inner: splat PTR_INNER_MID[0..7] -> PTR_SIMD_ST[0..7], compress4Way
    ...(() => {
      const ops = [];
      for (let j = 0; j < 8; j++) {
        ops.push(...i32c2(PTR_SIMD_ST + j * 16), ...i32c2(PTR_INNER_MID + j * 4), ...ld32Splat(0), ...st128(0));
      }
      return ops;
    })(),
    ...i32c2(PTR_SIMD_ST),
    ...i32c2(PTR_SIMD_W),
    OP2.call,
    8,
    // Outer: copy PTR_SIMD_ST[0..7] -> PTR_SIMD_W2[0..7], splat PTR_OUTER_MID[0..7] -> PTR_SIMD_ST[0..7], compress4Way
    ...(() => {
      const ops = [];
      for (let j = 0; j < 8; j++) {
        ops.push(...i32c2(PTR_SIMD_W2 + j * 16), ...i32c2(PTR_SIMD_ST + j * 16), ...ld128(0), ...st128(0));
      }
      for (let j = 0; j < 8; j++) {
        ops.push(...i32c2(PTR_SIMD_ST + j * 16), ...i32c2(PTR_OUTER_MID + j * 4), ...ld32Splat(0), ...st128(0));
      }
      return ops;
    })(),
    ...i32c2(PTR_SIMD_ST),
    ...i32c2(PTR_SIMD_W2),
    OP2.call,
    8,
    // Store byte-swapped 4 blocks -> outPtr (blk..blk+3 -> outPtr + 0, 32, 64, 96)
    ...(() => {
      const ops = [];
      for (let j = 0; j < 8; j++) {
        ops.push(
          ...i32c2(PTR_SIMD_ST + j * 16),
          ...ld128(0),
          ...i32c2(PTR_SIMD_ST + j * 16),
          ...ld128(0),
          ...shuffleBytes(SHUFFLE_BSWAP32),
          ...ltee2(28),
          ...lget2(16),
          ...lget2(28),
          ...lane32(0),
          ...st322(j * 4),
          ...lget2(16),
          ...lget2(28),
          ...lane32(1),
          ...st322(32 + j * 4),
          ...lget2(16),
          ...lget2(28),
          ...lane32(2),
          ...st322(64 + j * 4),
          ...lget2(16),
          ...lget2(28),
          ...lane32(3),
          ...st322(96 + j * 4)
        );
      }
      return [];
    })(),
    ...(() => {
      const ops = [];
      for (let j = 0; j < 8; j++) {
        ops.push(
          ...i32c2(PTR_SIMD_ST + j * 16),
          ...ld128(0),
          ...ltee2(28),
          ...lget2(28),
          ...shuffleBytes(SHUFFLE_BSWAP32),
          ...lset2(28),
          ...lget2(16),
          ...lget2(28),
          ...lane32(0),
          ...st322(j * 4),
          ...lget2(16),
          ...lget2(28),
          ...lane32(1),
          ...st322(32 + j * 4),
          ...lget2(16),
          ...lget2(28),
          ...lane32(2),
          ...st322(64 + j * 4),
          ...lget2(16),
          ...lget2(28),
          ...lane32(3),
          ...st322(96 + j * 4)
        );
      }
      return ops;
    })(),
    ...lget2(16),
    ...i32c2(128),
    OP2.i32_add,
    ...lset2(16),
    ...lget2(14),
    ...i32c2(4),
    OP2.i32_add,
    ...lset2(14),
    OP2.br,
    0,
    OP2.end,
    OP2.end,
    // 4. Save firstBlockCopy = PTR_B[0..31] -> PTR_FIRST
    ...i32c2(PTR_FIRST),
    ...i32c2(PTR_B),
    ...ld128(0),
    ...st128(0),
    ...i32c2(PTR_FIRST),
    ...i32c2(PTR_B),
    ...ld128(16),
    ...st128(16),
    // 5. Run smixAll(N, r, nLoopRw, nLoopRo, sN)
    ...lget2(0),
    ...lget2(1),
    ...lget2(2),
    ...lget2(3),
    ...lget2(4),
    OP2.call,
    5,
    // 6. Final HMAC-SHA256(key = bTail (64B at PTR_B + r*128 - 64), msg = PTR_FIRST (32B))
    ...lget2(1),
    ...i32c2(7),
    OP2.i32_shl,
    ...i32c2(64),
    OP2.i32_sub,
    ...lset2(17),
    // Inner ipad
    ...i32c2(PTR_SHA_ST),
    ...i32c2(PTR_SHA_IV),
    ...ld128(0),
    ...st128(0),
    ...i32c2(PTR_SHA_ST),
    ...i32c2(PTR_SHA_IV),
    ...ld128(16),
    ...st128(16),
    ...(() => {
      const ops = [];
      for (let k = 0; k < 16; k++) {
        ops.push(
          ...i32c2(PTR_SHA_W + k * 4),
          ...bswap32Expr([...lget2(17), ...ld322(k * 4)], 6),
          ...i32c2(909522486),
          OP2.i32_xor,
          ...st322(0)
        );
      }
      return ops;
    })(),
    ...i32c2(PTR_SHA_ST),
    ...i32c2(PTR_SHA_W),
    OP2.call,
    6,
    // Inner msg = PTR_FIRST[0..31] + 0x80000000 + 768
    ...(() => {
      const ops = [];
      for (let k = 0; k < 8; k++) {
        ops.push(...i32c2(PTR_SHA_W + k * 4), ...bswap32Expr([...i32c2(PTR_FIRST + k * 4), ...ld322(0)], 6), ...st322(0));
      }
      return ops;
    })(),
    ...i32c2(PTR_SHA_W),
    ...i32c2(2147483648 | 0),
    ...st322(32),
    ...i32c2(PTR_SHA_W),
    ...i32c2(0),
    ...st322(36),
    ...i32c2(PTR_SHA_W),
    ...i32c2(0),
    ...st322(40),
    ...i32c2(PTR_SHA_W),
    ...i32c2(0),
    ...st322(44),
    ...i32c2(PTR_SHA_W),
    ...i32c2(0),
    ...st322(48),
    ...i32c2(PTR_SHA_W),
    ...i32c2(0),
    ...st322(52),
    ...i32c2(PTR_SHA_W),
    ...i32c2(0),
    ...st322(56),
    ...i32c2(PTR_SHA_W),
    ...i32c2(768),
    ...st322(60),
    ...i32c2(PTR_SHA_ST),
    ...i32c2(PTR_SHA_W),
    OP2.call,
    6,
    // Save inner digest d0..d7 (locals 18..25)
    ...(() => {
      const ops = [];
      for (let k = 0; k < 8; k++) {
        ops.push(...i32c2(PTR_SHA_ST), ...ld322(k * 4), ...lset2(18 + k));
      }
      return ops;
    })(),
    // Outer opad
    ...i32c2(PTR_SHA_ST),
    ...i32c2(PTR_SHA_IV),
    ...ld128(0),
    ...st128(0),
    ...i32c2(PTR_SHA_ST),
    ...i32c2(PTR_SHA_IV),
    ...ld128(16),
    ...st128(16),
    ...(() => {
      const ops = [];
      for (let k = 0; k < 16; k++) {
        ops.push(
          ...i32c2(PTR_SHA_W + k * 4),
          ...bswap32Expr([...lget2(17), ...ld322(k * 4)], 6),
          ...i32c2(1549556828),
          OP2.i32_xor,
          ...st322(0)
        );
      }
      return ops;
    })(),
    ...i32c2(PTR_SHA_ST),
    ...i32c2(PTR_SHA_W),
    OP2.call,
    6,
    ...(() => {
      const ops = [];
      for (let k = 0; k < 8; k++) {
        ops.push(...i32c2(PTR_SHA_W), ...lget2(18 + k), ...st322(k * 4));
      }
      return ops;
    })(),
    ...i32c2(PTR_SHA_W),
    ...i32c2(2147483648 | 0),
    ...st322(32),
    ...i32c2(PTR_SHA_W),
    ...i32c2(0),
    ...st322(36),
    ...i32c2(PTR_SHA_W),
    ...i32c2(0),
    ...st322(40),
    ...i32c2(PTR_SHA_W),
    ...i32c2(0),
    ...st322(44),
    ...i32c2(PTR_SHA_W),
    ...i32c2(0),
    ...st322(48),
    ...i32c2(PTR_SHA_W),
    ...i32c2(0),
    ...st322(52),
    ...i32c2(PTR_SHA_W),
    ...i32c2(0),
    ...st322(56),
    ...i32c2(PTR_SHA_W),
    ...i32c2(768),
    ...st322(60),
    ...i32c2(PTR_SHA_ST),
    ...i32c2(PTR_SHA_W),
    OP2.call,
    6,
    // Store BE bytes into PTR_OUT[0..31] (i.e. bswap each word of PTR_SHA_ST[0..7])
    ...(() => {
      const ops = [];
      for (let k = 0; k < 8; k++) {
        ops.push(...i32c2(PTR_OUT + k * 4), ...bswap32Expr([...i32c2(PTR_SHA_ST), ...ld322(k * 4)], 6), ...st322(0));
      }
      return ops;
    })(),
    // Return leading zero bits of LE digest (MSW is bswap(PTR_SHA_ST[7]), i.e., PTR_OUT[28..31] as BE u32)
    ...(() => {
      const ops = [];
      for (let k = 7; k >= 0; k--) {
        ops.push(
          ...bswap32Expr([...i32c2(PTR_SHA_ST), ...ld322(k * 4)], 6),
          ...ltee2(6),
          OP2.if_,
          VOID2,
          ...i32c2((7 - k) * 32),
          ...lget2(6),
          OP2.i32_clz,
          OP2.i32_add,
          OP2.return_,
          OP2.end
        );
      }
      ops.push(...i32c2(256));
      return ops;
    })(),
    OP2.end
  ];
  const f11 = [
    ...uleb2(1),
    ...uleb2(5),
    I322,
    ...i32c2(0),
    ...lset2(11),
    ...lget2(0),
    ...lset2(12),
    OP2.block,
    VOID2,
    OP2.loop,
    VOID2,
    ...lget2(11),
    ...lget2(2),
    OP2.i32_ge_u,
    OP2.br_if,
    1,
    // Write LE nonce to PTR_HDR + 76
    ...i32c2(PTR_HDR + 76),
    ...lget2(12),
    ...st322(0),
    ...lget2(3),
    ...lget2(4),
    ...lget2(5),
    ...lget2(6),
    ...lget2(7),
    ...lget2(8),
    OP2.call,
    10,
    ...lset2(13),
    ...lget2(9),
    OP2.i32_eqz,
    OP2.if_,
    VOID2,
    ...lget2(13),
    ...lget2(10),
    OP2.i32_ge_u,
    OP2.if_,
    VOID2,
    ...lget2(11),
    OP2.return_,
    OP2.end,
    OP2.else_,
    ...(() => {
      const cmpOps = [OP2.block, VOID2];
      for (let k = 7; k >= 0; k--) {
        const tOff = (7 - k) * 4;
        cmpOps.push(
          ...bswap32Expr([...i32c2(PTR_SHA_ST), ...ld322(k * 4)], 14),
          ...lset2(14),
          ...bswap32Expr([...i32c2(PTR_TARGET + tOff), ...ld322(0)], 15),
          ...lset2(15),
          ...lget2(14),
          ...lget2(15),
          OP2.i32_lt_u,
          OP2.if_,
          VOID2,
          ...lget2(11),
          OP2.return_,
          OP2.end,
          ...lget2(14),
          ...lget2(15),
          OP2.i32_gt_u,
          OP2.br_if,
          1
        );
      }
      cmpOps.push(...lget2(11), OP2.return_, OP2.end);
      return cmpOps;
    })(),
    OP2.end,
    ...lget2(12),
    ...lget2(1),
    OP2.i32_add,
    ...lset2(12),
    ...lget2(11),
    ...i32c2(1),
    OP2.i32_add,
    ...lset2(11),
    OP2.br,
    0,
    OP2.end,
    OP2.end,
    ...i32c2(-1),
    OP2.end
  ];
  const bodies = [f0, f1, f2, f3, f4, f5, f6, f7, f8, f9, f10, f11];
  const codeBody = [...uleb2(bodies.length)];
  for (const b of bodies) {
    codeBody.push(...uleb2(b.length), ...b);
  }
  const codeSec = section2(10, codeBody);
  const constBytes = u32leBytes([...SHA256_K_U32, ...SHA256_IV_U32]);
  const dataSec = section2(11, [
    ...uleb2(1),
    0,
    ...i32c2(PTR_SHA_K),
    OP2.end,
    ...uleb2(constBytes.length),
    ...constBytes
  ]);
  return new Uint8Array([
    0,
    97,
    115,
    109,
    1,
    0,
    0,
    0,
    ...typeSec,
    ...importSec,
    ...funcSec,
    ...globalSec,
    ...exportSec,
    ...codeSec,
    ...dataSec
  ]);
}
var cachedSimdModule = null;
function createYespowerV1WasmSimd(targetPages = INITIAL_PAGES2) {
  try {
    if (typeof WebAssembly === "undefined") return null;
    if (!cachedSimdModule) {
      const bytes = buildYespowerV1WasmSimdBytes();
      if (!WebAssembly.validate(bytes)) {
        return null;
      }
      cachedSimdModule = new WebAssembly.Module(bytes);
    }
    const desired = Math.max(MIN_SIMD_PAGES, Math.round(targetPages));
    const candidates = [desired, 136, 134, MIN_SIMD_PAGES].filter(
      (p, idx, arr) => p <= desired && arr.indexOf(p) === idx
    );
    for (const pages of candidates) {
      try {
        const memory = new WebAssembly.Memory({ initial: pages });
        const instance = new WebAssembly.Instance(cachedSimdModule, { env: { memory } });
        const smixAll = instance.exports.smixAll;
        const computeHeaderMidstate = instance.exports.computeHeaderMidstate;
        const yespowerHashPrepared = instance.exports.yespowerHashPrepared;
        const mineYespowerBatch = instance.exports.mineYespowerBatch;
        return {
          memU8: new Uint8Array(memory.buffer),
          smixAll,
          computeHeaderMidstate,
          yespowerHashPrepared,
          mineYespowerBatch
        };
      } catch {
      }
    }
    return null;
  } catch {
    return null;
  }
}

// src/lib/yespower.ts
var EMPTY_U8 = new Uint8Array(0);
var SHA256_K = new Uint32Array([
  1116352408,
  1899447441,
  3049323471,
  3921009573,
  961987163,
  1508970993,
  2453635748,
  2870763221,
  3624381080,
  310598401,
  607225278,
  1426881987,
  1925078388,
  2162078206,
  2614888103,
  3248222580,
  3835390401,
  4022224774,
  264347078,
  604807628,
  770255983,
  1249150122,
  1555081692,
  1996064986,
  2554220882,
  2821834349,
  2952996808,
  3210313671,
  3336571891,
  3584528711,
  113926993,
  338241895,
  666307205,
  773529912,
  1294757372,
  1396182291,
  1695183700,
  1986661051,
  2177026350,
  2456956037,
  2730485921,
  2820302411,
  3259730800,
  3345764771,
  3516065817,
  3600352804,
  4094571909,
  275423344,
  430227734,
  506948616,
  659060556,
  883997877,
  958139571,
  1322822218,
  1537002063,
  1747873779,
  1955562222,
  2024104815,
  2227730452,
  2361852424,
  2428436474,
  2756734187,
  3204031479,
  3329325298
]);
var SHA256_IV = new Uint32Array([
  1779033703,
  3144134277,
  1013904242,
  2773480762,
  1359893119,
  2600822924,
  528734635,
  1541459225
]);
var PWXsimple = 2;
var PWXgather = 4;
var PWXbytes = PWXgather * PWXsimple * 8;
var PWXwords = PWXbytes >>> 2;
var YespowerWorkspace = class _YespowerWorkspace {
  constructor(options) {
    this.shaW = new Uint32Array(64);
    this.shaState = new Uint32Array(8);
    this.hmacIpad = new Uint8Array(64);
    this.hmacOpad = new Uint8Array(64);
    this.hmacInnerMid = new Uint32Array(8);
    this.hmacOuterMid = new Uint32Array(8);
    this.hmacTmp = new Uint8Array(32);
    this.hmacTail = new Uint8Array(64);
    this.shaPadBuf = new Uint8Array(128);
    this.pbkdfSaltIdx = new Uint8Array(4);
    this.salsaX = new Uint32Array(16);
    this.salsaB = new Uint32Array(16);
    this.pwxBlock = new Uint32Array(PWXwords);
    this.V = new Uint32Array(0);
    this.BBytes = new Uint8Array(0);
    this.X = new Uint32Array(0);
    this.S = new Uint32Array(0);
    this.shaPass = new Uint8Array(32);
    this.firstBlockCopy = new Uint8Array(32);
    this.cachedHdrPrefix = new Uint8Array(64);
    this.cachedHdrMidstate = new Uint32Array(8);
    this.hasCachedHdr = false;
    this.cachedPersStr = null;
    this.cachedPersBytes = EMPTY_U8;
    this.sOff0 = 0;
    this.sOff1 = 0;
    this.sOff2 = 0;
    this.pwxW = 0;
    this.pwxRounds = 3;
    this.salsa20Rounds = 2;
    this.sWidth = 11;
    this.sMask = 0;
    this.version = 10;
    this.wasmSimdSmix = null;
    this.wasmScalarSmix = null;
    this.wasmSmix = null;
    this.wasmBView = null;
    this.wasmBViewSize = 0;
    this.wasmBTailView = null;
    this.wasmHdrMidPrefix = new Uint8Array(64);
    this.hasWasmHdrMid = false;
    this.wasmPersRef = null;
    this.wasmPersLen = -1;
    this.wasmTargetRef = null;
    this.isWasmActive = false;
    this.isSimdActive = false;
    this.cacheBytes = 0;
    if (!options?.lazyInit) {
      this.setUseSimdCache(true, 9);
    }
  }
  setUseSimdCache(enabled, targetCacheMb = 9) {
    const targetPages = Math.max(132, Math.min(144, Math.round(targetCacheMb * 1024 * 1024 / 65536)));
    if (enabled) {
      this.wasmScalarSmix = null;
      const curPages = this.wasmSimdSmix ? Math.round(this.wasmSimdSmix.memU8.byteLength / 65536) : 0;
      if (!this.wasmSimdSmix || Math.abs(curPages - targetPages) >= 8) {
        this.wasmSimdSmix = null;
        this.wasmSimdSmix = createYespowerV1WasmSimd(targetPages);
      }
      if (!this.wasmSimdSmix) {
        this.wasmScalarSmix = createYespowerV1Wasm(Math.min(targetPages, 136));
      }
      this.wasmSmix = this.wasmSimdSmix ?? this.wasmScalarSmix;
    } else {
      this.wasmSimdSmix = null;
      const scalarPages = Math.min(targetPages, 140);
      const curPages = this.wasmScalarSmix ? Math.round(this.wasmScalarSmix.memU8.byteLength / 65536) : 0;
      if (!this.wasmScalarSmix || Math.abs(curPages - scalarPages) >= 8) {
        this.wasmScalarSmix = null;
        this.wasmScalarSmix = createYespowerV1Wasm(scalarPages);
      }
      this.wasmSmix = this.wasmScalarSmix;
    }
    this.isWasmActive = this.wasmSmix !== null;
    this.isSimdActive = this.wasmSmix !== null && this.wasmSmix === this.wasmSimdSmix;
    this.cacheBytes = this.wasmSmix ? this.wasmSmix.memU8.byteLength : 0;
    this.wasmBView = null;
    this.wasmBViewSize = 0;
    this.wasmBTailView = null;
    this.hasWasmHdrMid = false;
    this.wasmPersRef = null;
    this.wasmPersLen = -1;
    this.wasmTargetRef = null;
    if (this.wasmSmix) {
      this.V = new Uint32Array(0);
      this.BBytes = new Uint8Array(0);
      this.X = new Uint32Array(0);
      this.S = new Uint32Array(0);
    }
  }
  releaseWasmForLowMemory() {
    this.wasmSimdSmix = null;
    this.wasmScalarSmix = null;
    this.wasmSmix = null;
    this.wasmBView = null;
    this.wasmBViewSize = 0;
    this.wasmBTailView = null;
    this.hasWasmHdrMid = false;
    this.wasmPersRef = null;
    this.wasmPersLen = -1;
    this.wasmTargetRef = null;
    this.isWasmActive = false;
    this.isSimdActive = false;
    this.cacheBytes = 0;
  }
  warmCache(limitBytes = 8519680) {
    if (!this.wasmSmix) return;
    const mem = this.wasmSmix.memU8;
    const end = Math.min(mem.length, limitBytes);
    for (let p = 131072; p < end; p += 4096) {
      mem[p] = mem[p];
    }
  }
  sha256CompressWords(state) {
    const w = this.shaW;
    for (let i = 16; i < 64; i++) {
      const w15 = w[i - 15];
      const s0 = (w15 >>> 7 | w15 << 25) ^ (w15 >>> 18 | w15 << 14) ^ w15 >>> 3;
      const w2 = w[i - 2];
      const s1 = (w2 >>> 17 | w2 << 15) ^ (w2 >>> 19 | w2 << 13) ^ w2 >>> 10;
      w[i] = w[i - 16] + s0 + w[i - 7] + s1 | 0;
    }
    let a = state[0] | 0;
    let b = state[1] | 0;
    let c = state[2] | 0;
    let d = state[3] | 0;
    let e = state[4] | 0;
    let f = state[5] | 0;
    let g = state[6] | 0;
    let h = state[7] | 0;
    for (let i = 0; i < 64; i++) {
      const S1 = (e >>> 6 | e << 26) ^ (e >>> 11 | e << 21) ^ (e >>> 25 | e << 7);
      const ch = e & f ^ ~e & g;
      const temp1 = h + S1 + ch + SHA256_K[i] + w[i] | 0;
      const S0 = (a >>> 2 | a << 30) ^ (a >>> 13 | a << 19) ^ (a >>> 22 | a << 10);
      const maj = a & b ^ a & c ^ b & c;
      const temp2 = S0 + maj | 0;
      h = g;
      g = f;
      f = e;
      e = d + temp1 | 0;
      d = c;
      c = b;
      b = a;
      a = temp1 + temp2 | 0;
    }
    state[0] = state[0] + a >>> 0;
    state[1] = state[1] + b >>> 0;
    state[2] = state[2] + c >>> 0;
    state[3] = state[3] + d >>> 0;
    state[4] = state[4] + e >>> 0;
    state[5] = state[5] + f >>> 0;
    state[6] = state[6] + g >>> 0;
    state[7] = state[7] + h >>> 0;
  }
  sha256CompressBlock(state, block, offset) {
    const w = this.shaW;
    for (let i = 0; i < 16; i++) {
      const idx = offset + i * 4;
      w[i] = (block[idx] << 24 | block[idx + 1] << 16 | block[idx + 2] << 8 | block[idx + 3]) >>> 0;
    }
    this.sha256CompressWords(state);
  }
  sha256FinalizeStateOnly(state, tail, tailLen, totalBits) {
    const pad = this.shaPadBuf;
    const totalPadLen = tailLen < 56 ? 64 : 128;
    pad.fill(0, tailLen + 1, totalPadLen - 8);
    for (let i = 0; i < tailLen; i++) pad[i] = tail[i];
    pad[tailLen] = 128;
    const bitHi = Math.floor(totalBits / 4294967296) >>> 0;
    const bitLo = totalBits >>> 0;
    pad[totalPadLen - 8] = bitHi >>> 24 & 255;
    pad[totalPadLen - 7] = bitHi >>> 16 & 255;
    pad[totalPadLen - 6] = bitHi >>> 8 & 255;
    pad[totalPadLen - 5] = bitHi & 255;
    pad[totalPadLen - 4] = bitLo >>> 24 & 255;
    pad[totalPadLen - 3] = bitLo >>> 16 & 255;
    pad[totalPadLen - 2] = bitLo >>> 8 & 255;
    pad[totalPadLen - 1] = bitLo & 255;
    this.sha256CompressBlock(state, pad, 0);
    if (totalPadLen === 128) this.sha256CompressBlock(state, pad, 64);
  }
  sha256Finalize(state, tail, tailLen, totalBits, out) {
    this.sha256FinalizeStateOnly(state, tail, tailLen, totalBits);
    for (let i = 0; i < 8; i++) {
      const v = state[i];
      out[i * 4] = v >>> 24 & 255;
      out[i * 4 + 1] = v >>> 16 & 255;
      out[i * 4 + 2] = v >>> 8 & 255;
      out[i * 4 + 3] = v & 255;
    }
  }
  sha256Buf(data, out) {
    const st = this.shaState;
    if (data.length === 80) {
      let matched = this.hasCachedHdr;
      if (matched) {
        const cp = this.cachedHdrPrefix;
        for (let i = 0; i < 64; i++) {
          if (data[i] !== cp[i]) {
            matched = false;
            break;
          }
        }
      }
      if (!matched) {
        st.set(SHA256_IV);
        this.sha256CompressBlock(st, data, 0);
        this.cachedHdrPrefix.set(data.subarray(0, 64));
        this.cachedHdrMidstate.set(st);
        this.hasCachedHdr = true;
      } else {
        st.set(this.cachedHdrMidstate);
      }
      this.sha256Finalize(st, data.subarray(64, 80), 16, 640, out);
      return;
    }
    st.set(SHA256_IV);
    let offset = 0;
    while (offset + 64 <= data.length) {
      this.sha256CompressBlock(st, data, offset);
      offset += 64;
    }
    this.sha256Finalize(st, data.subarray(offset), data.length - offset, data.length * 8, out);
  }
  hmacSha256TwoPart(key, msg1, msg2, out) {
    const ipad = this.hmacIpad;
    const opad = this.hmacOpad;
    if (key.length > 64) {
      this.sha256Buf(key, this.hmacTmp);
      for (let i = 0; i < 32; i++) {
        ipad[i] = this.hmacTmp[i] ^ 54;
        opad[i] = this.hmacTmp[i] ^ 92;
      }
      for (let i = 32; i < 64; i++) {
        ipad[i] = 54;
        opad[i] = 92;
      }
    } else {
      for (let i = 0; i < key.length; i++) {
        ipad[i] = key[i] ^ 54;
        opad[i] = key[i] ^ 92;
      }
      for (let i = key.length; i < 64; i++) {
        ipad[i] = 54;
        opad[i] = 92;
      }
    }
    const st = this.shaState;
    st.set(SHA256_IV);
    this.sha256CompressBlock(st, ipad, 0);
    const totalMsgLen = msg1.length + msg2.length;
    const tail = this.hmacTail;
    let tailLen = 0;
    const feed = (src) => {
      let off = 0;
      if (tailLen > 0) {
        const need = 64 - tailLen;
        if (src.length < need) {
          tail.set(src, tailLen);
          tailLen += src.length;
          return;
        }
        tail.set(src.subarray(0, need), tailLen);
        this.sha256CompressBlock(st, tail, 0);
        tailLen = 0;
        off = need;
      }
      while (off + 64 <= src.length) {
        this.sha256CompressBlock(st, src, off);
        off += 64;
      }
      if (off < src.length) {
        tail.set(src.subarray(off), 0);
        tailLen = src.length - off;
      }
    };
    feed(msg1);
    if (msg2.length > 0) feed(msg2);
    this.sha256Finalize(st, tail, tailLen, (64 + totalMsgLen) * 8, this.hmacTmp);
    st.set(SHA256_IV);
    this.sha256CompressBlock(st, opad, 0);
    this.sha256Finalize(st, this.hmacTmp, 32, (64 + 32) * 8, out);
  }
  pbkdf2Sha256Iter1(passwd, salt, dk) {
    const ipad = this.hmacIpad;
    const opad = this.hmacOpad;
    if (passwd.length > 64) {
      this.sha256Buf(passwd, this.hmacTmp);
      for (let i = 0; i < 32; i++) {
        ipad[i] = this.hmacTmp[i] ^ 54;
        opad[i] = this.hmacTmp[i] ^ 92;
      }
      for (let i = 32; i < 64; i++) {
        ipad[i] = 54;
        opad[i] = 92;
      }
    } else {
      for (let i = 0; i < passwd.length; i++) {
        ipad[i] = passwd[i] ^ 54;
        opad[i] = passwd[i] ^ 92;
      }
      for (let i = passwd.length; i < 64; i++) {
        ipad[i] = 54;
        opad[i] = 92;
      }
    }
    const innerMid = this.hmacInnerMid;
    innerMid.set(SHA256_IV);
    this.sha256CompressBlock(innerMid, ipad, 0);
    const outerMid = this.hmacOuterMid;
    outerMid.set(SHA256_IV);
    this.sha256CompressBlock(outerMid, opad, 0);
    let saltOff = 0;
    while (saltOff + 64 <= salt.length) {
      this.sha256CompressBlock(innerMid, salt, saltOff);
      saltOff += 64;
    }
    const saltRemLen = salt.length - saltOff;
    const totalInnerBits = (64 + salt.length + 4) * 8;
    const tail = this.hmacTail;
    const blocks = Math.ceil(dk.length / 32);
    const idxBuf = this.pbkdfSaltIdx;
    const st = this.shaState;
    const w = this.shaW;
    if (saltRemLen < 52) {
      const pad = this.shaPadBuf;
      pad.fill(0, 0, 64);
      for (let k = 0; k < saltRemLen; k++) pad[k] = salt[saltOff + k];
      pad[saltRemLen + 4] = 128;
      const bitHi = Math.floor(totalInnerBits / 4294967296) >>> 0;
      const bitLo = totalInnerBits >>> 0;
      pad[56] = bitHi >>> 24 & 255;
      pad[57] = bitHi >>> 16 & 255;
      pad[58] = bitHi >>> 8 & 255;
      pad[59] = bitHi & 255;
      pad[60] = bitLo >>> 24 & 255;
      pad[61] = bitLo >>> 16 & 255;
      pad[62] = bitLo >>> 8 & 255;
      pad[63] = bitLo & 255;
      for (let i = 1; i <= blocks; i++) {
        pad[saltRemLen] = i >>> 24 & 255;
        pad[saltRemLen + 1] = i >>> 16 & 255;
        pad[saltRemLen + 2] = i >>> 8 & 255;
        pad[saltRemLen + 3] = i & 255;
        st.set(innerMid);
        this.sha256CompressBlock(st, pad, 0);
        for (let j = 0; j < 8; j++) w[j] = st[j];
        w[8] = 2147483648;
        w[9] = 0;
        w[10] = 0;
        w[11] = 0;
        w[12] = 0;
        w[13] = 0;
        w[14] = 0;
        w[15] = 768;
        st.set(outerMid);
        this.sha256CompressWords(st);
        const outOff = (i - 1) * 32;
        const fullWords = Math.min(8, dk.length - outOff >>> 2);
        for (let j = 0; j < fullWords; j++) {
          const v = st[j];
          const p = outOff + j * 4;
          dk[p] = v >>> 24 & 255;
          dk[p + 1] = v >>> 16 & 255;
          dk[p + 2] = v >>> 8 & 255;
          dk[p + 3] = v & 255;
        }
        const remBytes = Math.min(32, dk.length - outOff) - fullWords * 4;
        if (remBytes > 0) {
          const v = st[fullWords];
          const p = outOff + fullWords * 4;
          for (let b = 0; b < remBytes; b++) {
            dk[p + b] = v >>> 24 - b * 8 & 255;
          }
        }
      }
      return;
    }
    for (let i = 1; i <= blocks; i++) {
      idxBuf[0] = i >>> 24 & 255;
      idxBuf[1] = i >>> 16 & 255;
      idxBuf[2] = i >>> 8 & 255;
      idxBuf[3] = i & 255;
      st.set(innerMid);
      for (let k = 0; k < saltRemLen; k++) tail[k] = salt[saltOff + k];
      let tailLen = saltRemLen;
      if (tailLen + 4 >= 64) {
        const take = 64 - tailLen;
        for (let k = 0; k < take; k++) tail[tailLen + k] = idxBuf[k];
        this.sha256CompressBlock(st, tail, 0);
        const rem = 4 - take;
        for (let k = 0; k < rem; k++) tail[k] = idxBuf[take + k];
        tailLen = rem;
      } else {
        for (let k = 0; k < 4; k++) tail[tailLen + k] = idxBuf[k];
        tailLen += 4;
      }
      this.sha256FinalizeStateOnly(st, tail, tailLen, totalInnerBits);
      for (let j = 0; j < 8; j++) w[j] = st[j];
      w[8] = 2147483648;
      w[9] = 0;
      w[10] = 0;
      w[11] = 0;
      w[12] = 0;
      w[13] = 0;
      w[14] = 0;
      w[15] = 768;
      st.set(outerMid);
      this.sha256CompressWords(st);
      const outOff = (i - 1) * 32;
      const fullWords = Math.min(8, dk.length - outOff >>> 2);
      for (let j = 0; j < fullWords; j++) {
        const v = st[j];
        const p = outOff + j * 4;
        dk[p] = v >>> 24 & 255;
        dk[p + 1] = v >>> 16 & 255;
        dk[p + 2] = v >>> 8 & 255;
        dk[p + 3] = v & 255;
      }
      const remBytes = Math.min(32, dk.length - outOff) - fullWords * 4;
      if (remBytes > 0) {
        const v = st[fullWords];
        const p = outOff + fullWords * 4;
        for (let b = 0; b < remBytes; b++) {
          dk[p + b] = v >>> 24 - b * 8 & 255;
        }
      }
    }
  }
  salsa20(B, bOff, rounds) {
    const x = this.salsaX;
    for (let i = 0; i < 16; i++) x[i * 5 & 15] = B[bOff + i];
    let x0 = x[0] | 0, x1 = x[1] | 0, x2 = x[2] | 0, x3 = x[3] | 0;
    let x4 = x[4] | 0, x5 = x[5] | 0, x6 = x[6] | 0, x7 = x[7] | 0;
    let x8 = x[8] | 0, x9 = x[9] | 0, x10 = x[10] | 0, x11 = x[11] | 0;
    let x12 = x[12] | 0, x13 = x[13] | 0, x14 = x[14] | 0, x15 = x[15] | 0;
    for (let i = 0; i < rounds; i += 2) {
      let t;
      t = x0 + x12 | 0;
      x4 ^= t << 7 | t >>> 25;
      t = x4 + x0 | 0;
      x8 ^= t << 9 | t >>> 23;
      t = x8 + x4 | 0;
      x12 ^= t << 13 | t >>> 19;
      t = x12 + x8 | 0;
      x0 ^= t << 18 | t >>> 14;
      t = x5 + x1 | 0;
      x9 ^= t << 7 | t >>> 25;
      t = x9 + x5 | 0;
      x13 ^= t << 9 | t >>> 23;
      t = x13 + x9 | 0;
      x1 ^= t << 13 | t >>> 19;
      t = x1 + x13 | 0;
      x5 ^= t << 18 | t >>> 14;
      t = x10 + x6 | 0;
      x14 ^= t << 7 | t >>> 25;
      t = x14 + x10 | 0;
      x2 ^= t << 9 | t >>> 23;
      t = x2 + x14 | 0;
      x6 ^= t << 13 | t >>> 19;
      t = x6 + x2 | 0;
      x10 ^= t << 18 | t >>> 14;
      t = x15 + x11 | 0;
      x3 ^= t << 7 | t >>> 25;
      t = x3 + x15 | 0;
      x7 ^= t << 9 | t >>> 23;
      t = x7 + x3 | 0;
      x11 ^= t << 13 | t >>> 19;
      t = x11 + x7 | 0;
      x15 ^= t << 18 | t >>> 14;
      t = x0 + x3 | 0;
      x1 ^= t << 7 | t >>> 25;
      t = x1 + x0 | 0;
      x2 ^= t << 9 | t >>> 23;
      t = x2 + x1 | 0;
      x3 ^= t << 13 | t >>> 19;
      t = x3 + x2 | 0;
      x0 ^= t << 18 | t >>> 14;
      t = x5 + x4 | 0;
      x6 ^= t << 7 | t >>> 25;
      t = x6 + x5 | 0;
      x7 ^= t << 9 | t >>> 23;
      t = x7 + x6 | 0;
      x4 ^= t << 13 | t >>> 19;
      t = x4 + x7 | 0;
      x5 ^= t << 18 | t >>> 14;
      t = x10 + x9 | 0;
      x11 ^= t << 7 | t >>> 25;
      t = x11 + x10 | 0;
      x8 ^= t << 9 | t >>> 23;
      t = x8 + x11 | 0;
      x9 ^= t << 13 | t >>> 19;
      t = x9 + x8 | 0;
      x10 ^= t << 18 | t >>> 14;
      t = x15 + x14 | 0;
      x12 ^= t << 7 | t >>> 25;
      t = x12 + x15 | 0;
      x13 ^= t << 9 | t >>> 23;
      t = x13 + x12 | 0;
      x14 ^= t << 13 | t >>> 19;
      t = x14 + x13 | 0;
      x15 ^= t << 18 | t >>> 14;
    }
    x[0] = x0;
    x[1] = x1;
    x[2] = x2;
    x[3] = x3;
    x[4] = x4;
    x[5] = x5;
    x[6] = x6;
    x[7] = x7;
    x[8] = x8;
    x[9] = x9;
    x[10] = x10;
    x[11] = x11;
    x[12] = x12;
    x[13] = x13;
    x[14] = x14;
    x[15] = x15;
    for (let i = 0; i < 16; i++) {
      B[bOff + i] = B[bOff + i] + x[i * 5 & 15] >>> 0;
    }
  }
  blockmixSalsa(B, rounds) {
    const X = this.salsaB;
    for (let i = 0; i < 16; i++) X[i] = B[16 + i];
    for (let i = 0; i < 2; i++) {
      const off = i * 16;
      for (let k = 0; k < 16; k++) X[k] = (X[k] ^ B[off + k]) >>> 0;
      this.salsa20(X, 0, rounds);
      for (let k = 0; k < 16; k++) B[off + k] = X[k];
    }
  }
  pwxformV1(B) {
    const S = this.S;
    let sOff0 = this.sOff0;
    let sOff1 = this.sOff1;
    let sOff2 = this.sOff2;
    const sMask = this.sMask;
    let w = this.pwxW;
    let b0 = B[0], b1 = B[1], b2 = B[2], b3 = B[3];
    let b4 = B[4], b5 = B[5], b6 = B[6], b7 = B[7];
    let b8 = B[8], b9 = B[9], b10 = B[10], b11 = B[11];
    let b12 = B[12], b13 = B[13], b14 = B[14], b15 = B[15];
    for (let i = 0; i < 3; i++) {
      {
        const p0Word = (b0 & sMask) >>> 2;
        const p1Word = (b1 & sMask) >>> 2;
        {
          const aLo = b1 & 65535, aHi = b1 >>> 16;
          const bLo = b0 & 65535, bHi = b0 >>> 16;
          const p0 = Math.imul(aLo, bLo) >>> 0;
          const p1 = Math.imul(aLo, bHi) >>> 0;
          const p2 = Math.imul(aHi, bLo) >>> 0;
          const p3 = Math.imul(aHi, bHi) >>> 0;
          const mid = (p0 >>> 16) + (p1 & 65535) + (p2 & 65535);
          const prodLo = Math.imul(b1, b0) >>> 0;
          const prodHi = p3 + (p1 >>> 16) + (p2 >>> 16) + (mid >>> 16) >>> 0;
          const s0Idx = sOff0 + p0Word;
          const s1Idx = sOff1 + p1Word;
          const sumLo = prodLo + S[s0Idx];
          const carry = sumLo >= 4294967296 ? 1 : 0;
          b0 = (sumLo >>> 0 ^ S[s1Idx]) >>> 0;
          b1 = (prodHi + S[s0Idx + 1] + carry >>> 0 ^ S[s1Idx + 1]) >>> 0;
        }
        {
          const aLo = b3 & 65535, aHi = b3 >>> 16;
          const bLo = b2 & 65535, bHi = b2 >>> 16;
          const p0 = Math.imul(aLo, bLo) >>> 0;
          const p1 = Math.imul(aLo, bHi) >>> 0;
          const p2 = Math.imul(aHi, bLo) >>> 0;
          const p3 = Math.imul(aHi, bHi) >>> 0;
          const mid = (p0 >>> 16) + (p1 & 65535) + (p2 & 65535);
          const prodLo = Math.imul(b3, b2) >>> 0;
          const prodHi = p3 + (p1 >>> 16) + (p2 >>> 16) + (mid >>> 16) >>> 0;
          const s0Idx = sOff0 + p0Word + 2;
          const s1Idx = sOff1 + p1Word + 2;
          const sumLo = prodLo + S[s0Idx];
          const carry = sumLo >= 4294967296 ? 1 : 0;
          b2 = (sumLo >>> 0 ^ S[s1Idx]) >>> 0;
          b3 = (prodHi + S[s0Idx + 1] + carry >>> 0 ^ S[s1Idx + 1]) >>> 0;
        }
        const ws = sOff0 + w * 2;
        S[ws] = b0;
        S[ws + 1] = b1;
        S[ws + 2] = b2;
        S[ws + 3] = b3;
      }
      {
        const p0Word = (b4 & sMask) >>> 2;
        const p1Word = (b5 & sMask) >>> 2;
        {
          const aLo = b5 & 65535, aHi = b5 >>> 16;
          const bLo = b4 & 65535, bHi = b4 >>> 16;
          const p0 = Math.imul(aLo, bLo) >>> 0;
          const p1 = Math.imul(aLo, bHi) >>> 0;
          const p2 = Math.imul(aHi, bLo) >>> 0;
          const p3 = Math.imul(aHi, bHi) >>> 0;
          const mid = (p0 >>> 16) + (p1 & 65535) + (p2 & 65535);
          const prodLo = Math.imul(b5, b4) >>> 0;
          const prodHi = p3 + (p1 >>> 16) + (p2 >>> 16) + (mid >>> 16) >>> 0;
          const s0Idx = sOff0 + p0Word;
          const s1Idx = sOff1 + p1Word;
          const sumLo = prodLo + S[s0Idx];
          const carry = sumLo >= 4294967296 ? 1 : 0;
          b4 = (sumLo >>> 0 ^ S[s1Idx]) >>> 0;
          b5 = (prodHi + S[s0Idx + 1] + carry >>> 0 ^ S[s1Idx + 1]) >>> 0;
        }
        {
          const aLo = b7 & 65535, aHi = b7 >>> 16;
          const bLo = b6 & 65535, bHi = b6 >>> 16;
          const p0 = Math.imul(aLo, bLo) >>> 0;
          const p1 = Math.imul(aLo, bHi) >>> 0;
          const p2 = Math.imul(aHi, bLo) >>> 0;
          const p3 = Math.imul(aHi, bHi) >>> 0;
          const mid = (p0 >>> 16) + (p1 & 65535) + (p2 & 65535);
          const prodLo = Math.imul(b7, b6) >>> 0;
          const prodHi = p3 + (p1 >>> 16) + (p2 >>> 16) + (mid >>> 16) >>> 0;
          const s0Idx = sOff0 + p0Word + 2;
          const s1Idx = sOff1 + p1Word + 2;
          const sumLo = prodLo + S[s0Idx];
          const carry = sumLo >= 4294967296 ? 1 : 0;
          b6 = (sumLo >>> 0 ^ S[s1Idx]) >>> 0;
          b7 = (prodHi + S[s0Idx + 1] + carry >>> 0 ^ S[s1Idx + 1]) >>> 0;
        }
        const ws = sOff1 + w * 2;
        S[ws] = b4;
        S[ws + 1] = b5;
        S[ws + 2] = b6;
        S[ws + 3] = b7;
        w += 2;
      }
      {
        const p0Word = (b8 & sMask) >>> 2;
        const p1Word = (b9 & sMask) >>> 2;
        {
          const aLo = b9 & 65535, aHi = b9 >>> 16;
          const bLo = b8 & 65535, bHi = b8 >>> 16;
          const p0 = Math.imul(aLo, bLo) >>> 0;
          const p1 = Math.imul(aLo, bHi) >>> 0;
          const p2 = Math.imul(aHi, bLo) >>> 0;
          const p3 = Math.imul(aHi, bHi) >>> 0;
          const mid = (p0 >>> 16) + (p1 & 65535) + (p2 & 65535);
          const prodLo = Math.imul(b9, b8) >>> 0;
          const prodHi = p3 + (p1 >>> 16) + (p2 >>> 16) + (mid >>> 16) >>> 0;
          const s0Idx = sOff0 + p0Word;
          const s1Idx = sOff1 + p1Word;
          const sumLo = prodLo + S[s0Idx];
          const carry = sumLo >= 4294967296 ? 1 : 0;
          b8 = (sumLo >>> 0 ^ S[s1Idx]) >>> 0;
          b9 = (prodHi + S[s0Idx + 1] + carry >>> 0 ^ S[s1Idx + 1]) >>> 0;
        }
        {
          const aLo = b11 & 65535, aHi = b11 >>> 16;
          const bLo = b10 & 65535, bHi = b10 >>> 16;
          const p0 = Math.imul(aLo, bLo) >>> 0;
          const p1 = Math.imul(aLo, bHi) >>> 0;
          const p2 = Math.imul(aHi, bLo) >>> 0;
          const p3 = Math.imul(aHi, bHi) >>> 0;
          const mid = (p0 >>> 16) + (p1 & 65535) + (p2 & 65535);
          const prodLo = Math.imul(b11, b10) >>> 0;
          const prodHi = p3 + (p1 >>> 16) + (p2 >>> 16) + (mid >>> 16) >>> 0;
          const s0Idx = sOff0 + p0Word + 2;
          const s1Idx = sOff1 + p1Word + 2;
          const sumLo = prodLo + S[s0Idx];
          const carry = sumLo >= 4294967296 ? 1 : 0;
          b10 = (sumLo >>> 0 ^ S[s1Idx]) >>> 0;
          b11 = (prodHi + S[s0Idx + 1] + carry >>> 0 ^ S[s1Idx + 1]) >>> 0;
        }
        if (i === 0) {
          const ws = sOff0 + w * 2;
          S[ws] = b8;
          S[ws + 1] = b9;
          S[ws + 2] = b10;
          S[ws + 3] = b11;
        }
      }
      {
        const p0Word = (b12 & sMask) >>> 2;
        const p1Word = (b13 & sMask) >>> 2;
        {
          const aLo = b13 & 65535, aHi = b13 >>> 16;
          const bLo = b12 & 65535, bHi = b12 >>> 16;
          const p0 = Math.imul(aLo, bLo) >>> 0;
          const p1 = Math.imul(aLo, bHi) >>> 0;
          const p2 = Math.imul(aHi, bLo) >>> 0;
          const p3 = Math.imul(aHi, bHi) >>> 0;
          const mid = (p0 >>> 16) + (p1 & 65535) + (p2 & 65535);
          const prodLo = Math.imul(b13, b12) >>> 0;
          const prodHi = p3 + (p1 >>> 16) + (p2 >>> 16) + (mid >>> 16) >>> 0;
          const s0Idx = sOff0 + p0Word;
          const s1Idx = sOff1 + p1Word;
          const sumLo = prodLo + S[s0Idx];
          const carry = sumLo >= 4294967296 ? 1 : 0;
          b12 = (sumLo >>> 0 ^ S[s1Idx]) >>> 0;
          b13 = (prodHi + S[s0Idx + 1] + carry >>> 0 ^ S[s1Idx + 1]) >>> 0;
        }
        {
          const aLo = b15 & 65535, aHi = b15 >>> 16;
          const bLo = b14 & 65535, bHi = b14 >>> 16;
          const p0 = Math.imul(aLo, bLo) >>> 0;
          const p1 = Math.imul(aLo, bHi) >>> 0;
          const p2 = Math.imul(aHi, bLo) >>> 0;
          const p3 = Math.imul(aHi, bHi) >>> 0;
          const mid = (p0 >>> 16) + (p1 & 65535) + (p2 & 65535);
          const prodLo = Math.imul(b15, b14) >>> 0;
          const prodHi = p3 + (p1 >>> 16) + (p2 >>> 16) + (mid >>> 16) >>> 0;
          const s0Idx = sOff0 + p0Word + 2;
          const s1Idx = sOff1 + p1Word + 2;
          const sumLo = prodLo + S[s0Idx];
          const carry = sumLo >= 4294967296 ? 1 : 0;
          b14 = (sumLo >>> 0 ^ S[s1Idx]) >>> 0;
          b15 = (prodHi + S[s0Idx + 1] + carry >>> 0 ^ S[s1Idx + 1]) >>> 0;
        }
        if (i === 0) {
          const ws = sOff1 + w * 2;
          S[ws] = b12;
          S[ws + 1] = b13;
          S[ws + 2] = b14;
          S[ws + 3] = b15;
          w += 2;
        }
      }
    }
    B[0] = b0;
    B[1] = b1;
    B[2] = b2;
    B[3] = b3;
    B[4] = b4;
    B[5] = b5;
    B[6] = b6;
    B[7] = b7;
    B[8] = b8;
    B[9] = b9;
    B[10] = b10;
    B[11] = b11;
    B[12] = b12;
    B[13] = b13;
    B[14] = b14;
    B[15] = b15;
    this.sOff0 = sOff2;
    this.sOff2 = sOff1;
    this.sOff1 = sOff0;
    this.pwxW = w & (1 << this.sWidth) * PWXsimple - 1;
  }
  pwxform(B) {
    const S = this.S;
    const sOff0 = this.sOff0;
    const sOff1 = this.sOff1;
    const sMask = this.sMask;
    let w = this.pwxW;
    const rounds = this.pwxRounds;
    const isV1 = this.version !== 5;
    for (let i = 0; i < rounds; i++) {
      for (let j = 0; j < PWXgather; j++) {
        const jBase = j * 4;
        const x0l = B[jBase];
        const x0h = B[jBase + 1];
        const p0Word = (x0l & sMask) >>> 2;
        const p1Word = (x0h & sMask) >>> 2;
        for (let k = 0; k < PWXsimple; k++) {
          const bIdx = jBase + k * 2;
          const xl = B[bIdx];
          const xh = B[bIdx + 1];
          const aLo = xh & 65535;
          const aHi = xh >>> 16;
          const bLo = xl & 65535;
          const bHi = xl >>> 16;
          const p0 = aLo * bLo;
          const p1 = aLo * bHi;
          const p2 = aHi * bLo;
          const p3 = aHi * bHi;
          const mid = (p0 >>> 16) + (p1 & 65535) + (p2 & 65535);
          const prodLo = Math.imul(xh, xl) >>> 0;
          const prodHi = p3 + (p1 >>> 16) + (p2 >>> 16) + (mid >>> 16) >>> 0;
          const s0Idx = sOff0 + p0Word + k * 2;
          const s1Idx = sOff1 + p1Word + k * 2;
          const s0Lo = S[s0Idx];
          const s0Hi = S[s0Idx + 1];
          const sumLo = prodLo + s0Lo;
          const carry = sumLo >= 4294967296 ? 1 : 0;
          const lo = sumLo >>> 0 ^ S[s1Idx];
          const hi = prodHi + s0Hi + carry >>> 0 ^ S[s1Idx + 1];
          B[bIdx] = lo;
          B[bIdx + 1] = hi;
        }
        if (isV1 && (i === 0 || j < 2)) {
          if (j & 1) {
            for (let k = 0; k < PWXsimple; k++) {
              const sIdx = sOff1 + w * 2;
              const bIdx = jBase + k * 2;
              S[sIdx] = B[bIdx];
              S[sIdx + 1] = B[bIdx + 1];
              w++;
            }
          } else {
            for (let k = 0; k < PWXsimple; k++) {
              const sIdx = sOff0 + (w + k) * 2;
              const bIdx = jBase + k * 2;
              S[sIdx] = B[bIdx];
              S[sIdx + 1] = B[bIdx + 1];
            }
          }
        }
      }
    }
    if (isV1) {
      this.sOff0 = this.sOff2;
      this.sOff2 = this.sOff1;
      this.sOff1 = sOff0;
      this.pwxW = w & (1 << this.sWidth) * PWXsimple - 1;
    }
  }
  blockmixPwxform(B, bOff, r) {
    const X = this.pwxBlock;
    const r1 = 128 * r / PWXbytes;
    const lastOff = bOff + (r1 - 1) * PWXwords;
    for (let k = 0; k < PWXwords; k++) X[k] = B[lastOff + k];
    if (this.version !== 5) {
      for (let i2 = 0; i2 < r1; i2++) {
        const curOff = bOff + i2 * PWXwords;
        if (r1 > 1) {
          for (let k = 0; k < PWXwords; k++) X[k] ^= B[curOff + k];
        }
        this.pwxformV1(X);
        for (let k = 0; k < PWXwords; k++) B[curOff + k] = X[k];
      }
    } else {
      for (let i2 = 0; i2 < r1; i2++) {
        const curOff = bOff + i2 * PWXwords;
        if (r1 > 1) {
          for (let k = 0; k < PWXwords; k++) X[k] ^= B[curOff + k];
        }
        this.pwxform(X);
        for (let k = 0; k < PWXwords; k++) B[curOff + k] = X[k];
      }
    }
    let i = (r1 - 1) * PWXbytes >> 6;
    this.salsa20(B, bOff + i * 16, this.salsa20Rounds);
    for (i++; i < 2 * r; i++) {
      const cur = bOff + i * 16;
      const prev = cur - 16;
      for (let k = 0; k < 16; k++) B[cur + k] ^= B[prev + k];
      this.salsa20(B, cur, this.salsa20Rounds);
    }
  }
  static wrap(x, i) {
    let n = i;
    let y;
    while ((y = n & n - 1) !== 0) n = y;
    return (x & n - 1) + (i - n) >>> 0;
  }
  smix1(r, N, V, isSInit) {
    const B = this.BBytes;
    const X = this.X;
    const s = 32 * r;
    for (let k = 0; k < 2 * r; k++) {
      for (let i = 0; i < 16; i++) {
        const bPos = (k * 16 + (i * 5 & 15)) * 4;
        X[k * 16 + i] = (B[bPos] | B[bPos + 1] << 8 | B[bPos + 2] << 16 | B[bPos + 3] << 24) >>> 0;
      }
    }
    if (this.version !== 5) {
      for (let k = 1; k < r; k++) {
        const dst = k * 32;
        const src = dst - 32;
        for (let m = 0; m < 32; m++) X[dst + m] = X[src + m];
        this.blockmixPwxform(X, dst, 1);
      }
    }
    const intIdx = (2 * r - 1) * 16;
    const xSub = X.subarray(0, s);
    for (let i = 0; i < N; i++) {
      const vOff = i * s;
      V.set(xSub, vOff);
      if (i > 1) {
        const j = _YespowerWorkspace.wrap(X[intIdx], i);
        const vjOff = j * s;
        for (let m = 0; m < s; m += 8) {
          X[m] ^= V[vjOff + m];
          X[m + 1] ^= V[vjOff + m + 1];
          X[m + 2] ^= V[vjOff + m + 2];
          X[m + 3] ^= V[vjOff + m + 3];
          X[m + 4] ^= V[vjOff + m + 4];
          X[m + 5] ^= V[vjOff + m + 5];
          X[m + 6] ^= V[vjOff + m + 6];
          X[m + 7] ^= V[vjOff + m + 7];
        }
      }
      if (!isSInit) {
        this.blockmixPwxform(X, 0, r);
      } else {
        this.blockmixSalsa(X, this.salsa20Rounds);
      }
    }
    for (let k = 0; k < 2 * r; k++) {
      for (let i = 0; i < 16; i++) {
        const v = X[k * 16 + i];
        const bPos = (k * 16 + (i * 5 & 15)) * 4;
        B[bPos] = v & 255;
        B[bPos + 1] = v >>> 8 & 255;
        B[bPos + 2] = v >>> 16 & 255;
        B[bPos + 3] = v >>> 24 & 255;
      }
    }
  }
  smix2(r, N, Nloop, V) {
    const B = this.BBytes;
    const X = this.X;
    const s = 32 * r;
    const nMask = N - 1;
    const intIdx = (2 * r - 1) * 16;
    for (let k = 0; k < 2 * r; k++) {
      for (let i = 0; i < 16; i++) {
        const bPos = (k * 16 + (i * 5 & 15)) * 4;
        X[k * 16 + i] = (B[bPos] | B[bPos + 1] << 8 | B[bPos + 2] << 16 | B[bPos + 3] << 24) >>> 0;
      }
    }
    const writeBack = Nloop !== 2;
    const xSub = X.subarray(0, s);
    for (let i = 0; i < Nloop; i++) {
      const j = X[intIdx] & nMask;
      const vjOff = j * s;
      for (let m = 0; m < s; m += 8) {
        X[m] ^= V[vjOff + m];
        X[m + 1] ^= V[vjOff + m + 1];
        X[m + 2] ^= V[vjOff + m + 2];
        X[m + 3] ^= V[vjOff + m + 3];
        X[m + 4] ^= V[vjOff + m + 4];
        X[m + 5] ^= V[vjOff + m + 5];
        X[m + 6] ^= V[vjOff + m + 6];
        X[m + 7] ^= V[vjOff + m + 7];
      }
      if (writeBack) {
        V.set(xSub, vjOff);
      }
      this.blockmixPwxform(X, 0, r);
    }
    for (let k = 0; k < 2 * r; k++) {
      for (let i = 0; i < 16; i++) {
        const v = X[k * 16 + i];
        const bPos = (k * 16 + (i * 5 & 15)) * 4;
        B[bPos] = v & 255;
        B[bPos + 1] = v >>> 8 & 255;
        B[bPos + 2] = v >>> 16 & 255;
        B[bPos + 3] = v >>> 24 & 255;
      }
    }
  }
  hash(src, params, dstOut) {
    const version = params.version;
    const N = params.N;
    const r = params.r;
    const bSize = 128 * r;
    const bWords = 32 * r;
    const vWords = bWords * N;
    this.version = version;
    if (version === 5) {
      this.salsa20Rounds = 8;
      this.pwxRounds = 6;
      this.sWidth = 8;
    } else {
      this.salsa20Rounds = 2;
      this.pwxRounds = 3;
      this.sWidth = 11;
    }
    const s1Bytes = (1 << this.sWidth) * PWXsimple * 8;
    const sBytes = (version === 5 ? 2 : 3) * s1Bytes;
    const s1Words = s1Bytes >>> 2;
    const sWords = sBytes >>> 2;
    this.sMask = ((1 << this.sWidth) - 1) * PWXsimple * 8;
    this.sOff0 = 0;
    this.sOff1 = s1Words;
    this.sOff2 = s1Words * 2;
    this.pwxW = 0;
    const useWasm = version === 10 && r <= 32 && N <= 2048 && this.wasmSmix !== null;
    let salt;
    if (version !== 5) {
      if (typeof params.pers === "string") {
        if (this.cachedPersStr !== params.pers) {
          this.cachedPersStr = params.pers;
          this.cachedPersBytes = new TextEncoder().encode(params.pers);
        }
        salt = this.cachedPersBytes;
      } else if (params.pers instanceof Uint8Array) {
        salt = params.pers;
      } else {
        salt = EMPTY_U8;
      }
    } else {
      salt = src;
    }
    let nLoopAll = Math.floor((N + 2) / 3);
    let nLoopRw = nLoopAll;
    nLoopAll = nLoopAll + 1 & ~1;
    if (version === 5) {
      nLoopRw &= ~1;
    } else {
      nLoopRw = nLoopRw + 1 & ~1;
    }
    const dst = dstOut ?? new Uint8Array(32);
    if (useWasm && src.length === 80 && salt.length <= 115 && (salt.length & 63) < 52 && this.wasmSmix.yespowerHashPrepared && this.wasmSmix.computeHeaderMidstate) {
      this.syncWasmPreparedInputs(src, salt);
      this.wasmSmix.yespowerHashPrepared(N, r, nLoopRw, nLoopAll - nLoopRw, sBytes >> 7, salt.length);
      dst.set(this.wasmSmix.memU8.subarray(PTR_OUT, PTR_OUT + 32));
      return dst;
    }
    if (!useWasm) {
      if (this.V.length < vWords) this.V = new Uint32Array(vWords);
      if (this.BBytes.length < bSize) this.BBytes = new Uint8Array(bSize);
      if (this.X.length < bWords) this.X = new Uint32Array(bWords);
      if (this.S.length < sWords) this.S = new Uint32Array(sWords);
    }
    let B;
    let bTail;
    if (useWasm) {
      if (!this.wasmBView || this.wasmBViewSize !== bSize) {
        this.wasmBView = this.wasmSmix.memU8.subarray(0, bSize);
        this.wasmBViewSize = bSize;
        this.wasmBTailView = this.wasmBView.subarray(bSize - 64, bSize);
      }
      B = this.wasmBView;
      bTail = this.wasmBTailView;
    } else {
      B = this.BBytes.subarray(0, bSize);
      bTail = B.subarray(bSize - 64, bSize);
    }
    this.sha256Buf(src, this.shaPass);
    this.pbkdf2Sha256Iter1(this.shaPass, salt, B);
    for (let i = 0; i < 32; i++) this.firstBlockCopy[i] = B[i];
    if (useWasm) {
      this.wasmSmix.smixAll(N, r, nLoopRw, nLoopAll - nLoopRw, sBytes >> 7);
    } else {
      this.smix1(1, sBytes >> 7, this.S, true);
      this.smix1(r, N, this.V, false);
      this.smix2(r, N, nLoopRw, this.V);
      this.smix2(r, N, nLoopAll - nLoopRw, this.V);
    }
    if (version === 5) {
      this.pbkdf2Sha256Iter1(this.firstBlockCopy, B, dst);
      if (params.pers) {
        const persBytes = typeof params.pers === "string" ? new TextEncoder().encode(params.pers) : params.pers;
        this.hmacSha256TwoPart(dst, persBytes, EMPTY_U8, this.shaPass);
        this.sha256Buf(this.shaPass, dst);
      }
    } else {
      this.hmacSha256TwoPart(bTail, this.firstBlockCopy, EMPTY_U8, dst);
    }
    return dst;
  }
  syncWasmPreparedInputs(hdr80, salt) {
    const wasm = this.wasmSmix;
    const mem = wasm.memU8;
    let midMatch = this.hasWasmHdrMid;
    if (midMatch) {
      const cp = this.wasmHdrMidPrefix;
      for (let i = 0; i < 64; i++) {
        if (hdr80[i] !== cp[i]) {
          midMatch = false;
          break;
        }
      }
    }
    mem.set(hdr80, PTR_HDR);
    if (!midMatch) {
      wasm.computeHeaderMidstate();
      this.wasmHdrMidPrefix.set(hdr80.subarray(0, 64));
      this.hasWasmHdrMid = true;
    }
    if (this.wasmPersRef !== salt || this.wasmPersLen !== salt.length) {
      if (salt.length > 0) mem.set(salt, PTR_PERS);
      this.wasmPersRef = salt;
      this.wasmPersLen = salt.length;
    }
  }
  /**
   * Executes a full batch of Yespower 1.0 hashes inside WASM SIMD when supported,
   * returning { matchedIndex, hashesDone, digestOut } without per-hash JS crossings.
   */
  mineBatch80(hdr80, params, startNonce, stride, count, targetBE, targetZeroBits, dstOut) {
    let salt;
    if (typeof params.pers === "string") {
      if (this.cachedPersStr !== params.pers) {
        this.cachedPersStr = params.pers;
        this.cachedPersBytes = new TextEncoder().encode(params.pers);
      }
      salt = this.cachedPersBytes;
    } else if (params.pers instanceof Uint8Array) {
      salt = params.pers;
    } else {
      salt = EMPTY_U8;
    }
    if (params.version === 10 && params.N <= 2048 && params.r <= 32 && hdr80.length === 80 && salt.length <= 115 && (salt.length & 63) < 52 && this.wasmSmix?.mineYespowerBatch && this.wasmSmix?.computeHeaderMidstate) {
      this.syncWasmPreparedInputs(hdr80, salt);
      if (targetBE && this.wasmTargetRef !== targetBE) {
        this.wasmSmix.memU8.set(targetBE, PTR_TARGET);
        this.wasmTargetRef = targetBE;
      }
      const s1Bytes = (1 << 11) * PWXsimple * 8;
      const sBytes = 3 * s1Bytes;
      let nLoopAll = Math.floor((params.N + 2) / 3);
      nLoopAll = nLoopAll + 1 & ~1;
      const nLoopRw = nLoopAll;
      const idx = this.wasmSmix.mineYespowerBatch(
        startNonce >>> 0,
        stride >>> 0,
        count >>> 0,
        params.N,
        params.r,
        nLoopRw,
        0,
        sBytes >> 7,
        salt.length,
        targetBE ? 1 : 0,
        targetZeroBits
      );
      if (idx >= 0) {
        dstOut.set(this.wasmSmix.memU8.subarray(PTR_OUT, PTR_OUT + 32));
        return { matchedIndex: idx, hashesDone: idx + 1 };
      }
      return { matchedIndex: -1, hashesDone: count };
    }
    let n = startNonce >>> 0;
    for (let i = 0; i < count; i++) {
      hdr80[76] = n & 255;
      hdr80[77] = n >>> 8 & 255;
      hdr80[78] = n >>> 16 & 255;
      hdr80[79] = n >>> 24 & 255;
      this.hash(hdr80, params, dstOut);
      const matched = targetBE !== null ? hashLEMeetsTargetBE(dstOut, targetBE) : countLeadingZeroBitsLE(dstOut) >= targetZeroBits;
      if (matched) {
        return { matchedIndex: i, hashesDone: i + 1 };
      }
      n = n + stride >>> 0;
    }
    return { matchedIndex: -1, hashesDone: count };
  }
};
var YESPOWER_DIFF1_NUM = 0x0000ffff00000000000000000000000000000000000000000000000000000000n;
function difficultyToTarget256BE(difficulty, diff1ShiftBits = 240) {
  const safeDiff = Number.isFinite(difficulty) && difficulty > 0 ? difficulty : 0.01;
  const scale = 1000000000n;
  const scaledDiff = BigInt(Math.max(1, Math.round(safeDiff * 1e9)));
  const base = diff1ShiftBits === 240 ? YESPOWER_DIFF1_NUM : 0x00000000ffff0000000000000000000000000000000000000000000000000000n;
  let target = base * scale / scaledDiff;
  const max256 = (1n << 256n) - 1n;
  if (target > max256) target = max256;
  const out = new Uint8Array(32);
  for (let i = 31; i >= 0; i--) {
    out[i] = Number(target & 0xffn);
    target >>= 8n;
  }
  return out;
}
function hashLEMeetsTargetBE(hashLE, targetBE) {
  const hMsw = (hashLE[31] << 24 | hashLE[30] << 16 | hashLE[29] << 8 | hashLE[28]) >>> 0;
  const tMsw = (targetBE[0] << 24 | targetBE[1] << 16 | targetBE[2] << 8 | targetBE[3]) >>> 0;
  if (hMsw > tMsw) return false;
  if (hMsw < tMsw) return true;
  for (let i = 4; i < 32; i++) {
    const hb = hashLE[31 - i];
    const tb = targetBE[i];
    if (hb < tb) return true;
    if (hb > tb) return false;
  }
  return true;
}
function countLeadingZeroBitsLE(hashLE) {
  let zeros = 0;
  for (let i = 31; i >= 0; i--) {
    const b = hashLE[i];
    if (b === 0) {
      zeros += 8;
    } else {
      zeros += Math.clz32(b) - 24;
      break;
    }
  }
  return zeros;
}
var YESPOWER_PERS = {
  SUGAR: new TextEncoder().encode(
    "Satoshi Nakamoto 31/Oct/2008 Proof-of-work is essentially one-CPU-one-vote"
  ),
  ADVC: new TextEncoder().encode("Let the quest begin")
};

// server-vps-miner.ts
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import net from "node:net";
import tls from "node:tls";
import path from "node:path";
import { execFile, execFileSync, spawn } from "node:child_process";
import { promisify } from "node:util";
import { Worker } from "node:worker_threads";
var execFileAsync = promisify(execFile);
var VALID_COINS = /* @__PURE__ */ new Set([
  "BTC",
  "LTC",
  "SUGAR",
  "ADVC",
  "VRSC",
  "DASH",
  "BCH",
  "CUSTOM"
]);
var VALID_ALGOS = /* @__PURE__ */ new Set([
  "yespower_advc",
  "yespower_sugar",
  "yespower_arm",
  "sha256d"
]);
var ZPOOL_PRESETS = {
  LTC: {
    host: "yespowerADVC.na.mine.zpool.ca",
    port: 6248,
    algo: "yespower_advc",
    passPrefix: "c=LTC,d=0.005"
  },
  BTC: {
    host: "yespowerADVC.na.mine.zpool.ca",
    port: 6248,
    algo: "yespower_advc",
    passPrefix: "c=BTC,d=0.005"
  },
  SUGAR: {
    host: "yespowerSUGAR.na.mine.zpool.ca",
    port: 6241,
    algo: "yespower_sugar",
    passPrefix: "c=SUGAR,d=0.005"
  },
  ADVC: {
    host: "yespowerADVC.na.mine.zpool.ca",
    port: 6248,
    algo: "yespower_advc",
    passPrefix: "c=ADVC,d=0.005"
  },
  VRSC: {
    host: "yespowerADVC.na.mine.zpool.ca",
    port: 6248,
    algo: "yespower_advc",
    passPrefix: "c=VRSC,d=0.005"
  },
  DASH: {
    host: "yespowerADVC.na.mine.zpool.ca",
    port: 6248,
    algo: "yespower_advc",
    passPrefix: "c=DASH,d=0.005"
  },
  BCH: {
    host: "yespowerADVC.na.mine.zpool.ca",
    port: 6248,
    algo: "yespower_advc",
    passPrefix: "c=BCH,d=0.005"
  }
};
var NODE_VPS_WORKER_CODE = `
const { parentPort, workerData } = require('node:worker_threads');

const { workerId, stride, wasmBytes, useSimd, persMap, initialAlgo, initialDuty } = workerData;

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const SHA256_IV = new Uint32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
]);

const PERS_SUGAR = Uint8Array.from((persMap && persMap.SUGAR) || []);
const PERS_ADVC = Uint8Array.from((persMap && persMap.ADVC) || []);
const PERS_EMPTY = new Uint8Array(0);

const shaW = new Uint32Array(64);
const shaState = new Uint32Array(8);
const hdrMidState = new Uint32Array(8);
const hdrPrefix = new Uint8Array(64);
let hasHdrMidstate = false;

const innerMid = new Uint32Array(8);
const outerMid = new Uint32Array(8);
const ipad = new Uint8Array(64);
const opad = new Uint8Array(64);
const padBuf = new Uint8Array(128);
const pbkdfTail = new Uint8Array(128);
const shaPass = new Uint8Array(32);
const first32 = new Uint8Array(32);
const hashOutBytes = new Uint8Array(32);

let running = false;
let timer = null;
let algorithm = initialAlgo || 'yespower_advc';
let dutyCycle = Math.max(20, Math.min(100, Number(initialDuty) || 85));
let nonce = (workerId >>> 0);
let jobId = '';
let extranonce2 = '00000001';
let ntime = '';
let headerBuf = new Uint8Array(80);
let targetBE = null;
let targetTop32 = 0xffffffff;
let hasJob = false;
let hashesSinceReport = 0;
let lastReportAt = Date.now();
let batchSize = 12;
let shaBatchSize = 8192;

let smixAll = null;
let memU8 = null;

function getPersBytes(algo) {
  if (algo === 'yespower_sugar') return PERS_SUGAR;
  if (algo === 'yespower_advc') return PERS_ADVC;
  return PERS_EMPTY;
}

try {
  const mod = new WebAssembly.Module(Uint8Array.from(wasmBytes));
  const memory = new WebAssembly.Memory({ initial: 136 });
  const instance = new WebAssembly.Instance(mod, { env: { memory } });
  smixAll = instance.exports.smixAll;
  memU8 = new Uint8Array(memory.buffer);
  for (let p = 0; p < memU8.length; p += 4096) {
    memU8[p] = memU8[p];
  }
} catch (err) {
  parentPort.postMessage({ type: 'error', workerId, message: 'Falha WASM no worker VPS: ' + (err && err.message ? err.message : String(err)) });
}

function sha256CompressWords(state, w) {
  for (let i = 16; i < 64; i++) {
    const w15 = w[i - 15];
    const s0 = ((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3);
    const w2 = w[i - 2];
    const s1 = ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10);
    w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
  }
  let a = state[0] | 0, b = state[1] | 0, c = state[2] | 0, d = state[3] | 0;
  let e = state[4] | 0, f = state[5] | 0, g = state[6] | 0, h = state[7] | 0;
  for (let i = 0; i < 64; i++) {
    const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
    const ch = (e & f) ^ (~e & g);
    const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) | 0;
    const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
    const maj = (a & b) ^ (a & c) ^ (b & c);
    const temp2 = (S0 + maj) | 0;
    h = g; g = f; f = e; e = (d + temp1) | 0;
    d = c; c = b; b = a; a = (temp1 + temp2) | 0;
  }
  state[0] = (state[0] + a) >>> 0;
  state[1] = (state[1] + b) >>> 0;
  state[2] = (state[2] + c) >>> 0;
  state[3] = (state[3] + d) >>> 0;
  state[4] = (state[4] + e) >>> 0;
  state[5] = (state[5] + f) >>> 0;
  state[6] = (state[6] + g) >>> 0;
  state[7] = (state[7] + h) >>> 0;
}

function sha256CompressBlock(state, blk, off) {
  const w = shaW;
  for (let i = 0; i < 16; i++) {
    const idx = off + i * 4;
    w[i] = ((blk[idx] << 24) | (blk[idx + 1] << 16) | (blk[idx + 2] << 8) | blk[idx + 3]) >>> 0;
  }
  sha256CompressWords(state, w);
}

function sha256FinalizeStateOnly(state, tail, tailLen, totalBits) {
  const pad = padBuf;
  const totalPad = tailLen < 56 ? 64 : 128;
  pad.fill(0, tailLen + 1, totalPad - 8);
  for (let i = 0; i < tailLen; i++) pad[i] = tail[i];
  pad[tailLen] = 0x80;
  const bitHi = Math.floor(totalBits / 0x100000000) >>> 0;
  const bitLo = totalBits >>> 0;
  pad[totalPad - 8] = (bitHi >>> 24) & 0xff;
  pad[totalPad - 7] = (bitHi >>> 16) & 0xff;
  pad[totalPad - 6] = (bitHi >>> 8) & 0xff;
  pad[totalPad - 5] = bitHi & 0xff;
  pad[totalPad - 4] = (bitLo >>> 24) & 0xff;
  pad[totalPad - 3] = (bitLo >>> 16) & 0xff;
  pad[totalPad - 2] = (bitLo >>> 8) & 0xff;
  pad[totalPad - 1] = bitLo & 0xff;
  sha256CompressBlock(state, pad, 0);
  if (totalPad === 128) sha256CompressBlock(state, pad, 64);
}

function ensureHdrMidstate(hdr) {
  let matched = hasHdrMidstate;
  if (matched) {
    for (let i = 0; i < 64; i++) {
      if (hdr[i] !== hdrPrefix[i]) { matched = false; break; }
    }
  }
  if (!matched) {
    hdrPrefix.set(hdr.subarray(0, 64));
    hdrMidState.set(SHA256_IV);
    sha256CompressBlock(hdrMidState, hdrPrefix, 0);
    hasHdrMidstate = true;
  }
}

function stateToBytes(state, out, off) {
  for (let i = 0; i < 8; i++) {
    const v = state[i];
    const p = off + i * 4;
    out[p] = (v >>> 24) & 0xff;
    out[p + 1] = (v >>> 16) & 0xff;
    out[p + 2] = (v >>> 8) & 0xff;
    out[p + 3] = v & 0xff;
  }
}

function pbkdf2Sha256Iter1ToMem(pass32, salt, dkOut, dkLen) {
  for (let i = 0; i < 32; i++) {
    ipad[i] = pass32[i] ^ 0x36;
    opad[i] = pass32[i] ^ 0x5c;
  }
  for (let i = 32; i < 64; i++) {
    ipad[i] = 0x36;
    opad[i] = 0x5c;
  }
  innerMid.set(SHA256_IV);
  sha256CompressBlock(innerMid, ipad, 0);
  outerMid.set(SHA256_IV);
  sha256CompressBlock(outerMid, opad, 0);

  let saltOff = 0;
  while (saltOff + 64 <= salt.length) {
    sha256CompressBlock(innerMid, salt, saltOff);
    saltOff += 64;
  }
  const saltRem = salt.length - saltOff;
  const totalInnerBits = (64 + salt.length + 4) * 8;
  const blocks = Math.ceil(dkLen / 32);
  const st = shaState;
  const w = shaW;

  if (saltRem < 52) {
    const pad = padBuf;
    pad.fill(0, 0, 64);
    for (let k = 0; k < saltRem; k++) pad[k] = salt[saltOff + k];
    pad[saltRem + 4] = 0x80;
    const bitHi = Math.floor(totalInnerBits / 0x100000000) >>> 0;
    const bitLo = totalInnerBits >>> 0;
    pad[56] = (bitHi >>> 24) & 0xff; pad[57] = (bitHi >>> 16) & 0xff;
    pad[58] = (bitHi >>> 8) & 0xff;  pad[59] = bitHi & 0xff;
    pad[60] = (bitLo >>> 24) & 0xff; pad[61] = (bitLo >>> 16) & 0xff;
    pad[62] = (bitLo >>> 8) & 0xff;  pad[63] = bitLo & 0xff;

    for (let i = 1; i <= blocks; i++) {
      pad[saltRem] = (i >>> 24) & 0xff;
      pad[saltRem + 1] = (i >>> 16) & 0xff;
      pad[saltRem + 2] = (i >>> 8) & 0xff;
      pad[saltRem + 3] = i & 0xff;

      st.set(innerMid);
      sha256CompressBlock(st, pad, 0);

      for (let j = 0; j < 8; j++) w[j] = st[j];
      w[8] = 0x80000000;
      for (let j = 9; j < 15; j++) w[j] = 0;
      w[15] = 768;

      st.set(outerMid);
      sha256CompressWords(st, w);
      stateToBytes(st, dkOut, (i - 1) * 32);
    }
    return;
  }

  const tail = pbkdfTail;
  for (let i = 1; i <= blocks; i++) {
    st.set(innerMid);
    for (let k = 0; k < saltRem; k++) tail[k] = salt[saltOff + k];
    let tailLen = saltRem;
    const b0 = (i >>> 24) & 0xff, b1 = (i >>> 16) & 0xff, b2 = (i >>> 8) & 0xff, b3 = i & 0xff;
    if (tailLen + 4 >= 64) {
      const take = 64 - tailLen;
      const idxBytes = [b0, b1, b2, b3];
      for (let k = 0; k < take; k++) tail[tailLen + k] = idxBytes[k];
      sha256CompressBlock(st, tail, 0);
      const rem = 4 - take;
      for (let k = 0; k < rem; k++) tail[k] = idxBytes[take + k];
      tailLen = rem;
    } else {
      tail[tailLen] = b0; tail[tailLen + 1] = b1; tail[tailLen + 2] = b2; tail[tailLen + 3] = b3;
      tailLen += 4;
    }
    sha256FinalizeStateOnly(st, tail, tailLen, totalInnerBits);
    for (let j = 0; j < 8; j++) w[j] = st[j];
    w[8] = 0x80000000;
    for (let j = 9; j < 15; j++) w[j] = 0;
    w[15] = 768;
    st.set(outerMid);
    sha256CompressWords(st, w);
    stateToBytes(st, dkOut, (i - 1) * 32);
  }
}

function hmacSha256_64Key_32Msg(keyBuf, keyOff, msg32, out32) {
  for (let i = 0; i < 64; i++) {
    const kb = keyBuf[keyOff + i];
    ipad[i] = kb ^ 0x36;
    opad[i] = kb ^ 0x5c;
  }
  const st = shaState;
  const w = shaW;
  st.set(SHA256_IV);
  sha256CompressBlock(st, ipad, 0);
  for (let i = 0; i < 8; i++) {
    const p = i * 4;
    w[i] = ((msg32[p] << 24) | (msg32[p + 1] << 16) | (msg32[p + 2] << 8) | msg32[p + 3]) >>> 0;
  }
  w[8] = 0x80000000;
  for (let i = 9; i < 15; i++) w[i] = 0;
  w[15] = 768;
  sha256CompressWords(st, w);

  for (let i = 0; i < 8; i++) w[i] = st[i];
  w[8] = 0x80000000;
  for (let i = 9; i < 15; i++) w[i] = 0;
  w[15] = 768;
  st.set(SHA256_IV);
  sha256CompressBlock(st, opad, 0);
  sha256CompressWords(st, w);
  stateToBytes(st, out32, 0);
}

function hashLEMeetsTargetBE(hashLE, tBE) {
  const hMsw = ((hashLE[31] << 24) | (hashLE[30] << 16) | (hashLE[29] << 8) | hashLE[28]) >>> 0;
  if (hMsw > targetTop32) return false;
  if (hMsw < targetTop32) return true;
  for (let i = 4; i < 32; i++) {
    const hb = hashLE[31 - i];
    const tb = tBE[i];
    if (hb < tb) return true;
    if (hb > tb) return false;
  }
  return true;
}

function computeYespowerHash(hdr, persBytes) {
  ensureHdrMidstate(hdr);
  const st = shaState;
  const w = shaW;
  st.set(hdrMidState);
  for (let i = 0; i < 4; i++) {
    const p = 64 + i * 4;
    w[i] = ((hdr[p] << 24) | (hdr[p + 1] << 16) | (hdr[p + 2] << 8) | hdr[p + 3]) >>> 0;
  }
  w[4] = 0x80000000;
  for (let i = 5; i < 15; i++) w[i] = 0;
  w[15] = 640;
  sha256CompressWords(st, w);
  stateToBytes(st, shaPass, 0);

  pbkdf2Sha256Iter1ToMem(shaPass, persBytes, memU8, 4096);
  for (let i = 0; i < 32; i++) first32[i] = memU8[i];

  smixAll(2048, 32, 684, 0, 768);
  hmacSha256_64Key_32Msg(memU8, 4096 - 64, first32, hashOutBytes);
  return hashOutBytes;
}

function computeSha256dCheck(hdr) {
  ensureHdrMidstate(hdr);
  const st = shaState;
  const w = shaW;
  st.set(hdrMidState);
  for (let i = 0; i < 4; i++) {
    const p = 64 + i * 4;
    w[i] = ((hdr[p] << 24) | (hdr[p + 1] << 16) | (hdr[p + 2] << 8) | hdr[p + 3]) >>> 0;
  }
  w[4] = 0x80000000;
  for (let i = 5; i < 15; i++) w[i] = 0;
  w[15] = 640;
  sha256CompressWords(st, w);

  for (let i = 0; i < 8; i++) w[i] = st[i];
  w[8] = 0x80000000;
  for (let i = 9; i < 15; i++) w[i] = 0;
  w[15] = 256;
  st.set(SHA256_IV);
  sha256CompressWords(st, w);

  const w7 = st[7];
  const hMsw = (((w7 & 0xff) << 24) | ((w7 & 0xff00) << 8) | ((w7 >>> 8) & 0xff00) | ((w7 >>> 24) & 0xff)) >>> 0;
  if (hMsw > targetTop32) return false;
  if (hMsw < targetTop32) return true;
  stateToBytes(st, hashOutBytes, 0);
  return hashLEMeetsTargetBE(hashOutBytes, targetBE);
}

function runSlice() {
  if (!running) return;
  if (!hasJob || !targetBE || (algorithm !== 'sha256d' && !smixAll)) {
    timer = setTimeout(runSlice, 120);
    return;
  }

  const t0 = performance.now();
  const isSha = algorithm === 'sha256d';
  const count = isSha ? shaBatchSize : batchSize;
  const persBytes = isSha ? null : getPersBytes(algorithm);
  let foundNonce = -1;
  let sliceHashes = count;

  if (isSha) {
    ensureHdrMidstate(headerBuf);
    for (let i = 0; i < count; i++) {
      const n = nonce >>> 0;
      headerBuf[76] = n & 0xff;
      headerBuf[77] = (n >>> 8) & 0xff;
      headerBuf[78] = (n >>> 16) & 0xff;
      headerBuf[79] = (n >>> 24) & 0xff;
      if (computeSha256dCheck(headerBuf)) {
        foundNonce = n;
        const nextN = (nonce + stride) >>> 0;
        if (nextN < n && workerId === 0) {
          parentPort.postMessage({ type: 'nonce_wrap', workerId, jobId, extranonce2 });
        }
        nonce = nextN;
        sliceHashes = i + 1;
        break;
      }
      const nextN = (nonce + stride) >>> 0;
      if (nextN < n && workerId === 0) {
        parentPort.postMessage({ type: 'nonce_wrap', workerId, jobId, extranonce2 });
      }
      nonce = nextN;
    }
  } else {
    ensureHdrMidstate(headerBuf);
    for (let i = 0; i < count; i++) {
      const n = nonce >>> 0;
      headerBuf[76] = n & 0xff;
      headerBuf[77] = (n >>> 8) & 0xff;
      headerBuf[78] = (n >>> 16) & 0xff;
      headerBuf[79] = (n >>> 24) & 0xff;
      const hashLE = computeYespowerHash(headerBuf, persBytes);
      if (hashLEMeetsTargetBE(hashLE, targetBE)) {
        foundNonce = n;
        const nextN = (nonce + stride) >>> 0;
        if (nextN < n && workerId === 0) {
          parentPort.postMessage({ type: 'nonce_wrap', workerId, jobId, extranonce2 });
        }
        nonce = nextN;
        sliceHashes = i + 1;
        break;
      }
      const nextN = (nonce + stride) >>> 0;
      if (nextN < n && workerId === 0) {
        parentPort.postMessage({ type: 'nonce_wrap', workerId, jobId, extranonce2 });
      }
      nonce = nextN;
    }
  }

  hashesSinceReport += sliceHashes;
  const sliceMs = Math.max(0.5, performance.now() - t0);

  if (foundNonce !== -1) {
    parentPort.postMessage({
      type: 'share',
      workerId,
      jobId,
      extranonce2,
      ntime,
      nonceHex: (foundNonce >>> 0).toString(16).padStart(8, '0'),
    });
  } else if (isSha) {
    if (sliceMs < 15 && shaBatchSize < 65536) shaBatchSize *= 2;
    else if (sliceMs > 55 && shaBatchSize > 2048) shaBatchSize = Math.floor(shaBatchSize / 2);
  } else {
    if (sliceMs < 24 && batchSize < 48) batchSize += 2;
    else if (sliceMs > 65 && batchSize > 2) batchSize -= 2;
  }

  const now = Date.now();
  if (now - lastReportAt >= 1000) {
    parentPort.postMessage({
      type: 'stats',
      workerId,
      hashes: hashesSinceReport,
      elapsedMs: now - lastReportAt,
      simd: Boolean(useSimd),
    });
    hashesSinceReport = 0;
    lastReportAt = now;
  }

  const clampedDuty = Math.max(20, Math.min(100, dutyCycle));
  if (clampedDuty >= 98) {
    timer = setImmediate(runSlice);
    return;
  }
  const sleepMs = Math.min(200, Math.max(2, Math.round(sliceMs * ((100 - clampedDuty) / clampedDuty))));
  timer = setTimeout(runSlice, sleepMs);
}

parentPort.on('message', (msg) => {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'job') {
    jobId = String(msg.jobId || '');
    extranonce2 = String(msg.extranonce2 || '00000001');
    ntime = String(msg.ntime || '');
    if (typeof msg.algorithm === 'string') algorithm = msg.algorithm;
    headerBuf = Uint8Array.from(msg.headerBytes);
    targetBE = Uint8Array.from(msg.targetBytes);
    targetTop32 = ((targetBE[0] << 24) | (targetBE[1] << 16) | (targetBE[2] << 8) | targetBE[3]) >>> 0;
    hasHdrMidstate = false;
    if (typeof msg.dutyCycle === 'number') dutyCycle = msg.dutyCycle;
    hasJob = true;
    if (!running) {
      running = true;
      lastReportAt = Date.now();
      runSlice();
    }
  } else if (msg.type === 'config') {
    if (typeof msg.dutyCycle === 'number') dutyCycle = Math.max(20, Math.min(100, msg.dutyCycle));
  } else if (msg.type === 'stop') {
    running = false;
    if (timer) {
      clearTimeout(timer);
      clearImmediate(timer);
    }
    timer = null;
  }
});
`;
function doubleSha256(buf) {
  const first = crypto.createHash("sha256").update(buf).digest();
  return crypto.createHash("sha256").update(first).digest();
}
function swapEndian32(hex) {
  const clean = hex.padStart(8, "0");
  let out = "";
  for (let i = 0; i < clean.length; i += 8) {
    const word = clean.slice(i, i + 8);
    out += word.slice(6, 8) + word.slice(4, 6) + word.slice(2, 4) + word.slice(0, 2);
  }
  return out;
}
function reverseBytesHex(hex) {
  const clean = hex.length % 2 === 0 ? hex : "0" + hex;
  let out = "";
  for (let i = clean.length - 2; i >= 0; i -= 2) {
    out += clean.slice(i, i + 2);
  }
  return out;
}
function isBlockedVpsPoolHost(host) {
  const normalized = host.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!normalized || normalized.length > 253 || /[\s/\\@?#\r\n\0]/.test(normalized)) return true;
  if (normalized === "localhost" || normalized === "0.0.0.0" || normalized === "::" || normalized === "::1" || normalized === "metadata.google.internal" || normalized.endsWith(".local") || normalized.endsWith(".internal")) {
    return true;
  }
  if (/^127\./.test(normalized) || /^10\./.test(normalized) || /^169\.254\./.test(normalized)) {
    return true;
  }
  if (/^192\.168\./.test(normalized)) return true;
  const m172 = /^172\.(\d+)\./.exec(normalized);
  if (m172) {
    const second = Number(m172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}
function maskWallet(wallet) {
  const clean = wallet.trim();
  if (!clean) return "";
  if (clean.length <= 12) return `${clean.slice(0, 3)}***${clean.slice(-2)}`;
  return `${clean.slice(0, 6)}...${clean.slice(-5)}`;
}
function getSafeCpuCount() {
  return Math.max(1, Math.min(64, os.cpus()?.length || 2));
}
function detectCompilerBin() {
  for (const bin of ["gcc", "clang"]) {
    try {
      execFileSync(bin, ["--version"], { stdio: "ignore", timeout: 2500 });
      return bin;
    } catch {
    }
  }
  return null;
}
function defaultConfig() {
  const cpuCount = getSafeCpuCount();
  const envWallet = String(process.env.VPS_WALLET ?? "").trim();
  const rawEnvCoin = String(process.env.VPS_COIN ?? "LTC").trim().toUpperCase();
  const coin = VALID_COINS.has(rawEnvCoin) ? rawEnvCoin : "LTC";
  const preset = coin === "CUSTOM" ? ZPOOL_PRESETS.LTC : ZPOOL_PRESETS[coin];
  const autoStart = process.env.VPS_AUTO_START === "true" && Boolean(envWallet);
  return {
    enabled: autoStart,
    autoStartOnBoot: true,
    syncClientWallet: true,
    coin,
    wallet: envWallet,
    workerName: String(process.env.VPS_WORKER ?? "LocawebVPS").replace(/[^a-zA-Z0-9._-]/g, "").slice(0, 32) || "LocawebVPS",
    poolHost: String(process.env.VPS_POOL_HOST ?? preset.host).trim(),
    poolPort: Number(process.env.VPS_POOL_PORT) || preset.port,
    useTls: process.env.VPS_USE_TLS === "true",
    password: String(process.env.VPS_PASSWORD ?? preset.passPrefix).trim(),
    algorithm: VALID_ALGOS.has(process.env.VPS_ALGO ?? "") ? process.env.VPS_ALGO : preset.algo,
    threads: Math.max(1, Math.min(cpuCount, Number(process.env.VPS_THREADS) || cpuCount)),
    dutyCycle: Math.max(20, Math.min(100, Number(process.env.VPS_DUTY_CYCLE) || 90)),
    diskCacheMb: Math.max(0, Math.min(2048, Number(process.env.VPS_DISK_CACHE_MB) || 256)),
    preferNativeMiner: process.env.VPS_PREFER_NATIVE !== "false",
    maxCpuLoadPct: Math.max(50, Math.min(100, Number(process.env.VPS_MAX_CPU_LOAD_PCT) || 85)),
    autoShutdownUnconfigured: process.env.VPS_AUTO_SHUTDOWN_UNCONFIGURED !== "false",
    autoShutdownIdleMin: Number.isFinite(Number(process.env.VPS_AUTO_SHUTDOWN_IDLE_MIN)) ? Math.max(0, Math.min(1440, Math.round(Number(process.env.VPS_AUTO_SHUTDOWN_IDLE_MIN)))) : 30,
    updatedAt: null
  };
}
var VpsMinerController = class {
  constructor(baseDir) {
    this.authFailures = /* @__PURE__ */ new Map();
    this.compilerBinCache = void 0;
    this.compilePromise = null;
    this.lastCompileAt = null;
    this.lastCompileError = null;
    this.zpoolLatencyCache = /* @__PURE__ */ new Map();
    // Compute Engine (shared single CPU-capped pool: either native C child or WASM SIMD workers)
    this.running = false;
    this.engineMode = "stopped";
    this.nativeProc = null;
    this.nativeStdoutBuf = "";
    this.workers = [];
    this.workerRates = /* @__PURE__ */ new Map();
    this.totalHashes = 0;
    this.acceptedCount = 0;
    this.rejectedCount = 0;
    this.startedAt = null;
    this.simdActive = false;
    this.logs = [];
    this.diskJournalTimer = null;
    // Active VPS Slots
    this.slots = [];
    this.activeSlotIndex = 0;
    this.virtualRotateTimer = null;
    this.activeSlotStartedAt = 0;
    this.exclusiveAdminTest = false;
    // CPU Load Anti-Overload Governor & Auto-Shutdown Watchdog
    this.governorTimer = null;
    this.governorPenalty = 0;
    this.lastGovernorLogAt = 0;
    this.lastProcStat = null;
    this.lastInstantCpuPct = 0;
    this.lastStealPct = 0;
    this.lastUseAt = Date.now();
    this.autoShutdownTimer = null;
    this.baseDir = path.resolve(baseDir);
    this.dataDir = path.resolve(this.baseDir, "data");
    this.binDir = path.resolve(this.dataDir, "bin");
    this.nativeSourcePath = path.resolve(this.baseDir, "native", "armhash_vps_miner.c");
    this.nativeBinaryPath = path.resolve(this.binDir, "armhash-native");
    this.configPath = path.resolve(this.dataDir, "vps-config.json");
    this.diskCachePath = path.resolve(this.dataDir, "vps-disk-cache.bin");
    this.journalPath = path.resolve(this.dataDir, "vps-journal.json");
    const rawSecret = process.env.SESSION_SECRET;
    this.sessionSecret = rawSecret ? crypto.createHash("sha256").update(rawSecret).digest() : crypto.randomBytes(32);
    this.stored = this.loadFromDisk();
    this.loadJournalFromDisk();
    this.autoShutdownTimer = setInterval(() => {
      this.runAutoShutdownCheck();
    }, 3e4);
    this.autoShutdownTimer.unref();
  }
  loadFromDisk() {
    const fallback = defaultConfig();
    try {
      if (!fs.existsSync(this.configPath)) return fallback;
      const raw = JSON.parse(fs.readFileSync(this.configPath, "utf8"));
      const cpuCount = getSafeCpuCount();
      const coin = VALID_COINS.has(raw.coin) ? raw.coin : fallback.coin;
      const algo = VALID_ALGOS.has(raw.algorithm) ? raw.algorithm : fallback.algorithm;
      return {
        enabled: Boolean(raw.enabled),
        autoStartOnBoot: raw.autoStartOnBoot !== false,
        syncClientWallet: raw.syncClientWallet !== false,
        coin,
        wallet: typeof raw.wallet === "string" ? raw.wallet.trim() : fallback.wallet,
        workerName: typeof raw.workerName === "string" && raw.workerName.trim() ? raw.workerName.trim().slice(0, 40) : fallback.workerName,
        poolHost: typeof raw.poolHost === "string" && !isBlockedVpsPoolHost(raw.poolHost) ? raw.poolHost.trim() : fallback.poolHost,
        poolPort: typeof raw.poolPort === "number" && Number.isInteger(raw.poolPort) && raw.poolPort >= 1 && raw.poolPort <= 65535 ? raw.poolPort : fallback.poolPort,
        useTls: Boolean(raw.useTls),
        password: typeof raw.password === "string" ? raw.password : fallback.password,
        algorithm: algo,
        threads: typeof raw.threads === "number" && Number.isFinite(raw.threads) ? Math.max(1, Math.min(cpuCount, Math.round(raw.threads))) : fallback.threads,
        dutyCycle: typeof raw.dutyCycle === "number" && Number.isFinite(raw.dutyCycle) ? Math.max(20, Math.min(100, Math.round(raw.dutyCycle))) : fallback.dutyCycle,
        diskCacheMb: typeof raw.diskCacheMb === "number" && Number.isFinite(raw.diskCacheMb) ? Math.max(0, Math.min(2048, Math.round(raw.diskCacheMb))) : fallback.diskCacheMb,
        preferNativeMiner: raw.preferNativeMiner !== false,
        maxCpuLoadPct: typeof raw.maxCpuLoadPct === "number" && Number.isFinite(raw.maxCpuLoadPct) ? Math.max(50, Math.min(100, Math.round(raw.maxCpuLoadPct))) : fallback.maxCpuLoadPct,
        autoShutdownUnconfigured: typeof raw.autoShutdownUnconfigured === "boolean" ? raw.autoShutdownUnconfigured : fallback.autoShutdownUnconfigured,
        autoShutdownIdleMin: typeof raw.autoShutdownIdleMin === "number" && Number.isFinite(raw.autoShutdownIdleMin) ? Math.max(0, Math.min(1440, Math.round(raw.autoShutdownIdleMin))) : fallback.autoShutdownIdleMin,
        updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : null,
        adminPasswordHash: typeof raw.adminPasswordHash === "string" ? raw.adminPasswordHash : void 0,
        adminPasswordSalt: typeof raw.adminPasswordSalt === "string" ? raw.adminPasswordSalt : void 0
      };
    } catch {
      return fallback;
    }
  }
  saveToDisk() {
    if (!fs.existsSync(this.dataDir)) {
      fs.mkdirSync(this.dataDir, { recursive: true, mode: 448 });
    }
    fs.writeFileSync(this.configPath, JSON.stringify(this.stored, null, 2), { mode: 384 });
  }
  loadJournalFromDisk() {
    try {
      if (!fs.existsSync(this.journalPath)) return;
      const raw = JSON.parse(fs.readFileSync(this.journalPath, "utf8"));
      if (typeof raw.totalHashes === "number" && Number.isFinite(raw.totalHashes) && raw.totalHashes >= 0) {
        this.totalHashes = raw.totalHashes;
      }
      if (typeof raw.acceptedCount === "number" && Number.isFinite(raw.acceptedCount) && raw.acceptedCount >= 0) {
        this.acceptedCount = raw.acceptedCount;
      }
      if (typeof raw.rejectedCount === "number" && Number.isFinite(raw.rejectedCount) && raw.rejectedCount >= 0) {
        this.rejectedCount = raw.rejectedCount;
      }
    } catch {
    }
  }
  saveJournalToDisk() {
    try {
      this.flushActiveSlotElapsedTime();
      if (!fs.existsSync(this.dataDir)) {
        fs.mkdirSync(this.dataDir, { recursive: true, mode: 448 });
      }
      fs.writeFileSync(
        this.journalPath,
        JSON.stringify({
          totalHashes: this.totalHashes,
          acceptedCount: this.acceptedCount,
          rejectedCount: this.rejectedCount,
          updatedAt: (/* @__PURE__ */ new Date()).toISOString()
        }),
        { mode: 384 }
      );
    } catch {
    }
  }
  ensureDiskCacheFile(targetMb) {
    try {
      if (!fs.existsSync(this.dataDir)) {
        fs.mkdirSync(this.dataDir, { recursive: true, mode: 448 });
      }
      if (targetMb <= 0) {
        if (fs.existsSync(this.diskCachePath)) {
          fs.unlinkSync(this.diskCachePath);
        }
        return;
      }
      const stat = fs.statfsSync(this.dataDir);
      const diskFreeMb = Math.floor(stat.bavail * stat.bsize / (1024 * 1024));
      const safeMb = Math.min(targetMb, Math.max(0, diskFreeMb - 512));
      if (safeMb <= 0) return;
      const targetBytes = safeMb * 1024 * 1024;
      const fd = fs.openSync(this.diskCachePath, "w", 384);
      try {
        fs.ftruncateSync(fd, targetBytes);
        const marker = Buffer.from(`ARMHASH_DISK_ALLOC_V1:${safeMb}MB:${(/* @__PURE__ */ new Date()).toISOString()}
`);
        fs.writeSync(fd, marker, 0, marker.length, 0);
      } finally {
        fs.closeSync(fd);
      }
    } catch {
    }
  }
  getMemoryTelemetry() {
    let ramTotalMb = Math.round(os.totalmem() / (1024 * 1024));
    let ramFreeMb = Math.round(os.freemem() / (1024 * 1024));
    let swapTotalMb = 0;
    let swapFreeMb = 0;
    try {
      if (fs.existsSync("/proc/meminfo")) {
        const meminfo = fs.readFileSync("/proc/meminfo", "utf8");
        const readKb = (key) => {
          const m = new RegExp(`^${key}:\\s+(\\d+)\\s+kB`, "m").exec(meminfo);
          return m ? Math.round(Number(m[1]) / 1024) : null;
        };
        ramTotalMb = readKb("MemTotal") ?? ramTotalMb;
        ramFreeMb = readKb("MemAvailable") ?? readKb("MemFree") ?? ramFreeMb;
        swapTotalMb = readKb("SwapTotal") ?? 0;
        swapFreeMb = readKb("SwapFree") ?? 0;
      }
    } catch {
    }
    let diskTotalMb = 0;
    let diskFreeMb = 0;
    try {
      if (!fs.existsSync(this.dataDir)) {
        fs.mkdirSync(this.dataDir, { recursive: true, mode: 448 });
      }
      const stat = fs.statfsSync(this.dataDir);
      diskTotalMb = Math.round(stat.blocks * stat.bsize / (1024 * 1024));
      diskFreeMb = Math.round(stat.bavail * stat.bsize / (1024 * 1024));
    } catch {
    }
    let diskCacheAllocatedMb = 0;
    try {
      if (fs.existsSync(this.diskCachePath)) {
        diskCacheAllocatedMb = Math.round(fs.statSync(this.diskCachePath).size / (1024 * 1024));
      }
    } catch {
    }
    const canManageLinuxSwap = process.platform === "linux" && typeof process.getuid === "function" && process.getuid() === 0;
    return {
      ramTotalMb,
      ramFreeMb,
      swapTotalMb,
      swapFreeMb,
      diskTotalMb,
      diskFreeMb,
      diskCacheAllocatedMb,
      diskCachePath: "data/vps-disk-cache.bin",
      canManageLinuxSwap
    };
  }
  getNativeTelemetry() {
    if (this.compilerBinCache === void 0) {
      this.compilerBinCache = detectCompilerBin();
    }
    let compiled = false;
    try {
      compiled = fs.existsSync(this.nativeBinaryPath) && fs.statSync(this.nativeBinaryPath).isFile();
    } catch {
      compiled = false;
    }
    return {
      compiled,
      compilerAvailable: this.compilerBinCache !== null,
      sourceAvailable: fs.existsSync(this.nativeSourcePath),
      binaryPath: "data/bin/armhash-native",
      engineActive: this.running ? this.engineMode : "stopped",
      lastCompileAt: this.lastCompileAt,
      lastCompileError: this.lastCompileError
    };
  }
  isNativeBinaryStale() {
    try {
      if (!fs.existsSync(this.nativeSourcePath)) return false;
      if (!fs.existsSync(this.nativeBinaryPath)) return true;
      const binStat = fs.statSync(this.nativeBinaryPath);
      if (!binStat.isFile() || binStat.size === 0) return true;
      const srcStat = fs.statSync(this.nativeSourcePath);
      return srcStat.mtimeMs > binStat.mtimeMs;
    } catch {
      return false;
    }
  }
  async compileNativeMiner() {
    if (this.compilePromise) {
      return this.compilePromise;
    }
    this.compilePromise = this.runCompileNativeMiner();
    try {
      return await this.compilePromise;
    } finally {
      this.compilePromise = null;
    }
  }
  ensureLinuxHugePages(threads) {
    try {
      if (process.platform !== "linux" || typeof process.getuid !== "function" || process.getuid() !== 0) {
        return;
      }
      const hugePath = "/proc/sys/vm/nr_hugepages";
      if (!fs.existsSync(hugePath) || !fs.existsSync("/proc/meminfo")) return;
      const curPages = Number(fs.readFileSync(hugePath, "utf8").trim()) || 0;
      const neededPages = Math.min(64, Math.max(8, threads * 5));
      if (curPages >= neededPages) return;
      const meminfo = fs.readFileSync("/proc/meminfo", "utf8");
      const mAvail = /^MemAvailable:\s+(\d+)\s+kB/m.exec(meminfo);
      const availMb = mAvail ? Math.floor(Number(mAvail[1]) / 1024) : 0;
      const extraMb = (neededPages - curPages) * 2;
      if (availMb < extraMb + 384) return;
      fs.writeFileSync(hugePath, String(neededPages), "utf8");
      this.addLog("info", `HugePages Linux configuradas (${neededPages}x2MB) para reduzir TLB misses na VPS.`);
    } catch {
    }
  }
  async runCompileNativeMiner() {
    this.compilerBinCache = detectCompilerBin();
    if (!this.compilerBinCache) {
      const msg = "Compilador GCC/Clang n\xE3o encontrado nesta m\xE1quina. Instale build-essential na VPS.";
      this.lastCompileError = msg;
      return { ok: false, message: msg };
    }
    if (!fs.existsSync(this.nativeSourcePath)) {
      const msg = "Arquivo fonte native/armhash_vps_miner.c n\xE3o encontrado.";
      this.lastCompileError = msg;
      return { ok: false, message: msg };
    }
    if (!fs.existsSync(this.binDir)) {
      fs.mkdirSync(this.binDir, { recursive: true, mode: 448 });
    }
    const suffix = `${process.pid}-${Date.now()}`;
    const tmpOut = path.resolve(this.binDir, `armhash-native.tmp-${suffix}`);
    const pgoDir = path.resolve(this.binDir, `pgo-${suffix}`);
    const baseNativeFlags = [
      "-O3",
      "-march=native",
      "-mtune=native",
      "-funroll-loops",
      "-fomit-frame-pointer",
      "-ftree-vectorize",
      "-DNDEBUG",
      "-pthread",
      "-Wall"
    ];
    let profileDesc = `${this.compilerBinCache} -O3 -pthread`;
    try {
      let compiled = false;
      if (this.compilerBinCache === "gcc") {
        try {
          fs.mkdirSync(pgoDir, { recursive: true, mode: 448 });
          await execFileAsync(
            "gcc",
            [
              ...baseNativeFlags,
              "-flto",
              `-fprofile-generate=${pgoDir}`,
              this.nativeSourcePath,
              "-o",
              tmpOut
            ],
            { timeout: 6e4 }
          );
          await execFileAsync(tmpOut, ["--pgo-train"], { timeout: 2e4 });
          await execFileAsync(
            "gcc",
            [
              ...baseNativeFlags,
              "-flto",
              `-fprofile-use=${pgoDir}`,
              "-fprofile-correction",
              this.nativeSourcePath,
              "-o",
              tmpOut
            ],
            { timeout: 6e4 }
          );
          profileDesc = "gcc -O3 -march=native -flto + PGO";
          compiled = true;
        } catch {
          compiled = false;
        }
      }
      if (!compiled) {
        try {
          await execFileAsync(
            this.compilerBinCache,
            [...baseNativeFlags, "-flto", this.nativeSourcePath, "-o", tmpOut],
            { timeout: 6e4 }
          );
          profileDesc = `${this.compilerBinCache} -O3 -march=native -flto`;
          compiled = true;
        } catch {
          compiled = false;
        }
      }
      if (!compiled) {
        try {
          await execFileAsync(
            this.compilerBinCache,
            [...baseNativeFlags, this.nativeSourcePath, "-o", tmpOut],
            { timeout: 6e4 }
          );
          profileDesc = `${this.compilerBinCache} -O3 -march=native`;
          compiled = true;
        } catch {
          await execFileAsync(
            this.compilerBinCache,
            ["-O3", "-DNDEBUG", "-pthread", "-Wall", this.nativeSourcePath, "-o", tmpOut],
            { timeout: 6e4 }
          );
          profileDesc = `${this.compilerBinCache} -O3`;
        }
      }
      fs.chmodSync(tmpOut, 448);
      fs.renameSync(tmpOut, this.nativeBinaryPath);
      this.lastCompileAt = (/* @__PURE__ */ new Date()).toISOString();
      this.lastCompileError = null;
      this.addLog("info", `Minerador nativo C compilado com sucesso (${profileDesc}).`);
      if (this.running && this.stored.preferNativeMiner) {
        this.addLog("info", "Alternando motor ativo da VPS para bin\xE1rio nativo C compilado...");
        this.stopComputeEngine();
        this.startComputeEngine();
        this.dispatchActiveSlotJob();
      }
      return {
        ok: true,
        message: `Minerador nativo C compilado em data/bin/armhash-native (${profileDesc}).`
      };
    } catch (err) {
      const msg = `Erro na compila\xE7\xE3o nativa: ${err.message}`;
      this.lastCompileError = msg;
      this.addLog("error", msg);
      return { ok: false, message: msg };
    } finally {
      try {
        if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut);
      } catch {
      }
      try {
        if (fs.existsSync(pgoDir)) fs.rmSync(pgoDir, { recursive: true, force: true });
      } catch {
      }
    }
  }
  getEffectiveDutyCycle() {
    return Math.max(25, Math.min(100, this.stored.dutyCycle - this.governorPenalty));
  }
  flushActiveSlotElapsedTime() {
    if (!this.running || this.activeSlotStartedAt <= 0 || this.slots.length === 0) return;
    const now = Date.now();
    const dt = Math.max(0, now - this.activeSlotStartedAt);
    this.activeSlotStartedAt = now;
    if (dt === 0) return;
    const activeSlot = this.slots[this.activeSlotIndex];
    if (!activeSlot) return;
    activeSlot.activeMs += dt;
  }
  getVirtualizationTelemetry() {
    this.flushActiveSlotElapsedTime();
    const cores = getSafeCpuCount();
    const load1m = Number((os.loadavg()[0] || 0).toFixed(2));
    const ratioPct = Math.round(load1m / cores * 100);
    const activeSlot = this.slots[this.activeSlotIndex] ?? null;
    return {
      activeSlotIndex: this.activeSlotIndex,
      activeSlotLabel: activeSlot ? activeSlot.label : "Nenhum",
      totalSlots: this.slots.length,
      cpuLoadAvg1m: load1m,
      cpuLoadRatioPct: ratioPct,
      maxCpuLoadPct: this.stored.maxCpuLoadPct,
      governorThrottled: this.governorPenalty > 0,
      effectiveDutyCycle: this.getEffectiveDutyCycle(),
      slots: this.slots.map((s, idx) => ({
        id: s.id,
        label: s.label,
        coin: s.coin,
        algorithm: s.algorithm,
        walletMasked: maskWallet(s.wallet),
        active: this.running && idx === this.activeSlotIndex,
        connected: s.connected,
        authorized: s.authorized,
        sharesAccepted: s.sharesAccepted,
        hashesDone: s.hashesDone,
        activeMs: Math.round(s.activeMs)
      }))
    };
  }
  addLog(kind, message) {
    const time = (/* @__PURE__ */ new Date()).toTimeString().slice(0, 8);
    this.logs.unshift({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      time,
      kind,
      message
    });
    if (this.logs.length > 50) {
      this.logs.length = 50;
    }
  }
  getPublicConfig() {
    const { adminPasswordHash: _h, adminPasswordSalt: _s, ...pub } = this.stored;
    return pub;
  }
  isEnvPasscodeActive() {
    return Boolean((process.env.ADMIN_PASSCODE ?? "").trim());
  }
  requiresClaim() {
    if (this.isEnvPasscodeActive()) return false;
    return !this.stored.adminPasswordHash || !this.stored.adminPasswordSalt;
  }
  getPublicSummary() {
    const hashrate = this.getTotalHashrate();
    const activeSlot = this.slots[this.activeSlotIndex] ?? null;
    return {
      requiresClaim: this.requiresClaim(),
      envPasscodeActive: this.isEnvPasscodeActive(),
      enabled: this.stored.enabled,
      autoStartOnBoot: this.stored.autoStartOnBoot,
      running: this.running,
      connected: activeSlot?.connected ?? this.slots.some((s) => s.connected),
      authorized: activeSlot?.authorized ?? this.slots.some((s) => s.authorized),
      coin: this.stored.coin,
      algorithm: this.stored.algorithm,
      hasWallet: Boolean(this.stored.wallet.trim()),
      walletMasked: maskWallet(this.stored.wallet),
      publicWallet: this.stored.syncClientWallet && this.stored.wallet.trim() ? {
        coin: this.stored.coin,
        address: this.stored.wallet.trim()
      } : null,
      hashrate,
      acceptedCount: this.acceptedCount,
      rejectedCount: this.rejectedCount,
      uptimeSec: this.startedAt ? Math.max(0, Math.floor((Date.now() - this.startedAt) / 1e3)) : 0,
      cpuCores: getSafeCpuCount(),
      engineActive: this.running ? this.engineMode : "stopped",
      autoShutdownUnconfigured: this.stored.autoShutdownUnconfigured,
      autoShutdownIdleMin: this.stored.autoShutdownIdleMin
    };
  }
  getAutoShutdownIdleMin() {
    return this.stored.autoShutdownIdleMin;
  }
  recordCloudActivity() {
    this.lastUseAt = Date.now();
  }
  runAutoShutdownCheck(force = false) {
    const now = Date.now();
    let vpsStopped = false;
    let reason = null;
    const specs = this.buildDesiredSlotSpecs();
    if ((this.stored.autoShutdownUnconfigured || force) && specs.length === 0) {
      if (this.running || this.stored.enabled) {
        reason = "Nenhuma carteira configurada na VPS.";
        this.stored.enabled = false;
        this.stored.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
        this.saveToDisk();
        if (this.running) {
          this.stopMining();
          vpsStopped = true;
        }
        this.addLog("info", `Minerador VPS desligado automaticamente (${reason})`);
      }
    } else if (this.running && this.stored.autoShutdownUnconfigured && this.startedAt && now - this.startedAt > 18e4 && this.slots.every((s) => !s.lastJobPayload && !s.authorized)) {
      reason = "Pool indispon\xEDvel ou sem resposta de trabalho por mais de 3 minutos.";
      this.stored.enabled = false;
      this.stored.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
      this.saveToDisk();
      this.stopMining();
      vpsStopped = true;
      this.addLog("info", `Minerador VPS desligado automaticamente (${reason})`);
    } else if (this.running && this.stored.autoShutdownIdleMin > 0 && now - this.lastUseAt >= this.stored.autoShutdownIdleMin * 6e4) {
      reason = `Sem uso/atividade por ${this.stored.autoShutdownIdleMin} min.`;
      this.stored.enabled = false;
      this.stored.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
      this.saveToDisk();
      this.stopMining();
      vpsStopped = true;
      this.addLog("info", `Minerador VPS desligado automaticamente por ociosidade (${this.stored.autoShutdownIdleMin} min).`);
    }
    return {
      vpsStopped,
      reason
    };
  }
  getRuntimeStatus() {
    const activeSlot = this.slots[this.activeSlotIndex] ?? null;
    return {
      running: this.running,
      connected: activeSlot?.connected ?? false,
      reconnecting: activeSlot?.reconnecting ?? false,
      subscribed: activeSlot?.subscribed ?? false,
      authorized: activeSlot?.authorized ?? false,
      authError: activeSlot?.authError ?? null,
      hashrate: this.getTotalHashrate(),
      totalHashes: this.totalHashes,
      acceptedCount: this.acceptedCount,
      rejectedCount: this.rejectedCount,
      difficulty: activeSlot?.difficulty ?? 5e-3,
      currentJobId: activeSlot?.currentJobId ?? null,
      exclusiveAdminTest: this.exclusiveAdminTest,
      startedAt: this.startedAt,
      uptimeSec: this.startedAt ? Math.max(0, Math.floor((Date.now() - this.startedAt) / 1e3)) : 0,
      activeThreads: this.running ? this.stored.threads : 0,
      cpuCores: getSafeCpuCount(),
      totalMemMb: Math.round(os.totalmem() / (1024 * 1024)),
      simdActive: this.simdActive,
      memory: this.getMemoryTelemetry(),
      native: this.getNativeTelemetry(),
      virtualization: this.getVirtualizationTelemetry(),
      logs: this.logs
    };
  }
  getTotalHashrate() {
    let sum = 0;
    for (const r of this.workerRates.values()) sum += r;
    return sum;
  }
  verifyPasscodeAgainstEnvOrStore(passcode) {
    const envPass = (process.env.ADMIN_PASSCODE ?? "").trim();
    if (envPass) {
      const a = crypto.createHash("sha256").update(passcode).digest();
      const b = crypto.createHash("sha256").update(envPass).digest();
      return crypto.timingSafeEqual(a, b);
    }
    if (!this.stored.adminPasswordHash || !this.stored.adminPasswordSalt) {
      return false;
    }
    const derived = crypto.scryptSync(passcode, this.stored.adminPasswordSalt, 64);
    const saved = Buffer.from(this.stored.adminPasswordHash, "hex");
    if (derived.length !== saved.length) return false;
    return crypto.timingSafeEqual(derived, saved);
  }
  issueAdminToken() {
    const now = Date.now();
    const payload = Buffer.from(
      JSON.stringify({ role: "admin", iat: now, exp: now + 24 * 60 * 60 * 1e3 }),
      "utf8"
    ).toString("base64url");
    const sig = crypto.createHmac("sha256", this.sessionSecret).update(payload).digest("hex");
    return `${payload}.${sig}`;
  }
  verifyAdminToken(authHeader) {
    if (!authHeader || !authHeader.startsWith("Bearer ")) return false;
    const token = authHeader.slice(7).trim();
    const dot = token.indexOf(".");
    if (dot <= 0) return false;
    const payloadB64 = token.slice(0, dot);
    const sigHex = token.slice(dot + 1);
    const expectedSig = crypto.createHmac("sha256", this.sessionSecret).update(payloadB64).digest("hex");
    if (sigHex.length !== expectedSig.length) return false;
    try {
      if (!crypto.timingSafeEqual(Buffer.from(sigHex, "hex"), Buffer.from(expectedSig, "hex"))) {
        return false;
      }
      const parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
      return parsed.role === "admin" && typeof parsed.exp === "number" && parsed.exp > Date.now();
    } catch {
      return false;
    }
  }
  checkRateLimit(ip) {
    const now = Date.now();
    const entry = this.authFailures.get(ip);
    if (!entry) return true;
    if (now > entry.resetAt) {
      this.authFailures.delete(ip);
      return true;
    }
    return entry.count < 10;
  }
  recordFailure(ip) {
    const now = Date.now();
    const cur = this.authFailures.get(ip);
    if (!cur || now > cur.resetAt) {
      this.authFailures.set(ip, { count: 1, resetAt: now + 5 * 60 * 1e3 });
    } else {
      cur.count += 1;
    }
  }
  initOnBoot() {
    if (this.stored.enabled && this.stored.autoStartOnBoot) {
      const specs = this.buildDesiredSlotSpecs();
      if (specs.length > 0) {
        setTimeout(() => {
          if (this.stored.enabled && !this.running) {
            this.addLog("info", "Iniciando minera\xE7\xE3o cont\xEDnua autom\xE1tica configurada para a VPS.");
            this.startMining();
          }
        }, 1500).unref();
      } else if (this.stored.autoShutdownUnconfigured) {
        this.stored.enabled = false;
        this.stored.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
        this.saveToDisk();
        this.addLog("info", "Auto-boot ignorado e desligado: nenhuma carteira configurada.");
      }
    }
  }
  buildDesiredSlotSpecs() {
    const specs = [];
    const masterWallet = this.stored.wallet.trim();
    if (masterWallet && !isBlockedVpsPoolHost(this.stored.poolHost)) {
      const masterHost = this.stored.poolHost.trim();
      const masterAlgo = this.stored.algorithm;
      specs.push({
        id: "master",
        key: `master:${this.stored.coin}:${masterWallet}:${this.stored.workerName}:${masterHost}:${this.stored.poolPort}:${masterAlgo}`,
        label: this.exclusiveAdminTest ? `[TESTE EXCLUSIVO ADMIN] (${this.stored.workerName})` : `VPS Principal (${this.stored.workerName})`,
        coin: this.stored.coin,
        wallet: masterWallet,
        workerName: this.stored.workerName,
        poolHost: masterHost,
        poolPort: this.stored.poolPort,
        useTls: this.stored.useTls,
        password: this.stored.password.trim() || "x",
        algorithm: masterAlgo
      });
    }
    return specs;
  }
  destroySlotSocket(slot) {
    if (slot.reconnectTimer) {
      clearTimeout(slot.reconnectTimer);
      slot.reconnectTimer = null;
    }
    if (slot.socket) {
      try {
        slot.socket.removeAllListeners();
        slot.socket.destroy();
      } catch {
      }
      slot.socket = null;
    }
    slot.connected = false;
    slot.reconnecting = false;
    slot.subscribed = false;
    slot.authorized = false;
    slot.pendingSubmits.clear();
  }
  startMining() {
    const specs = this.buildDesiredSlotSpecs();
    if (specs.length === 0) {
      this.addLog("error", "N\xE3o \xE9 poss\xEDvel iniciar na VPS: configure uma carteira v\xE1lida primeiro.");
      return;
    }
    this.stopMining();
    this.running = true;
    this.startedAt = Date.now();
    this.lastUseAt = Date.now();
    this.activeSlotStartedAt = Date.now();
    this.governorPenalty = 0;
    this.workerRates.clear();
    this.ensureDiskCacheFile(this.stored.diskCacheMb);
    this.diskJournalTimer = setInterval(() => this.saveJournalToDisk(), 2e4);
    this.diskJournalTimer.unref();
    this.slots = specs.map((spec) => ({
      ...spec,
      socket: null,
      reconnectTimer: null,
      reconnectAttempt: 0,
      buffer: "",
      msgId: 10,
      extranonce1: "00000000",
      extranonce2Size: 4,
      extranonce2Counter: 0,
      difficulty: 5e-3,
      connected: false,
      reconnecting: false,
      subscribed: false,
      authorized: false,
      authError: null,
      currentJobId: null,
      lastJobPayload: null,
      lastNotifyTemplate: null,
      supersededJobIds: /* @__PURE__ */ new Set(),
      lastWrapRollKey: "",
      pendingSubmits: /* @__PURE__ */ new Map(),
      sharesAccepted: 0,
      hashesDone: 0,
      activeMs: 0
    }));
    this.activeSlotIndex = 0;
    this.ensureLinuxHugePages(this.stored.threads);
    this.startComputeEngine();
    for (const slot of this.slots) {
      void this.connectSlotStratum(slot);
    }
    this.lastProcStat = this.readLinuxProcStat();
    this.lastInstantCpuPct = 0;
    this.lastStealPct = 0;
    this.governorTimer = setInterval(() => {
      this.runCpuLoadGovernor();
    }, 2500);
    this.governorTimer.unref();
  }
  stopMining() {
    this.exclusiveAdminTest = false;
    this.flushActiveSlotElapsedTime();
    this.running = false;
    this.engineMode = "stopped";
    this.startedAt = null;
    this.activeSlotStartedAt = 0;
    this.governorPenalty = 0;
    this.lastProcStat = null;
    this.lastInstantCpuPct = 0;
    this.lastStealPct = 0;
    this.workerRates.clear();
    if (this.virtualRotateTimer) {
      clearTimeout(this.virtualRotateTimer);
      this.virtualRotateTimer = null;
    }
    if (this.governorTimer) {
      clearInterval(this.governorTimer);
      this.governorTimer = null;
    }
    if (this.diskJournalTimer) {
      clearInterval(this.diskJournalTimer);
      this.diskJournalTimer = null;
      this.saveJournalToDisk();
    }
    for (const slot of this.slots) {
      this.destroySlotSocket(slot);
    }
    this.slots = [];
    this.activeSlotIndex = 0;
    this.stopComputeEngine();
  }
  readLinuxProcStat() {
    try {
      if (process.platform !== "linux" || !fs.existsSync("/proc/stat")) return null;
      const firstLine = fs.readFileSync("/proc/stat", "utf8").split("\n")[0];
      if (!firstLine || !firstLine.startsWith("cpu ")) return null;
      const parts = firstLine.trim().split(/\s+/).slice(1).map(Number);
      if (parts.length < 4 || parts.some((n) => !Number.isFinite(n))) return null;
      const idle = (parts[3] || 0) + (parts[4] || 0);
      const steal = parts[7] || 0;
      const total = parts.reduce((acc, v) => acc + v, 0);
      return { total, idle, steal };
    } catch {
      return null;
    }
  }
  runCpuLoadGovernor() {
    if (!this.running) return;
    const cores = getSafeCpuCount();
    const load1m = os.loadavg()[0] || 0;
    const loadRatioPct = load1m / cores * 100;
    const curStat = this.readLinuxProcStat();
    if (curStat && this.lastProcStat) {
      const dTotal = curStat.total - this.lastProcStat.total;
      const dIdle = curStat.idle - this.lastProcStat.idle;
      const dSteal = curStat.steal - this.lastProcStat.steal;
      if (dTotal > 0) {
        this.lastStealPct = Math.max(0, Math.min(100, dSteal / dTotal * 100));
        this.lastInstantCpuPct = Math.max(0, Math.min(100, (dTotal - dIdle) / dTotal * 100));
      }
    }
    if (curStat) this.lastProcStat = curStat;
    const effectiveLoadPct = Math.max(loadRatioPct, this.lastInstantCpuPct);
    const maxAllowed = this.stored.maxCpuLoadPct;
    const maxPenalty = Math.max(0, this.stored.dutyCycle - 25);
    const prevPenalty = this.governorPenalty;
    if (this.lastStealPct >= 14 || effectiveLoadPct > maxAllowed + 8) {
      const step = this.lastStealPct >= 20 || effectiveLoadPct > maxAllowed + 18 ? 14 : 8;
      this.governorPenalty = Math.min(maxPenalty, this.governorPenalty + step);
      if (this.governorPenalty > prevPenalty && Date.now() - this.lastGovernorLogAt > 3e4) {
        this.lastGovernorLogAt = Date.now();
        this.addLog(
          "info",
          `Governador anti-sobrecarga: CPU ${Math.round(effectiveLoadPct)}% (steal ${Math.round(this.lastStealPct)}%) > ${maxAllowed}%. Ajustando para ${this.getEffectiveDutyCycle()}%.`
        );
      }
    } else if (this.lastStealPct >= 8 || this.lastInstantCpuPct > maxAllowed + 2) {
      this.governorPenalty = Math.min(maxPenalty, this.governorPenalty + 4);
    } else if (loadRatioPct < maxAllowed - 6 && this.lastInstantCpuPct < maxAllowed - 4 && this.lastStealPct < 7 && this.governorPenalty > 0) {
      this.governorPenalty = Math.max(0, this.governorPenalty - 4);
    }
    if (this.governorPenalty !== prevPenalty) {
      const nextDuty = this.getEffectiveDutyCycle();
      if (this.engineMode === "native-c" && this.nativeProc && !this.nativeProc.killed) {
        try {
          this.nativeProc.stdin.write(`DUTY ${nextDuty}
`);
        } catch {
        }
      } else {
        for (const w of this.workers) {
          try {
            w.postMessage({ type: "config", dutyCycle: nextDuty });
          } catch {
          }
        }
      }
    }
  }
  startComputeEngine() {
    const count = Math.max(1, Math.min(getSafeCpuCount(), this.stored.threads));
    const effectiveDuty = this.getEffectiveDutyCycle();
    if (this.compilerBinCache === void 0) {
      this.compilerBinCache = detectCompilerBin();
    }
    if (this.stored.preferNativeMiner && this.compilerBinCache && this.isNativeBinaryStale() && !this.compilePromise) {
      this.addLog("info", "C\xF3digo nativo atualizado detectado; compilando bin\xE1rio C otimizado em segundo plano...");
      void this.compileNativeMiner();
    }
    const hasNative = this.stored.preferNativeMiner && fs.existsSync(this.nativeBinaryPath) && fs.statSync(this.nativeBinaryPath).isFile();
    if (hasNative) {
      try {
        this.spawnNativeProcess(count, effectiveDuty);
        return;
      } catch (err) {
        this.addLog("error", `Falha ao iniciar bin\xE1rio nativo C (${err.message}). Usando WASM SIMD.`);
      }
    }
    this.spawnWasmWorkers(count, effectiveDuty);
  }
  stopComputeEngine() {
    if (this.nativeProc) {
      const proc = this.nativeProc;
      this.nativeProc = null;
      try {
        proc.removeAllListeners();
        proc.stdin.write("STOP\n");
        proc.stdin.end();
      } catch {
      }
      setTimeout(() => {
        try {
          if (!proc.killed) proc.kill("SIGTERM");
        } catch {
        }
      }, 300).unref();
    }
    this.nativeStdoutBuf = "";
    for (const w of this.workers) {
      try {
        w.removeAllListeners();
        w.postMessage({ type: "stop" });
        void w.terminate();
      } catch {
      }
    }
    this.workers = [];
  }
  spawnNativeProcess(threads, duty) {
    try {
      fs.chmodSync(this.nativeBinaryPath, 493);
    } catch {
    }
    const proc = spawn(this.nativeBinaryPath, [String(threads), String(duty)], {
      stdio: ["pipe", "pipe", "pipe"]
    });
    proc.on("error", (err) => {
      this.addLog("error", `Erro no processo nativo C (${err.message}). Alternando para WASM SIMD...`);
      if (this.running && this.nativeProc === proc) {
        this.nativeProc = null;
        this.spawnWasmWorkers(threads, this.getEffectiveDutyCycle());
        this.dispatchActiveSlotJob();
      }
    });
    if (proc.pid) {
      try {
        os.setPriority(proc.pid, 5);
      } catch {
      }
    }
    this.nativeProc = proc;
    this.nativeStdoutBuf = "";
    this.engineMode = "native-c";
    this.simdActive = true;
    proc.stdout.on("data", (chunk) => {
      this.nativeStdoutBuf += chunk.toString("utf8");
      let nl = this.nativeStdoutBuf.indexOf("\n");
      while (nl !== -1) {
        const line = this.nativeStdoutBuf.slice(0, nl).trim();
        this.nativeStdoutBuf = this.nativeStdoutBuf.slice(nl + 1);
        nl = this.nativeStdoutBuf.indexOf("\n");
        if (!line) continue;
        try {
          const msg = JSON.parse(line);
          if (msg.type === "stats") {
            this.handleWorkerStats(
              Number(msg.workerId ?? 0),
              Number(msg.hashes ?? 0),
              Number(msg.elapsedMs ?? 1e3)
            );
          } else if (msg.type === "share") {
            this.handleWorkerShare(
              String(msg.jobId ?? ""),
              String(msg.extranonce2 ?? "00000001"),
              String(msg.ntime ?? ""),
              String(msg.nonceHex ?? "00000000")
            );
          } else if (msg.type === "nonce_wrap") {
            this.handleWorkerNonceWrap(
              String(msg.jobId ?? ""),
              String(msg.extranonce2 ?? "")
            );
          }
        } catch {
        }
      }
    });
    proc.stderr.on("data", (chunk) => {
      const txt = chunk.toString("utf8").trim();
      if (txt) this.addLog("error", `Nativo C: ${txt.slice(0, 160)}`);
    });
    proc.on("exit", (code) => {
      if (this.running && this.nativeProc === proc) {
        this.nativeProc = null;
        this.addLog("error", `Processo nativo C encerrou (c\xF3digo ${code ?? "\u2014"}). Alternando para WASM SIMD...`);
        this.spawnWasmWorkers(threads, this.getEffectiveDutyCycle());
        this.dispatchActiveSlotJob();
      }
    });
    this.addLog("info", `Motor Nativo C (-O3) ativo com ${threads} thread(s) \xB7 ${duty}% CPU.`);
  }
  spawnWasmWorkers(count, duty) {
    let wasmBytes;
    let useSimd = false;
    try {
      const simd = buildYespowerV1WasmSimdBytes();
      if (WebAssembly.validate(simd)) {
        wasmBytes = simd;
        useSimd = true;
      } else {
        wasmBytes = buildYespowerV1WasmBytes();
      }
    } catch {
      wasmBytes = buildYespowerV1WasmBytes();
    }
    this.simdActive = useSimd;
    this.engineMode = useSimd ? "wasm-simd" : "wasm-scalar";
    const wasmArr = Array.from(wasmBytes);
    const persMap = {
      ADVC: Array.from(YESPOWER_PERS.ADVC),
      SUGAR: Array.from(YESPOWER_PERS.SUGAR)
    };
    for (let i = 0; i < count; i++) {
      const worker = new Worker(NODE_VPS_WORKER_CODE, {
        eval: true,
        workerData: {
          workerId: i,
          stride: count,
          wasmBytes: wasmArr,
          useSimd,
          persMap,
          initialAlgo: this.stored.algorithm,
          initialDuty: duty
        }
      });
      worker.on("message", (msg) => {
        if (!msg || typeof msg !== "object") return;
        if (msg.type === "stats") {
          this.handleWorkerStats(
            Number(msg.workerId ?? 0),
            Number(msg.hashes ?? 0),
            Number(msg.elapsedMs ?? 1e3)
          );
        } else if (msg.type === "share") {
          this.handleWorkerShare(
            String(msg.jobId ?? ""),
            String(msg.extranonce2 ?? "00000001"),
            String(msg.ntime ?? ""),
            String(msg.nonceHex ?? "00000000")
          );
        } else if (msg.type === "nonce_wrap") {
          this.handleWorkerNonceWrap(
            String(msg.jobId ?? ""),
            String(msg.extranonce2 ?? "")
          );
        } else if (msg.type === "error") {
          this.addLog("error", String(msg.message ?? "Erro no worker VPS"));
        }
      });
      worker.on("error", (err) => {
        this.workerRates.delete(i);
        this.addLog("error", `Worker VPS #${i} falhou: ${err.message}`);
      });
      worker.on("exit", () => {
        this.workerRates.delete(i);
      });
      this.workers.push(worker);
    }
    this.addLog(
      "info",
      `Motor VPS ativo com ${count} thread(s) \xB7 ${duty}% CPU (${useSimd ? "WASM SIMD v128" : "WASM Escalar"})`
    );
  }
  handleWorkerStats(workerId, hashes, elapsedMs) {
    const safeElapsed = Math.max(1, elapsedMs);
    this.totalHashes += hashes;
    this.workerRates.set(workerId, hashes * 1e3 / safeElapsed);
    const activeSlot = this.slots[this.activeSlotIndex];
    if (activeSlot) {
      activeSlot.hashesDone += hashes;
    }
  }
  handleWorkerShare(jobId, extranonce2, ntime, nonceHex) {
    if (!this.running || this.slots.length === 0) return;
    const active = this.slots[this.activeSlotIndex];
    const owner = (active && active.lastJobPayload?.jobId === jobId ? active : null) ?? this.slots.find((s) => s.lastJobPayload?.jobId === jobId) ?? active;
    if (!owner) return;
    if (owner.supersededJobIds.has(jobId)) {
      return;
    }
    this.submitShareOnSlot(owner, jobId, extranonce2, ntime, nonceHex);
  }
  handleWorkerNonceWrap(jobId, extranonce2) {
    if (!this.running || this.slots.length === 0) return;
    const active = this.slots[this.activeSlotIndex];
    if (!active || !active.lastNotifyTemplate || !active.lastJobPayload) return;
    if (active.lastNotifyTemplate.jobId !== jobId || active.lastJobPayload.extranonce2 !== extranonce2) {
      return;
    }
    const wrapKey = `${jobId}:${extranonce2}`;
    if (active.lastWrapRollKey === wrapKey) return;
    active.lastWrapRollKey = wrapKey;
    const built = this.buildSlotHeaderFromTemplate(active, active.lastNotifyTemplate);
    active.lastJobPayload = {
      jobId: active.lastNotifyTemplate.jobId,
      headerBytes: built.headerBytes,
      extranonce2: built.extranonce2,
      ntime: active.lastNotifyTemplate.ntime,
      difficulty: active.difficulty,
      algorithm: active.algorithm
    };
    this.dispatchActiveSlotJob();
  }
  resolveStratumCredentialsForSlot(slot) {
    const cleanWallet = slot.wallet.trim();
    const cleanWorker = slot.workerName.replace(/[^a-zA-Z0-9._-]/g, "").trim();
    const hostLower = slot.poolHost.toLowerCase();
    let pass = slot.password.trim() || "x";
    if (hostLower.includes("zpool")) {
      if (cleanWorker && !/ID=/i.test(pass)) {
        pass = `${pass},ID=${cleanWorker}`;
      }
      return { worker: cleanWallet, password: pass };
    }
    const workerLogin = cleanWorker && !cleanWallet.includes(".") ? `${cleanWallet}.${cleanWorker}` : cleanWallet;
    return { worker: workerLogin, password: pass };
  }
  async probeTcpLatencyMs(host, port, timeoutMs = 850) {
    return new Promise((resolve) => {
      const t0 = performance.now();
      const s = new net.Socket();
      let settled = false;
      const done = (val) => {
        if (settled) return;
        settled = true;
        try {
          s.destroy();
        } catch {
        }
        resolve(val);
      };
      s.setTimeout(timeoutMs);
      s.once("connect", () => done(performance.now() - t0));
      s.once("timeout", () => done(null));
      s.once("error", () => done(null));
      s.connect(port, host);
    });
  }
  async resolveFastestZpoolHost(configuredHost, port) {
    const clean = configuredHost.trim();
    const m = /^([a-zA-Z0-9-]+)\.(na|eu|sea|jp)\.mine\.zpool\.ca$/i.exec(clean);
    if (!m) return clean;
    const prefix = m[1];
    const curRegion = m[2].toLowerCase();
    const cacheKey = `${prefix.toLowerCase()}:${port}`;
    const cached = this.zpoolLatencyCache.get(cacheKey);
    if (cached && Date.now() - cached.checkedAt < 15 * 6e4) {
      return cached.bestHost;
    }
    const regions = Array.from(/* @__PURE__ */ new Set([curRegion, "na", "eu", "sea"]));
    const candidates = regions.map((r) => `${prefix}.${r}.mine.zpool.ca`).filter((h) => !isBlockedVpsPoolHost(h));
    const results = await Promise.all(
      candidates.map(async (h) => ({
        host: h,
        rtt: await this.probeTcpLatencyMs(h, port, 850)
      }))
    );
    const curEntry = results.find((r) => r.host.toLowerCase() === clean.toLowerCase());
    const reachable = results.filter((r) => r.rtt !== null);
    if (reachable.length === 0) {
      return clean;
    }
    reachable.sort((a, b) => a.rtt - b.rtt);
    const fastest = reachable[0];
    let chosen = clean;
    if (fastest.host.toLowerCase() !== clean.toLowerCase() && (curEntry?.rtt === null || curEntry?.rtt === void 0 || fastest.rtt + 20 < curEntry.rtt)) {
      chosen = fastest.host;
      this.addLog(
        "info",
        `Mirror Stratum de menor lat\xEAncia selecionado: ${chosen} (${Math.round(fastest.rtt)} ms).`
      );
    }
    this.zpoolLatencyCache.set(cacheKey, { bestHost: chosen, checkedAt: Date.now() });
    return chosen;
  }
  async connectSlotStratum(slot) {
    if (!this.running || !this.slots.includes(slot)) return;
    if (slot.reconnectTimer) {
      clearTimeout(slot.reconnectTimer);
      slot.reconnectTimer = null;
    }
    const host = await this.resolveFastestZpoolHost(slot.poolHost.trim(), slot.poolPort);
    if (!this.running || !this.slots.includes(slot)) return;
    const port = slot.poolPort;
    const useTls = slot.useTls;
    const { worker, password } = this.resolveStratumCredentialsForSlot(slot);
    slot.buffer = "";
    slot.subscribed = false;
    slot.authorized = false;
    slot.authError = null;
    slot.connected = false;
    const tlsOpts = {
      host,
      port,
      rejectUnauthorized: false
    };
    if (!net.isIP(host)) tlsOpts.servername = host;
    let settled = false;
    let reconnectScheduled = false;
    const onConnected = () => {
      clearTimeout(connectTimer);
      settled = true;
      slot.connected = true;
      slot.reconnecting = false;
      slot.reconnectAttempt = 0;
      socket.setTimeout(0);
      socket.setKeepAlive(true, 15e3);
      socket.setNoDelay(true);
      this.addLog("info", `[${slot.label}] Conectado a ${host}:${port} (${maskWallet(worker)})`);
      socket.write(JSON.stringify({ id: 1, method: "mining.subscribe", params: ["ARMHash-VPS/2.0"] }) + "\n");
      socket.write(JSON.stringify({ id: 2, method: "mining.authorize", params: [worker, password] }) + "\n");
    };
    const scheduleReconnect = (reason) => {
      if (!this.running || !this.slots.includes(slot) || reconnectScheduled) return;
      reconnectScheduled = true;
      slot.connected = false;
      slot.reconnecting = true;
      slot.subscribed = false;
      slot.authorized = false;
      slot.reconnectAttempt += 1;
      const delayMs = Math.min(2e4, 2e3 * slot.reconnectAttempt);
      this.addLog("info", `[${slot.label}] ${reason} Reconectando em ${Math.round(delayMs / 1e3)}s...`);
      slot.reconnectTimer = setTimeout(() => {
        slot.reconnectTimer = null;
        this.connectSlotStratum(slot);
      }, delayMs);
    };
    const socket = useTls ? tls.connect(tlsOpts, onConnected) : new net.Socket();
    slot.socket = socket;
    socket.setTimeout(15e3);
    const connectTimer = setTimeout(() => {
      if (!settled) {
        try {
          socket.destroy();
        } catch {
        }
        scheduleReconnect(`Tempo limite TCP em ${host}:${port}.`);
      }
    }, 1e4);
    if (!useTls) {
      socket.connect(port, host, onConnected);
    }
    socket.on("data", (chunk) => {
      slot.buffer += chunk.toString("utf8");
      let nl = slot.buffer.indexOf("\n");
      while (nl !== -1) {
        const line = slot.buffer.slice(0, nl).trim();
        slot.buffer = slot.buffer.slice(nl + 1);
        nl = slot.buffer.indexOf("\n");
        if (!line) continue;
        try {
          const msg = JSON.parse(line);
          if (msg.id === 1 && Array.isArray(msg.result)) {
            slot.subscribed = true;
            slot.extranonce1 = String(msg.result[1] ?? "00000000");
            slot.extranonce2Size = Number(msg.result[2] ?? 4);
          } else if (msg.id === 2) {
            slot.authorized = Boolean(msg.result);
            slot.authError = msg.error ? String(JSON.stringify(msg.error)) : null;
            this.addLog(
              slot.authorized ? "info" : "error",
              slot.authorized ? `[${slot.label}] Carteira autorizada no pool.` : `[${slot.label}] Autoriza\xE7\xE3o rejeitada: ${slot.authError ?? "erro desconhecido"}`
            );
          } else if (typeof msg.id === "number" && slot.pendingSubmits.has(msg.id)) {
            const meta = slot.pendingSubmits.get(msg.id);
            slot.pendingSubmits.delete(msg.id);
            if (msg.result) {
              this.acceptedCount += 1;
              this.lastUseAt = Date.now();
              slot.sharesAccepted += 1;
              this.addLog("accepted", `[${slot.label}] Share ACEITO (nonce=${meta.nonceHex})`);
            } else {
              this.rejectedCount += 1;
              this.addLog(
                "rejected",
                `[${slot.label}] Share rejeitado (${meta.nonceHex}): ${msg.error ? JSON.stringify(msg.error) : "inv\xE1lido"}`
              );
            }
          } else if (msg.method === "mining.set_extranonce" && Array.isArray(msg.params)) {
            if (typeof msg.params[0] === "string") slot.extranonce1 = msg.params[0];
            if (typeof msg.params[1] === "number") slot.extranonce2Size = msg.params[1];
          } else if (msg.method === "mining.set_difficulty" && Array.isArray(msg.params)) {
            const diff = Number(msg.params[0]);
            if (Number.isFinite(diff) && diff > 0) {
              slot.difficulty = diff;
              if (slot.lastJobPayload) slot.lastJobPayload.difficulty = diff;
              if (this.slots[this.activeSlotIndex] === slot) {
                this.dispatchActiveSlotJob();
              }
            }
          } else if (msg.method === "mining.notify" && Array.isArray(msg.params)) {
            this.handleSlotStratumJob(slot, msg.params);
          }
        } catch {
        }
      }
    });
    socket.on("timeout", () => {
      socket.destroy(new Error("Tempo limite Stratum"));
    });
    socket.on("error", (err) => {
      clearTimeout(connectTimer);
      scheduleReconnect(`Erro Stratum (${err.message}).`);
    });
    socket.on("close", () => {
      clearTimeout(connectTimer);
      scheduleReconnect("Conex\xE3o encerrada pelo pool.");
    });
  }
  buildSlotHeaderFromTemplate(slot, tpl) {
    slot.extranonce2Counter = slot.extranonce2Counter + 1 >>> 0;
    const en2Bytes = Math.max(1, Math.min(8, slot.extranonce2Size || 4));
    const extranonce2 = slot.extranonce2Counter.toString(16).padStart(en2Bytes * 2, "0").slice(-(en2Bytes * 2));
    const coinbaseHex = tpl.coinb1 + slot.extranonce1 + extranonce2 + tpl.coinb2;
    let merkleRoot = doubleSha256(Buffer.from(coinbaseHex, "hex"));
    for (const branchHex of tpl.merkleBranch) {
      merkleRoot = doubleSha256(Buffer.concat([merkleRoot, Buffer.from(branchHex, "hex")]));
    }
    const headerHex = (reverseBytesHex(tpl.version.padStart(8, "0")) + swapEndian32(tpl.prevhash.padStart(64, "0")) + merkleRoot.toString("hex") + reverseBytesHex(tpl.ntime.padStart(8, "0")) + reverseBytesHex(tpl.nbits.padStart(8, "0")) + "00000000").slice(0, 160);
    const headerBytes = Buffer.alloc(80);
    Buffer.from(headerHex.padEnd(160, "0"), "hex").copy(headerBytes);
    return { headerBytes, extranonce2 };
  }
  handleSlotStratumJob(slot, params) {
    const jobId = String(params[0] ?? "").replace(/[^a-zA-Z0-9._-]/g, "").slice(0, 120) || "job";
    const prevhash = String(params[1] ?? "");
    const coinb1 = String(params[2] ?? "");
    const coinb2 = String(params[3] ?? "");
    const merkleBranch = Array.isArray(params[4]) ? params[4].map(String) : [];
    const version = String(params[5] ?? "20000000");
    const nbits = String(params[6] ?? "1d00ffff");
    const ntime = String(params[7] ?? "").replace(/[^a-fA-F0-9]/g, "").slice(0, 16);
    const cleanJobs = Boolean(params[8]);
    if (cleanJobs && slot.currentJobId && slot.currentJobId !== jobId) {
      slot.supersededJobIds.add(slot.currentJobId);
      if (slot.supersededJobIds.size > 32) {
        const oldest = slot.supersededJobIds.values().next().value;
        if (oldest !== void 0) slot.supersededJobIds.delete(oldest);
      }
    }
    slot.supersededJobIds.delete(jobId);
    const tpl = {
      jobId,
      prevhash,
      coinb1,
      coinb2,
      merkleBranch,
      version,
      nbits,
      ntime
    };
    const { headerBytes, extranonce2 } = this.buildSlotHeaderFromTemplate(slot, tpl);
    slot.lastNotifyTemplate = tpl;
    slot.lastWrapRollKey = "";
    slot.currentJobId = jobId;
    slot.lastJobPayload = {
      jobId,
      headerBytes,
      extranonce2,
      ntime,
      difficulty: slot.difficulty,
      algorithm: slot.algorithm
    };
    const activeSlot = this.slots[this.activeSlotIndex];
    if (activeSlot === slot || activeSlot && !activeSlot.lastJobPayload) {
      if (activeSlot !== slot) {
        this.flushActiveSlotElapsedTime();
        const idx = this.slots.indexOf(slot);
        if (idx !== -1) this.activeSlotIndex = idx;
        this.activeSlotStartedAt = Date.now();
      }
      this.addLog("job", `[${slot.label}] Job ${jobId} \xB7 Diff ${slot.difficulty}`);
      this.dispatchActiveSlotJob();
    }
  }
  dispatchActiveSlotJob() {
    if (!this.running) return;
    const slot = this.slots[this.activeSlotIndex];
    if (!slot || !slot.lastJobPayload) return;
    const payload = slot.lastJobPayload;
    const effectiveDuty = this.getEffectiveDutyCycle();
    const isYp = payload.algorithm !== "sha256d";
    const targetBuf = Buffer.from(difficultyToTarget256BE(payload.difficulty, isYp ? 240 : 224));
    if (this.engineMode === "native-c" && this.nativeProc && !this.nativeProc.killed && this.nativeProc.stdin.writable) {
      const hdrHex = payload.headerBytes.toString("hex").slice(0, 160).padEnd(160, "0");
      const tgtHex = targetBuf.toString("hex").slice(0, 64).padEnd(64, "0");
      const safeJob = payload.jobId.replace(/[^a-zA-Z0-9._-]/g, "").slice(0, 110) || "job";
      const safeEn2 = payload.extranonce2.replace(/[^a-fA-F0-9]/g, "").slice(0, 24) || "00000001";
      const safeNt = payload.ntime.replace(/[^a-fA-F0-9]/g, "").slice(0, 16) || "00000000";
      try {
        this.nativeProc.stdin.write(
          `JOB algo=${payload.algorithm} hdr=${hdrHex} tgt=${tgtHex} job=${safeJob} en2=${safeEn2} nt=${safeNt}
`
        );
      } catch {
      }
      return;
    }
    const targetBytes = Array.from(targetBuf);
    const headerArray = Array.from(payload.headerBytes);
    for (const w of this.workers) {
      w.postMessage({
        type: "job",
        algorithm: payload.algorithm,
        jobId: payload.jobId,
        extranonce2: payload.extranonce2,
        ntime: payload.ntime,
        headerBytes: headerArray,
        targetBytes,
        dutyCycle: effectiveDuty
      });
    }
  }
  submitShareOnSlot(slot, jobId, extranonce2, ntime, nonceHex) {
    if (!this.running || !slot.socket || slot.socket.destroyed || !slot.socket.writable) return;
    const id = slot.msgId++;
    const now = Date.now();
    for (const [k, v] of slot.pendingSubmits.entries()) {
      if (now - v.submittedAt > 12e4) slot.pendingSubmits.delete(k);
    }
    if (slot.pendingSubmits.size >= 300) {
      const oldest = slot.pendingSubmits.keys().next().value;
      if (oldest !== void 0) slot.pendingSubmits.delete(oldest);
    }
    slot.pendingSubmits.set(id, { jobId, nonceHex, submittedAt: now });
    const { worker } = this.resolveStratumCredentialsForSlot(slot);
    const payload = JSON.stringify({
      id,
      method: "mining.submit",
      params: [worker, jobId, extranonce2, ntime, nonceHex]
    }) + "\n";
    slot.socket.write(payload);
  }
  registerRoutes(app) {
    const requireAdmin = (req, res, next) => {
      if (!this.verifyAdminToken(req.headers.authorization)) {
        res.status(401).json({ error: "Sess\xE3o administrativa expirada ou inv\xE1lida." });
        return;
      }
      next();
    };
    app.get("/api/vps/public-summary", (_req, res) => {
      res.setHeader("Cache-Control", "no-store");
      res.json(this.getPublicSummary());
    });
    app.post("/api/admin/claim", (req, res) => {
      const ip = req.ip || "unknown";
      if (!this.checkRateLimit(ip)) {
        res.status(429).json({ error: "Muitas tentativas. Aguarde alguns minutos." });
        return;
      }
      if (!this.requiresClaim()) {
        res.status(409).json({ error: "A senha de administrador j\xE1 foi configurada." });
        return;
      }
      const passcode = String(req.body?.passcode ?? "");
      if (passcode.length < 6 || passcode.length > 128) {
        this.recordFailure(ip);
        res.status(400).json({ error: "A senha deve ter entre 6 e 128 caracteres." });
        return;
      }
      const salt = crypto.randomBytes(16).toString("hex");
      const hash = crypto.scryptSync(passcode, salt, 64).toString("hex");
      this.stored.adminPasswordSalt = salt;
      this.stored.adminPasswordHash = hash;
      this.saveToDisk();
      this.authFailures.delete(ip);
      const token = this.issueAdminToken();
      res.json({ token, config: this.getPublicConfig(), status: this.getRuntimeStatus() });
    });
    app.post("/api/admin/login", (req, res) => {
      const ip = req.ip || "unknown";
      if (!this.checkRateLimit(ip)) {
        res.status(429).json({ error: "Muitas tentativas incorretas. Aguarde 5 minutos." });
        return;
      }
      if (this.requiresClaim()) {
        res.status(409).json({ error: "Defina a senha de primeiro acesso antes de entrar." });
        return;
      }
      const passcode = String(req.body?.passcode ?? "");
      if (!passcode || !this.verifyPasscodeAgainstEnvOrStore(passcode)) {
        this.recordFailure(ip);
        res.status(401).json({ error: "Senha administrativa incorreta." });
        return;
      }
      this.authFailures.delete(ip);
      const token = this.issueAdminToken();
      res.json({ token, config: this.getPublicConfig(), status: this.getRuntimeStatus() });
    });
    app.post("/api/admin/change-password", requireAdmin, (req, res) => {
      if (this.isEnvPasscodeActive()) {
        res.status(400).json({
          error: "A vari\xE1vel de ambiente ADMIN_PASSCODE est\xE1 ativa e sobrescreve a senha salva."
        });
        return;
      }
      const nextPass = String(req.body?.newPasscode ?? "");
      if (nextPass.length < 6 || nextPass.length > 128) {
        res.status(400).json({ error: "A nova senha deve ter entre 6 e 128 caracteres." });
        return;
      }
      const salt = crypto.randomBytes(16).toString("hex");
      const hash = crypto.scryptSync(nextPass, salt, 64).toString("hex");
      this.stored.adminPasswordSalt = salt;
      this.stored.adminPasswordHash = hash;
      this.saveToDisk();
      res.json({ updated: true });
    });
    app.get("/api/admin/vps-config", requireAdmin, (_req, res) => {
      res.setHeader("Cache-Control", "no-store");
      res.json({
        config: this.getPublicConfig(),
        status: this.getRuntimeStatus(),
        envPasscodeActive: this.isEnvPasscodeActive()
      });
    });
    app.get("/api/admin/vps-status", requireAdmin, (_req, res) => {
      res.setHeader("Cache-Control", "no-store");
      res.json({
        config: this.getPublicConfig(),
        status: this.getRuntimeStatus()
      });
    });
    app.put("/api/admin/vps-config", requireAdmin, (req, res) => {
      const body = req.body ?? {};
      const cpuCount = getSafeCpuCount();
      const coin = String(body.coin ?? this.stored.coin).trim().toUpperCase();
      if (!VALID_COINS.has(coin)) {
        res.status(400).json({ error: "Moeda n\xE3o suportada." });
        return;
      }
      const wallet = String(body.wallet ?? "").trim();
      if (wallet.length > 160 || /[\s\r\n\0]/.test(wallet)) {
        res.status(400).json({ error: "Endere\xE7o de carteira inv\xE1lido (sem espa\xE7os ou quebras de linha)." });
        return;
      }
      const enabled = Boolean(body.enabled);
      if (enabled && !wallet) {
        res.status(400).json({
          error: "Informe uma carteira v\xE1lida antes de iniciar a minera\xE7\xE3o na VPS."
        });
        return;
      }
      const rawWorker = String(body.workerName ?? this.stored.workerName).replace(/[^a-zA-Z0-9._-]/g, "").slice(0, 40);
      const workerName = rawWorker || "LocawebVPS";
      const preset = coin !== "CUSTOM" ? ZPOOL_PRESETS[coin] : null;
      const poolHost = String(body.poolHost ?? preset?.host ?? this.stored.poolHost).trim();
      if (isBlockedVpsPoolHost(poolHost)) {
        res.status(400).json({ error: "Host Stratum inv\xE1lido ou n\xE3o permitido." });
        return;
      }
      const poolPort = Number(body.poolPort ?? preset?.port ?? this.stored.poolPort);
      if (!Number.isInteger(poolPort) || poolPort < 1 || poolPort > 65535) {
        res.status(400).json({ error: "Porta Stratum inv\xE1lida (1\u201365535)." });
        return;
      }
      const algorithm = String(
        body.algorithm ?? preset?.algo ?? this.stored.algorithm
      ).trim();
      if (!VALID_ALGOS.has(algorithm)) {
        res.status(400).json({ error: "Algoritmo n\xE3o suportado na VPS." });
        return;
      }
      const password = String(body.password ?? preset?.passPrefix ?? "x").replace(/[\r\n\0]/g, "").slice(0, 128) || "x";
      const threads = Math.max(
        1,
        Math.min(cpuCount, Math.round(Number(body.threads) || this.stored.threads))
      );
      const dutyCycle = Math.max(
        20,
        Math.min(100, Math.round(Number(body.dutyCycle) || this.stored.dutyCycle))
      );
      const diskCacheMb = Math.max(
        0,
        Math.min(2048, Math.round(Number(body.diskCacheMb ?? this.stored.diskCacheMb)))
      );
      const preferNativeMiner = body.preferNativeMiner !== void 0 ? Boolean(body.preferNativeMiner) : this.stored.preferNativeMiner;
      const maxCpuLoadPct = Math.max(
        50,
        Math.min(100, Math.round(Number(body.maxCpuLoadPct ?? this.stored.maxCpuLoadPct)))
      );
      const autoShutdownUnconfigured = body.autoShutdownUnconfigured !== void 0 ? Boolean(body.autoShutdownUnconfigured) : this.stored.autoShutdownUnconfigured;
      const rawIdleMin = Number(body.autoShutdownIdleMin ?? this.stored.autoShutdownIdleMin);
      const autoShutdownIdleMin = Number.isFinite(rawIdleMin) ? Math.max(0, Math.min(1440, Math.round(rawIdleMin))) : this.stored.autoShutdownIdleMin;
      this.lastUseAt = Date.now();
      this.stored = {
        ...this.stored,
        enabled,
        autoStartOnBoot: body.autoStartOnBoot !== false,
        syncClientWallet: body.syncClientWallet !== false,
        coin,
        wallet,
        workerName,
        poolHost,
        poolPort,
        useTls: Boolean(body.useTls),
        password,
        algorithm,
        threads,
        dutyCycle,
        diskCacheMb,
        preferNativeMiner,
        maxCpuLoadPct,
        autoShutdownUnconfigured,
        autoShutdownIdleMin,
        updatedAt: (/* @__PURE__ */ new Date()).toISOString()
      };
      this.saveToDisk();
      this.ensureDiskCacheFile(diskCacheMb);
      if (this.stored.enabled) {
        this.addLog(
          "info",
          `Configura\xE7\xE3o salva (${coin} \xB7 ${algorithm} \xB7 ${threads} threads \xB7 ${dutyCycle}% CPU). Reiniciando VPS...`
        );
        this.startMining();
      } else {
        this.stopMining();
        this.addLog("info", "Configura\xE7\xE3o salva. Minerador 24h na VPS pausado.");
      }
      res.json({
        config: this.getPublicConfig(),
        status: this.getRuntimeStatus()
      });
    });
    app.post("/api/admin/compile-native", requireAdmin, async (_req, res) => {
      const result = await this.compileNativeMiner();
      if (!result.ok) {
        res.status(400).json({
          error: result.message,
          status: this.getRuntimeStatus()
        });
        return;
      }
      res.json({
        message: result.message,
        status: this.getRuntimeStatus()
      });
    });
    app.post("/api/admin/update-code", requireAdmin, async (req, res) => {
      const sourceUrl = typeof req.body?.sourceUrl === "string" && req.body.sourceUrl.trim() ? req.body.sourceUrl.trim() : "https://ais-pre-gnsshserqgq76o4aaumzmf-262729452782.us-east1.run.app/api/export/zip";
      this.addLog("info", `Iniciando download da atualiza\xE7\xE3o de c\xF3digo via nuvem (${sourceUrl})...`);
      const tmpZip = path.resolve(this.dataDir, `update-${Date.now()}.zip`);
      try {
        const fetchResp = await fetch(sourceUrl, { headers: { "User-Agent": "ARMHash-VPS-Updater/1.0" } });
        if (!fetchResp.ok) {
          throw new Error(`Servidor de download retornou HTTP ${fetchResp.status} ${fetchResp.statusText}`);
        }
        const arrayBuf = await fetchResp.arrayBuffer();
        if (arrayBuf.byteLength < 5e4) {
          throw new Error(
            `Arquivo recebido muito pequeno (${arrayBuf.byteLength} bytes). Atualiza\xE7\xE3o cancelada por seguran\xE7a.`
          );
        }
        fs.writeFileSync(tmpZip, Buffer.from(arrayBuf));
        const appDir = path.resolve(__dirname);
        await execFileAsync("unzip", ["-o", tmpZip, "-x", "data/*", "ssl/*", "-d", appDir], {
          timeout: 3e4
        });
        this.addLog(
          "info",
          "C\xF3digo fonte atualizado com sucesso (carteira e configura\xE7\xF5es em data/ 100% preservadas)."
        );
        const compileResult = await this.compileNativeMiner();
        if (!compileResult.ok) {
          this.addLog("info", `C\xF3digo atualizado, mas aviso na compila\xE7\xE3o nativa: ${compileResult.message}`);
        } else {
          this.addLog("info", `Novo bin\xE1rio nativo compilado com sucesso: ${compileResult.message}`);
        }
        try {
          if (fs.existsSync(tmpZip)) fs.unlinkSync(tmpZip);
        } catch {
        }
        res.json({
          ok: true,
          message: `C\xF3digo atualizado e bin\xE1rio nativo C recompilado com sucesso! (${compileResult.message})`,
          status: this.getRuntimeStatus(),
          config: this.getPublicConfig()
        });
      } catch (err) {
        try {
          if (fs.existsSync(tmpZip)) fs.unlinkSync(tmpZip);
        } catch {
        }
        const errMsg = `Erro ao atualizar c\xF3digo da nuvem: ${err.message}`;
        this.addLog("error", errMsg);
        res.status(500).json({
          error: errMsg,
          status: this.getRuntimeStatus()
        });
      }
    });
    app.post("/api/admin/optimize-performance", requireAdmin, async (_req, res) => {
      const cores = getSafeCpuCount();
      this.stored.threads = Math.max(1, cores);
      this.stored.dutyCycle = 100;
      this.stored.maxCpuLoadPct = 95;
      this.stored.diskCacheMb = 1024;
      this.stored.preferNativeMiner = true;
      this.stored.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
      this.saveToDisk();
      let nativeMsg = "";
      try {
        const result = await this.compileNativeMiner();
        if (result.ok) {
          nativeMsg = " Minerador nativo C compilado com PGO + LTO (-O3 -march=native -flto).";
        }
      } catch {
      }
      if (this.running) {
        this.stopMining();
        this.startMining();
      }
      res.json({
        message: `Performance maximizada para ${this.stored.threads} vCPUs (100% duty cycle, alvo 500 kH/s+, cache 1 GB).${nativeMsg}`,
        config: this.getPublicConfig(),
        status: this.getRuntimeStatus()
      });
    });
    app.post("/api/admin/optimize-disk-swap", requireAdmin, async (req, res) => {
      const requestedMb = Math.max(512, Math.min(2048, Math.round(Number(req.body?.swapMb) || 1024)));
      const telemetry = this.getMemoryTelemetry();
      if (!telemetry.canManageLinuxSwap) {
        res.status(400).json({
          error: "A cria\xE7\xE3o autom\xE1tica de swap no sistema requer privil\xE9gio root na VPS Linux. O cache em disco (data/vps-disk-cache.bin) j\xE1 est\xE1 ativo normalmente.",
          status: this.getRuntimeStatus()
        });
        return;
      }
      if (telemetry.swapTotalMb >= requestedMb) {
        res.json({
          message: `Swap em disco j\xE1 ativo (${telemetry.swapTotalMb} MB) liberando RAM para o minerador.`,
          status: this.getRuntimeStatus()
        });
        return;
      }
      if (telemetry.diskFreeMb < requestedMb + 1024) {
        res.status(400).json({
          error: `Espa\xE7o livre insuficiente em disco (${telemetry.diskFreeMb} MB) para criar swap de ${requestedMb} MB.`,
          status: this.getRuntimeStatus()
        });
        return;
      }
      try {
        const swapPath = "/swapfile-armhash";
        if (!fs.existsSync(swapPath)) {
          try {
            await execFileAsync("fallocate", ["-l", `${requestedMb}M`, swapPath], { timeout: 15e3 });
          } catch {
            await execFileAsync("dd", ["if=/dev/zero", `of=${swapPath}`, "bs=1M", `count=${requestedMb}`], {
              timeout: 45e3
            });
          }
          await execFileAsync("chmod", ["600", swapPath]);
          await execFileAsync("mkswap", [swapPath]);
        }
        await execFileAsync("swapon", [swapPath]);
        this.addLog(
          "info",
          `Mem\xF3ria virtual (Swap) de ${requestedMb} MB ativada no HD/SSD para liberar RAM ao minerador.`
        );
        res.json({
          message: `Swap de ${requestedMb} MB ativado no HD/SSD com sucesso! P\xE1ginas ociosas do sistema ser\xE3o movidas para o disco.`,
          status: this.getRuntimeStatus()
        });
      } catch (err) {
        res.status(500).json({
          error: `N\xE3o foi poss\xEDvel ativar swap neste kernel/VPS: ${err.message}`,
          status: this.getRuntimeStatus()
        });
      }
    });
    app.post("/api/admin/vps-control", requireAdmin, (req, res) => {
      const action = String(req.body?.action ?? "").trim();
      if (action === "start") {
        this.exclusiveAdminTest = false;
        if (!this.stored.wallet.trim()) {
          res.status(400).json({ error: "Configure a carteira antes de iniciar a minera\xE7\xE3o na VPS." });
          return;
        }
        this.stored.enabled = true;
        this.stored.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
        this.saveToDisk();
        this.startMining();
      } else if (action === "test-exclusive") {
        const masterWallet = this.stored.wallet.trim();
        if (!masterWallet) {
          res.status(400).json({ error: "Configure uma carteira master v\xE1lida nas configura\xE7\xF5es acima antes de iniciar o teste exclusivo para o administrador." });
          return;
        }
        this.exclusiveAdminTest = true;
        this.stored.enabled = true;
        this.stored.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
        this.saveToDisk();
        this.startMining();
        this.addLog("info", "Teste de minera\xE7\xE3o da CPU exclusivo para o administrador iniciado (100% dos threads dedicados ao admin).");
      } else if (action === "stop") {
        this.exclusiveAdminTest = false;
        this.stored.enabled = false;
        this.stored.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
        this.saveToDisk();
        this.stopMining();
        this.addLog("info", "Minerador da VPS parado pelo administrador.");
      } else {
        res.status(400).json({ error: "A\xE7\xE3o inv\xE1lida." });
        return;
      }
      res.json({
        config: this.getPublicConfig(),
        status: this.getRuntimeStatus()
      });
    });
  }
};

// server.ts
var __filename = fileURLToPath(import.meta.url);
var __dirname2 = path2.dirname(__filename);
function resolveServerPort() {
  const portArgIdx = process.argv.indexOf("--port");
  if (portArgIdx !== -1 && process.argv[portArgIdx + 1]) {
    const p = Number(process.argv[portArgIdx + 1]);
    if (Number.isInteger(p) && p > 0) return p;
  }
  if (process.env.APP_PORT) {
    const p = Number(process.env.APP_PORT);
    if (Number.isInteger(p) && p > 0) return p;
  }
  if (process.env.PORT && process.env.PORT !== "8080") {
    const p = Number(process.env.PORT);
    if (Number.isInteger(p) && p > 0) return p;
  }
  return 3e3;
}
var PORT = resolveServerPort();
var sessions = /* @__PURE__ */ new Map();
var cachedPrices = null;
function doubleSha2562(buf) {
  const first = crypto2.createHash("sha256").update(buf).digest();
  return crypto2.createHash("sha256").update(first).digest();
}
function swapEndian322(hex) {
  const clean = hex.padStart(8, "0");
  let out = "";
  for (let i = 0; i < clean.length; i += 8) {
    const word = clean.slice(i, i + 8);
    out += word.slice(6, 8) + word.slice(4, 6) + word.slice(2, 4) + word.slice(0, 2);
  }
  return out;
}
function reverseBytesHex2(hex) {
  const clean = hex.length % 2 === 0 ? hex : "0" + hex;
  let out = "";
  for (let i = clean.length - 2; i >= 0; i -= 2) {
    out += clean.slice(i, i + 2);
  }
  return out;
}
function buildStratumHeader(session, params) {
  const jobId = String(params[0] ?? "");
  const prevhash = String(params[1] ?? "");
  const coinb1 = String(params[2] ?? "");
  const coinb2 = String(params[3] ?? "");
  const merkleBranch = Array.isArray(params[4]) ? params[4].map(String) : [];
  const version = String(params[5] ?? "20000000");
  const nbits = String(params[6] ?? "1d00ffff");
  const ntime = String(params[7] ?? "");
  const cleanJobs = Boolean(params[8]);
  session.extranonce2Counter = session.extranonce2Counter + 1 >>> 0;
  const en2Bytes = Math.max(1, Math.min(8, session.extranonce2Size || 4));
  const extranonce2 = session.extranonce2Counter.toString(16).padStart(en2Bytes * 2, "0").slice(-(en2Bytes * 2));
  const coinbaseHex = coinb1 + session.extranonce1 + extranonce2 + coinb2;
  let merkleRoot = doubleSha2562(Buffer.from(coinbaseHex, "hex"));
  for (const branchHex of merkleBranch) {
    const branchBuf = Buffer.from(branchHex, "hex");
    merkleRoot = doubleSha2562(Buffer.concat([merkleRoot, branchBuf]));
  }
  const versionLE = reverseBytesHex2(version.padStart(8, "0"));
  const prevhashLE = swapEndian322(prevhash.padStart(64, "0"));
  const merkleRootLE = merkleRoot.toString("hex");
  const ntimeLE = reverseBytesHex2(ntime.padStart(8, "0"));
  const nbitsLE = reverseBytesHex2(nbits.padStart(8, "0"));
  const nonceLE = "00000000";
  const headerHex = (versionLE + prevhashLE + merkleRootLE + ntimeLE + nbitsLE + nonceLE).slice(0, 160);
  return {
    jobId,
    prevhash,
    coinb1,
    coinb2,
    merkleBranch,
    version,
    nbits,
    ntime,
    cleanJobs,
    extranonce2,
    headerHex,
    difficulty: session.difficulty,
    receivedAt: Date.now()
  };
}
function broadcastEvent(session, event, payload) {
  const data = `event: ${event}
data: ${JSON.stringify(payload)}

`;
  for (const res of session.clients) {
    try {
      res.write(data);
    } catch {
      session.clients.delete(res);
    }
  }
}
function closeSession(sessionId, reason = "Desconectado") {
  const session = sessions.get(sessionId);
  if (!session) return;
  session.closedByUser = true;
  if (session.reconnectTimer) {
    clearTimeout(session.reconnectTimer);
    session.reconnectTimer = null;
  }
  broadcastEvent(session, "status", { connected: false, reconnecting: false, reason });
  for (const res of session.clients) {
    try {
      res.end();
    } catch {
    }
  }
  session.clients.clear();
  try {
    session.socket?.destroy();
  } catch {
  }
  sessions.delete(sessionId);
}
function attachStratumSocket(session, initial) {
  if (session.closedByUser) return;
  if (session.reconnectTimer) {
    clearTimeout(session.reconnectTimer);
    session.reconnectTimer = null;
  }
  const onConnected = () => {
    clearTimeout(connectTimer);
    socket.setTimeout(0);
    socket.setKeepAlive(true, 15e3);
    socket.setNoDelay(true);
    session.reconnecting = false;
    session.reconnectAttempt = 0;
    socket.write(JSON.stringify({ id: 1, method: "mining.subscribe", params: ["ARMHash/2.0"] }) + "\n");
    socket.write(
      JSON.stringify({ id: 2, method: "mining.authorize", params: [session.worker, session.password] }) + "\n"
    );
    if (!settled) {
      settled = true;
      initial?.onReady();
    } else {
      broadcastEvent(session, "status", {
        connected: true,
        reconnecting: false,
        subscribed: false,
        authorized: false,
        reason: "Socket TCP Stratum reconectado."
      });
    }
  };
  const tlsOptions = {
    host: session.host,
    port: session.port,
    rejectUnauthorized: false
  };
  if (!net2.isIP(session.host)) {
    tlsOptions.servername = session.host;
  }
  const socket = session.useTls ? tls2.connect(tlsOptions, onConnected) : new net2.Socket();
  session.socket = socket;
  session.buffer = "";
  session.subscribed = false;
  session.authorized = false;
  session.authResolved = false;
  session.authError = null;
  socket.setTimeout(15e3);
  let settled = !initial;
  let reconnectScheduled = false;
  const scheduleServerReconnect = (reason) => {
    if (session.closedByUser || !sessions.has(session.id) || reconnectScheduled) return;
    reconnectScheduled = true;
    session.reconnecting = true;
    session.reconnectAttempt += 1;
    const delayMs = Math.min(15e3, 2e3 * session.reconnectAttempt);
    broadcastEvent(session, "status", {
      connected: true,
      reconnecting: true,
      subscribed: false,
      authorized: false,
      reason: `${reason} Reconectando TCP em ${Math.round(delayMs / 1e3)}s...`
    });
    session.reconnectTimer = setTimeout(() => {
      session.reconnectTimer = null;
      attachStratumSocket(session);
    }, delayMs);
  };
  const connectTimer = setTimeout(() => {
    if (!settled) {
      settled = true;
      closeSession(session.id, "Tempo limite de conex\xE3o TCP esgotado");
      initial?.onInitialError(`Tempo limite esgotado ao conectar em ${session.host}:${session.port}.`, 504);
    } else {
      try {
        socket.destroy();
      } catch {
      }
      scheduleServerReconnect("Tempo limite TCP com o pool.");
    }
  }, 1e4);
  if (!session.useTls) {
    socket.connect(session.port, session.host, onConnected);
  }
  socket.on("data", (chunk) => {
    session.buffer += chunk.toString("utf8");
    let newlineIdx = session.buffer.indexOf("\n");
    while (newlineIdx !== -1) {
      const line = session.buffer.slice(0, newlineIdx).trim();
      session.buffer = session.buffer.slice(newlineIdx + 1);
      newlineIdx = session.buffer.indexOf("\n");
      if (!line) continue;
      try {
        const msg = JSON.parse(line);
        if (msg.id === 1 && Array.isArray(msg.result)) {
          session.subscribed = true;
          session.extranonce1 = String(msg.result[1] ?? "00000000");
          session.extranonce2Size = Number(msg.result[2] ?? 4);
          broadcastEvent(session, "status", {
            connected: true,
            reconnecting: false,
            subscribed: true,
            authorized: session.authorized,
            authResolved: session.authResolved,
            authError: session.authError,
            extranonce1: session.extranonce1
          });
        } else if (msg.id === 2) {
          session.authResolved = true;
          session.authorized = Boolean(msg.result);
          session.authError = msg.error ? String(JSON.stringify(msg.error)) : null;
          broadcastEvent(session, "status", {
            connected: true,
            reconnecting: false,
            subscribed: session.subscribed,
            authorized: session.authorized,
            authResolved: true,
            authError: session.authError
          });
        } else if (typeof msg.id === "number" && session.pendingSubmits.has(msg.id)) {
          const meta = session.pendingSubmits.get(msg.id);
          session.pendingSubmits.delete(msg.id);
          broadcastEvent(session, "share_result", {
            jobId: meta.jobId,
            nonceHex: meta.nonceHex,
            accepted: Boolean(msg.result),
            error: msg.error ? String(JSON.stringify(msg.error)) : null,
            latencyMs: Date.now() - meta.submittedAt
          });
        } else if (msg.method === "mining.set_difficulty" && Array.isArray(msg.params)) {
          const diff = Number(msg.params[0]);
          if (Number.isFinite(diff) && diff > 0) {
            session.difficulty = diff;
            if (session.lastJob) {
              session.lastJob.difficulty = diff;
            }
            broadcastEvent(session, "difficulty", { difficulty: diff });
          }
        } else if (msg.method === "mining.notify" && Array.isArray(msg.params)) {
          const job = buildStratumHeader(session, msg.params);
          session.lastJob = job;
          broadcastEvent(session, "job", job);
        }
      } catch {
      }
    }
  });
  socket.on("timeout", () => {
    socket.destroy(new Error("Tempo limite da conex\xE3o com o pool esgotado"));
  });
  socket.on("error", (err) => {
    clearTimeout(connectTimer);
    if (!settled) {
      settled = true;
      sessions.delete(session.id);
      initial?.onInitialError(`Falha ${session.useTls ? "TLS/SSL" : "TCP"} Stratum: ${err.message}`, 502);
    } else {
      scheduleServerReconnect(`Erro ${session.useTls ? "TLS" : "TCP"} (${err.message}).`);
    }
  });
  socket.on("close", () => {
    clearTimeout(connectTimer);
    if (!settled) {
      settled = true;
      sessions.delete(session.id);
      initial?.onInitialError("Conex\xE3o recusada pelo pool antes do handshake.", 502);
    } else if (!session.closedByUser && sessions.has(session.id)) {
      scheduleServerReconnect("Conex\xE3o interrompida pelo pool.");
    }
  });
}
async function startServer() {
  const app = express();
  app.set("trust proxy", 1);
  app.use(express.json({ limit: "256kb" }));
  let useHttps = false;
  let httpsCredentials = null;
  const sslKeyPath = process.env.SSL_KEY || path2.resolve(__dirname2, "ssl", "key.pem");
  const sslCertPath = process.env.SSL_CERT || path2.resolve(__dirname2, "ssl", "cert.pem");
  if (process.env.DISABLE_SSL !== "true" && fs2.existsSync(sslKeyPath) && fs2.existsSync(sslCertPath)) {
    try {
      const key = fs2.readFileSync(sslKeyPath);
      const cert = fs2.readFileSync(sslCertPath);
      tls2.createSecureContext({ key, cert });
      httpsCredentials = { key, cert };
      useHttps = true;
    } catch (sslErr) {
      console.error(
        `[SSL] Certificado ou chave inv\xE1lida em ${sslCertPath} / ${sslKeyPath}: ${sslErr.message}. Iniciando em HTTP.`
      );
    }
  }
  const vpsController = new VpsMinerController(__dirname2);
  vpsController.registerRoutes(app);
  app.post("/api/vps/cloud-heartbeat", (req, res) => {
    if (!vpsController.verifyAdminToken(req.headers.authorization)) {
      res.status(401).json({ error: "Sess\xE3o administrativa expirada ou inv\xE1lida." });
      return;
    }
    vpsController.recordCloudActivity();
    res.setHeader("Cache-Control", "no-store");
    res.json({ ok: true, summary: vpsController.getPublicSummary() });
  });
  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      https: useHttps,
      activeStratumSessions: sessions.size,
      vpsMining: vpsController.getPublicSummary().running
    });
  });
  app.get("/api/market-prices", async (_req, res) => {
    const now = Date.now();
    if (cachedPrices && now - cachedPrices.fetchedAt < 6e4) {
      res.json(cachedPrices.data);
      return;
    }
    try {
      const resp = await fetch(
        "https://api.coingecko.com/api/v3/simple/price?ids=verus-coin,bitcoin,litecoin,monero,tron,the-open-network,tether,dogecoin,dash,solana&vs_currencies=usd,brl",
        { signal: AbortSignal.timeout(6e3) }
      );
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      cachedPrices = { fetchedAt: now, data };
      res.json(data);
    } catch (err) {
      if (cachedPrices) {
        res.json(cachedPrices.data);
        return;
      }
      res.status(502).json({ error: `Falha ao buscar cota\xE7\xF5es: ${err.message}` });
    }
  });
  app.get("/api/pool/verus-stats", async (_req, res) => {
    try {
      const resp = await fetch("https://luckpool.net/verus/stats", {
        signal: AbortSignal.timeout(6e3)
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      res.json({
        hashrateString: data?.poolStats?.hashrateString ?? "\u2014",
        minerCount: Number(data?.poolStats?.minerCount ?? 0),
        workerCount: Number(data?.poolStats?.workerCount ?? 0),
        estimatedLuck: data?.poolStats?.estimatedLuck ?? "\u2014",
        blockReward: Number(data?.coinStats?.blockReward ?? 6)
      });
    } catch (err) {
      res.status(502).json({ error: `Luckpool indispon\xEDvel: ${err.message}` });
    }
  });
  app.get("/api/pool/verus-miner/:address", async (req, res) => {
    const address = String(req.params.address ?? "").trim();
    if (!address || !/^[a-zA-Z0-9]{20,64}$/.test(address)) {
      res.status(400).json({ error: "Endere\xE7o Verus (R...) inv\xE1lido." });
      return;
    }
    try {
      const resp = await fetch(
        `https://luckpool.net/verus/miner/${encodeURIComponent(address)}`,
        { signal: AbortSignal.timeout(6e3) }
      );
      const data = await resp.json();
      if (!resp.ok || data?.error) {
        res.status(404).json({ error: "Endere\xE7o ainda sem shares registrados no Luckpool." });
        return;
      }
      res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
      res.json(data);
    } catch (err) {
      res.status(502).json({ error: `Erro ao consultar Luckpool: ${err.message}` });
    }
  });
  app.get("/api/pool/unmineable/:coin/:address", async (req, res) => {
    const coin = String(req.params.coin ?? "").trim().toUpperCase();
    const rawAddr = String(req.params.address ?? "").trim();
    const address = rawAddr.toUpperCase().startsWith(`${coin}:`) ? rawAddr.slice(coin.length + 1) : rawAddr;
    if (!/^[A-Z0-9]{2,10}$/.test(coin) || !/^[a-zA-Z0-9._:-]{16,128}$/.test(address)) {
      res.status(400).json({ error: "Moeda ou endere\xE7o de carteira inv\xE1lido." });
      return;
    }
    try {
      const addrResp = await fetch(
        `https://api.unmineable.com/v4/address/${encodeURIComponent(address)}?coin=${encodeURIComponent(coin)}`,
        { signal: AbortSignal.timeout(6e3) }
      );
      const addrJson = await addrResp.json();
      if (!addrJson?.success || !addrJson?.data) {
        res.status(404).json({
          error: addrJson?.msg ? `unMineable: ${addrJson.msg}` : `Endere\xE7o n\xE3o reconhecido para ${coin} no unMineable.`
        });
        return;
      }
      const addrData = addrJson.data;
      let statsData = null;
      if (addrData.uuid) {
        try {
          const statsResp = await fetch(
            `https://api.unmineable.com/v4/account/${encodeURIComponent(String(addrData.uuid))}/stats`,
            { signal: AbortSignal.timeout(5e3) }
          );
          const statsJson = await statsResp.json();
          if (statsJson?.success && statsJson?.data) {
            statsData = statsJson.data;
          }
        } catch {
        }
      }
      const rewarded = statsData?.rewarded ?? {};
      res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
      res.json({
        balance: String(statsData?.balance ?? addrData.balance ?? "0"),
        balance_payable: String(addrData.balance_payable ?? "0"),
        payment_threshold: String(statsData?.payment_threshold ?? addrData.payment_threshold ?? "\u2014"),
        network: String(addrData.network ?? statsData?.network ?? ""),
        paid: String(statsData?.paid ?? "0"),
        past_24h: String(rewarded.past_24h ?? "0"),
        fresh: Boolean(addrData.fresh),
        uuid: addrData.uuid ? String(addrData.uuid) : null
      });
    } catch (err) {
      res.status(502).json({ error: `Erro ao consultar unMineable: ${err.message}` });
    }
  });
  app.get("/api/pool/zpool-status", async (_req, res) => {
    try {
      const resp = await fetch("https://www.zpool.ca/api/status", {
        signal: AbortSignal.timeout(6e3)
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      res.json({
        yespowerADVC: data?.yespowerADVC ?? null,
        yespowerSUGAR: data?.yespowerSUGAR ?? null,
        yespower: data?.yespower ?? null
      });
    } catch (err) {
      res.status(502).json({ error: `Zpool indispon\xEDvel: ${err.message}` });
    }
  });
  app.get("/api/pool/zpool-wallet/:address", async (req, res) => {
    const rawAddress = String(req.params.address ?? "").trim();
    const dotIdx = rawAddress.indexOf(".");
    const address = dotIdx > 15 ? rawAddress.slice(0, dotIdx).trim() : rawAddress;
    if (!address || !/^[a-zA-Z0-9:_-]{18,120}$/.test(address)) {
      res.status(400).json({ error: "Endere\xE7o de carteira inv\xE1lido." });
      return;
    }
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
    const fetchHeaders = {
      Accept: "application/json, text/plain, */*",
      "User-Agent": "Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"
    };
    const fetchZpoolJson = async (endpoint) => {
      const resp = await fetch(
        `https://www.zpool.ca/api/${endpoint}?address=${encodeURIComponent(address)}`,
        { signal: AbortSignal.timeout(7e3), headers: fetchHeaders }
      );
      const text = await resp.text();
      if (resp.status === 403 || resp.status === 429) {
        throw new Error(`Zpool limitou consultas (HTTP ${resp.status}). Aguarde alguns segundos e tente novamente.`);
      }
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }
      let data;
      try {
        data = JSON.parse(text);
      } catch {
        throw new Error("Resposta inv\xE1lida da API da Zpool.");
      }
      return data;
    };
    try {
      let data;
      try {
        data = await fetchZpoolJson("wallet");
      } catch (primaryErr) {
        try {
          data = await fetchZpoolJson("walletEx");
        } catch {
          throw primaryErr;
        }
      }
      if (typeof data?.error === "string" && data.error.trim().length > 0) {
        res.status(400).json({ error: `Zpool: ${data.error.trim()}` });
        return;
      }
      const unsold = Number(data?.unsold ?? 0) || 0;
      const unpaid = Number(data?.unpaid ?? 0) || 0;
      const balance = Number(data?.balance ?? 0) || 0;
      const total = Number(data?.total ?? data?.paidtotal ?? 0) || 0;
      const paid24h = Number(data?.paid24h ?? 0) || 0;
      const currency = typeof data?.currency === "string" ? data.currency : "";
      res.json({
        currency,
        unsold,
        unpaid,
        balance,
        total,
        paid24h,
        hasActivity: Boolean(
          currency || unsold > 0 || unpaid > 0 || balance > 0 || total > 0 || paid24h > 0
        )
      });
    } catch (err) {
      res.status(502).json({ error: `Erro ao consultar Zpool: ${err.message}` });
    }
  });
  const serverYespowerWs = new YespowerWorkspace();
  app.post("/api/verify-pow", (req, res) => {
    const { headerHex, nonce, algorithm } = req.body ?? {};
    const cleanHex = typeof headerHex === "string" ? headerHex.trim() : "";
    if (!cleanHex || !/^[0-9a-fA-F]+$/.test(cleanHex) || typeof nonce !== "number" || !Number.isFinite(nonce) || nonce < 0) {
      res.status(400).json({ error: "Par\xE2metros inv\xE1lidos." });
      return;
    }
    const buf = Buffer.alloc(80);
    Buffer.from(cleanHex.padEnd(160, "0").slice(0, 160), "hex").copy(buf);
    buf.writeUInt32LE(nonce >>> 0, 76);
    if (algorithm === "sha256d") {
      const hash = doubleSha2562(buf);
      const digestHex = Buffer.from(hash).reverse().toString("hex");
      let leadingZeroBits = 0;
      for (let i = 0; i < digestHex.length; i++) {
        const nibble = parseInt(digestHex[i], 16);
        if (nibble === 0) {
          leadingZeroBits += 4;
        } else {
          leadingZeroBits += Math.clz32(nibble) - 28;
          break;
        }
      }
      res.json({ verified: true, digestHex, leadingZeroBits });
      return;
    }
    if (algorithm === "yespower_advc" || algorithm === "yespower_sugar" || algorithm === "yespower_arm") {
      const pers = algorithm === "yespower_sugar" ? YESPOWER_PERS.SUGAR : algorithm === "yespower_advc" ? YESPOWER_PERS.ADVC : null;
      const out = serverYespowerWs.hash(buf, { version: 10, N: 2048, r: 32, pers });
      const digestHex = Buffer.from(out).reverse().toString("hex");
      const leadingZeroBits = countLeadingZeroBitsLE(out);
      res.json({ verified: true, digestHex, leadingZeroBits });
      return;
    }
    res.status(400).json({ verified: false, error: "Algoritmo n\xE3o suportado para auditoria." });
  });
  app.post("/api/stratum/connect", (req, res) => {
    const { host, port, worker, password, useTls: bodyTls } = req.body ?? {};
    const rawHost = typeof host === "string" ? host.trim() : "";
    const useTls = /^(stratum\+(?:ssl|tls)|ssl|tls):\/\//i.test(rawHost) || Boolean(bodyTls);
    let cleanHost = rawHost.replace(/^(stratum\+(?:tcp|ssl|tls)|stratum|tcp|ssl|tls):\/\//i, "").replace(/\/+$/, "");
    let parsedPort = Number(port);
    if (cleanHost.includes(":") && !cleanHost.startsWith("[")) {
      const [hPart, pPart] = cleanHost.split(":");
      if (hPart && pPart && /^\d+$/.test(pPart)) {
        cleanHost = hPart.trim();
        if (!Number.isInteger(parsedPort) || parsedPort <= 0) {
          parsedPort = Number(pPart);
        }
      }
    }
    const cleanWorker = typeof worker === "string" ? worker.trim() : "";
    const cleanPass = typeof password === "string" && password.length > 0 ? password : "x";
    if (!cleanHost || isBlockedVpsPoolHost(cleanHost)) {
      res.status(400).json({ error: "Host Stratum inv\xE1lido ou n\xE3o permitido." });
      return;
    }
    if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
      res.status(400).json({ error: "Porta TCP inv\xE1lida (1\u201365535)." });
      return;
    }
    if (!cleanWorker || cleanWorker.length > 180) {
      res.status(400).json({ error: "Informe um endere\xE7o de carteira ou worker v\xE1lido." });
      return;
    }
    if (sessions.size >= 64) {
      const oldestKey = sessions.keys().next().value;
      if (oldestKey) closeSession(oldestKey, "Limite de sess\xF5es atingido");
    }
    const sessionId = crypto2.randomUUID();
    const session = {
      id: sessionId,
      host: cleanHost,
      port: parsedPort,
      useTls,
      worker: cleanWorker,
      password: cleanPass,
      socket: null,
      extranonce1: "00000000",
      extranonce2Size: 4,
      extranonce2Counter: 0,
      difficulty: 1,
      authorized: false,
      authResolved: false,
      authError: null,
      subscribed: false,
      reconnecting: false,
      closedByUser: false,
      reconnectAttempt: 0,
      reconnectTimer: null,
      buffer: "",
      msgId: 3,
      pendingSubmits: /* @__PURE__ */ new Map(),
      clients: /* @__PURE__ */ new Set(),
      lastJob: null,
      lastActivityAt: Date.now()
    };
    sessions.set(sessionId, session);
    attachStratumSocket(session, {
      onReady: () => {
        res.json({ sessionId, host: cleanHost, port: parsedPort, worker: cleanWorker });
      },
      onInitialError: (message, status) => {
        if (!res.headersSent) {
          res.status(status).json({ error: message });
        }
      }
    });
  });
  app.get("/api/stratum/ping", (req, res) => {
    const sessionId = String(req.query.sessionId ?? "");
    const session = sessions.get(sessionId);
    if (session && !session.closedByUser) {
      session.lastActivityAt = Date.now();
    }
    res.json({
      ok: true,
      active: Boolean(session && !session.closedByUser),
      reconnecting: Boolean(session?.reconnecting),
      subscribed: Boolean(session?.subscribed),
      authorized: Boolean(session?.authorized)
    });
  });
  app.get("/api/stratum/stream", (req, res) => {
    const sessionId = String(req.query.sessionId ?? "");
    const session = sessions.get(sessionId);
    if (!session || session.closedByUser) {
      res.status(404).json({ error: "Sess\xE3o Stratum n\xE3o encontrada." });
      return;
    }
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();
    session.clients.add(res);
    session.lastActivityAt = Date.now();
    res.write(
      `event: status
data: ${JSON.stringify({
        connected: true,
        reconnecting: session.reconnecting,
        subscribed: session.subscribed,
        authorized: session.authorized,
        authResolved: session.authResolved,
        authError: session.authError,
        difficulty: session.difficulty
      })}

`
    );
    if (session.lastJob) {
      res.write(`event: job
data: ${JSON.stringify(session.lastJob)}

`);
    }
    const keepalive = setInterval(() => {
      try {
        session.lastActivityAt = Date.now();
        res.write(": keepalive\n\n");
      } catch {
        clearInterval(keepalive);
      }
    }, 15e3);
    req.on("close", () => {
      clearInterval(keepalive);
      session.clients.delete(res);
      session.lastActivityAt = Date.now();
    });
  });
  const stratumReaper = setInterval(() => {
    const now = Date.now();
    for (const [sid, session] of sessions.entries()) {
      if (session.clients.size === 0 && now - session.lastActivityAt > 9e4) {
        closeSession(sid, "Sess\xE3o encerrada automaticamente por inatividade.");
      }
    }
  }, 3e4);
  stratumReaper.unref();
  app.post("/api/stratum/submit", (req, res) => {
    const { sessionId, jobId, extranonce2, ntime, nonceHex } = req.body ?? {};
    const session = sessions.get(String(sessionId ?? ""));
    if (!session || session.closedByUser) {
      res.status(404).json({ error: "Sess\xE3o Stratum inativa." });
      return;
    }
    session.lastActivityAt = Date.now();
    if (session.reconnecting || !session.socket || session.socket.destroyed || !session.socket.writable) {
      res.status(503).json({ error: "Reconectando TCP ao pool, aguarde..." });
      return;
    }
    const id = session.msgId++;
    if (session.pendingSubmits.size >= 500) {
      const oldestId = session.pendingSubmits.keys().next().value;
      if (oldestId !== void 0) session.pendingSubmits.delete(oldestId);
    }
    session.pendingSubmits.set(id, {
      jobId: String(jobId ?? ""),
      nonceHex: String(nonceHex ?? ""),
      submittedAt: Date.now()
    });
    const payload = JSON.stringify({
      id,
      method: "mining.submit",
      params: [
        session.worker,
        String(jobId ?? ""),
        String(extranonce2 ?? "00000000"),
        String(ntime ?? ""),
        String(nonceHex ?? "00000000")
      ]
    }) + "\n";
    session.socket.write(payload);
    res.json({ submitted: true, id });
  });
  app.post("/api/stratum/disconnect", (req, res) => {
    const { sessionId } = req.body ?? {};
    closeSession(String(sessionId ?? ""), "Encerrado pelo usu\xE1rio");
    res.json({ disconnected: true });
  });
  app.get("/api/export/vps-install.sh", (req, res) => {
    const protoHeader = String(req.headers["x-forwarded-proto"] ?? "").split(",")[0].trim();
    const proto = protoHeader === "https" || protoHeader === "http" ? protoHeader : req.protocol;
    const hostHeader = String(req.headers["x-forwarded-host"] ?? req.headers.host ?? `127.0.0.1:${PORT}`).split(",")[0].trim();
    const baseUrl = `${proto}://${hostHeader}`;
    const script = [
      "#!/usr/bin/env bash",
      "set -euo pipefail",
      'if [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1; then SUDO="sudo"; else SUDO=""; fi',
      "if command -v apt-get >/dev/null 2>&1; then",
      "  export DEBIAN_FRONTEND=noninteractive",
      "  $SUDO apt-get update -y >/dev/null 2>&1 || true",
      "  $SUDO apt-get install -y curl ca-certificates unzip >/dev/null 2>&1 || true",
      "elif command -v dnf >/dev/null 2>&1; then",
      "  $SUDO dnf install -y curl ca-certificates unzip >/dev/null 2>&1 || true",
      "fi",
      "mkdir -p /opt/armhash && cd /opt/armhash",
      `echo "Baixando pacote ARMHash de ${baseUrl}/api/export/zip ..."`,
      `curl -fL "${baseUrl}/api/export/zip" -o /opt/armhash/armhash-projeto.zip`,
      'unzip -o /opt/armhash/armhash-projeto.zip -x "data/*" "ssl/*"',
      "bash /opt/armhash/instalar-vps.sh",
      ""
    ].join("\n");
    res.setHeader("Content-Type", "text/x-shellscript; charset=utf-8");
    res.setHeader("Content-Disposition", 'inline; filename="vps-install.sh"');
    res.send(script);
  });
  app.get("/api/export/zip", async (_req, res) => {
    try {
      const zip = new JSZip();
      const allowRootFiles = [
        "package.json",
        "tsconfig.json",
        "vite.config.ts",
        "index.html",
        "metadata.json",
        "server.ts",
        "server-vps-miner.ts",
        "instalar-vps.sh",
        "render.yaml",
        ".env.example",
        "firebase-applet-config.json"
      ];
      for (const rel of allowRootFiles) {
        const abs = path2.join(__dirname2, rel);
        if (fs2.existsSync(abs) && fs2.statSync(abs).isFile()) {
          zip.file(rel, fs2.readFileSync(abs));
        }
      }
      const addDir = (relDir) => {
        const absDir = path2.join(__dirname2, relDir);
        if (!fs2.existsSync(absDir)) return;
        for (const entry of fs2.readdirSync(absDir, { withFileTypes: true })) {
          if (entry.name.startsWith(".")) continue;
          const relPath = path2.posix.join(relDir.replace(/\\/g, "/"), entry.name);
          if (relPath === "public/assets/aistudio" || relPath.startsWith("public/assets/aistudio/")) {
            continue;
          }
          const fullPath = path2.join(absDir, entry.name);
          if (entry.isDirectory()) {
            addDir(relPath);
          } else if (entry.isFile()) {
            zip.file(relPath, fs2.readFileSync(fullPath));
          }
        }
      };
      addDir("src");
      addDir("native");
      addDir("public");
      addDir("dist");
      zip.file(
        "instalar-termux.sh",
        [
          "#!/usr/bin/env bash",
          "set -e",
          "",
          'echo "=== ARMHash \u2014 Instalador Completo Termux ==="',
          'case "$PWD" in',
          "  /sdcard*|/storage/*|*/storage/downloads*|*/storage/shared*)",
          '    echo "ERRO: Nao execute dentro de /sdcard ou Downloads (o Android bloqueia symlinks do npm)."',
          '    echo "Copie para ~/armhash primeiro:"',
          '    echo "  mkdir -p ~/armhash && cp -r ./* ~/armhash/ && cd ~/armhash && bash instalar-termux.sh"',
          "    exit 1",
          "    ;;",
          "esac",
          "",
          'echo "[1/5] Atualizando Termux e instalando dependencias do sistema..."',
          "export DEBIAN_FRONTEND=noninteractive",
          "pkg update -y || true",
          'apt-get upgrade -y -o Dpkg::Options::="--force-confold" || true',
          "pkg install -y nodejs-lts git curl unzip python clang make binutils pkg-config openssl-tool || \\",
          "  pkg install -y nodejs git curl unzip python clang make binutils pkg-config openssl-tool || {",
          '    echo "ERRO: Falha ao instalar pacotes do Termux. Use o Termux do F-Droid ou GitHub (nao o da Play Store)."',
          "    exit 1",
          "  }",
          "pkg install -y termux-api >/dev/null 2>&1 || true",
          "",
          `NODE_MAJOR=$(node -p "process.versions.node.split('.')[0]" 2>/dev/null || echo 0)`,
          'if [ "$NODE_MAJOR" -lt 22 ]; then',
          "  pkg install -y nodejs || true",
          "fi",
          "",
          'echo "[2/5] Configurando node-gyp para Android..."',
          'mkdir -p "$HOME/.gyp"',
          `printf '{"variables":{"android_ndk_path":""}}\\n' > "$HOME/.gyp/include.gypi"`,
          "",
          'echo "[3/5] Instalando todas as dependencias Node.js (npm install)..."',
          "npm install --legacy-peer-deps --no-audit --no-fund",
          "",
          'echo "[4/5] Compilando app web (Vite + server.mjs)..."',
          "if ! npm run build; then",
          '  if [ -f "dist/index.html" ]; then',
          '    echo "AVISO: Build local falhou neste aparelho, usando dist/ pre-compilado do ZIP."',
          "  else",
          '    echo "ERRO: Falha ao compilar dist/."',
          "    exit 1",
          "  fi",
          "fi",
          "npx esbuild server.ts --bundle --platform=node --format=esm --packages=external --outfile=server.mjs >/dev/null 2>&1 || true",
          "",
          'echo "[5/5] Criando comandos globais (armhash, armhash-bg, armhash-parar) e iniciando..."',
          'mkdir -p "$PREFIX/bin"',
          `cat << 'BIN' > "$PREFIX/bin/armhash"`,
          "#!/usr/bin/env bash",
          'cd "$HOME/armhash" || exit 1',
          "if command -v termux-wake-lock >/dev/null 2>&1; then",
          "  timeout 3 termux-wake-lock >/dev/null 2>&1 || true",
          "fi",
          'if [ -f "server.mjs" ]; then',
          "  NODE_ENV=production exec node --max-old-space-size=256 server.mjs",
          "else",
          `  NODE_MAJOR=$(node -p "process.versions.node.split('.')[0]" 2>/dev/null || echo 0)`,
          `  NODE_MINOR=$(node -p "process.versions.node.split('.')[1]" 2>/dev/null || echo 0)`,
          '  if [ "$NODE_MAJOR" -gt 22 ] || { [ "$NODE_MAJOR" -eq 22 ] && [ "$NODE_MINOR" -ge 18 ]; }; then',
          "    NODE_ENV=production exec node --max-old-space-size=256 server.ts",
          "  else",
          "    NODE_ENV=production exec npx tsx server.ts",
          "  fi",
          "fi",
          "BIN",
          `cat << 'BGBIN' > "$PREFIX/bin/armhash-bg"`,
          "#!/usr/bin/env bash",
          'APP_DIR="$HOME/armhash"',
          'PID_FILE="$APP_DIR/armhash.pid"',
          'LOG_FILE="$APP_DIR/armhash.log"',
          'APP_PORT="${PORT:-3000}"',
          'cd "$APP_DIR" || exit 1',
          "if command -v termux-wake-lock >/dev/null 2>&1; then timeout 3 termux-wake-lock >/dev/null 2>&1 || true; fi",
          'if [ -f "$PID_FILE" ]; then',
          '  OLD_PID=$(cat "$PID_FILE" 2>/dev/null || true)',
          '  if [ -n "$OLD_PID" ] && kill -0 "$OLD_PID" 2>/dev/null; then',
          '    kill "$OLD_PID" 2>/dev/null || true',
          '    for _ in 1 2 3 4 5; do kill -0 "$OLD_PID" 2>/dev/null || break; sleep 0.5; done',
          '    kill -9 "$OLD_PID" 2>/dev/null || true',
          "  fi",
          '  rm -f "$PID_FILE"',
          "fi",
          `PORT_BUSY=$(node -e "const n=require('net'),s=n.connect(\${APP_PORT},'127.0.0.1');s.on('connect',()=>{console.log('1');s.destroy()});s.on('error',()=>console.log('0'));" 2>/dev/null || echo 0)`,
          'if [ "$PORT_BUSY" = "1" ]; then',
          '  echo "ERRO: A porta $APP_PORT ja esta ocupada por outro processo. Encerre-o antes de iniciar."',
          "  exit 1",
          "fi",
          'if [ -f "$APP_DIR/server.mjs" ]; then',
          '  CMD=(node --max-old-space-size=256 "$APP_DIR/server.mjs")',
          'elif [ -f "$APP_DIR/server.ts" ]; then',
          `  NODE_MAJOR=$(node -p "process.versions.node.split('.')[0]" 2>/dev/null || echo 0)`,
          `  NODE_MINOR=$(node -p "process.versions.node.split('.')[1]" 2>/dev/null || echo 0)`,
          '  if [ "$NODE_MAJOR" -gt 22 ] || { [ "$NODE_MAJOR" -eq 22 ] && [ "$NODE_MINOR" -ge 18 ]; }; then',
          '    CMD=(node --max-old-space-size=256 "$APP_DIR/server.ts")',
          "  else",
          '    CMD=(npx tsx "$APP_DIR/server.ts")',
          "  fi",
          "else",
          '  echo "ERRO: server.mjs ou server.ts nao encontrado."',
          "  exit 1",
          "fi",
          "if command -v setsid >/dev/null 2>&1; then",
          '  PORT="$APP_PORT" NODE_ENV=production setsid nohup "${CMD[@]}" > "$LOG_FILE" 2>&1 < /dev/null &',
          "else",
          '  PORT="$APP_PORT" NODE_ENV=production nohup "${CMD[@]}" > "$LOG_FILE" 2>&1 < /dev/null &',
          "fi",
          "NEW_PID=$!",
          'echo "$NEW_PID" > "$PID_FILE"',
          "READY=0",
          "for _ in 1 2 3 4 5 6 7 8; do",
          '  kill -0 "$NEW_PID" 2>/dev/null || break',
          `  OK=$(node -e "const n=require('net'),s=n.connect(\${APP_PORT},'127.0.0.1');s.on('connect',()=>{console.log('1');s.destroy()});s.on('error',()=>console.log('0'));" 2>/dev/null || echo 0)`,
          '  if [ "$OK" = "1" ]; then READY=1; break; fi',
          "  sleep 0.5",
          "done",
          'if [ "$READY" = "1" ] && kill -0 "$NEW_PID" 2>/dev/null; then',
          '  echo "ARMHash rodando em segundo plano (PID $NEW_PID)."',
          "else",
          '  echo "ERRO ao iniciar em segundo plano. Ultimas linhas de $LOG_FILE:"',
          '  tail -n 20 "$LOG_FILE" 2>/dev/null || true',
          '  rm -f "$PID_FILE"',
          "  exit 1",
          "fi",
          "BGBIN",
          `cat << 'STOPBIN' > "$PREFIX/bin/armhash-parar"`,
          "#!/usr/bin/env bash",
          'PID_FILE="$HOME/armhash/armhash.pid"',
          'if [ -f "$PID_FILE" ]; then',
          '  PID=$(cat "$PID_FILE" 2>/dev/null || true)',
          '  if [ -n "$PID" ] && kill -0 "$PID" 2>/dev/null; then',
          '    kill "$PID" 2>/dev/null || true',
          '    for _ in 1 2 3 4 5; do kill -0 "$PID" 2>/dev/null || break; sleep 0.5; done',
          '    kill -9 "$PID" 2>/dev/null || true',
          "  fi",
          '  rm -f "$PID_FILE"',
          "fi",
          "if command -v termux-wake-unlock >/dev/null 2>&1; then timeout 3 termux-wake-unlock >/dev/null 2>&1 || true; fi",
          'echo "ARMHash encerrado."',
          "STOPBIN",
          'chmod +x "$PREFIX/bin/armhash" "$PREFIX/bin/armhash-bg" "$PREFIX/bin/armhash-parar"',
          "",
          'if [ -f "ssl/cert.pem" ] && [ -f "ssl/key.pem" ]; then',
          '  echo "Pronto! Abra no Chrome: https://localhost:3000"',
          "else",
          '  echo "Pronto! Abra no Chrome: http://localhost:3000"',
          "fi",
          'echo "Para rodar em segundo plano: armhash-bg (parar: armhash-parar)"',
          'bash "$PREFIX/bin/armhash-bg"',
          ""
        ].join("\n")
      );
      zip.file(
        "README-TERMUX.txt",
        [
          "ARMHash \u2014 Como rodar no Termux (Android) ou em VPS Linux (Locaweb Cloud)",
          "",
          "1) No Termux (Android):",
          "   IMPORTANTE: Use o Termux do F-Droid ou GitHub (o da Play Store esta descontinuado).",
          "   IMPORTANTE: Extraia dentro de ~/armhash (NUNCA dentro de /sdcard ou Downloads).",
          "",
          "   Comandos prontos:",
          "     termux-setup-storage",
          "     pkg update -y && pkg install -y unzip",
          "     mkdir -p ~/armhash && cd ~/armhash",
          "     unzip -o ~/storage/downloads/armhash-projeto.zip",
          "     bash instalar-termux.sh",
          "",
          "   Depois que ja estiver instalado, para iniciar de novo basta rodar:",
          "     armhash",
          "   E abrir http://localhost:3000 no Chrome (Menu -> Instalar aplicativo).",
          "",
          "2) Na VPS Linux (Locaweb Cloud / Ubuntu / Debian / AlmaLinux):",
          "   Com ZIP enviado para a VPS:",
          "     apt-get update && apt-get install -y unzip curl",
          "     mkdir -p /opt/armhash && cd /opt/armhash",
          '     unzip -o ~/armhash-projeto.zip -x "data/*" "ssl/*"',
          "     bash instalar-vps.sh",
          "",
          "   Ou via GitHub:",
          "     git clone SEU_REPOSITORIO /opt/armhash && cd /opt/armhash",
          "     bash instalar-vps.sh",
          "",
          '   Depois acesse http://IP_DA_VPS:3000, abra "Admin VPS", defina sua senha e carteira',
          '   e ative "Sempre minerar automaticamente ao iniciar a VPS".',
          "",
          "3) Render / Koyeb / Cloud Run:",
          "   Build: npm install && npm run build",
          "   Start: npm start (com NODE_ENV=production; PORT e lida automaticamente)",
          ""
        ].join("\n")
      );
      const archive = await zip.generateAsync({
        type: "nodebuffer",
        compression: "DEFLATE",
        compressionOptions: { level: 6 }
      });
      res.setHeader("Content-Type", "application/zip");
      res.setHeader("Content-Disposition", 'attachment; filename="armhash-projeto.zip"');
      res.setHeader("Content-Length", String(archive.length));
      res.send(archive);
    } catch (err) {
      res.status(500).json({ error: `Falha ao gerar ZIP: ${err.message}` });
    }
  });
  const httpsServer = useHttps && httpsCredentials ? https.createServer(httpsCredentials, app) : null;
  const plainHttpServer = httpsServer ? null : http.createServer(app);
  const httpRedirectServer = httpsServer ? http.createServer((req, res) => {
    const hostHeader = req.headers.host || `localhost:${PORT}`;
    res.writeHead(301, {
      Location: `https://${hostHeader}${req.url || "/"}`
    });
    res.end();
  }) : null;
  if (httpsServer) {
    httpsServer.on("tlsClientError", (_err, tlsSocket) => {
      if (tlsSocket && !tlsSocket.destroyed) {
        tlsSocket.destroy();
      }
    });
    httpsServer.on("clientError", (_err, socket) => {
      if (socket && !socket.destroyed) {
        socket.destroy();
      }
    });
  }
  const wsAttachTarget = httpsServer ?? plainHttpServer;
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "Endpoint API n\xE3o encontrado." });
  });
  const distDir = path2.resolve(__dirname2, "dist");
  let servedViaVite = false;
  if (process.env.NODE_ENV !== "production") {
    try {
      const { createServer: createViteServer } = await import("vite");
      const hmrDisabled = process.env.DISABLE_HMR === "true";
      const vite = await createViteServer({
        server: {
          middlewareMode: true,
          ws: false,
          hmr: false
        },
        plugins: [
          ...hmrDisabled ? [
            {
              name: "disable-vite-client-ws-when-hmr-off",
              enforce: "post",
              transform(code, id) {
                const normalizedId = id.replace(/\\/g, "/").split("?")[0];
                if (normalizedId.endsWith("/vite/dist/client/client.mjs") || normalizedId.endsWith("/vite/dist/client/bundledDevClient.mjs")) {
                  let next = code.replace(
                    /const transport = normalizeModuleRunnerTransport\(\(\(\) => \{[\s\S]*?\n\}\)\(\)\);/,
                    "const transport = normalizeModuleRunnerTransport({ async connect() {}, async disconnect() {}, send() {} });"
                  );
                  if (next === code) {
                    next = code.replace(
                      /createConnection:\s*\(\)\s*=>\s*new WebSocket\([^)]*\)/g,
                      "createConnection: () => ({ readyState: 1, OPEN: 1, addEventListener() {}, removeEventListener() {}, send() {}, close() {} })"
                    );
                  }
                  return next !== code ? { code: next, map: null } : null;
                }
                return null;
              }
            }
          ] : []
        ],
        appType: "spa"
      });
      app.use(vite.middlewares);
      servedViaVite = true;
    } catch {
      if (!fs2.existsSync(path2.join(distDir, "index.html"))) {
        throw new Error('Vite n\xE3o dispon\xEDvel e pasta dist/ n\xE3o encontrada. Execute "npm run build".');
      }
    }
  }
  if (!servedViaVite) {
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      res.sendFile(path2.join(distDir, "index.html"));
    });
  }
  const activeServer = httpsServer || plainHttpServer;
  activeServer.listen(PORT, "0.0.0.0", () => {
    console.log(
      `ARMHash server listening on ${useHttps ? "https" : "http"}://0.0.0.0:${PORT}`
    );
    vpsController.initOnBoot();
  });
  const shutdown = () => {
    vpsController.stopMining();
    for (const sid of [...sessions.keys()]) {
      closeSession(sid, "Servidor encerrado");
    }
    httpsServer?.closeAllConnections?.();
    httpRedirectServer?.closeAllConnections?.();
    plainHttpServer?.closeAllConnections?.();
    const forceTimer = setTimeout(() => process.exit(0), 1500);
    forceTimer.unref();
    activeServer.close(() => {
      clearTimeout(forceTimer);
      process.exit(0);
    });
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}
startServer();
