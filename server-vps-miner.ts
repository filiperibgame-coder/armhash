import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import tls from 'node:tls';
import path from 'node:path';
import { execFile, execFileSync, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { promisify } from 'node:util';
import { Worker } from 'node:worker_threads';
import express from 'express';
import { YESPOWER_PERS, difficultyToTarget256BE } from './src/lib/yespower.ts';
import { buildYespowerV1WasmBytes } from './src/lib/yespowerWasm.ts';
import {
  PTR_HDR,
  PTR_OUT,
  PTR_PERS,
  PTR_TARGET,
  buildYespowerV1WasmSimdBytes,
} from './src/lib/yespowerWasmSimd.ts';

const execFileAsync = promisify(execFile);

export type VpsCoinCode =
  | 'BTC'
  | 'LTC'
  | 'SUGAR'
  | 'ADVC'
  | 'VRSC'
  | 'DASH'
  | 'BCH'
  | 'CUSTOM';

export type VpsMiningAlgorithm =
  | 'yespower_advc'
  | 'yespower_sugar'
  | 'yespower_tide'
  | 'yespower_r16'
  | 'yespower_arm'
  | 'yescrypt'
  | 'yescrypt_r16'
  | 'minotaurx'
  | 'sha256d';

export type VpsMinerEngine =
  | 'armhash-native'
  | 'srbminer-multi'
  | 'cpuminer-opt';

export interface VirtualAccountConfig {
  id: string;
  username: string;
  email?: string;
  authMethod?: 'email' | 'wallet';
  coin: VpsCoinCode;
  wallet: string;
  workerName: string;
  algorithm: VpsMiningAlgorithm;
  allocatedThreads: number;
  earningsMultiplier: number;
  active: boolean;
  createdAt?: string;
  passwordHash?: string;
  passwordSalt?: string;
}

export type PublicVirtualAccount = Omit<VirtualAccountConfig, 'passwordHash' | 'passwordSalt'>;

export interface VpsConfig {
  enabled: boolean;
  autoStartOnBoot: boolean;
  syncClientWallet: boolean;
  coin: VpsCoinCode;
  wallet: string;
  workerName: string;
  poolHost: string;
  poolPort: number;
  useTls: boolean;
  password: string;
  algorithm: VpsMiningAlgorithm;
  minerEngine: VpsMinerEngine;
  threads: number;
  dutyCycle: number;
  diskCacheMb: number;
  preferNativeMiner: boolean;
  maxCpuLoadPct: number;
  autoShutdownUnconfigured: boolean;
  autoShutdownIdleMin: number;
  virtualAccounts?: VirtualAccountConfig[];
  updatedAt: string | null;
}

interface StoredVpsFile extends VpsConfig {
  adminPasswordHash?: string;
  adminPasswordSalt?: string;
}

export interface VpsLogEntry {
  id: string;
  time: string;
  kind: 'info' | 'job' | 'accepted' | 'rejected' | 'error';
  message: string;
}

export interface VpsMemoryTelemetry {
  ramTotalMb: number;
  ramFreeMb: number;
  swapTotalMb: number;
  swapFreeMb: number;
  diskTotalMb: number;
  diskFreeMb: number;
  diskCacheAllocatedMb: number;
  diskCachePath: string;
  canManageLinuxSwap: boolean;
}

export interface VpsNativeTelemetry {
  compiled: boolean;
  compilerAvailable: boolean;
  sourceAvailable: boolean;
  binaryPath: string;
  engineActive:
    | 'native-c'
    | 'srbminer-multi'
    | 'cpuminer-opt'
    | 'wasm-simd'
    | 'wasm-scalar'
    | 'stopped';
  lastCompileAt: string | null;
  lastCompileError: string | null;
  arch: string;
  srbminerInstalled: boolean;
  srbminerSupported: boolean;
  srbminerPath: string;
  cpuminerInstalled: boolean;
  cpuminerPath: string;
  installingEngine: 'srbminer-multi' | 'cpuminer-opt' | 'all' | null;
  lastInstallMessage: string | null;
  lastInstallError: string | null;
}

export interface VpsVirtualSlotPublic {
  id: string;
  label: string;
  coin: string;
  algorithm: string;
  walletMasked: string;
  active: boolean;
  connected: boolean;
  authorized: boolean;
  sharesAccepted: number;
  hashesDone: number;
  activeMs: number;
}

export interface VpsVirtualizationTelemetry {
  activeSlotIndex: number;
  activeSlotLabel: string;
  totalSlots: number;
  cpuLoadAvg1m: number;
  cpuLoadAvg5m: number;
  cpuLoadAvg15m: number;
  cpuLoadRatioPct: number;
  totalCpuPct: number;
  perCoreLoadPct: number[];
  stealPct: number;
  maxCpuLoadPct: number;
  effectiveMaxCpuLoadPct: number;
  previewSafeLimitActive: boolean;
  governorThrottled: boolean;
  effectiveDutyCycle: number;
  slots: VpsVirtualSlotPublic[];
}

export interface VpsRuntimeStatus {
  running: boolean;
  connected: boolean;
  reconnecting: boolean;
  subscribed: boolean;
  authorized: boolean;
  authError: string | null;
  hashrate: number;
  totalHashes: number;
  acceptedCount: number;
  rejectedCount: number;
  difficulty: number;
  currentJobId: string | null;
  exclusiveAdminTest: boolean;
  startedAt: number | null;
  uptimeSec: number;
  activeThreads: number;
  cpuCores: number;
  totalMemMb: number;
  simdActive: boolean;
  memory: VpsMemoryTelemetry;
  native: VpsNativeTelemetry;
  virtualization: VpsVirtualizationTelemetry;
  logs: VpsLogEntry[];
}

interface VirtualSlotInternal {
  id: string;
  key: string;
  label: string;
  coin: VpsCoinCode;
  wallet: string;
  workerName: string;
  poolHost: string;
  poolPort: number;
  useTls: boolean;
  password: string;
  algorithm: VpsMiningAlgorithm;
  socket: net.Socket | tls.TLSSocket | null;
  reconnectTimer: NodeJS.Timeout | null;
  reconnectAttempt: number;
  buffer: string;
  msgId: number;
  extranonce1: string;
  extranonce2Size: number;
  extranonce2Counter: number;
  difficulty: number;
  connected: boolean;
  reconnecting: boolean;
  subscribed: boolean;
  authorized: boolean;
  authError: string | null;
  currentJobId: string | null;
  lastJobPayload: {
    jobId: string;
    headerBytes: Buffer;
    extranonce2: string;
    ntime: string;
    difficulty: number;
    algorithm: VpsMiningAlgorithm;
  } | null;
  lastNotifyTemplate: {
    jobId: string;
    prevhash: string;
    coinb1: string;
    coinb2: string;
    merkleBranch: string[];
    version: string;
    nbits: string;
    ntime: string;
  } | null;
  supersededJobIds: Set<string>;
  lastWrapRollKey: string;
  pendingSubmits: Map<number, { jobId: string; nonceHex: string; submittedAt: number }>;
  sharesAccepted: number;
  hashesDone: number;
  activeMs: number;
}

const VALID_COINS: ReadonlySet<VpsCoinCode> = new Set([
  'BTC',
  'LTC',
  'SUGAR',
  'ADVC',
  'VRSC',
  'DASH',
  'BCH',
  'CUSTOM',
]);

const VALID_ALGOS: ReadonlySet<VpsMiningAlgorithm> = new Set([
  'yespower_advc',
  'yespower_sugar',
  'yespower_tide',
  'yespower_r16',
  'yespower_arm',
  'yescrypt',
  'yescrypt_r16',
  'minotaurx',
  'sha256d',
]);

const VALID_ENGINES: ReadonlySet<VpsMinerEngine> = new Set([
  'armhash-native',
  'srbminer-multi',
  'cpuminer-opt',
]);

const SRBMINER_VERSION = '3.2.2';
const SRBMINER_TARBALL_URL =
  'https://github.com/doktor83/SRBMiner-Multi/releases/download/3.2.2/SRBMiner-Multi-3-2-2-Linux.tar.gz';
const CPUMINER_OPT_VERSION = '26.1';
const CPUMINER_OPT_TARBALL_URL =
  'https://github.com/JayDDee/cpuminer-opt/archive/refs/tags/v26.1.tar.gz';

const ZPOOL_PRESETS: Record<
  Exclude<VpsCoinCode, 'CUSTOM'>,
  { host: string; port: number; algo: VpsMiningAlgorithm; passPrefix: string }
> = {
  LTC: {
    host: 'yespowerADVC.na.mine.zpool.ca',
    port: 6248,
    algo: 'yespower_advc',
    passPrefix: 'c=LTC,d=0.005',
  },
  BTC: {
    host: 'yespowerADVC.na.mine.zpool.ca',
    port: 6248,
    algo: 'yespower_advc',
    passPrefix: 'c=BTC,d=0.005',
  },
  SUGAR: {
    host: 'yespowerSUGAR.na.mine.zpool.ca',
    port: 6241,
    algo: 'yespower_sugar',
    passPrefix: 'c=SUGAR,d=0.005',
  },
  ADVC: {
    host: 'yespowerADVC.na.mine.zpool.ca',
    port: 6248,
    algo: 'yespower_advc',
    passPrefix: 'c=ADVC,d=0.005',
  },
  VRSC: {
    host: 'yespowerADVC.na.mine.zpool.ca',
    port: 6248,
    algo: 'yespower_advc',
    passPrefix: 'c=VRSC,d=0.005',
  },
  DASH: {
    host: 'yespowerADVC.na.mine.zpool.ca',
    port: 6248,
    algo: 'yespower_advc',
    passPrefix: 'c=DASH,d=0.005',
  },
  BCH: {
    host: 'yespowerADVC.na.mine.zpool.ca',
    port: 6248,
    algo: 'yespower_advc',
    passPrefix: 'c=BCH,d=0.005',
  },
};

const NODE_VPS_WORKER_CODE = `
const { parentPort, workerData } = require('node:worker_threads');

const { workerId, stride, wasmBytes, useSimd, ptrs, persMap, initialAlgo, initialDuty } = workerData;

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
const hmacInnerDigest = new Uint32Array(8);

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
let batchSize = useSimd ? 18 : 10;
let shaBatchSize = 8192;

let smixAll = null;
let computeHeaderMidstate = null;
let yespowerHashPrepared = null;
let mineYespowerBatch = null;
let memU8 = null;
let simdPrepared = false;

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
  computeHeaderMidstate = typeof instance.exports.computeHeaderMidstate === 'function' ? instance.exports.computeHeaderMidstate : null;
  yespowerHashPrepared = typeof instance.exports.yespowerHashPrepared === 'function' ? instance.exports.yespowerHashPrepared : null;
  mineYespowerBatch = typeof instance.exports.mineYespowerBatch === 'function' ? instance.exports.mineYespowerBatch : null;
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

  for (let i = 0; i < 8; i++) hmacInnerDigest[i] = st[i];
  st.set(SHA256_IV);
  sha256CompressBlock(st, opad, 0);
  for (let i = 0; i < 8; i++) w[i] = hmacInnerDigest[i];
  w[8] = 0x80000000;
  for (let i = 9; i < 15; i++) w[i] = 0;
  w[15] = 768;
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
  } else if (
    useSimd &&
    mineYespowerBatch &&
    computeHeaderMidstate &&
    ptrs &&
    persBytes &&
    persBytes.length <= 115 &&
    (persBytes.length & 63) < 52
  ) {
    if (!simdPrepared) {
      memU8.set(headerBuf, ptrs.PTR_HDR);
      computeHeaderMidstate();
      if (persBytes.length > 0) memU8.set(persBytes, ptrs.PTR_PERS);
      memU8.set(targetBE, ptrs.PTR_TARGET);
      simdPrepared = true;
    }
    const prevNonce = nonce >>> 0;
    const hitIter = mineYespowerBatch(
      prevNonce,
      stride >>> 0,
      count >>> 0,
      2048,
      32,
      684,
      0,
      768,
      persBytes.length,
      1,
      0
    );
    if (hitIter >= 0) {
      foundNonce = (prevNonce + Math.imul(hitIter, stride)) >>> 0;
      sliceHashes = hitIter + 1;
    } else {
      sliceHashes = count;
    }
    const stepsToWrap = Math.floor((0xffffffff - prevNonce) / stride) + 1;
    if (sliceHashes >= stepsToWrap && workerId === 0) {
      parentPort.postMessage({ type: 'nonce_wrap', workerId, jobId, extranonce2 });
    }
    nonce = (prevNonce + Math.imul(sliceHashes, stride)) >>> 0;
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
    simdPrepared = false;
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

function doubleSha256(buf: Buffer): Buffer {
  const first = crypto.createHash('sha256').update(buf).digest();
  return crypto.createHash('sha256').update(first).digest();
}

function swapEndian32(hex: string): string {
  const clean = hex.padStart(8, '0');
  let out = '';
  for (let i = 0; i < clean.length; i += 8) {
    const word = clean.slice(i, i + 8);
    out += word.slice(6, 8) + word.slice(4, 6) + word.slice(2, 4) + word.slice(0, 2);
  }
  return out;
}

function reverseBytesHex(hex: string): string {
  const clean = hex.length % 2 === 0 ? hex : '0' + hex;
  let out = '';
  for (let i = clean.length - 2; i >= 0; i -= 2) {
    out += clean.slice(i, i + 2);
  }
  return out;
}

export function isBlockedVpsPoolHost(host: string): boolean {
  const normalized = host.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!normalized || normalized.length > 253 || /[\s/\\@?#\r\n\0]/.test(normalized)) return true;
  if (
    normalized === 'localhost' ||
    normalized === '0.0.0.0' ||
    normalized === '::' ||
    normalized === '::1' ||
    normalized === 'metadata.google.internal' ||
    normalized.endsWith('.local') ||
    normalized.endsWith('.internal')
  ) {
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

function maskWallet(wallet: string): string {
  const clean = wallet.trim();
  if (!clean) return '';
  if (clean.length <= 12) return `${clean.slice(0, 3)}***${clean.slice(-2)}`;
  return `${clean.slice(0, 6)}...${clean.slice(-5)}`;
}

function getSafeCpuCount(): number {
  return Math.max(1, Math.min(64, os.cpus()?.length || 2));
}

function detectCompilerBin(): 'gcc' | 'clang' | null {
  for (const bin of ['gcc', 'clang'] as const) {
    try {
      execFileSync(bin, ['--version'], { stdio: 'ignore', timeout: 2500 });
      return bin;
    } catch {
      // try next
    }
  }
  return null;
}

function defaultConfig(): StoredVpsFile {
  const cpuCount = getSafeCpuCount();
  const envWallet = String(process.env.VPS_WALLET ?? '').trim();
  const rawEnvCoin = String(process.env.VPS_COIN ?? 'LTC').trim().toUpperCase() as VpsCoinCode;
  const coin: VpsCoinCode = VALID_COINS.has(rawEnvCoin) ? rawEnvCoin : 'LTC';
  const preset = coin === 'CUSTOM' ? ZPOOL_PRESETS.LTC : ZPOOL_PRESETS[coin];
  const autoStart = process.env.VPS_AUTO_START === 'true' && Boolean(envWallet);

  return {
    enabled: autoStart,
    autoStartOnBoot: true,
    syncClientWallet: true,
    coin,
    wallet: envWallet,
    workerName: String(process.env.VPS_WORKER ?? 'LocawebVPS').replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 32) || 'LocawebVPS',
    poolHost: String(process.env.VPS_POOL_HOST ?? preset.host).trim(),
    poolPort: Number(process.env.VPS_POOL_PORT) || preset.port,
    useTls: process.env.VPS_USE_TLS === 'true',
    password: String(process.env.VPS_PASSWORD ?? preset.passPrefix).trim(),
    algorithm: VALID_ALGOS.has((process.env.VPS_ALGO ?? '') as VpsMiningAlgorithm)
      ? (process.env.VPS_ALGO as VpsMiningAlgorithm)
      : preset.algo,
    minerEngine: VALID_ENGINES.has((process.env.VPS_MINER_ENGINE ?? '') as VpsMinerEngine)
      ? (process.env.VPS_MINER_ENGINE as VpsMinerEngine)
      : 'cpuminer-opt',
    threads: Math.max(1, Math.min(cpuCount, Number(process.env.VPS_THREADS) || cpuCount)),
    dutyCycle: Math.max(20, Math.min(100, Number(process.env.VPS_DUTY_CYCLE) || 100)),
    diskCacheMb: Math.max(0, Math.min(2048, Number(process.env.VPS_DISK_CACHE_MB) || 256)),
    preferNativeMiner: process.env.VPS_PREFER_NATIVE !== 'false',
    maxCpuLoadPct: Math.max(50, Math.min(100, Number(process.env.VPS_MAX_CPU_LOAD_PCT) || 100)),
    autoShutdownUnconfigured: process.env.VPS_AUTO_SHUTDOWN_UNCONFIGURED !== 'false',
    autoShutdownIdleMin: Number.isFinite(Number(process.env.VPS_AUTO_SHUTDOWN_IDLE_MIN))
      ? Math.max(0, Math.min(1440, Math.round(Number(process.env.VPS_AUTO_SHUTDOWN_IDLE_MIN))))
      : 30,
    updatedAt: null,
  };
}

export class VpsMinerController {
  private readonly baseDir: string;
  private readonly dataDir: string;
  private readonly binDir: string;
  private readonly nativeSourcePath: string;
  private readonly nativeBinaryPath: string;
  private readonly srbminerBinaryPath: string;
  private readonly srbminerLogPath: string;
  private readonly cpuminerBinaryPath: string;
  private readonly configPath: string;
  private readonly diskCachePath: string;
  private readonly journalPath: string;
  private readonly sessionSecret: Buffer;
  private stored: StoredVpsFile;

  private authFailures = new Map<string, { count: number; resetAt: number }>();
  private compilerBinCache: 'gcc' | 'clang' | null | undefined = undefined;
  private compilePromise: Promise<{ ok: boolean; message: string }> | null = null;
  private lastCompileAt: string | null = null;
  private lastCompileError: string | null = null;
  private engineInstallPromise: Promise<{ ok: boolean; message: string }> | null = null;
  private installingEngine: 'srbminer-multi' | 'cpuminer-opt' | 'all' | null = null;
  private lastInstallMessage: string | null = null;
  private lastInstallError: string | null = null;
  private nativeSelftestCache: { mtimeMs: number; size: number; ok: boolean } | null = null;
  private lastNativeBadBinaryLogKey = '';
  private lastAutoRecompileAt = 0;
  private zpoolLatencyCache = new Map<string, { bestHost: string; checkedAt: number }>();

  // Compute Engine (shared single CPU-capped pool: native C, external miner, or WASM SIMD workers)
  private running = false;
  private engineMode:
    | 'native-c'
    | 'srbminer-multi'
    | 'cpuminer-opt'
    | 'wasm-simd'
    | 'wasm-scalar'
    | 'stopped' = 'stopped';
  private nativeProc: ChildProcessWithoutNullStreams | null = null;
  private nativeStdoutBuf = '';
  private extProc: ReturnType<typeof spawn> | null = null;
  private extPollTimer: NodeJS.Timeout | null = null;
  private extLogTimer: NodeJS.Timeout | null = null;
  private extLogOffset = 0;
  private extStdoutBuf = '';
  private extStderrBuf = '';
  private extLastHashSampleAt = 0;
  private extBaseAccepted = 0;
  private extBaseRejected = 0;
  private extProcAccepted = 0;
  private extProcRejected = 0;
  private workers: Worker[] = [];
  private workerRates = new Map<number, number>();
  private totalHashes = 0;
  private acceptedCount = 0;
  private rejectedCount = 0;
  private startedAt: number | null = null;
  private simdActive = false;
  private logs: VpsLogEntry[] = [];
  private diskJournalTimer: NodeJS.Timeout | null = null;

  // Active VPS Slots
  private slots: VirtualSlotInternal[] = [];
  private activeSlotIndex = 0;
  private virtualRotateTimer: NodeJS.Timeout | null = null;
  private activeSlotStartedAt = 0;

  private exclusiveAdminTest = false;

  // CPU Load Anti-Overload Governor & Auto-Shutdown Watchdog
  private governorTimer: NodeJS.Timeout | null = null;
  private governorPenalty = 0;
  private lastGovernorLogAt = 0;
  private lastProcStat: { total: number; idle: number; steal: number } | null = null;
  private lastCpuTimes: Array<{ total: number; idle: number }> | null = null;
  private lastPerCorePct: number[] = [];
  private lastSampleCoresAt = 0;
  private lastInstantCpuPct = 0;
  private lastStealPct = 0;
  private lastUseAt = Date.now();
  private autoShutdownTimer: NodeJS.Timeout | null = null;
  private autoProfitTimer: NodeJS.Timeout | null = null;
  private lastVpsProfitSwitchAt = 0;

  constructor(baseDir: string) {
    this.baseDir = path.resolve(baseDir);
    this.dataDir = path.resolve(this.baseDir, 'data');
    this.binDir = path.resolve(this.dataDir, 'bin');
    this.nativeSourcePath = path.resolve(this.baseDir, 'native', 'armhash_vps_miner.c');
    this.nativeBinaryPath = path.resolve(this.binDir, 'armhash-native');
    this.srbminerBinaryPath = path.resolve(this.binDir, 'srbminer', 'SRBMiner-MULTI');
    this.srbminerLogPath = path.resolve(this.binDir, 'srbminer-run.log');
    this.cpuminerBinaryPath = path.resolve(this.binDir, 'cpuminer-opt', 'cpuminer');
    this.configPath = path.resolve(this.dataDir, 'vps-config.json');
    this.diskCachePath = path.resolve(this.dataDir, 'vps-disk-cache.bin');
    this.journalPath = path.resolve(this.dataDir, 'vps-journal.json');
    const rawSecret = process.env.SESSION_SECRET;
    this.sessionSecret = rawSecret
      ? crypto.createHash('sha256').update(rawSecret).digest()
      : crypto.randomBytes(32);
    this.stored = this.loadFromDisk();
    this.loadJournalFromDisk();

    this.autoShutdownTimer = setInterval(() => {
      this.runAutoShutdownCheck();
    }, 30_000);
    this.autoShutdownTimer.unref();
  }

  private loadFromDisk(): StoredVpsFile {
    const fallback = defaultConfig();
    const backupPath = `${this.configPath}.bak`;
    const candidates = [this.configPath, backupPath];
    let raw: Partial<StoredVpsFile> | null = null;
    for (const candidate of candidates) {
      try {
        if (!fs.existsSync(candidate)) continue;
        const text = fs.readFileSync(candidate, 'utf8').trim();
        if (!text) continue;
        raw = JSON.parse(text) as Partial<StoredVpsFile>;
        if (raw && typeof raw === 'object') break;
      } catch {
        raw = null;
      }
    }
    if (!raw) return fallback;
    try {
      const cpuCount = getSafeCpuCount();
      const coin: VpsCoinCode = VALID_COINS.has(raw.coin as VpsCoinCode) ? (raw.coin as VpsCoinCode) : fallback.coin;
      const algo: VpsMiningAlgorithm = VALID_ALGOS.has(raw.algorithm as VpsMiningAlgorithm)
        ? (raw.algorithm as VpsMiningAlgorithm)
        : fallback.algorithm;
      const minerEngine: VpsMinerEngine = VALID_ENGINES.has(raw.minerEngine as VpsMinerEngine)
        ? (raw.minerEngine as VpsMinerEngine)
        : fallback.minerEngine;
      return {
        enabled: Boolean(raw.enabled),
        autoStartOnBoot: raw.autoStartOnBoot !== false,
        syncClientWallet: raw.syncClientWallet !== false,
        coin,
        wallet: typeof raw.wallet === 'string' ? raw.wallet.trim() : fallback.wallet,
        workerName:
          typeof raw.workerName === 'string' && raw.workerName.trim()
            ? raw.workerName.trim().slice(0, 40)
            : fallback.workerName,
        poolHost:
          typeof raw.poolHost === 'string' && !isBlockedVpsPoolHost(raw.poolHost)
            ? raw.poolHost.trim()
            : fallback.poolHost,
        poolPort:
          typeof raw.poolPort === 'number' && Number.isInteger(raw.poolPort) && raw.poolPort >= 1 && raw.poolPort <= 65535
            ? raw.poolPort
            : fallback.poolPort,
        useTls: Boolean(raw.useTls),
        password: typeof raw.password === 'string' ? raw.password : fallback.password,
        algorithm: algo,
        minerEngine,
        threads:
          typeof raw.threads === 'number' && Number.isFinite(raw.threads)
            ? Math.max(1, Math.min(cpuCount, Math.round(raw.threads)))
            : fallback.threads,
        dutyCycle:
          typeof raw.dutyCycle === 'number' && Number.isFinite(raw.dutyCycle)
            ? Math.max(20, Math.min(100, Math.round(raw.dutyCycle)))
            : fallback.dutyCycle,
        diskCacheMb:
          typeof raw.diskCacheMb === 'number' && Number.isFinite(raw.diskCacheMb)
            ? Math.max(0, Math.min(2048, Math.round(raw.diskCacheMb)))
            : fallback.diskCacheMb,
        preferNativeMiner: raw.preferNativeMiner !== false,
        maxCpuLoadPct:
          typeof raw.maxCpuLoadPct === 'number' && Number.isFinite(raw.maxCpuLoadPct)
            ? Math.max(50, Math.min(100, Math.round(raw.maxCpuLoadPct)))
            : fallback.maxCpuLoadPct,
        autoShutdownUnconfigured:
          typeof raw.autoShutdownUnconfigured === 'boolean'
            ? raw.autoShutdownUnconfigured
            : fallback.autoShutdownUnconfigured,
        autoShutdownIdleMin:
          typeof raw.autoShutdownIdleMin === 'number' && Number.isFinite(raw.autoShutdownIdleMin)
            ? Math.max(0, Math.min(1440, Math.round(raw.autoShutdownIdleMin)))
            : fallback.autoShutdownIdleMin,
        updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : null,
        adminPasswordHash: typeof raw.adminPasswordHash === 'string' ? raw.adminPasswordHash : undefined,
        adminPasswordSalt: typeof raw.adminPasswordSalt === 'string' ? raw.adminPasswordSalt : undefined,
        virtualAccounts: Array.isArray(raw.virtualAccounts)
          ? raw.virtualAccounts
              .filter((a): a is VirtualAccountConfig => Boolean(a && typeof a === 'object' && typeof a.id === 'string'))
              .map((a) => ({
                id: String(a.id).slice(0, 80),
                username: typeof a.username === 'string' && a.username.trim() ? a.username.trim().slice(0, 48) : 'miner_user',
                email: typeof a.email === 'string' && a.email.trim() ? a.email.trim().toLowerCase().slice(0, 160) : undefined,
                authMethod: a.authMethod === 'email' || a.authMethod === 'wallet' ? a.authMethod : a.email ? 'email' : 'wallet',
                coin: VALID_COINS.has(a.coin as VpsCoinCode) ? (a.coin as VpsCoinCode) : fallback.coin,
                wallet: typeof a.wallet === 'string' ? a.wallet.trim().slice(0, 128) : '',
                workerName: typeof a.workerName === 'string' && a.workerName.trim() ? a.workerName.trim().slice(0, 40) : 'worker',
                algorithm: VALID_ALGOS.has(a.algorithm as VpsMiningAlgorithm) ? (a.algorithm as VpsMiningAlgorithm) : fallback.algorithm,
                allocatedThreads: Math.max(1, Math.min(64, Math.round(Number(a.allocatedThreads) || 1))),
                earningsMultiplier: Math.max(0.1, Math.min(10, Number(a.earningsMultiplier) || 1)),
                active: Boolean(a.active),
                createdAt: typeof a.createdAt === 'string' ? a.createdAt : undefined,
                passwordHash: typeof a.passwordHash === 'string' ? a.passwordHash : undefined,
                passwordSalt: typeof a.passwordSalt === 'string' ? a.passwordSalt : undefined,
              }))
          : [],
      };
    } catch {
      return fallback;
    }
  }

  private saveToDisk() {
    if (!fs.existsSync(this.dataDir)) {
      fs.mkdirSync(this.dataDir, { recursive: true, mode: 0o700 });
    }
    const serialized = JSON.stringify(this.stored, null, 2);
    const tmpPath = `${this.configPath}.tmp`;
    fs.writeFileSync(tmpPath, serialized, { mode: 0o600 });
    fs.renameSync(tmpPath, this.configPath);
    if (this.stored.wallet.trim() || (this.stored.virtualAccounts?.length ?? 0) > 0) {
      try {
        const bakTmp = `${this.configPath}.bak.tmp`;
        fs.writeFileSync(bakTmp, serialized, { mode: 0o600 });
        fs.renameSync(bakTmp, `${this.configPath}.bak`);
      } catch {
        // ignore backup write error
      }
    }
  }

  private loadJournalFromDisk() {
    try {
      if (!fs.existsSync(this.journalPath)) return;
      const raw = JSON.parse(fs.readFileSync(this.journalPath, 'utf8')) as {
        totalHashes?: number;
        acceptedCount?: number;
        rejectedCount?: number;
      };
      if (typeof raw.totalHashes === 'number' && Number.isFinite(raw.totalHashes) && raw.totalHashes >= 0) {
        this.totalHashes = raw.totalHashes;
      }
      if (typeof raw.acceptedCount === 'number' && Number.isFinite(raw.acceptedCount) && raw.acceptedCount >= 0) {
        this.acceptedCount = raw.acceptedCount;
      }
      if (typeof raw.rejectedCount === 'number' && Number.isFinite(raw.rejectedCount) && raw.rejectedCount >= 0) {
        this.rejectedCount = raw.rejectedCount;
      }
    } catch {
      // ignore corrupted journal
    }
  }

  private saveJournalToDisk() {
    try {
      this.flushActiveSlotElapsedTime();
      if (!fs.existsSync(this.dataDir)) {
        fs.mkdirSync(this.dataDir, { recursive: true, mode: 0o700 });
      }
      const tmpPath = `${this.journalPath}.tmp`;
      fs.writeFileSync(
        tmpPath,
        JSON.stringify({
          totalHashes: this.totalHashes,
          acceptedCount: this.acceptedCount,
          rejectedCount: this.rejectedCount,
          updatedAt: new Date().toISOString(),
        }),
        { mode: 0o600 }
      );
      fs.renameSync(tmpPath, this.journalPath);
    } catch {
      // ignore
    }
  }

  private ensureDiskCacheFile(targetMb: number) {
    try {
      if (!fs.existsSync(this.dataDir)) {
        fs.mkdirSync(this.dataDir, { recursive: true, mode: 0o700 });
      }
      if (targetMb <= 0) {
        if (fs.existsSync(this.diskCachePath)) {
          fs.unlinkSync(this.diskCachePath);
        }
        return;
      }
      const stat = fs.statfsSync(this.dataDir);
      const diskFreeMb = Math.floor((stat.bavail * stat.bsize) / (1024 * 1024));
      const safeMb = Math.min(targetMb, Math.max(0, diskFreeMb - 512));
      if (safeMb <= 0) return;

      const targetBytes = safeMb * 1024 * 1024;
      const fd = fs.openSync(this.diskCachePath, 'w', 0o600);
      try {
        fs.ftruncateSync(fd, targetBytes);
        const marker = Buffer.from(`ARMHASH_DISK_ALLOC_V1:${safeMb}MB:${new Date().toISOString()}\n`);
        fs.writeSync(fd, marker, 0, marker.length, 0);
      } finally {
        fs.closeSync(fd);
      }
    } catch {
      // ignore if disk is read-only or restricted
    }
  }

  public getMemoryTelemetry(): VpsMemoryTelemetry {
    let ramTotalMb = Math.round(os.totalmem() / (1024 * 1024));
    let ramFreeMb = Math.round(os.freemem() / (1024 * 1024));
    let swapTotalMb = 0;
    let swapFreeMb = 0;

    try {
      if (fs.existsSync('/proc/meminfo')) {
        const meminfo = fs.readFileSync('/proc/meminfo', 'utf8');
        const readKb = (key: string) => {
          const m = new RegExp(`^${key}:\\s+(\\d+)\\s+kB`, 'm').exec(meminfo);
          return m ? Math.round(Number(m[1]) / 1024) : null;
        };
        ramTotalMb = readKb('MemTotal') ?? ramTotalMb;
        ramFreeMb = readKb('MemAvailable') ?? readKb('MemFree') ?? ramFreeMb;
        swapTotalMb = readKb('SwapTotal') ?? 0;
        swapFreeMb = readKb('SwapFree') ?? 0;
      }
    } catch {
      // fallback
    }

    let diskTotalMb = 0;
    let diskFreeMb = 0;
    try {
      if (!fs.existsSync(this.dataDir)) {
        fs.mkdirSync(this.dataDir, { recursive: true, mode: 0o700 });
      }
      const stat = fs.statfsSync(this.dataDir);
      diskTotalMb = Math.round((stat.blocks * stat.bsize) / (1024 * 1024));
      diskFreeMb = Math.round((stat.bavail * stat.bsize) / (1024 * 1024));
    } catch {
      // ignore
    }

    let diskCacheAllocatedMb = 0;
    try {
      if (fs.existsSync(this.diskCachePath)) {
        diskCacheAllocatedMb = Math.round(fs.statSync(this.diskCachePath).size / (1024 * 1024));
      }
    } catch {
      // ignore
    }

    const canManageLinuxSwap =
      process.platform === 'linux' && typeof process.getuid === 'function' && process.getuid() === 0;

    return {
      ramTotalMb,
      ramFreeMb,
      swapTotalMb,
      swapFreeMb,
      diskTotalMb,
      diskFreeMb,
      diskCacheAllocatedMb,
      diskCachePath: 'data/vps-disk-cache.bin',
      canManageLinuxSwap,
    };
  }

  private verifyNativeBinarySelfTest(): boolean {
    try {
      if (!fs.existsSync(this.nativeBinaryPath)) return false;
      const binStat = fs.statSync(this.nativeBinaryPath);
      if (!binStat.isFile() || binStat.size === 0) return false;
      if (
        this.nativeSelftestCache &&
        this.nativeSelftestCache.mtimeMs === binStat.mtimeMs &&
        this.nativeSelftestCache.size === binStat.size
      ) {
        return this.nativeSelftestCache.ok;
      }
      let ok = false;
      try {
        fs.chmodSync(this.nativeBinaryPath, 0o700);
        execFileSync(this.nativeBinaryPath, ['--selftest'], { stdio: 'ignore', timeout: 4000 });
        ok = true;
      } catch {
        ok = false;
      }
      this.nativeSelftestCache = { mtimeMs: binStat.mtimeMs, size: binStat.size, ok };
      if (!ok) {
        const key = `${binStat.mtimeMs}:${binStat.size}`;
        if (this.lastNativeBadBinaryLogKey !== key) {
          this.lastNativeBadBinaryLogKey = key;
          this.addLog(
            'info',
            'Binário nativo atual falhou no autoteste (--selftest / CPU incompatível); usando WASM SIMD validado e recompilando para esta CPU...'
          );
        }
      }
      return ok;
    } catch {
      return false;
    }
  }

  private isSrbminerInstalled(): boolean {
    try {
      const st = fs.statSync(this.srbminerBinaryPath);
      return st.isFile() && st.size > 100_000;
    } catch {
      return false;
    }
  }

  private isCpuminerInstalled(): boolean {
    try {
      const st = fs.statSync(this.cpuminerBinaryPath);
      return st.isFile() && st.size > 50_000;
    } catch {
      return false;
    }
  }

  public getNativeTelemetry(): VpsNativeTelemetry {
    if (this.compilerBinCache === undefined) {
      this.compilerBinCache = detectCompilerBin();
    }
    const compiled = this.verifyNativeBinarySelfTest();

    return {
      compiled,
      compilerAvailable: this.compilerBinCache !== null,
      sourceAvailable: fs.existsSync(this.nativeSourcePath),
      binaryPath: 'data/bin/armhash-native',
      engineActive: this.running ? this.engineMode : 'stopped',
      lastCompileAt: this.lastCompileAt,
      lastCompileError: this.lastCompileError,
      arch: os.arch(),
      srbminerInstalled: this.isSrbminerInstalled(),
      srbminerSupported: process.platform === 'linux' && os.arch() === 'x64',
      srbminerPath: 'data/bin/srbminer/SRBMiner-MULTI',
      cpuminerInstalled: this.isCpuminerInstalled(),
      cpuminerPath: 'data/bin/cpuminer-opt/cpuminer',
      installingEngine: this.installingEngine,
      lastInstallMessage: this.lastInstallMessage,
      lastInstallError: this.lastInstallError,
    };
  }

  public async installExternalEngine(
    target: 'srbminer-multi' | 'cpuminer-opt' | 'all'
  ): Promise<{ ok: boolean; message: string }> {
    if (this.engineInstallPromise) {
      return this.engineInstallPromise;
    }
    this.installingEngine = target;
    this.lastInstallError = null;
    this.engineInstallPromise = this.runInstallExternalEngine(target);
    try {
      return await this.engineInstallPromise;
    } finally {
      this.engineInstallPromise = null;
      this.installingEngine = null;
    }
  }

  private async downloadFileToPath(url: string, destPath: string): Promise<void> {
    try {
      await execFileAsync(
        'curl',
        ['-fSL', '--connect-timeout', '20', '--max-time', '180', '-o', destPath, url],
        { timeout: 190_000 }
      );
      return;
    } catch {
      // Fallback to Node fetch if curl is missing
    }
    const resp = await fetch(url, {
      headers: { 'User-Agent': 'ARMHash-VPS-Installer/1.0' },
      signal: AbortSignal.timeout(180_000),
    });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status} ao baixar ${url}`);
    }
    const buf = Buffer.from(await resp.arrayBuffer());
    fs.writeFileSync(destPath, buf);
  }

  private async installSrbminerInternal(): Promise<string> {
    if (process.platform !== 'linux' || os.arch() !== 'x64') {
      throw new Error(
        `SRBMiner-MULTI ${SRBMINER_VERSION} requer Linux x86_64 (arquitetura atual: ${process.platform}/${os.arch()}).`
      );
    }
    if (!fs.existsSync(this.binDir)) {
      fs.mkdirSync(this.binDir, { recursive: true, mode: 0o755 });
    }
    const tmpDir = path.resolve(this.binDir, `.tmp-srb-${Date.now()}`);
    const tgzPath = path.resolve(tmpDir, 'srbminer.tar.gz');
    const targetDir = path.resolve(this.binDir, 'srbminer');
    fs.mkdirSync(tmpDir, { recursive: true, mode: 0o755 });

    try {
      this.addLog('info', `Baixando SRBMiner-MULTI ${SRBMINER_VERSION} (Linux x86_64)...`);
      await this.downloadFileToPath(SRBMINER_TARBALL_URL, tgzPath);
      await execFileAsync('tar', ['-xzf', tgzPath, '-C', tmpDir], { timeout: 60_000 });

      let foundBin = '';
      const walk = (dir: string) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) walk(full);
          else if (entry.isFile() && entry.name === 'SRBMiner-MULTI') foundBin = full;
        }
      };
      walk(tmpDir);

      if (!foundBin) {
        throw new Error('Binário SRBMiner-MULTI não encontrado após extração.');
      }

      fs.mkdirSync(targetDir, { recursive: true, mode: 0o755 });
      fs.copyFileSync(foundBin, this.srbminerBinaryPath);
      fs.chmodSync(this.srbminerBinaryPath, 0o755);

      const msg = `SRBMiner-MULTI ${SRBMINER_VERSION} instalado em data/bin/srbminer/SRBMiner-MULTI.`;
      this.addLog('info', msg);
      return msg;
    } finally {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
  }

  private async installCpuminerOptPrecompiledX64(): Promise<string> {
    const tmpDir = path.resolve(this.binDir, `.tmp-cpuminer-pre-${Date.now()}`);
    const targetDir = path.resolve(this.binDir, 'cpuminer-opt');
    const outDir = path.join(tmpDir, 'out');
    const szArchive = path.join(tmpDir, '7z.tar.xz');
    const szBin = path.join(tmpDir, '7zz');
    const pkgArchive = path.join(tmpDir, 'cpuminer.7z');
    fs.mkdirSync(outDir, { recursive: true, mode: 0o755 });

    try {
      this.addLog(
        'info',
        `Baixando cpuminer-opt v${CPUMINER_OPT_VERSION} pré-compilado (Linux x64, sem precisar de root)...`
      );
      await this.downloadFileToPath(
        'https://github.com/ip7z/7zip/releases/download/24.09/7z2409-linux-x64.tar.xz',
        szArchive
      );
      await execFileAsync(
        'python3',
        ['-c', `import tarfile; t=tarfile.open(${JSON.stringify(szArchive)},'r:xz'); t.extract('7zz',${JSON.stringify(tmpDir)}); t.close()`],
        { timeout: 60_000 }
      );
      fs.chmodSync(szBin, 0o755);

      await this.downloadFileToPath(
        'https://github.com/RainbowMiner/miner-binaries/releases/download/v26.1-jayddee/cpuminer-opt-26.1-jammy-x64.7z',
        pkgArchive
      );
      await execFileAsync(szBin, ['x', '-y', `-o${outDir}`, pkgArchive], { timeout: 60_000 });

      let flags = '';
      try {
        flags = fs.readFileSync('/proc/cpuinfo', 'utf8');
      } catch {
        // ignore
      }
      const candidates = [
        flags.includes('avx512f') ? 'cpuminer-avx512' : '',
        flags.includes('avx2') ? 'cpuminer-avx2' : '',
        flags.includes('sse4_2') ? 'cpuminer-sse42' : '',
        'cpuminer-sse2',
      ].filter(Boolean);

      let chosen = '';
      for (const name of candidates) {
        const candidatePath = path.join(outDir, name);
        if (fs.existsSync(candidatePath)) {
          chosen = candidatePath;
          break;
        }
      }
      if (!chosen) {
        throw new Error('Binário cpuminer compatível não encontrado no pacote pré-compilado.');
      }

      fs.mkdirSync(targetDir, { recursive: true, mode: 0o755 });
      fs.copyFileSync(chosen, this.cpuminerBinaryPath);
      fs.chmodSync(this.cpuminerBinaryPath, 0o755);

      const msg = `cpuminer-opt v${CPUMINER_OPT_VERSION} pré-compilado (${path.basename(chosen)}) instalado em data/bin/cpuminer-opt/cpuminer.`;
      this.addLog('info', msg);
      return msg;
    } finally {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
  }

  private async installCpuminerOptInternal(): Promise<string> {
    if (!fs.existsSync(this.binDir)) {
      fs.mkdirSync(this.binDir, { recursive: true, mode: 0o755 });
    }
    const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;
    const hasAutoconf = (() => {
      try {
        execFileSync('autoconf', ['--version'], { stdio: 'ignore', timeout: 2500 });
        return true;
      } catch {
        return false;
      }
    })();
    const hasHeaders =
      fs.existsSync('/usr/include/curl/curl.h') &&
      fs.existsSync('/usr/include/openssl/sha.h') &&
      fs.existsSync('/usr/include/gmp.h');

    if ((!hasAutoconf || !hasHeaders) && isRoot) {
      this.addLog('info', 'Instalando dependências de build do cpuminer-opt via gerenciador do sistema...');
      try {
        await execFileAsync(
          'bash',
          [
            '-lc',
            'if command -v apt-get >/dev/null 2>&1; then DEBIAN_FRONTEND=noninteractive apt-get update -y && apt-get install -y autoconf automake libtool pkg-config libcurl4-openssl-dev libssl-dev libgmp-dev zlib1g-dev build-essential; elif command -v dnf >/dev/null 2>&1; then dnf install -y autoconf automake libtool pkgconfig libcurl-devel openssl-devel gmp-devel zlib-devel gcc gcc-c++ make; elif command -v yum >/dev/null 2>&1; then yum install -y autoconf automake libtool pkgconfig libcurl-devel openssl-devel gmp-devel zlib-devel gcc gcc-c++ make; fi',
          ],
          { timeout: 180_000 }
        );
      } catch (err) {
        this.addLog('info', `Aviso ao instalar pacotes de sistema: ${(err as Error).message}`);
      }
    }

    const stillMissingHeaders =
      !fs.existsSync('/usr/include/curl/curl.h') ||
      !fs.existsSync('/usr/include/openssl/sha.h') ||
      !fs.existsSync('/usr/include/gmp.h');
    const stillMissingAutoconf = (() => {
      try {
        execFileSync('autoconf', ['--version'], { stdio: 'ignore', timeout: 2500 });
        return false;
      } catch {
        return true;
      }
    })();

    if (stillMissingAutoconf || stillMissingHeaders) {
      if (process.platform === 'linux' && os.arch() === 'x64') {
        try {
          return await this.installCpuminerOptPrecompiledX64();
        } catch (prebuiltErr) {
          throw new Error(
            `Falha ao baixar binário pré-compilado do cpuminer-opt (${(prebuiltErr as Error).message}) e dependências de compilação ausentes (autoconf, libcurl4-openssl-dev, libssl-dev, libgmp-dev).`
          );
        }
      }
      throw new Error(
        'Dependências de compilação ausentes na máquina (autoconf, automake, libcurl4-openssl-dev, libssl-dev, libgmp-dev). Na VPS root, execute bash instalar-vps.sh ou instale esses pacotes via apt/dnf.'
      );
    }

    const tmpDir = path.resolve(this.binDir, `.tmp-cpuminer-${Date.now()}`);
    const tgzPath = path.resolve(tmpDir, 'cpuminer-opt.tar.gz');
    const targetDir = path.resolve(this.binDir, 'cpuminer-opt');
    fs.mkdirSync(tmpDir, { recursive: true, mode: 0o755 });

    try {
      this.addLog('info', `Baixando e compilando cpuminer-opt v${CPUMINER_OPT_VERSION} (JayDDee) com -O3 -march=native...`);
      await this.downloadFileToPath(CPUMINER_OPT_TARBALL_URL, tgzPath);
      await execFileAsync('tar', ['-xzf', tgzPath, '-C', tmpDir], { timeout: 60_000 });

      const extractedSubdir = fs
        .readdirSync(tmpDir, { withFileTypes: true })
        .find((d) => d.isDirectory() && d.name.startsWith('cpuminer-opt'));
      if (!extractedSubdir) {
        throw new Error('Código-fonte do cpuminer-opt não encontrado após extração.');
      }
      const srcDir = path.join(tmpDir, extractedSubdir.name);
      const jobs = String(getSafeCpuCount());

      await execFileAsync('bash', ['-lc', './autogen.sh'], { cwd: srcDir, timeout: 90_000 });
      try {
        await execFileAsync(
          'bash',
          [
            '-lc',
            'CFLAGS="-O3 -march=native -Wall" CXXFLAGS="-O3 -march=native -Wall" ./configure --with-curl && make -j' + jobs,
          ],
          { cwd: srcDir, timeout: 300_000 }
        );
      } catch {
        await execFileAsync(
          'bash',
          ['-lc', 'CFLAGS="-O3 -Wall" CXXFLAGS="-O3 -Wall" ./configure --with-curl && make -j' + jobs],
          { cwd: srcDir, timeout: 300_000 }
        );
      }

      const builtBin = path.join(srcDir, 'cpuminer');
      if (!fs.existsSync(builtBin)) {
        throw new Error('Compilação finalizou mas o binário cpuminer não foi gerado.');
      }

      fs.mkdirSync(targetDir, { recursive: true, mode: 0o755 });
      fs.copyFileSync(builtBin, this.cpuminerBinaryPath);
      fs.chmodSync(this.cpuminerBinaryPath, 0o755);

      const msg = `cpuminer-opt v${CPUMINER_OPT_VERSION} compilado e pronto em data/bin/cpuminer-opt/cpuminer.`;
      this.addLog('info', msg);
      return msg;
    } finally {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
  }

  private async runInstallExternalEngine(
    target: 'srbminer-multi' | 'cpuminer-opt' | 'all'
  ): Promise<{ ok: boolean; message: string }> {
    const messages: string[] = [];
    const errors: string[] = [];

    if (target === 'srbminer-multi' || target === 'all') {
      try {
        messages.push(await this.installSrbminerInternal());
      } catch (err) {
        errors.push(`SRBMiner-MULTI: ${(err as Error).message}`);
      }
    }

    if (target === 'cpuminer-opt' || target === 'all') {
      try {
        messages.push(await this.installCpuminerOptInternal());
      } catch (err) {
        errors.push(`cpuminer-opt: ${(err as Error).message}`);
      }
    }

    if (errors.length > 0 && messages.length === 0) {
      const msg = errors.join(' | ');
      this.lastInstallError = msg;
      this.lastInstallMessage = null;
      this.addLog('error', msg);
      return { ok: false, message: msg };
    }

    const combined = [...messages, ...errors.map((e) => `Aviso (${e})`)].join(' ');
    this.lastInstallMessage = combined;
    this.lastInstallError = errors.length > 0 ? errors.join(' | ') : null;

    if (this.running && (this.stored.minerEngine === target || target === 'all')) {
      this.stopMining();
      this.startMining();
    }

    return { ok: true, message: combined };
  }

  private isNativeBinaryStale(): boolean {
    try {
      if (!fs.existsSync(this.nativeSourcePath)) return false;
      if (!fs.existsSync(this.nativeBinaryPath)) return true;
      const binStat = fs.statSync(this.nativeBinaryPath);
      if (!binStat.isFile() || binStat.size === 0) return true;
      const srcStat = fs.statSync(this.nativeSourcePath);
      if (srcStat.mtimeMs > binStat.mtimeMs) return true;
      return !this.verifyNativeBinarySelfTest();
    } catch {
      return false;
    }
  }

  public async compileNativeMiner(): Promise<{ ok: boolean; message: string }> {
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

  private ensureLinuxHugePages(threads: number) {
    try {
      if (process.platform !== 'linux' || typeof process.getuid !== 'function' || process.getuid() !== 0) {
        return;
      }
      const hugePath = '/proc/sys/vm/nr_hugepages';
      if (!fs.existsSync(hugePath) || !fs.existsSync('/proc/meminfo')) return;
      const curPages = Number(fs.readFileSync(hugePath, 'utf8').trim()) || 0;
      const neededPages = Math.min(64, Math.max(8, threads * 5));
      if (curPages >= neededPages) return;

      const meminfo = fs.readFileSync('/proc/meminfo', 'utf8');
      const mAvail = /^MemAvailable:\s+(\d+)\s+kB/m.exec(meminfo);
      const availMb = mAvail ? Math.floor(Number(mAvail[1]) / 1024) : 0;
      const extraMb = (neededPages - curPages) * 2;
      if (availMb < extraMb + 384) return;

      fs.writeFileSync(hugePath, String(neededPages), 'utf8');
      this.addLog('info', `HugePages Linux configuradas (${neededPages}x2MB) para reduzir TLB misses na VPS.`);
    } catch {
      // ignore on read-only sysctl / restricted container kernels
    }
  }

  private async runCompileNativeMiner(): Promise<{ ok: boolean; message: string }> {
    this.compilerBinCache = detectCompilerBin();
    if (!this.compilerBinCache) {
      const msg = 'Compilador GCC/Clang não encontrado nesta máquina. Instale build-essential na VPS.';
      this.lastCompileError = msg;
      return { ok: false, message: msg };
    }
    if (!fs.existsSync(this.nativeSourcePath)) {
      const msg = 'Arquivo fonte native/armhash_vps_miner.c não encontrado.';
      this.lastCompileError = msg;
      return { ok: false, message: msg };
    }
    if (!fs.existsSync(this.binDir)) {
      fs.mkdirSync(this.binDir, { recursive: true, mode: 0o700 });
    }

    const suffix = `${process.pid}-${Date.now()}`;
    const tmpOut = path.resolve(this.binDir, `armhash-native.tmp-${suffix}`);
    const pgoDir = path.resolve(this.binDir, `pgo-${suffix}`);
    const baseNativeFlags = [
      '-O3',
      '-march=native',
      '-mtune=native',
      '-funroll-loops',
      '-fomit-frame-pointer',
      '-ftree-vectorize',
      '-DNDEBUG',
      '-pthread',
      '-Wall',
    ];
    let profileDesc = `${this.compilerBinCache} -O3 -pthread`;

    try {
      let compiled = false;

      if (this.compilerBinCache === 'gcc' && (getSafeCpuCount() >= 4 || process.env.FORCE_PGO === 'true')) {
        try {
          fs.mkdirSync(pgoDir, { recursive: true, mode: 0o700 });
          await execFileAsync(
            'gcc',
            [
              ...baseNativeFlags,
              '-flto',
              `-fprofile-generate=${pgoDir}`,
              this.nativeSourcePath,
              '-o',
              tmpOut,
            ],
            { timeout: 60_000 }
          );
          await execFileAsync(tmpOut, ['--pgo-train'], { timeout: 20_000 });
          await execFileAsync(
            'gcc',
            [
              ...baseNativeFlags,
              '-flto',
              `-fprofile-use=${pgoDir}`,
              '-fprofile-correction',
              this.nativeSourcePath,
              '-o',
              tmpOut,
            ],
            { timeout: 60_000 }
          );
          profileDesc = 'gcc -O3 -march=native -flto + PGO';
          compiled = true;
        } catch {
          compiled = false;
        }
      }

      if (!compiled) {
        try {
          await execFileAsync(
            this.compilerBinCache,
            [...baseNativeFlags, '-flto', this.nativeSourcePath, '-o', tmpOut],
            { timeout: 60_000 }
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
            [...baseNativeFlags, this.nativeSourcePath, '-o', tmpOut],
            { timeout: 60_000 }
          );
          profileDesc = `${this.compilerBinCache} -O3 -march=native`;
          compiled = true;
        } catch {
          await execFileAsync(
            this.compilerBinCache,
            ['-O3', '-DNDEBUG', '-pthread', '-Wall', this.nativeSourcePath, '-o', tmpOut],
            { timeout: 60_000 }
          );
          profileDesc = `${this.compilerBinCache} -O3`;
        }
      }

      fs.chmodSync(tmpOut, 0o700);
      try {
        await execFileAsync(tmpOut, ['--selftest'], { timeout: 5000 });
      } catch {
        // Fallback if -march=native emitted instructions unsupported by this VM hypervisor
        await execFileAsync(
          this.compilerBinCache,
          ['-O3', '-DNDEBUG', '-pthread', '-Wall', this.nativeSourcePath, '-o', tmpOut],
          { timeout: 60_000 }
        );
        fs.chmodSync(tmpOut, 0o700);
        await execFileAsync(tmpOut, ['--selftest'], { timeout: 5000 });
        profileDesc = `${this.compilerBinCache} -O3 (portable)`;
      }
      fs.renameSync(tmpOut, this.nativeBinaryPath);
      this.nativeSelftestCache = null;

      this.lastCompileAt = new Date().toISOString();
      this.lastCompileError = null;
      this.addLog('info', `Minerador nativo C compilado e validado com sucesso (${profileDesc}).`);

      if (this.running && this.stored.preferNativeMiner && this.stored.minerEngine === 'armhash-native') {
        this.addLog('info', 'Alternando motor ativo da VPS para binário nativo C compilado...');
        this.stopComputeEngine();
        this.startComputeEngine();
        this.dispatchActiveSlotJob();
      }

      return {
        ok: true,
        message: `Minerador nativo C compilado em data/bin/armhash-native (${profileDesc}).`,
      };
    } catch (err) {
      const msg = `Erro na compilação nativa: ${(err as Error).message}`;
      this.lastCompileError = msg;
      this.addLog('error', msg);
      return { ok: false, message: msg };
    } finally {
      try {
        if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut);
      } catch {
        // ignore
      }
      try {
        if (fs.existsSync(pgoDir)) fs.rmSync(pgoDir, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
  }

  private getEffectiveDutyCycle(): number {
    return Math.max(25, Math.min(100, this.stored.dutyCycle - this.governorPenalty));
  }

  private flushActiveSlotElapsedTime() {
    if (!this.running || this.activeSlotStartedAt <= 0 || this.slots.length === 0) return;
    const now = Date.now();
    const dt = Math.max(0, now - this.activeSlotStartedAt);
    this.activeSlotStartedAt = now;
    if (dt === 0) return;

    const activeSlot = this.slots[this.activeSlotIndex];
    if (!activeSlot) return;
    activeSlot.activeMs += dt;
  }

  private isLocalPreviewRuntime(): boolean {
    return process.env.DISABLE_HMR === 'true' || process.env.NODE_ENV !== 'production';
  }

  private getEffectiveMaxCpuLoadPct(): number {
    if (this.isLocalPreviewRuntime()) {
      return Math.min(this.stored.maxCpuLoadPct, 85);
    }
    return this.stored.maxCpuLoadPct;
  }

  private getTargetMinerPriority(): number {
    if (this.isLocalPreviewRuntime()) return 5;
    if (this.governorPenalty > 0) return 5;
    return this.stored.maxCpuLoadPct >= 95 ? 0 : 2;
  }

  private samplePerCoreCpuUsage(): number[] {
    const now = Date.now();
    if (this.lastPerCorePct.length > 0 && now - this.lastSampleCoresAt < 800) {
      return this.lastPerCorePct;
    }
    try {
      const cpus = os.cpus() || [];
      const cur = cpus.map((c) => {
        const t = c.times;
        const idle = t.idle || 0;
        const total = (t.user || 0) + (t.nice || 0) + (t.sys || 0) + (t.irq || 0) + idle;
        return { total, idle };
      });
      if (this.lastCpuTimes && this.lastCpuTimes.length === cur.length) {
        let sumPct = 0;
        const pcts = cur.map((item, idx) => {
          const prev = this.lastCpuTimes![idx];
          const dTotal = item.total - prev.total;
          const dIdle = item.idle - prev.idle;
          if (dTotal <= 0) return this.lastPerCorePct[idx] ?? 0;
          const pct = Math.max(0, Math.min(100, Math.round(((dTotal - dIdle) / dTotal) * 100)));
          sumPct += pct;
          return pct;
        });
        this.lastPerCorePct = pcts;
        if (pcts.length > 0 && this.lastInstantCpuPct === 0) {
          this.lastInstantCpuPct = Math.round(sumPct / pcts.length);
        }
      } else if (cur.length > 0) {
        this.lastPerCorePct = cur.map(() => 0);
      }
      this.lastCpuTimes = cur;
      this.lastSampleCoresAt = now;
    } catch {
      // ignore if os.cpus unavailable
    }
    return this.lastPerCorePct;
  }

  private getVirtualizationTelemetry(): VpsVirtualizationTelemetry {
    this.flushActiveSlotElapsedTime();
    const cores = getSafeCpuCount();
    const loads = os.loadavg();
    const load1m = Number((loads[0] || 0).toFixed(2));
    const load5m = Number((loads[1] || 0).toFixed(2));
    const load15m = Number((loads[2] || 0).toFixed(2));
    const ratioPct = Math.round((load1m / cores) * 100);
    const perCore = this.samplePerCoreCpuUsage();
    const avgCorePct =
      perCore.length > 0
        ? Math.round(perCore.reduce((acc, v) => acc + v, 0) / perCore.length)
        : Math.round(this.lastInstantCpuPct);
    const totalCpuPct = Math.max(0, Math.min(100, Math.round(this.lastInstantCpuPct || avgCorePct)));
    const activeSlot = this.slots[this.activeSlotIndex] ?? null;
    const previewSafeLimitActive = this.isLocalPreviewRuntime();

    return {
      activeSlotIndex: this.activeSlotIndex,
      activeSlotLabel: activeSlot ? activeSlot.label : 'Nenhum',
      totalSlots: this.slots.length,
      cpuLoadAvg1m: load1m,
      cpuLoadAvg5m: load5m,
      cpuLoadAvg15m: load15m,
      cpuLoadRatioPct: ratioPct,
      totalCpuPct,
      perCoreLoadPct: perCore,
      stealPct: Math.round(this.lastStealPct),
      maxCpuLoadPct: this.stored.maxCpuLoadPct,
      effectiveMaxCpuLoadPct: this.getEffectiveMaxCpuLoadPct(),
      previewSafeLimitActive,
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
        activeMs: Math.round(s.activeMs),
      })),
    };
  }

  private addLog(kind: VpsLogEntry['kind'], message: string) {
    const time = new Date().toTimeString().slice(0, 8);
    this.logs.unshift({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      time,
      kind,
      message,
    });
    if (this.logs.length > 50) {
      this.logs.length = 50;
    }
  }

  private sanitizeVirtualAccount(acc: VirtualAccountConfig): PublicVirtualAccount {
    const { passwordHash: _ph, passwordSalt: _ps, ...pub } = acc;
    return pub;
  }

  private sanitizeVirtualAccounts(): PublicVirtualAccount[] {
    return (this.stored.virtualAccounts ?? []).map((acc) => this.sanitizeVirtualAccount(acc));
  }

  public getPublicConfig(): VpsConfig {
    const { adminPasswordHash: _h, adminPasswordSalt: _s, ...pub } = this.stored;
    return {
      ...pub,
      virtualAccounts: this.sanitizeVirtualAccounts(),
    };
  }

  public isEnvPasscodeActive(): boolean {
    return Boolean((process.env.ADMIN_PASSCODE ?? '').trim());
  }

  public requiresClaim(): boolean {
    if (this.isEnvPasscodeActive()) return false;
    return !this.stored.adminPasswordHash || !this.stored.adminPasswordSalt;
  }

  public getPublicSummary() {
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
      publicWallet:
        this.stored.syncClientWallet && this.stored.wallet.trim()
          ? {
              coin: this.stored.coin,
              address: this.stored.wallet.trim(),
            }
          : null,
      hashrate,
      acceptedCount: this.acceptedCount,
      rejectedCount: this.rejectedCount,
      uptimeSec: this.startedAt ? Math.max(0, Math.floor((Date.now() - this.startedAt) / 1000)) : 0,
      cpuCores: getSafeCpuCount(),
      activeThreads: (() => {
        if (!this.running) return 0;
        const cpuCount = getSafeCpuCount();
        const maxAllowed = this.isLocalPreviewRuntime() && cpuCount > 1 ? Math.max(1, cpuCount - 1) : cpuCount;
        return Math.max(1, Math.min(maxAllowed, this.stored.threads));
      })(),
      totalCpuPct: (() => {
        const perCore = this.samplePerCoreCpuUsage();
        const avg = perCore.length > 0 ? Math.round(perCore.reduce((a, b) => a + b, 0) / perCore.length) : 0;
        return Math.max(0, Math.min(100, Math.round(this.lastInstantCpuPct || avg)));
      })(),
      perCoreLoadPct: this.lastPerCorePct,
      maxCpuLoadPct: this.stored.maxCpuLoadPct,
      effectiveMaxCpuLoadPct: this.getEffectiveMaxCpuLoadPct(),
      previewSafeLimitActive: this.isLocalPreviewRuntime(),
      governorThrottled: this.governorPenalty > 0,
      engineActive: this.running ? this.engineMode : 'stopped',
      autoShutdownUnconfigured: this.stored.autoShutdownUnconfigured,
      autoShutdownIdleMin: this.stored.autoShutdownIdleMin,
    };
  }

  public getAutoShutdownIdleMin(): number {
    return this.stored.autoShutdownIdleMin;
  }

  public recordCloudActivity() {
    this.lastUseAt = Date.now();
  }

  public runAutoShutdownCheck(force = false): {
    vpsStopped: boolean;
    reason: string | null;
  } {
    const now = Date.now();
    let vpsStopped = false;
    let reason: string | null = null;

    const specs = this.buildDesiredSlotSpecs();
    if ((this.stored.autoShutdownUnconfigured || force) && specs.length === 0) {
      if (this.running || this.stored.enabled) {
        reason = 'Nenhuma carteira configurada na VPS.';
        this.stored.enabled = false;
        this.stored.updatedAt = new Date().toISOString();
        this.saveToDisk();
        if (this.running) {
          this.stopMining();
          vpsStopped = true;
        }
        this.addLog('info', `Minerador VPS desligado automaticamente (${reason})`);
      }
    } else if (
      this.running &&
      this.startedAt &&
      now - this.startedAt > 180_000 &&
      this.slots.every((s) => !s.lastJobPayload && !s.authorized)
    ) {
      // Mantém this.stored.enabled intacto para não perder a configuração após quedas temporárias do pool ou reinícios.
      const activeSlot = this.slots[this.activeSlotIndex];
      if (activeSlot && !activeSlot.reconnecting) {
        this.addLog('info', 'Pool ainda sem resposta após 3 min — mantendo configuração salva e tentando reconectar.');
        this.destroySlotSocket(activeSlot);
        void this.connectSlotStratum(activeSlot);
      }
    } else if (
      this.running &&
      this.stored.autoShutdownIdleMin > 0 &&
      now - this.lastUseAt >= this.stored.autoShutdownIdleMin * 60_000
    ) {
      reason = `Sem uso/atividade por ${this.stored.autoShutdownIdleMin} min.`;
      this.stored.enabled = false;
      this.stored.updatedAt = new Date().toISOString();
      this.saveToDisk();
      this.stopMining();
      vpsStopped = true;
      this.addLog('info', `Minerador VPS desligado automaticamente por ociosidade (${this.stored.autoShutdownIdleMin} min).`);
    }

    return {
      vpsStopped,
      reason,
    };
  }

  public getRuntimeStatus(): VpsRuntimeStatus {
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
      difficulty: activeSlot?.difficulty ?? 0.005,
      currentJobId: activeSlot?.currentJobId ?? null,
      exclusiveAdminTest: this.exclusiveAdminTest,
      startedAt: this.startedAt,
      uptimeSec: this.startedAt ? Math.max(0, Math.floor((Date.now() - this.startedAt) / 1000)) : 0,
      activeThreads: this.running ? this.stored.threads : 0,
      cpuCores: getSafeCpuCount(),
      totalMemMb: Math.round(os.totalmem() / (1024 * 1024)),
      simdActive: this.simdActive,
      memory: this.getMemoryTelemetry(),
      native: this.getNativeTelemetry(),
      virtualization: this.getVirtualizationTelemetry(),
      logs: this.logs,
    };
  }

  private getTotalHashrate(): number {
    let sum = 0;
    for (const r of this.workerRates.values()) sum += r;
    return sum;
  }

  private verifyPasscodeAgainstEnvOrStore(passcode: string): boolean {
    const envPass = (process.env.ADMIN_PASSCODE ?? '').trim();
    if (envPass) {
      const a = crypto.createHash('sha256').update(passcode).digest();
      const b = crypto.createHash('sha256').update(envPass).digest();
      return crypto.timingSafeEqual(a, b);
    }
    if (!this.stored.adminPasswordHash || !this.stored.adminPasswordSalt) {
      return false;
    }
    const derived = crypto.scryptSync(passcode, this.stored.adminPasswordSalt, 64);
    const saved = Buffer.from(this.stored.adminPasswordHash, 'hex');
    if (derived.length !== saved.length) return false;
    return crypto.timingSafeEqual(derived, saved);
  }

  private issueAdminToken(): string {
    const now = Date.now();
    const payload = Buffer.from(
      JSON.stringify({ role: 'admin', iat: now, exp: now + 24 * 60 * 60 * 1000 }),
      'utf8'
    ).toString('base64url');
    const sig = crypto.createHmac('sha256', this.sessionSecret).update(payload).digest('hex');
    return `${payload}.${sig}`;
  }

  public verifyAdminToken(authHeader: string | undefined): boolean {
    if (!authHeader || !authHeader.startsWith('Bearer ')) return false;
    const token = authHeader.slice(7).trim();
    const dot = token.indexOf('.');
    if (dot <= 0) return false;
    const payloadB64 = token.slice(0, dot);
    const sigHex = token.slice(dot + 1);
    const expectedSig = crypto
      .createHmac('sha256', this.sessionSecret)
      .update(payloadB64)
      .digest('hex');
    if (sigHex.length !== expectedSig.length) return false;
    try {
      if (!crypto.timingSafeEqual(Buffer.from(sigHex, 'hex'), Buffer.from(expectedSig, 'hex'))) {
        return false;
      }
      const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
        role?: string;
        exp?: number;
      };
      return parsed.role === 'admin' && typeof parsed.exp === 'number' && parsed.exp > Date.now();
    } catch {
      return false;
    }
  }

  private hashPassword(password: string): { salt: string; hash: string } {
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(password, salt, 64).toString('hex');
    return { salt, hash };
  }

  private verifyUserPassword(acc: VirtualAccountConfig, password: string): boolean {
    if (!acc.passwordHash || !acc.passwordSalt || !password) return false;
    try {
      const derived = crypto.scryptSync(password, acc.passwordSalt, 64);
      const saved = Buffer.from(acc.passwordHash, 'hex');
      if (derived.length !== saved.length) return false;
      return crypto.timingSafeEqual(derived, saved);
    } catch {
      return false;
    }
  }

  private issueUserToken(userId: string): string {
    const now = Date.now();
    const payload = Buffer.from(
      JSON.stringify({ role: 'user', sub: userId, iat: now, exp: now + 24 * 60 * 60 * 1000 }),
      'utf8'
    ).toString('base64url');
    const sig = crypto.createHmac('sha256', this.sessionSecret).update(payload).digest('hex');
    return `${payload}.${sig}`;
  }

  public verifyUserToken(authHeader: string | undefined): string | null {
    if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
    const token = authHeader.slice(7).trim();
    const dot = token.indexOf('.');
    if (dot <= 0) return null;
    const payloadB64 = token.slice(0, dot);
    const sigHex = token.slice(dot + 1);
    const expectedSig = crypto
      .createHmac('sha256', this.sessionSecret)
      .update(payloadB64)
      .digest('hex');
    if (sigHex.length !== expectedSig.length) return null;
    try {
      if (!crypto.timingSafeEqual(Buffer.from(sigHex, 'hex'), Buffer.from(expectedSig, 'hex'))) {
        return null;
      }
      const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
        role?: string;
        sub?: string;
        exp?: number;
      };
      if (
        parsed.role === 'user' &&
        typeof parsed.sub === 'string' &&
        parsed.sub.length > 0 &&
        typeof parsed.exp === 'number' &&
        parsed.exp > Date.now()
      ) {
        return parsed.sub;
      }
      return null;
    } catch {
      return null;
    }
  }

  private checkRateLimit(ip: string): boolean {
    const now = Date.now();
    const entry = this.authFailures.get(ip);
    if (!entry) return true;
    if (now > entry.resetAt) {
      this.authFailures.delete(ip);
      return true;
    }
    return entry.count < 10;
  }

  private recordFailure(ip: string) {
    const now = Date.now();
    const cur = this.authFailures.get(ip);
    if (!cur || now > cur.resetAt) {
      this.authFailures.set(ip, { count: 1, resetAt: now + 5 * 60 * 1000 });
    } else {
      cur.count += 1;
    }
  }

  private cleanupStaleBinArtifacts() {
    try {
      if (!fs.existsSync(this.binDir)) return;
      for (const entry of fs.readdirSync(this.binDir)) {
        if (entry.startsWith('armhash-native.tmp-') || entry.startsWith('pgo-')) {
          const full = path.resolve(this.binDir, entry);
          try {
            fs.rmSync(full, { recursive: true, force: true });
          } catch {
            // ignore
          }
        }
      }
    } catch {
      // ignore
    }
  }

  public initOnBoot() {
    this.cleanupStaleBinArtifacts();
    for (const binPath of [this.nativeBinaryPath, this.cpuminerBinaryPath, this.srbminerBinaryPath]) {
      try {
        if (fs.existsSync(binPath)) {
          fs.chmodSync(binPath, 0o755);
        }
      } catch {
        // ignore if chmod unsupported
      }
    }
    if (this.stored.enabled && this.stored.autoStartOnBoot) {
      const specs = this.buildDesiredSlotSpecs();
      if (specs.length > 0) {
        setTimeout(() => {
          if (this.stored.enabled && !this.running) {
            this.addLog('info', 'Iniciando mineração contínua automática configurada para a VPS.');
            this.startMining();
          }
        }, 4000).unref();
      } else if (this.stored.autoShutdownUnconfigured) {
        this.stored.enabled = false;
        this.stored.updatedAt = new Date().toISOString();
        this.saveToDisk();
        this.addLog('info', 'Auto-boot ignorado e desligado: nenhuma carteira configurada.');
      }
    }
  }

  private buildDesiredSlotSpecs(): Array<{
    id: string;
    key: string;
    label: string;
    coin: VpsCoinCode;
    wallet: string;
    workerName: string;
    poolHost: string;
    poolPort: number;
    useTls: boolean;
    password: string;
    algorithm: VpsMiningAlgorithm;
  }> {
    const specs: Array<{
      id: string;
      key: string;
      label: string;
      coin: VpsCoinCode;
      wallet: string;
      workerName: string;
      poolHost: string;
      poolPort: number;
      useTls: boolean;
      password: string;
      algorithm: VpsMiningAlgorithm;
    }> = [];

    const masterWallet = this.stored.wallet.trim();
    if (masterWallet && !isBlockedVpsPoolHost(this.stored.poolHost)) {
      const masterHost = this.stored.poolHost.trim();
      const masterAlgo = this.stored.algorithm;
      specs.push({
        id: 'master',
        key: `master:${this.stored.coin}:${masterWallet}:${this.stored.workerName}:${masterHost}:${this.stored.poolPort}:${masterAlgo}`,
        label: this.exclusiveAdminTest
          ? `[TESTE EXCLUSIVO ADMIN] (${this.stored.workerName})`
          : `VPS Principal (${this.stored.workerName})`,
        coin: this.stored.coin,
        wallet: masterWallet,
        workerName: this.stored.workerName,
        poolHost: masterHost,
        poolPort: this.stored.poolPort,
        useTls: this.stored.useTls,
        password: this.stored.password.trim() || 'x',
        algorithm: masterAlgo,
      });
    }

    const virtualAccs = this.stored.virtualAccounts ?? [];
    for (const acc of virtualAccs) {
      if (!acc.active || !acc.wallet.trim()) continue;
      const host = this.stored.poolHost.trim() || 'yespower.na.mine.zpool.ca';
      const port = this.stored.poolPort || 6243;
      specs.push({
        id: acc.id,
        key: `virtual:${acc.id}:${acc.coin}:${acc.wallet}:${acc.workerName}:${host}:${port}:${acc.algorithm}`,
        label: `Conta Virtual: @${acc.username} (${acc.workerName})`,
        coin: acc.coin,
        wallet: acc.wallet.trim(),
        workerName: acc.workerName.trim() || acc.username,
        poolHost: host,
        poolPort: port,
        useTls: this.stored.useTls,
        password: this.stored.password.trim() || 'x',
        algorithm: acc.algorithm,
      });
    }

    return specs;
  }

  private destroySlotSocket(slot: VirtualSlotInternal) {
    if (slot.reconnectTimer) {
      clearTimeout(slot.reconnectTimer);
      slot.reconnectTimer = null;
    }
    if (slot.socket) {
      try {
        slot.socket.removeAllListeners();
        slot.socket.destroy();
      } catch {
        // ignore
      }
      slot.socket = null;
    }
    slot.connected = false;
    slot.reconnecting = false;
    slot.subscribed = false;
    slot.authorized = false;
    slot.pendingSubmits.clear();
  }

  public startMining() {
    const specs = this.buildDesiredSlotSpecs();
    if (specs.length === 0) {
      this.addLog('error', 'Não é possível iniciar na VPS: configure uma carteira válida primeiro.');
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
    this.diskJournalTimer = setInterval(() => this.saveJournalToDisk(), 20_000);
    this.diskJournalTimer.unref();

    this.slots = specs.map((spec) => ({
      ...spec,
      socket: null,
      reconnectTimer: null,
      reconnectAttempt: 0,
      buffer: '',
      msgId: 10,
      extranonce1: '00000000',
      extranonce2Size: 4,
      extranonce2Counter: 0,
      difficulty: 0.005,
      connected: false,
      reconnecting: false,
      subscribed: false,
      authorized: false,
      authError: null,
      currentJobId: null,
      lastJobPayload: null,
      lastNotifyTemplate: null,
      supersededJobIds: new Set(),
      lastWrapRollKey: '',
      pendingSubmits: new Map(),
      sharesAccepted: 0,
      hashesDone: 0,
      activeMs: 0,
    }));

    this.activeSlotIndex = 0;

    this.ensureLinuxHugePages(this.stored.threads);
    const desiredExternal = this.resolveDesiredExternalEngine(this.slots[0]?.algorithm);

    if (desiredExternal) {
      void this.startExternalEngineForActiveSlot(desiredExternal);
      if (this.slots.length > 1) {
        const scheduleExternalRotation = () => {
          if (!this.running || this.slots.length <= 1) return;
          this.flushActiveSlotElapsedTime();
          this.activeSlotIndex = (this.activeSlotIndex + 1) % this.slots.length;
          this.activeSlotStartedAt = Date.now();
          const nextExt = this.resolveDesiredExternalEngine(this.slots[this.activeSlotIndex]?.algorithm);
          if (nextExt) {
            void this.startExternalEngineForActiveSlot(nextExt);
          }
          this.virtualRotateTimer = setTimeout(scheduleExternalRotation, 60_000);
          this.virtualRotateTimer.unref();
        };
        this.virtualRotateTimer = setTimeout(scheduleExternalRotation, 60_000);
        this.virtualRotateTimer.unref();
      }
    } else {
      this.startComputeEngine();
      for (const slot of this.slots) {
        void this.connectSlotStratum(slot);
      }

      if (this.slots.length > 1) {
        const scheduleSlotRotation = () => {
          if (!this.running || this.slots.length <= 1) return;
          this.flushActiveSlotElapsedTime();
          this.activeSlotIndex = (this.activeSlotIndex + 1) % this.slots.length;
          this.activeSlotStartedAt = Date.now();
          this.dispatchActiveSlotJob();
          this.virtualRotateTimer = setTimeout(scheduleSlotRotation, 8000);
          this.virtualRotateTimer.unref();
        };
        this.virtualRotateTimer = setTimeout(scheduleSlotRotation, 8000);
        this.virtualRotateTimer.unref();
      }
    }

    this.lastProcStat = this.readLinuxProcStat();
    this.lastInstantCpuPct = 0;
    this.lastStealPct = 0;

    this.governorTimer = setInterval(() => {
      this.runCpuLoadGovernor();
    }, 2500);
    this.governorTimer.unref();
  }

  public stopMining() {
    this.exclusiveAdminTest = false;
    this.flushActiveSlotElapsedTime();
    this.running = false;
    this.engineMode = 'stopped';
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
    if (this.autoProfitTimer) {
      clearInterval(this.autoProfitTimer);
      this.autoProfitTimer = null;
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

  private async checkZpoolAutoProfit() {
    // Troca automática desativada: mantém mineração fixa em YespowerADVC com saque configurado (padrão LTC).
    return;
  }

  private readLinuxProcStat(): { total: number; idle: number; steal: number } | null {
    try {
      if (process.platform !== 'linux' || !fs.existsSync('/proc/stat')) return null;
      const firstLine = fs.readFileSync('/proc/stat', 'utf8').split('\n')[0];
      if (!firstLine || !firstLine.startsWith('cpu ')) return null;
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

  private runCpuLoadGovernor() {
    if (!this.running) return;
    const cores = getSafeCpuCount();
    const load1m = os.loadavg()[0] || 0;
    const loadRatioPct = (load1m / cores) * 100;

    const curStat = this.readLinuxProcStat();
    if (curStat && this.lastProcStat) {
      const dTotal = curStat.total - this.lastProcStat.total;
      const dIdle = curStat.idle - this.lastProcStat.idle;
      const dSteal = curStat.steal - this.lastProcStat.steal;
      if (dTotal > 0) {
        this.lastStealPct = Math.max(0, Math.min(100, (dSteal / dTotal) * 100));
        this.lastInstantCpuPct = Math.max(0, Math.min(100, ((dTotal - dIdle) / dTotal) * 100));
      }
    }
    if (curStat) this.lastProcStat = curStat;

    this.samplePerCoreCpuUsage();
    const effectiveLoadPct = Math.max(loadRatioPct, this.lastInstantCpuPct);
    const maxAllowed = this.getEffectiveMaxCpuLoadPct();
    const maxPenalty = Math.max(0, this.stored.dutyCycle - 25);
    const prevPenalty = this.governorPenalty;

    if (this.lastStealPct >= 14 || effectiveLoadPct > maxAllowed + 8) {
      const step = this.lastStealPct >= 20 || effectiveLoadPct > maxAllowed + 18 ? 14 : 8;
      this.governorPenalty = Math.min(maxPenalty, this.governorPenalty + step);
      if (this.governorPenalty > prevPenalty && Date.now() - this.lastGovernorLogAt > 30_000) {
        this.lastGovernorLogAt = Date.now();
        this.addLog(
          'info',
          `Governador anti-sobrecarga${this.isLocalPreviewRuntime() ? ' (preview local)' : ''}: CPU ${Math.round(effectiveLoadPct)}% (steal ${Math.round(this.lastStealPct)}%) > ${maxAllowed}%. Ajustando para ${this.getEffectiveDutyCycle()}%.`
        );
      }
    } else if (this.lastStealPct >= 8 || this.lastInstantCpuPct > maxAllowed + 2) {
      this.governorPenalty = Math.min(maxPenalty, this.governorPenalty + 4);
    } else if (loadRatioPct < maxAllowed - 6 && this.lastInstantCpuPct < maxAllowed - 4 && this.lastStealPct < 7 && this.governorPenalty > 0) {
      this.governorPenalty = Math.max(0, this.governorPenalty - 4);
    }

    if (this.governorPenalty !== prevPenalty) {
      const nextDuty = this.getEffectiveDutyCycle();
      if (this.extProc?.pid) {
        try {
          os.setPriority(this.extProc.pid, this.getTargetMinerPriority());
        } catch {
          // ignore
        }
      }
      if (this.engineMode === 'native-c' && this.nativeProc && !this.nativeProc.killed) {
        try {
          this.nativeProc.stdin.write(`DUTY ${nextDuty}\n`);
        } catch {
          // ignore
        }
      } else {
        for (const w of this.workers) {
          try {
            w.postMessage({ type: 'config', dutyCycle: nextDuty });
          } catch {
            // ignore
          }
        }
      }
    }
  }

  private resolveDesiredExternalEngine(algo?: VpsMiningAlgorithm): 'srbminer-multi' | 'cpuminer-opt' | null {
    const targetAlgo = algo ?? this.stored.algorithm;
    if (this.stored.minerEngine === 'srbminer-multi') {
      if (targetAlgo === 'sha256d') {
        if (this.isCpuminerInstalled()) {
          this.addLog(
            'info',
            'SRBMiner-MULTI 3.2.2 não suporta sha256d. Alternando automaticamente para cpuminer-opt.'
          );
          return 'cpuminer-opt';
        }
        this.addLog(
          'info',
          'SRBMiner-MULTI 3.2.2 não suporta sha256d. Alternando para motor Nativo C / WASM SIMD.'
        );
        return null;
      }
      if (this.isSrbminerInstalled() && process.platform === 'linux' && os.arch() === 'x64') {
        return 'srbminer-multi';
      }
      if (this.isCpuminerInstalled()) {
        this.addLog(
          'info',
          'SRBMiner-MULTI indisponível nesta VPS. Alternando automaticamente para cpuminer-opt.'
        );
        return 'cpuminer-opt';
      }
      this.addLog(
        'info',
        'SRBMiner-MULTI selecionado, mas binário não instalado/compatível nesta VPS. Usando motor Nativo C / WASM SIMD.'
      );
      return null;
    }
    if (this.stored.minerEngine === 'cpuminer-opt') {
      if (this.isCpuminerInstalled()) {
        return 'cpuminer-opt';
      }
      if (
        targetAlgo !== 'sha256d' &&
        this.isSrbminerInstalled() &&
        process.platform === 'linux' &&
        os.arch() === 'x64'
      ) {
        this.addLog(
          'info',
          'cpuminer-opt não encontrado neste servidor. Alternando automaticamente para SRBMiner-MULTI.'
        );
        return 'srbminer-multi';
      }
      this.addLog(
        'info',
        'cpuminer-opt selecionado, mas binário não compilado nesta VPS. Usando motor Nativo C / WASM SIMD.'
      );
      return null;
    }
    const externalOnlyAlgo =
      targetAlgo === 'yespower_tide' ||
      targetAlgo === 'yespower_r16' ||
      targetAlgo === 'yescrypt' ||
      targetAlgo === 'yescrypt_r16' ||
      targetAlgo === 'minotaurx';
    if (externalOnlyAlgo) {
      if (this.isCpuminerInstalled()) {
        this.addLog(
          'info',
          `Algoritmo ${targetAlgo} requer motor externo. Usando cpuminer-opt automaticamente.`
        );
        return 'cpuminer-opt';
      }
      if (this.isSrbminerInstalled() && process.platform === 'linux' && os.arch() === 'x64') {
        this.addLog(
          'info',
          `Algoritmo ${targetAlgo} requer motor externo. Usando SRBMiner-MULTI automaticamente.`
        );
        return 'srbminer-multi';
      }
    }
    return null;
  }

  private mapAlgorithmForSrbminer(algo: VpsMiningAlgorithm): string {
    switch (algo) {
      case 'yespower_advc':
        return 'yespoweradvc';
      case 'yespower_sugar':
        return 'yespowersugar';
      case 'yespower_tide':
        return 'yespowertide';
      case 'yespower_r16':
        return 'yespowerr16';
      case 'yespower_arm':
        return 'yespower';
      case 'yescrypt':
        return 'yescrypt';
      case 'yescrypt_r16':
        return 'yescryptr16';
      case 'minotaurx':
        return 'minotaurx';
      case 'sha256d':
        return 'sha256d';
    }
  }

  private mapAlgorithmArgsForCpuminer(algo: VpsMiningAlgorithm): string[] {
    switch (algo) {
      case 'yespower_advc':
        return ['-a', 'yespower', '--param-key', 'Let the quest begin'];
      case 'yespower_sugar':
        return [
          '-a',
          'yespower',
          '--param-key',
          'Satoshi Nakamoto 31/Oct/2008 Proof-of-work is essentially one-CPU-one-vote',
        ];
      case 'yespower_tide':
        return ['-a', 'yespower', '-N', '2048', '-R', '8'];
      case 'yespower_r16':
        return ['-a', 'yespowerr16'];
      case 'yespower_arm':
        return ['-a', 'yespower'];
      case 'yescrypt':
        return ['-a', 'yescrypt'];
      case 'yescrypt_r16':
        return ['-a', 'yescryptr16'];
      case 'minotaurx':
        return ['-a', 'minotaurx'];
      case 'sha256d':
        return ['-a', 'sha256d'];
    }
  }

  private parseRateToHs(val: number, unit: string): number {
    if (!Number.isFinite(val) || val < 0) return 0;
    const u = unit.trim().toLowerCase();
    if (u.startsWith('gh')) return val * 1e9;
    if (u.startsWith('mh')) return val * 1e6;
    if (u.startsWith('kh')) return val * 1e3;
    return val;
  }

  private async startExternalEngineForActiveSlot(engine: 'srbminer-multi' | 'cpuminer-opt') {
    if (!this.running || this.slots.length === 0) return;
    const slot = this.slots[this.activeSlotIndex];
    if (!slot) return;

    this.stopExternalEngineOnly();

    const host = await this.resolveFastestZpoolHost(slot.poolHost.trim(), slot.poolPort);
    if (!this.running || !this.slots.includes(slot) || this.slots[this.activeSlotIndex] !== slot) return;

    const cpuCount = getSafeCpuCount();
    const maxAllowedThreads =
      this.isLocalPreviewRuntime() && cpuCount > 1
        ? Math.max(1, cpuCount - 1)
        : cpuCount;
    const threads = Math.max(1, Math.min(maxAllowedThreads, this.stored.threads));
    const { worker, password } = this.resolveStratumCredentialsForSlot(slot);

    this.extBaseAccepted = this.acceptedCount;
    this.extBaseRejected = this.rejectedCount;
    this.extProcAccepted = 0;
    this.extProcRejected = 0;
    this.extLastHashSampleAt = Date.now();
    this.extStdoutBuf = '';
    this.extStderrBuf = '';

    const applyHashSample = (rateHs: number) => {
      if (!Number.isFinite(rateHs) || rateHs <= 0) return;
      const now = Date.now();
      const dtSec = Math.max(0, Math.min(10, (now - this.extLastHashSampleAt) / 1000));
      this.extLastHashSampleAt = now;
      const approxHashes = Math.round(rateHs * dtSec);
      this.totalHashes += approxHashes;
      slot.hashesDone += approxHashes;
      this.workerRates.set(0, rateHs);
    };

    const updateShareCounts = (nextAcc: number, nextRej: number) => {
      if (nextAcc > this.extProcAccepted) {
        const diff = nextAcc - this.extProcAccepted;
        this.extProcAccepted = nextAcc;
        this.acceptedCount = this.extBaseAccepted + this.extProcAccepted;
        slot.sharesAccepted += diff;
        this.lastUseAt = Date.now();
      }
      if (nextRej > this.extProcRejected) {
        this.extProcRejected = nextRej;
        this.rejectedCount = this.extBaseRejected + this.extProcRejected;
      }
    };

    if (engine === 'srbminer-multi') {
      try {
        fs.chmodSync(this.srbminerBinaryPath, 0o755);
      } catch {
        // ignore
      }
      try {
        fs.writeFileSync(this.srbminerLogPath, '', { mode: 0o600 });
      } catch {
        // ignore
      }
      this.extLogOffset = 0;

      const srbAlgo = this.mapAlgorithmForSrbminer(slot.algorithm);
      const args = [
        '--disable-gpu',
        '--disable-gpu-amd',
        '--disable-gpu-nvidia',
        '--disable-gpu-intel',
        '--gpu-sensors-disable',
        '--disable-worker-watchdog',
        '--algorithm',
        srbAlgo,
        '--pool',
        `${host}:${slot.poolPort}`,
        '--tls',
        slot.useTls ? 'true' : 'false',
        '--wallet',
        worker,
        '--password',
        password,
        '--cpu-threads',
        String(threads),
        '--api-enable',
        '--api-port',
        '21550',
        '--log-file',
        this.srbminerLogPath,
        '--log-file-mode',
        '0',
        '--extended-log',
      ];
      if (process.platform === 'linux' && threads >= 1 && threads <= 30) {
        const mask = ((1 << threads) - 1) >>> 0;
        args.push('--cpu-affinity', `0x${mask.toString(16)}`);
      }

      const proc = spawn(this.srbminerBinaryPath, args, {
        cwd: path.dirname(this.srbminerBinaryPath),
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      this.extProc = proc;
      this.engineMode = 'srbminer-multi';
      this.simdActive = true;

      if (proc.pid) {
        try {
          os.setPriority(proc.pid, this.getTargetMinerPriority());
        } catch {
          // ignore
        }
      }

      const handleSrbLine = (rawLine: string) => {
        const line = rawLine.replace(/\x1b\[[0-9;]*m/g, '').trim();
        if (!line) return;

        if (/Connected to/i.test(line)) {
          slot.connected = true;
          slot.reconnecting = false;
          this.addLog('info', `[SRBMiner] ${line}`);
        } else if (
          /Authorized|Worker authorized|Logged in/i.test(line) ||
          /json_receive\[[^\]]+\].*"id"\s*:\s*2\b.*"result"\s*:\s*true/i.test(line)
        ) {
          slot.connected = true;
          slot.subscribed = true;
          slot.authorized = true;
          slot.authError = null;
          this.addLog('info', `[SRBMiner] Worker autorizado no pool.`);
        } else if (/Authentication failed|Authorization failed|Invalid wallet/i.test(line)) {
          slot.authorized = false;
          slot.authError = line.slice(0, 140);
          this.addLog('error', `[SRBMiner] ${line}`);
        } else if (/New job|Difficulty set to|Pool sent difficulty|Difficulty\s+[\d.eE+-]+|Job received/i.test(line)) {
          slot.connected = true;
          slot.authorized = true;
          const mDiff = /(?:Pool sent difficulty|Difficulty(?:\s+set\s+to)?|diff)[:\s]+([\d.eE+-]+)/i.exec(line);
          if (mDiff) {
            const d = Number(mDiff[1]);
            if (Number.isFinite(d) && d > 0) slot.difficulty = d;
          }
          const mBracketJob = /Job\s+received\s+\[\s*([a-zA-Z0-9._-]+)\s*\]/i.exec(line);
          const mJob = mBracketJob || /job\s+id[:\s#]+([a-zA-Z0-9._-]+)/i.exec(line);
          if (mJob) slot.currentJobId = mJob[1];
          this.addLog('job', `[SRBMiner] ${line}`);
        } else if (/CPU share accepted|Share accepted|\bAccepted\b/i.test(line) && !/json_/i.test(line)) {
          const mPair = /(\d+)\s*\/\s*(\d+)/.exec(line);
          if (mPair) {
            updateShareCounts(Number(mPair[1]), Number(mPair[2]));
          } else {
            updateShareCounts(this.extProcAccepted + 1, this.extProcRejected);
          }
          this.addLog('accepted', `[SRBMiner] ${line}`);
        } else if (/CPU share rejected|Share rejected|\bRejected\b/i.test(line) && !/json_/i.test(line)) {
          updateShareCounts(this.extProcAccepted, this.extProcRejected + 1);
          this.addLog('rejected', `[SRBMiner] ${line}`);
        }

        if (!/Displayed hashrate|json_/i.test(line)) {
          const mRate = /(?:Total|Speed|Hashrate|yespower[a-z]*|sha256d)[:\s]+([\d.]+)\s*(GH\/s|MH\/s|kH\/s|H\/s)/i.exec(line);
          if (mRate) {
            applyHashSample(this.parseRateToHs(Number(mRate[1]), mRate[2]));
          }
        }
      };

      proc.stdout?.on('data', (chunk: Buffer) => {
        this.extStdoutBuf += chunk.toString('utf8');
        let nl = this.extStdoutBuf.indexOf('\n');
        while (nl !== -1) {
          handleSrbLine(this.extStdoutBuf.slice(0, nl));
          this.extStdoutBuf = this.extStdoutBuf.slice(nl + 1);
          nl = this.extStdoutBuf.indexOf('\n');
        }
      });

      proc.stderr?.on('data', (chunk: Buffer) => {
        const txt = chunk.toString('utf8').trim();
        if (txt) this.addLog('error', `[SRBMiner] ${txt.slice(0, 160)}`);
      });

      this.extLogTimer = setInterval(() => {
        if (!this.running || this.extProc !== proc) return;
        try {
          if (!fs.existsSync(this.srbminerLogPath)) return;
          const st = fs.statSync(this.srbminerLogPath);
          if (st.size <= this.extLogOffset) return;
          const readLen = Math.min(65_536, st.size - this.extLogOffset);
          const fd = fs.openSync(this.srbminerLogPath, 'r');
          const buf = Buffer.alloc(readLen);
          try {
            fs.readSync(fd, buf, 0, readLen, this.extLogOffset);
          } finally {
            fs.closeSync(fd);
          }
          this.extLogOffset += readLen;
          for (const ln of buf.toString('utf8').split('\n')) {
            handleSrbLine(ln);
          }
        } catch {
          // ignore transient file read error
        }
      }, 1000);
      this.extLogTimer.unref();

      this.extPollTimer = setInterval(() => {
        if (!this.running || this.extProc !== proc) return;
        void (async () => {
          try {
            const resp = await fetch('http://127.0.0.1:21550', {
              signal: AbortSignal.timeout(1200),
            });
            if (!resp.ok) return;
            const data = (await resp.json()) as {
              algorithms?: Array<{
                hashrate?: { cpu?: { total?: number } };
                shares?: { accepted?: number; rejected?: number };
              }>;
              total_hashrate?: number;
            };
            const firstAlgo = Array.isArray(data?.algorithms) ? data.algorithms[0] : undefined;
            const hr = Number(firstAlgo?.hashrate?.cpu?.total ?? data?.total_hashrate ?? 0);
            if (Number.isFinite(hr) && hr > 0) {
              applyHashSample(hr);
            }
            const acc = Number(firstAlgo?.shares?.accepted);
            const rej = Number(firstAlgo?.shares?.rejected);
            if (Number.isFinite(acc) && Number.isFinite(rej)) {
              updateShareCounts(acc, rej);
            }
          } catch {
            // API port optional in restricted sandboxes; log tail still tracks metrics
          }
        })();
      }, 2000);
      this.extPollTimer.unref();

      proc.on('error', (err) => {
        if (this.running && this.extProc === proc) {
          this.stopExternalEngineOnly();
          if (this.isCpuminerInstalled()) {
            this.addLog('error', `Erro ao executar SRBMiner-MULTI (${err.message}). Alternando para cpuminer-opt...`);
            void this.startExternalEngineForActiveSlot('cpuminer-opt');
          } else {
            this.addLog('error', `Erro ao executar SRBMiner-MULTI (${err.message}). Alternando para motor nativo...`);
            this.startComputeEngine();
            for (const s of this.slots) void this.connectSlotStratum(s);
          }
        }
      });

      proc.on('exit', (code, signal) => {
        if (this.running && this.extProc === proc) {
          this.stopExternalEngineOnly();
          if (this.isCpuminerInstalled()) {
            this.addLog('error', `SRBMiner-MULTI encerrou (${code ?? signal ?? '—'}). Alternando para cpuminer-opt...`);
            void this.startExternalEngineForActiveSlot('cpuminer-opt');
          } else {
            this.addLog('error', `SRBMiner-MULTI encerrou (${code ?? signal ?? '—'}). Alternando para motor nativo...`);
            this.startComputeEngine();
            for (const s of this.slots) void this.connectSlotStratum(s);
          }
        }
      });

      this.addLog(
        'info',
        `SRBMiner-MULTI ${SRBMINER_VERSION} ativo (${srbAlgo}) com ${threads} thread(s) · ${host}:${slot.poolPort}`
      );
      return;
    }

    // cpuminer-opt (JayDDee)
    try {
      fs.chmodSync(this.cpuminerBinaryPath, 0o755);
    } catch {
      // ignore
    }

    const algoArgs = this.mapAlgorithmArgsForCpuminer(slot.algorithm);
    const stratumUrl = `${slot.useTls ? 'stratum+tcps' : 'stratum+tcp'}://${host}:${slot.poolPort}`;
    const args = [
      ...algoArgs,
      '-o',
      stratumUrl,
      '-u',
      worker,
      '-p',
      password,
      '-t',
      String(threads),
      '--api-bind=127.0.0.1:4048',
      '--no-color',
      '--no-longpoll',
      '--no-gbt',
      '--retry-pause=5',
      '--timeout=120',
    ];
    if (process.platform === 'linux' && threads >= 1 && threads <= 30) {
      const mask = ((1 << threads) - 1) >>> 0;
      args.push('--cpu-affinity', `0x${mask.toString(16)}`);
    }

    const proc = spawn(this.cpuminerBinaryPath, args, {
      cwd: path.dirname(this.cpuminerBinaryPath),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    this.extProc = proc;
    this.engineMode = 'cpuminer-opt';
    this.simdActive = true;

    const targetNice = this.getTargetMinerPriority();
    if (proc.pid) {
      try {
        os.setPriority(proc.pid, targetNice);
      } catch {
        // ignore
      }
    }
    if (this.isLocalPreviewRuntime()) {
      this.addLog(
        'info',
        `Proteção de sobrecarga ativa no preview local (nice +${targetNice}, teto ${this.getEffectiveMaxCpuLoadPct()}% CPU).`
      );
    }

    const handleCpuminerLine = (rawLine: string) => {
      const line = rawLine.replace(/\x1b\[[0-9;]*m/g, '').trim();
      if (!line) return;

      if (/Starting Stratum|Stratum connection|connected to/i.test(line)) {
        slot.connected = true;
        slot.reconnecting = false;
        this.addLog('info', `[cpuminer-opt] ${line}`);
      } else if (/Stratum difficulty set to|New Stratum Diff|New Work:/i.test(line)) {
        slot.connected = true;
        slot.subscribed = true;
        slot.authorized = true;
        slot.authError = null;
        const mDiff = /(?:difficulty set to|New Stratum Diff|Stratum)\s+([\d.eE+-]+)/i.exec(line);
        if (mDiff) {
          const d = Number(mDiff[1]);
          if (Number.isFinite(d) && d > 0) slot.difficulty = d;
        }
        const mJob = /\bJob\s+([a-zA-Z0-9._-]+)/i.exec(line);
        if (mJob) slot.currentJobId = mJob[1];
        this.addLog('job', `[cpuminer-opt] ${line}`);
      } else if (/Stratum authentication failed/i.test(line)) {
        slot.authorized = false;
        slot.authError = line.slice(0, 140);
        this.addLog('error', `[cpuminer-opt] ${line}`);
      } else if (/\bAccepted\s+(\d+)\s+S(\d+)\s+R(\d+)/i.test(line)) {
        const mModern = /\bAccepted\s+(\d+)\s+S(\d+)\s+R(\d+)/i.exec(line);
        if (mModern) {
          const acc = Number(mModern[1]);
          const stale = Number(mModern[2]);
          const rej = Number(mModern[3]);
          updateShareCounts(acc, stale + rej);
          slot.connected = true;
          slot.authorized = true;
        }
        this.addLog('accepted', `[cpuminer-opt] ${line}`);
      } else if (/\bA(\d+)\s+Stale\s+(\d+)\s+R(\d+)/i.test(line)) {
        const mStale = /\bA(\d+)\s+Stale\s+(\d+)\s+R(\d+)/i.exec(line);
        if (mStale) {
          updateShareCounts(Number(mStale[1]), Number(mStale[2]) + Number(mStale[3]));
        }
        this.addLog('rejected', `[cpuminer-opt] ${line}`);
      } else if (/rejected/i.test(line) && !/accepted:/i.test(line)) {
        updateShareCounts(this.extProcAccepted, this.extProcRejected + 1);
        this.addLog('rejected', `[cpuminer-opt] ${line}`);
      } else if (/accepted:\s*(\d+)\s*\/\s*(\d+)/i.test(line)) {
        const mAcc = /accepted:\s*(\d+)\s*\/\s*(\d+).*?([\d.]+)\s*(GH\/s|MH\/s|kH\/s|H\/s)/i.exec(line);
        if (mAcc) {
          const acc = Number(mAcc[1]);
          const total = Number(mAcc[2]);
          const rej = Math.max(0, total - acc);
          updateShareCounts(acc, rej);
          applyHashSample(this.parseRateToHs(Number(mAcc[3]), mAcc[4]));
          slot.connected = true;
          slot.authorized = true;
        }
        this.addLog('accepted', `[cpuminer-opt] ${line}`);
      } else if (/yay/i.test(line)) {
        updateShareCounts(this.extProcAccepted + 1, this.extProcRejected);
        this.addLog('accepted', `[cpuminer-opt] ${line}`);
      } else if (/booooo/i.test(line)) {
        updateShareCounts(this.extProcAccepted, this.extProcRejected + 1);
        this.addLog('rejected', `[cpuminer-opt] ${line}`);
      }

      if (!/TTF\s*@|CPU #\d+/i.test(line)) {
        const mRate = /(?:Total|yespower|sha256d)[:\s,].*?([\d.]+)\s*(GH\/s|MH\/s|kH\/s|H\/s)/i.exec(line);
        if (mRate) {
          applyHashSample(this.parseRateToHs(Number(mRate[1]), mRate[2]));
        }
      }
    };

    const feedChunk = (bufKey: 'extStdoutBuf' | 'extStderrBuf', chunk: Buffer) => {
      this[bufKey] += chunk.toString('utf8');
      let nl = this[bufKey].indexOf('\n');
      while (nl !== -1) {
        handleCpuminerLine(this[bufKey].slice(0, nl));
        this[bufKey] = this[bufKey].slice(nl + 1);
        nl = this[bufKey].indexOf('\n');
      }
    };

    proc.stdout?.on('data', (chunk: Buffer) => feedChunk('extStdoutBuf', chunk));
    proc.stderr?.on('data', (chunk: Buffer) => feedChunk('extStderrBuf', chunk));

    this.extPollTimer = setInterval(() => {
      if (!this.running || this.extProc !== proc) return;
      const client = new net.Socket();
      let buf = '';
      client.setTimeout(1200);
      client.connect(4048, '127.0.0.1', () => {
        client.write('summary\n');
      });
      client.on('data', (chunk) => {
        buf += chunk.toString('utf8');
      });
      client.on('end', () => {
        const kv: Record<string, string> = {};
        for (const part of buf.split(';')) {
          const eq = part.indexOf('=');
          if (eq > 0) kv[part.slice(0, eq).trim().toUpperCase()] = part.slice(eq + 1).trim();
        }
        const hs = Number(kv.HS);
        const khs = Number(kv.KHS);
        if (Number.isFinite(hs) && hs > 0) {
          applyHashSample(hs);
        } else if (Number.isFinite(khs) && khs > 0) {
          applyHashSample(khs * 1000);
        }
        const acc = Number(kv.ACC);
        const rej = Number(kv.REJ);
        if (Number.isFinite(acc) && Number.isFinite(rej)) {
          updateShareCounts(acc, rej);
        }
        const diff = Number(kv.DIFF);
        if (Number.isFinite(diff) && diff > 0) {
          slot.difficulty = diff;
        }
      });
      client.on('error', () => {
        // ignore until API binds
      });
      client.on('timeout', () => {
        client.destroy();
      });
    }, 2000);
    this.extPollTimer.unref();

    proc.on('error', (err) => {
      this.addLog('error', `Erro ao executar cpuminer-opt (${err.message}). Alternando para motor nativo...`);
      if (this.running && this.extProc === proc) {
        this.stopExternalEngineOnly();
        this.startComputeEngine();
        for (const s of this.slots) void this.connectSlotStratum(s);
      }
    });

    proc.on('exit', (code, signal) => {
      if (this.running && this.extProc === proc) {
        this.stopExternalEngineOnly();
        this.addLog('error', `cpuminer-opt encerrou (${code ?? signal ?? '—'}). Alternando para motor nativo...`);
        this.startComputeEngine();
        for (const s of this.slots) void this.connectSlotStratum(s);
      }
    });

    this.addLog(
      'info',
      `cpuminer-opt v${CPUMINER_OPT_VERSION} ativo (${slot.algorithm}) com ${threads} thread(s) · ${host}:${slot.poolPort}`
    );
  }

  private stopExternalEngineOnly() {
    if (this.extPollTimer) {
      clearInterval(this.extPollTimer);
      this.extPollTimer = null;
    }
    if (this.extLogTimer) {
      clearInterval(this.extLogTimer);
      this.extLogTimer = null;
    }
    if (this.extProc) {
      const proc = this.extProc;
      this.extProc = null;
      try {
        proc.removeAllListeners();
        proc.stdout?.destroy();
        proc.stderr?.destroy();
        proc.kill('SIGTERM');
      } catch {
        // ignore
      }
      setTimeout(() => {
        try {
          if (proc.exitCode === null) proc.kill('SIGKILL');
        } catch {
          // ignore
        }
      }, 400).unref();
    }
    this.extStdoutBuf = '';
    this.extStderrBuf = '';
  }

  private startComputeEngine() {
    const cpuCount = getSafeCpuCount();
    const maxAllowedThreads =
      this.isLocalPreviewRuntime() && cpuCount > 1 ? Math.max(1, cpuCount - 1) : cpuCount;
    const count = Math.max(1, Math.min(maxAllowedThreads, this.stored.threads));
    const effectiveDuty = this.getEffectiveDutyCycle();

    if (this.compilerBinCache === undefined) {
      this.compilerBinCache = detectCompilerBin();
    }
    const nativeMissing = !fs.existsSync(this.nativeBinaryPath);
    const staleOrIncompatible =
      nativeMissing || (this.stored.minerEngine === 'armhash-native' && this.isNativeBinaryStale());
    if (this.stored.preferNativeMiner && this.compilerBinCache && staleOrIncompatible && !this.compilePromise) {
      this.lastAutoRecompileAt = Date.now();
      this.addLog('info', 'Compilando binário nativo C otimizado e validado para esta CPU em segundo plano...');
      void this.compileNativeMiner();
    }

    const hasNative = this.stored.preferNativeMiner && this.verifyNativeBinarySelfTest();

    if (hasNative) {
      try {
        this.spawnNativeProcess(count, effectiveDuty);
        return;
      } catch (err) {
        this.addLog('error', `Falha ao iniciar binário nativo C (${(err as Error).message}). Usando WASM SIMD.`);
      }
    }

    this.spawnWasmWorkers(count, effectiveDuty);
  }

  private stopComputeEngine() {
    this.stopExternalEngineOnly();
    if (this.nativeProc) {
      const proc = this.nativeProc;
      this.nativeProc = null;
      try {
        proc.removeAllListeners();
        proc.stdin.write('STOP\n');
        proc.stdin.end();
      } catch {
        // ignore
      }
      setTimeout(() => {
        try {
          if (!proc.killed) proc.kill('SIGTERM');
        } catch {
          // ignore
        }
      }, 300).unref();
    }
    this.nativeStdoutBuf = '';

    for (const w of this.workers) {
      try {
        w.removeAllListeners();
        w.postMessage({ type: 'stop' });
        void w.terminate();
      } catch {
        // ignore
      }
    }
    this.workers = [];
  }

  private spawnNativeProcess(threads: number, duty: number) {
    try {
      fs.chmodSync(this.nativeBinaryPath, 0o755);
    } catch {
      // ignore
    }
    const proc = spawn(this.nativeBinaryPath, [String(threads), String(duty)], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    proc.on('error', (err) => {
      this.addLog('error', `Erro no processo nativo C (${err.message}). Alternando para WASM SIMD...`);
      if (this.running && this.nativeProc === proc) {
        this.nativeProc = null;
        this.spawnWasmWorkers(threads, this.getEffectiveDutyCycle());
        this.dispatchActiveSlotJob();
      }
    });
    if (proc.pid) {
      try {
        os.setPriority(proc.pid, this.getTargetMinerPriority());
      } catch {
        // ignore if unsupported
      }
    }
    this.nativeProc = proc;
    this.nativeStdoutBuf = '';
    this.engineMode = 'native-c';
    this.simdActive = true;

    proc.stdout.on('data', (chunk: Buffer) => {
      this.nativeStdoutBuf += chunk.toString('utf8');
      let nl = this.nativeStdoutBuf.indexOf('\n');
      while (nl !== -1) {
        const line = this.nativeStdoutBuf.slice(0, nl).trim();
        this.nativeStdoutBuf = this.nativeStdoutBuf.slice(nl + 1);
        nl = this.nativeStdoutBuf.indexOf('\n');
        if (!line) continue;
        try {
          const msg = JSON.parse(line) as Record<string, unknown>;
          if (msg.type === 'stats') {
            this.handleWorkerStats(
              Number(msg.workerId ?? 0),
              Number(msg.hashes ?? 0),
              Number(msg.elapsedMs ?? 1000)
            );
          } else if (msg.type === 'share') {
            this.handleWorkerShare(
              String(msg.jobId ?? ''),
              String(msg.extranonce2 ?? '00000001'),
              String(msg.ntime ?? ''),
              String(msg.nonceHex ?? '00000000')
            );
          } else if (msg.type === 'nonce_wrap') {
            this.handleWorkerNonceWrap(
              String(msg.jobId ?? ''),
              String(msg.extranonce2 ?? '')
            );
          }
        } catch {
          // ignore malformed line
        }
      }
    });

    proc.stderr.on('data', (chunk: Buffer) => {
      const txt = chunk.toString('utf8').trim();
      if (txt) this.addLog('error', `Nativo C: ${txt.slice(0, 160)}`);
    });

    const spawnedAt = Date.now();
    proc.on('exit', (code, signal) => {
      if (this.running && this.nativeProc === proc) {
        this.nativeProc = null;
        this.nativeSelftestCache = null;
        this.addLog('error', `Processo nativo C encerrou (${code ?? signal ?? '—'}). Alternando para WASM SIMD...`);
        this.spawnWasmWorkers(threads, this.getEffectiveDutyCycle());
        this.dispatchActiveSlotJob();
        if (
          Date.now() - spawnedAt < 8000 &&
          this.stored.preferNativeMiner &&
          this.compilerBinCache &&
          !this.compilePromise &&
          Date.now() - this.lastAutoRecompileAt > 60_000
        ) {
          this.lastAutoRecompileAt = Date.now();
          void this.compileNativeMiner();
        }
      }
    });

    this.addLog('info', `Motor Nativo C (-O3) ativo com ${threads} thread(s) · ${duty}% CPU.`);
  }

  private spawnWasmWorkers(count: number, duty: number) {
    let wasmBytes: Uint8Array;
    let useSimd = false;
    try {
      const simd = buildYespowerV1WasmSimdBytes();
      if (WebAssembly.validate(simd as unknown as BufferSource)) {
        wasmBytes = simd;
        useSimd = true;
      } else {
        wasmBytes = buildYespowerV1WasmBytes();
      }
    } catch {
      wasmBytes = buildYespowerV1WasmBytes();
    }
    this.simdActive = useSimd;
    this.engineMode = useSimd ? 'wasm-simd' : 'wasm-scalar';

    const wasmArr = Array.from(wasmBytes);
    const persMap = {
      ADVC: Array.from(YESPOWER_PERS.ADVC),
      SUGAR: Array.from(YESPOWER_PERS.SUGAR),
    };

    for (let i = 0; i < count; i++) {
      const worker = new Worker(NODE_VPS_WORKER_CODE, {
        eval: true,
        workerData: {
          workerId: i,
          stride: count,
          wasmBytes: wasmArr,
          useSimd,
          ptrs: { PTR_HDR, PTR_PERS, PTR_OUT, PTR_TARGET },
          persMap,
          initialAlgo: this.stored.algorithm,
          initialDuty: duty,
        },
      });

      worker.on('message', (msg: Record<string, unknown>) => {
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'stats') {
          this.handleWorkerStats(
            Number(msg.workerId ?? 0),
            Number(msg.hashes ?? 0),
            Number(msg.elapsedMs ?? 1000)
          );
        } else if (msg.type === 'share') {
          this.handleWorkerShare(
            String(msg.jobId ?? ''),
            String(msg.extranonce2 ?? '00000001'),
            String(msg.ntime ?? ''),
            String(msg.nonceHex ?? '00000000')
          );
        } else if (msg.type === 'nonce_wrap') {
          this.handleWorkerNonceWrap(
            String(msg.jobId ?? ''),
            String(msg.extranonce2 ?? '')
          );
        } else if (msg.type === 'error') {
          this.addLog('error', String(msg.message ?? 'Erro no worker VPS'));
        }
      });

      worker.on('error', (err) => {
        this.workerRates.delete(i);
        this.addLog('error', `Worker VPS #${i} falhou: ${err.message}`);
      });

      worker.on('exit', () => {
        this.workerRates.delete(i);
      });

      this.workers.push(worker);
    }

    this.addLog(
      'info',
      `Motor VPS ativo com ${count} thread(s) · ${duty}% CPU (${useSimd ? 'WASM SIMD v128' : 'WASM Escalar'})`
    );
  }

  private handleWorkerStats(workerId: number, hashes: number, elapsedMs: number) {
    const safeElapsed = Math.max(1, elapsedMs);
    this.totalHashes += hashes;
    this.workerRates.set(workerId, (hashes * 1000) / safeElapsed);
    const activeSlot = this.slots[this.activeSlotIndex];
    if (activeSlot) {
      activeSlot.hashesDone += hashes;
    }
  }

  private handleWorkerShare(
    jobId: string,
    extranonce2: string,
    ntime: string,
    nonceHex: string
  ) {
    if (!this.running || this.slots.length === 0) return;
    const active = this.slots[this.activeSlotIndex];
    const owner =
      (active && active.lastJobPayload?.jobId === jobId ? active : null) ??
      this.slots.find((s) => s.lastJobPayload?.jobId === jobId) ??
      active;
    if (!owner) return;
    if (owner.supersededJobIds.has(jobId)) {
      return;
    }
    this.submitShareOnSlot(owner, jobId, extranonce2, ntime, nonceHex);
  }

  private handleWorkerNonceWrap(jobId: string, extranonce2: string) {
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
      algorithm: active.algorithm,
    };
    this.dispatchActiveSlotJob();
  }

  private resolveStratumCredentialsForSlot(slot: VirtualSlotInternal): { worker: string; password: string } {
    const cleanWallet = slot.wallet.trim();
    const cleanWorker = slot.workerName.replace(/[^a-zA-Z0-9._-]/g, '').trim();
    const hostLower = slot.poolHost.toLowerCase();
    let pass = slot.password.trim() || 'x';

    if (hostLower.includes('zpool')) {
      if (cleanWorker && !/ID=/i.test(pass)) {
        pass = `${pass},ID=${cleanWorker}`;
      }
      return { worker: cleanWallet, password: pass };
    }

    const workerLogin = cleanWorker && !cleanWallet.includes('.') ? `${cleanWallet}.${cleanWorker}` : cleanWallet;
    return { worker: workerLogin, password: pass };
  }

  private async probeTcpLatencyMs(host: string, port: number, timeoutMs = 850): Promise<number | null> {
    return new Promise((resolve) => {
      const t0 = performance.now();
      const s = new net.Socket();
      let settled = false;
      const done = (val: number | null) => {
        if (settled) return;
        settled = true;
        try {
          s.destroy();
        } catch {
          // ignore
        }
        resolve(val);
      };
      s.setTimeout(timeoutMs);
      s.once('connect', () => done(performance.now() - t0));
      s.once('timeout', () => done(null));
      s.once('error', () => done(null));
      s.connect(port, host);
    });
  }

  private async resolveFastestZpoolHost(configuredHost: string, port: number): Promise<string> {
    const clean = configuredHost.trim();
    const m = /^([a-zA-Z0-9-]+)\.(na|eu|sea|jp)\.mine\.zpool\.ca$/i.exec(clean);
    if (!m) return clean;

    const prefix = m[1];
    const curRegion = m[2].toLowerCase();
    const cacheKey = `${prefix.toLowerCase()}:${port}`;
    const cached = this.zpoolLatencyCache.get(cacheKey);
    if (cached && Date.now() - cached.checkedAt < 15 * 60_000) {
      return cached.bestHost;
    }

    const regions = Array.from(new Set([curRegion, 'na', 'eu', 'sea']));
    const candidates = regions
      .map((r) => `${prefix}.${r}.mine.zpool.ca`)
      .filter((h) => !isBlockedVpsPoolHost(h));

    const results = await Promise.all(
      candidates.map(async (h) => ({
        host: h,
        rtt: await this.probeTcpLatencyMs(h, port, 850),
      }))
    );

    const curEntry = results.find((r) => r.host.toLowerCase() === clean.toLowerCase());
    const reachable = results.filter((r): r is { host: string; rtt: number } => r.rtt !== null);
    if (reachable.length === 0) {
      return clean;
    }
    reachable.sort((a, b) => a.rtt - b.rtt);
    const fastest = reachable[0];

    let chosen = clean;
    if (
      fastest.host.toLowerCase() !== clean.toLowerCase() &&
      (curEntry?.rtt === null || curEntry?.rtt === undefined || fastest.rtt + 20 < curEntry.rtt)
    ) {
      chosen = fastest.host;
      this.addLog(
        'info',
        `Mirror Stratum de menor latência selecionado: ${chosen} (${Math.round(fastest.rtt)} ms).`
      );
    }

    this.zpoolLatencyCache.set(cacheKey, { bestHost: chosen, checkedAt: Date.now() });
    return chosen;
  }

  private async connectSlotStratum(slot: VirtualSlotInternal) {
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

    slot.buffer = '';
    slot.subscribed = false;
    slot.authorized = false;
    slot.authError = null;
    slot.connected = false;

    const tlsOpts: tls.ConnectionOptions = {
      host,
      port,
      rejectUnauthorized: false,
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
      socket.setKeepAlive(true, 15_000);
      socket.setNoDelay(true);

      this.addLog('info', `[${slot.label}] Conectado a ${host}:${port} (${maskWallet(worker)})`);
      socket.write(JSON.stringify({ id: 1, method: 'mining.subscribe', params: ['ARMHash-VPS/2.0'] }) + '\n');
      socket.write(JSON.stringify({ id: 2, method: 'mining.authorize', params: [worker, password] }) + '\n');
    };

    const scheduleReconnect = (reason: string) => {
      if (!this.running || !this.slots.includes(slot) || reconnectScheduled) return;
      reconnectScheduled = true;
      slot.connected = false;
      slot.reconnecting = true;
      slot.subscribed = false;
      slot.authorized = false;
      slot.reconnectAttempt += 1;
      const delayMs = Math.min(20_000, 2000 * slot.reconnectAttempt);
      this.addLog('info', `[${slot.label}] ${reason} Reconectando em ${Math.round(delayMs / 1000)}s...`);
      slot.reconnectTimer = setTimeout(() => {
        slot.reconnectTimer = null;
        this.connectSlotStratum(slot);
      }, delayMs);
    };

    const socket: net.Socket | tls.TLSSocket = useTls
      ? tls.connect(tlsOpts, onConnected)
      : new net.Socket();
    slot.socket = socket;
    socket.setTimeout(15_000);

    const connectTimer = setTimeout(() => {
      if (!settled) {
        try {
          socket.destroy();
        } catch {
          // ignore
        }
        scheduleReconnect(`Tempo limite TCP em ${host}:${port}.`);
      }
    }, 10_000);

    if (!useTls) {
      (socket as net.Socket).connect(port, host, onConnected);
    }

    socket.on('data', (chunk) => {
      slot.buffer += chunk.toString('utf8');
      let nl = slot.buffer.indexOf('\n');
      while (nl !== -1) {
        const line = slot.buffer.slice(0, nl).trim();
        slot.buffer = slot.buffer.slice(nl + 1);
        nl = slot.buffer.indexOf('\n');
        if (!line) continue;

        try {
          const msg = JSON.parse(line);
          if (msg.id === 1 && Array.isArray(msg.result)) {
            slot.subscribed = true;
            slot.extranonce1 = String(msg.result[1] ?? '00000000');
            slot.extranonce2Size = Number(msg.result[2] ?? 4);
          } else if (msg.id === 2) {
            slot.authorized = Boolean(msg.result);
            slot.authError = msg.error ? String(JSON.stringify(msg.error)) : null;
            this.addLog(
              slot.authorized ? 'info' : 'error',
              slot.authorized
                ? `[${slot.label}] Carteira autorizada no pool.`
                : `[${slot.label}] Autorização rejeitada: ${slot.authError ?? 'erro desconhecido'}`
            );
          } else if (typeof msg.id === 'number' && slot.pendingSubmits.has(msg.id)) {
            const meta = slot.pendingSubmits.get(msg.id)!;
            slot.pendingSubmits.delete(msg.id);
            if (msg.result) {
              this.acceptedCount += 1;
              this.lastUseAt = Date.now();
              slot.sharesAccepted += 1;
              this.addLog('accepted', `[${slot.label}] Share ACEITO (nonce=${meta.nonceHex})`);
            } else {
              this.rejectedCount += 1;
              this.addLog(
                'rejected',
                `[${slot.label}] Share rejeitado (${meta.nonceHex}): ${msg.error ? JSON.stringify(msg.error) : 'inválido'}`
              );
            }
          } else if (msg.method === 'mining.set_extranonce' && Array.isArray(msg.params)) {
            if (typeof msg.params[0] === 'string') slot.extranonce1 = msg.params[0];
            if (typeof msg.params[1] === 'number') slot.extranonce2Size = msg.params[1];
          } else if (msg.method === 'mining.set_difficulty' && Array.isArray(msg.params)) {
            const diff = Number(msg.params[0]);
            if (Number.isFinite(diff) && diff > 0) {
              slot.difficulty = diff;
              if (slot.lastJobPayload) slot.lastJobPayload.difficulty = diff;
              if (this.slots[this.activeSlotIndex] === slot) {
                this.dispatchActiveSlotJob();
              }
            }
          } else if (msg.method === 'mining.notify' && Array.isArray(msg.params)) {
            this.handleSlotStratumJob(slot, msg.params);
          }
        } catch {
          // ignore malformed pool line
        }
      }
    });

    socket.on('timeout', () => {
      socket.destroy(new Error('Tempo limite Stratum'));
    });

    socket.on('error', (err) => {
      clearTimeout(connectTimer);
      scheduleReconnect(`Erro Stratum (${err.message}).`);
    });

    socket.on('close', () => {
      clearTimeout(connectTimer);
      scheduleReconnect('Conexão encerrada pelo pool.');
    });
  }

  private buildSlotHeaderFromTemplate(
    slot: VirtualSlotInternal,
    tpl: {
      prevhash: string;
      coinb1: string;
      coinb2: string;
      merkleBranch: string[];
      version: string;
      nbits: string;
      ntime: string;
    }
  ): { headerBytes: Buffer; extranonce2: string } {
    slot.extranonce2Counter = (slot.extranonce2Counter + 1) >>> 0;
    const en2Bytes = Math.max(1, Math.min(8, slot.extranonce2Size || 4));
    const extranonce2 = slot.extranonce2Counter
      .toString(16)
      .padStart(en2Bytes * 2, '0')
      .slice(-(en2Bytes * 2));

    const coinbaseHex = tpl.coinb1 + slot.extranonce1 + extranonce2 + tpl.coinb2;
    let merkleRoot = doubleSha256(Buffer.from(coinbaseHex, 'hex'));
    for (const branchHex of tpl.merkleBranch) {
      merkleRoot = doubleSha256(Buffer.concat([merkleRoot, Buffer.from(branchHex, 'hex')]));
    }

    const headerHex = (
      reverseBytesHex(tpl.version.padStart(8, '0')) +
      swapEndian32(tpl.prevhash.padStart(64, '0')) +
      merkleRoot.toString('hex') +
      reverseBytesHex(tpl.ntime.padStart(8, '0')) +
      reverseBytesHex(tpl.nbits.padStart(8, '0')) +
      '00000000'
    ).slice(0, 160);

    const headerBytes = Buffer.alloc(80);
    Buffer.from(headerHex.padEnd(160, '0'), 'hex').copy(headerBytes);
    return { headerBytes, extranonce2 };
  }

  private handleSlotStratumJob(slot: VirtualSlotInternal, params: unknown[]) {
    const jobId = String(params[0] ?? '').replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 120) || 'job';
    const prevhash = String(params[1] ?? '');
    const coinb1 = String(params[2] ?? '');
    const coinb2 = String(params[3] ?? '');
    const merkleBranch = Array.isArray(params[4]) ? params[4].map(String) : [];
    const version = String(params[5] ?? '20000000');
    const nbits = String(params[6] ?? '1d00ffff');
    const ntime = String(params[7] ?? '').replace(/[^a-fA-F0-9]/g, '').slice(0, 16);
    const cleanJobs = Boolean(params[8]);

    if (cleanJobs && slot.currentJobId && slot.currentJobId !== jobId) {
      slot.supersededJobIds.add(slot.currentJobId);
      if (slot.supersededJobIds.size > 32) {
        const oldest = slot.supersededJobIds.values().next().value;
        if (oldest !== undefined) slot.supersededJobIds.delete(oldest);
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
      ntime,
    };
    const { headerBytes, extranonce2 } = this.buildSlotHeaderFromTemplate(slot, tpl);

    slot.lastNotifyTemplate = tpl;
    slot.lastWrapRollKey = '';
    slot.currentJobId = jobId;
    slot.lastJobPayload = {
      jobId,
      headerBytes,
      extranonce2,
      ntime,
      difficulty: slot.difficulty,
      algorithm: slot.algorithm,
    };

    const activeSlot = this.slots[this.activeSlotIndex];
    if (activeSlot === slot || (activeSlot && !activeSlot.lastJobPayload)) {
      if (activeSlot !== slot) {
        this.flushActiveSlotElapsedTime();
        const idx = this.slots.indexOf(slot);
        if (idx !== -1) this.activeSlotIndex = idx;
        this.activeSlotStartedAt = Date.now();
      }
      this.addLog('job', `[${slot.label}] Job ${jobId} · Diff ${slot.difficulty}`);
      this.dispatchActiveSlotJob();
    }
  }

  private dispatchActiveSlotJob() {
    if (!this.running) return;
    const slot = this.slots[this.activeSlotIndex];
    if (!slot || !slot.lastJobPayload) return;

    const payload = slot.lastJobPayload;
    const effectiveDuty = this.getEffectiveDutyCycle();

    const isYp = payload.algorithm !== 'sha256d';
    const targetBuf = Buffer.from(difficultyToTarget256BE(payload.difficulty, isYp ? 240 : 224));

    if (this.engineMode === 'native-c' && this.nativeProc && !this.nativeProc.killed && this.nativeProc.stdin.writable) {
      const hdrHex = payload.headerBytes.toString('hex').slice(0, 160).padEnd(160, '0');
      const tgtHex = targetBuf.toString('hex').slice(0, 64).padEnd(64, '0');
      const safeJob = payload.jobId.replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 110) || 'job';
      const safeEn2 = payload.extranonce2.replace(/[^a-fA-F0-9]/g, '').slice(0, 24) || '00000001';
      const safeNt = payload.ntime.replace(/[^a-fA-F0-9]/g, '').slice(0, 16) || '00000000';
      try {
        this.nativeProc.stdin.write(
          `JOB algo=${payload.algorithm} hdr=${hdrHex} tgt=${tgtHex} job=${safeJob} en2=${safeEn2} nt=${safeNt}\n`
        );
      } catch {
        // ignore
      }
      return;
    }

    const targetBytes = Array.from(targetBuf);
    const headerArray = Array.from(payload.headerBytes);
    for (const w of this.workers) {
      w.postMessage({
        type: 'job',
        algorithm: payload.algorithm,
        jobId: payload.jobId,
        extranonce2: payload.extranonce2,
        ntime: payload.ntime,
        headerBytes: headerArray,
        targetBytes,
        dutyCycle: effectiveDuty,
      });
    }
  }

  private submitShareOnSlot(
    slot: VirtualSlotInternal,
    jobId: string,
    extranonce2: string,
    ntime: string,
    nonceHex: string
  ) {
    if (!this.running || !slot.socket || slot.socket.destroyed || !slot.socket.writable) return;
    const id = slot.msgId++;
    const now = Date.now();
    for (const [k, v] of slot.pendingSubmits.entries()) {
      if (now - v.submittedAt > 120_000) slot.pendingSubmits.delete(k);
    }
    if (slot.pendingSubmits.size >= 300) {
      const oldest = slot.pendingSubmits.keys().next().value;
      if (oldest !== undefined) slot.pendingSubmits.delete(oldest);
    }
    slot.pendingSubmits.set(id, { jobId, nonceHex, submittedAt: now });

    const { worker } = this.resolveStratumCredentialsForSlot(slot);
    const payload =
      JSON.stringify({
        id,
        method: 'mining.submit',
        params: [worker, jobId, extranonce2, ntime, nonceHex],
      }) + '\n';
    slot.socket.write(payload);
  }

  public registerRoutes(app: express.Express) {
    const requireAdmin: express.RequestHandler = (req, res, next) => {
      if (!this.verifyAdminToken(req.headers.authorization)) {
        res.status(401).json({ error: 'Sessão administrativa expirada ou inválida.' });
        return;
      }
      next();
    };

    app.get('/api/vps/public-summary', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.json(this.getPublicSummary());
    });

    app.post('/api/admin/claim', (req, res) => {
      const ip = req.ip || 'unknown';
      if (!this.checkRateLimit(ip)) {
        res.status(429).json({ error: 'Muitas tentativas. Aguarde alguns minutos.' });
        return;
      }
      if (!this.requiresClaim()) {
        res.status(409).json({ error: 'A senha de administrador já foi configurada.' });
        return;
      }
      const passcode = String(req.body?.passcode ?? '');
      if (passcode.length < 6 || passcode.length > 128) {
        this.recordFailure(ip);
        res.status(400).json({ error: 'A senha deve ter entre 6 e 128 caracteres.' });
        return;
      }
      const salt = crypto.randomBytes(16).toString('hex');
      const hash = crypto.scryptSync(passcode, salt, 64).toString('hex');
      this.stored.adminPasswordSalt = salt;
      this.stored.adminPasswordHash = hash;
      this.saveToDisk();
      this.authFailures.delete(ip);
      const token = this.issueAdminToken();
      res.json({ token, config: this.getPublicConfig(), status: this.getRuntimeStatus() });
    });

    app.post('/api/admin/login', (req, res) => {
      const ip = req.ip || 'unknown';
      if (!this.checkRateLimit(ip)) {
        res.status(429).json({ error: 'Muitas tentativas incorretas. Aguarde 5 minutos.' });
        return;
      }
      if (this.requiresClaim()) {
        res.status(409).json({ error: 'Defina a senha de primeiro acesso antes de entrar.' });
        return;
      }
      const passcode = String(req.body?.passcode ?? '');
      if (!passcode || !this.verifyPasscodeAgainstEnvOrStore(passcode)) {
        this.recordFailure(ip);
        res.status(401).json({ error: 'Senha administrativa incorreta.' });
        return;
      }
      this.authFailures.delete(ip);
      const token = this.issueAdminToken();
      res.json({ token, config: this.getPublicConfig(), status: this.getRuntimeStatus() });
    });

    app.post('/api/admin/change-password', requireAdmin, (req, res) => {
      if (this.isEnvPasscodeActive()) {
        res.status(400).json({
          error: 'A variável de ambiente ADMIN_PASSCODE está ativa e sobrescreve a senha salva.',
        });
        return;
      }
      const nextPass = String(req.body?.newPasscode ?? '');
      if (nextPass.length < 6 || nextPass.length > 128) {
        res.status(400).json({ error: 'A nova senha deve ter entre 6 e 128 caracteres.' });
        return;
      }
      const salt = crypto.randomBytes(16).toString('hex');
      const hash = crypto.scryptSync(nextPass, salt, 64).toString('hex');
      this.stored.adminPasswordSalt = salt;
      this.stored.adminPasswordHash = hash;
      this.saveToDisk();
      res.json({ updated: true });
    });

    app.get('/api/admin/vps-config', requireAdmin, (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        config: this.getPublicConfig(),
        status: this.getRuntimeStatus(),
        envPasscodeActive: this.isEnvPasscodeActive(),
      });
    });

    app.get('/api/admin/vps-status', requireAdmin, (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        config: this.getPublicConfig(),
        status: this.getRuntimeStatus(),
      });
    });

    app.put('/api/admin/vps-config', requireAdmin, (req, res) => {
      const body = req.body ?? {};
      const cpuCount = getSafeCpuCount();
      const coin = String(body.coin ?? this.stored.coin).trim().toUpperCase() as VpsCoinCode;
      if (!VALID_COINS.has(coin)) {
        res.status(400).json({ error: 'Moeda não suportada.' });
        return;
      }

      const wallet = String(body.wallet ?? '').trim();
      if (wallet.length > 160 || /[\s\r\n\0]/.test(wallet)) {
        res.status(400).json({ error: 'Endereço de carteira inválido (sem espaços ou quebras de linha).' });
        return;
      }

      const enabled = Boolean(body.enabled);
      if (enabled && !wallet) {
        res.status(400).json({
          error: 'Informe uma carteira válida antes de iniciar a mineração na VPS.',
        });
        return;
      }

      const rawWorker = String(body.workerName ?? this.stored.workerName)
        .replace(/[^a-zA-Z0-9._-]/g, '')
        .slice(0, 40);
      const workerName = rawWorker || 'LocawebVPS';

      const preset = coin !== 'CUSTOM' ? ZPOOL_PRESETS[coin] : null;
      const poolHost = String(body.poolHost ?? preset?.host ?? this.stored.poolHost).trim();
      if (isBlockedVpsPoolHost(poolHost)) {
        res.status(400).json({ error: 'Host Stratum inválido ou não permitido.' });
        return;
      }

      const poolPort = Number(body.poolPort ?? preset?.port ?? this.stored.poolPort);
      if (!Number.isInteger(poolPort) || poolPort < 1 || poolPort > 65535) {
        res.status(400).json({ error: 'Porta Stratum inválida (1–65535).' });
        return;
      }

      const algorithm = String(
        body.algorithm ?? preset?.algo ?? this.stored.algorithm
      ).trim() as VpsMiningAlgorithm;
      if (!VALID_ALGOS.has(algorithm)) {
        res.status(400).json({ error: 'Algoritmo não suportado na VPS.' });
        return;
      }

      const rawEngine = String(body.minerEngine ?? this.stored.minerEngine).trim() as VpsMinerEngine;
      const minerEngine: VpsMinerEngine = VALID_ENGINES.has(rawEngine)
        ? rawEngine
        : this.stored.minerEngine;

      const password = String(body.password ?? preset?.passPrefix ?? 'x').replace(/[\r\n\0]/g, '').slice(0, 128) || 'x';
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
      const preferNativeMiner =
        body.preferNativeMiner !== undefined ? Boolean(body.preferNativeMiner) : this.stored.preferNativeMiner;
      const maxCpuLoadPct = Math.max(
        50,
        Math.min(100, Math.round(Number(body.maxCpuLoadPct ?? this.stored.maxCpuLoadPct)))
      );
      const autoShutdownUnconfigured =
        body.autoShutdownUnconfigured !== undefined
          ? Boolean(body.autoShutdownUnconfigured)
          : this.stored.autoShutdownUnconfigured;
      const rawIdleMin = Number(body.autoShutdownIdleMin ?? this.stored.autoShutdownIdleMin);
      const autoShutdownIdleMin = Number.isFinite(rawIdleMin)
        ? Math.max(0, Math.min(1440, Math.round(rawIdleMin)))
        : this.stored.autoShutdownIdleMin;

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
        minerEngine,
        threads,
        dutyCycle,
        diskCacheMb,
        preferNativeMiner,
        maxCpuLoadPct,
        autoShutdownUnconfigured,
        autoShutdownIdleMin,
        updatedAt: new Date().toISOString(),
      };
      this.saveToDisk();
      this.ensureDiskCacheFile(diskCacheMb);

      if (this.stored.enabled) {
        this.addLog(
          'info',
          `Configuração salva (${coin} · ${algorithm} · motor ${minerEngine} · ${threads} threads · ${dutyCycle}% CPU). Reiniciando VPS...`
        );
        this.startMining();
      } else {
        this.stopMining();
        this.addLog('info', 'Configuração salva. Minerador 24h na VPS pausado.');
      }

      res.json({
        config: this.getPublicConfig(),
        status: this.getRuntimeStatus(),
      });
    });

    app.post('/api/admin/compile-native', requireAdmin, async (_req, res) => {
      const result = await this.compileNativeMiner();
      if (!result.ok) {
        res.status(400).json({
          error: result.message,
          status: this.getRuntimeStatus(),
        });
        return;
      }
      res.json({
        message: result.message,
        status: this.getRuntimeStatus(),
      });
    });

    app.post('/api/admin/install-engine', requireAdmin, async (req, res) => {
      const raw = String(req.body?.engine ?? 'all').trim();
      if (raw !== 'srbminer-multi' && raw !== 'cpuminer-opt' && raw !== 'all') {
        res.status(400).json({
          error: 'Motor inválido. Escolha srbminer-multi, cpuminer-opt ou all.',
          status: this.getRuntimeStatus(),
        });
        return;
      }
      const result = await this.installExternalEngine(raw);
      if (!result.ok) {
        res.status(400).json({
          error: result.message,
          status: this.getRuntimeStatus(),
        });
        return;
      }
      res.json({
        message: result.message,
        status: this.getRuntimeStatus(),
      });
    });

    const applyZipPackageBuffer = async (zipBuffer: Buffer): Promise<{ ok: boolean; message: string }> => {
      if (zipBuffer.byteLength < 10_000) {
        throw new Error(
          `Arquivo recebido muito pequeno (${zipBuffer.byteLength} bytes). Atualização cancelada por segurança.`
        );
      }
      if (zipBuffer[0] !== 0x50 || zipBuffer[1] !== 0x4b) {
        throw new Error(
          'O arquivo recebido não é um pacote ZIP válido (provável página HTML 404 ou bloqueio de login). Envie o armhash-projeto.zip baixado pelo navegador.'
        );
      }
      const tmpZip = path.resolve(this.dataDir, `update-${Date.now()}.zip`);
      if (!tmpZip.startsWith(path.resolve(this.dataDir) + path.sep)) {
        throw new Error('Caminho temporário inválido.');
      }
      try {
        fs.writeFileSync(tmpZip, zipBuffer);
        await execFileAsync('unzip', ['-tq', tmpZip], { timeout: 20_000 });
        const appDir = path.resolve(__dirname);
        await execFileAsync('unzip', ['-o', tmpZip, '-x', 'data/*', 'ssl/*', '-d', appDir], {
          timeout: 30_000,
        });
        this.addLog(
          'info',
          'Código fonte atualizado com sucesso (carteira e configurações em data/ 100% preservadas).'
        );

        try {
          if (fs.existsSync(path.join(appDir, 'server.ts'))) {
            await execFileAsync(
              'npx',
              ['esbuild', 'server.ts', '--bundle', '--platform=node', '--format=esm', '--packages=external', '--outfile=server.mjs'],
              { cwd: appDir, timeout: 30_000 }
            );
          }
        } catch {
          // ignore if esbuild unavailable in minimal runtime
        }

        const compileResult = await this.compileNativeMiner();
        if (!compileResult.ok) {
          this.addLog('info', `Código atualizado, mas aviso na compilação nativa: ${compileResult.message}`);
        } else {
          this.addLog('info', `Novo binário nativo compilado com sucesso: ${compileResult.message}`);
        }
        return compileResult;
      } finally {
        try {
          if (fs.existsSync(tmpZip)) fs.unlinkSync(tmpZip);
        } catch {
          // ignore
        }
      }
    };

    app.post('/api/admin/update-code', requireAdmin, async (req, res) => {
      const sourceUrl =
        typeof req.body?.sourceUrl === 'string' && req.body.sourceUrl.trim()
          ? req.body.sourceUrl.trim()
          : 'https://ais-pre-gnsshserqgq76o4aaumzmf-262729452782.us-east1.run.app/api/export/zip';

      let parsedUrl: URL;
      try {
        parsedUrl = new URL(sourceUrl);
      } catch {
        res.status(400).json({ error: 'URL de atualização inválida.', status: this.getRuntimeStatus() });
        return;
      }

      const hostLower = parsedUrl.hostname.toLowerCase();
      if (
        (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') ||
        isBlockedVpsPoolHost(hostLower) ||
        hostLower.endsWith('.local') ||
        hostLower.endsWith('.internal') ||
        hostLower === '169.254.169.254' ||
        /^0\./.test(hostLower) ||
        /^10\./.test(hostLower) ||
        /^127\./.test(hostLower) ||
        /^169\.254\./.test(hostLower) ||
        /^192\.168\./.test(hostLower) ||
        /^172\.(1[6-9]|2\d|3[0-1])\./.test(hostLower) ||
        hostLower === '::1' ||
        hostLower.startsWith('fe80:') ||
        hostLower.startsWith('fc') ||
        hostLower.startsWith('fd')
      ) {
        res.status(400).json({
          error: 'URL de origem não permitida por política de segurança de rede.',
          status: this.getRuntimeStatus(),
        });
        return;
      }

      this.addLog('info', `Iniciando download da atualização de código via nuvem (${parsedUrl.href})...`);

      try {
        const fetchResp = await fetch(parsedUrl.href, {
          headers: { 'User-Agent': 'ARMHash-VPS-Updater/1.0' },
          redirect: 'error',
          signal: AbortSignal.timeout(25_000),
        });
        if (!fetchResp.ok) {
          throw new Error(
            `Servidor de download retornou HTTP ${fetchResp.status}. Baixe o armhash-projeto.zip pelo navegador e use "Enviar ZIP Manualmente".`
          );
        }
        const zipBuffer = Buffer.from(await fetchResp.arrayBuffer());
        const compileResult = await applyZipPackageBuffer(zipBuffer);

        const pm2Managed = process.env.pm_id !== undefined;
        res.json({
          ok: true,
          message: `Código atualizado e binário nativo C recompilado com sucesso! (${compileResult.message})${pm2Managed ? ' Reiniciando serviço...' : ''}`,
          status: this.getRuntimeStatus(),
          config: this.getPublicConfig(),
        });
        if (pm2Managed) {
          setTimeout(() => {
            this.stopMining();
            process.exit(0);
          }, 800).unref();
        }
      } catch (err) {
        const errMsg = `Erro ao atualizar código da nuvem: ${(err as Error).message}`;
        this.addLog('error', errMsg);
        res.status(500).json({
          error: errMsg,
          status: this.getRuntimeStatus(),
        });
      }
    });

    app.post(
      '/api/admin/upload-zip',
      requireAdmin,
      express.raw({
        type: ['application/zip', 'application/x-zip-compressed', 'application/octet-stream'],
        limit: '30mb',
      }),
      async (req, res) => {
        try {
          if (!Buffer.isBuffer(req.body)) {
            res.status(400).json({
              error: 'Envie o arquivo armhash-projeto.zip no corpo binário da requisição.',
              status: this.getRuntimeStatus(),
            });
            return;
          }
          const compileResult = await applyZipPackageBuffer(req.body);
          const pm2Managed = process.env.pm_id !== undefined;
          res.json({
            ok: true,
            message: `Pacote ZIP aplicado e minerador nativo C recompilado! (${compileResult.message})${pm2Managed ? ' Reiniciando serviço...' : ''}`,
            status: this.getRuntimeStatus(),
            config: this.getPublicConfig(),
          });
          if (pm2Managed) {
            setTimeout(() => {
              this.stopMining();
              process.exit(0);
            }, 800).unref();
          }
        } catch (err) {
          const errMsg = `Falha ao aplicar pacote ZIP: ${(err as Error).message}`;
          this.addLog('error', errMsg);
          res.status(400).json({
            error: errMsg,
            status: this.getRuntimeStatus(),
          });
        }
      }
    );

    app.post('/api/admin/optimize-performance', requireAdmin, async (_req, res) => {
      const cores = getSafeCpuCount();
      this.stored.threads = Math.max(1, cores);
      this.stored.dutyCycle = 100;
      this.stored.maxCpuLoadPct = 100;
      this.stored.diskCacheMb = 1024;
      this.stored.preferNativeMiner = true;
      this.stored.updatedAt = new Date().toISOString();
      this.saveToDisk();

      let nativeMsg = '';
      try {
        const result = await this.compileNativeMiner();
        if (result.ok) {
          nativeMsg = ' Minerador nativo C compilado com PGO + LTO (-O3 -march=native -flto).';
        }
      } catch {
        // ignore
      }

      if (this.running) {
        this.stopMining();
        this.startMining();
      }

      res.json({
        message: `Performance maximizada para ${this.stored.threads} vCPUs (100% duty cycle, alvo 500 kH/s+, cache 1 GB).${nativeMsg}`,
        config: this.getPublicConfig(),
        status: this.getRuntimeStatus(),
      });
    });

    app.post('/api/admin/turbo-boost', requireAdmin, async (_req, res) => {
      const cores = Math.max(4, getSafeCpuCount());
      this.stored.threads = cores;
      this.stored.dutyCycle = 100;
      this.stored.maxCpuLoadPct = 100;
      this.stored.diskCacheMb = 2048;
      this.stored.preferNativeMiner = true;
      this.stored.updatedAt = new Date().toISOString();
      this.saveToDisk();

      let nativeMsg = '';
      try {
        const result = await this.compileNativeMiner();
        if (result.ok) {
          nativeMsg = ' Turbo Boost ativado com binário nativo ultra-otimizado (-O3 -march=native -funroll-loops -flto).';
        }
      } catch {
        // ignore
      }

      if (this.running) {
        this.stopMining();
        this.startMining();
      }

      res.json({
        message: `⚡ Turbo Boost de Ganhos Ativado! ${cores} vCPUs em 100% de capacidade sem limites térmicos. Hashrate otimizado ao máximo.${nativeMsg}`,
        config: this.getPublicConfig(),
        status: this.getRuntimeStatus(),
      });
    });

    const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
    const WALLET_REGEX = /^[a-zA-Z0-9._:-]{16,128}$/;

    const requireUser: express.RequestHandler = (req, res, next) => {
      const userId = this.verifyUserToken(req.headers.authorization);
      if (!userId) {
        res.status(401).json({ error: 'Sessão de usuário expirada ou inválida.' });
        return;
      }
      (req as express.Request & { userId?: string }).userId = userId;
      next();
    };

    const getDefaultAlgoForCoin = (coin: VpsCoinCode): VpsMiningAlgorithm => {
      if (coin === 'SUGAR') return 'yespower_sugar';
      return 'yespower_advc';
    };

    app.post('/api/users/register', (req, res) => {
      const ip = req.ip || 'unknown';
      if (!this.checkRateLimit(ip)) {
        res.status(429).json({ error: 'Muitas tentativas. Aguarde alguns minutos.' });
        return;
      }

      const body = req.body ?? {};
      const method: 'email' | 'wallet' = body.authMethod === 'wallet' ? 'wallet' : 'email';
      const rawEmail = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      const rawWallet = typeof body.wallet === 'string' ? body.wallet.trim() : '';
      const rawUsername = typeof body.username === 'string' ? body.username.trim().slice(0, 48) : '';
      const password = typeof body.password === 'string' ? body.password : '';
      const coin = (VALID_COINS.has(body.coin as VpsCoinCode) ? body.coin : 'LTC') as VpsCoinCode;

      if (password.length < 6 || password.length > 128) {
        res.status(400).json({ error: 'A senha deve ter entre 6 e 128 caracteres.' });
        return;
      }

      if (method === 'email') {
        if (!rawEmail || rawEmail.length > 160 || !EMAIL_REGEX.test(rawEmail)) {
          res.status(400).json({ error: 'Informe um endereço de e-mail válido.' });
          return;
        }
        if (rawWallet && !WALLET_REGEX.test(rawWallet)) {
          res.status(400).json({ error: 'Endereço de carteira inválido.' });
          return;
        }
      } else {
        if (!rawWallet || !WALLET_REGEX.test(rawWallet)) {
          res.status(400).json({ error: 'Informe um endereço de carteira válido (mínimo 16 caracteres).' });
          return;
        }
        if (rawEmail && (rawEmail.length > 160 || !EMAIL_REGEX.test(rawEmail))) {
          res.status(400).json({ error: 'Endereço de e-mail opcional inválido.' });
          return;
        }
      }

      const accounts = this.stored.virtualAccounts ?? [];
      if (rawEmail && accounts.some((a) => a.email?.toLowerCase() === rawEmail)) {
        res.status(409).json({ error: 'Este e-mail já está cadastrado.' });
        return;
      }
      if (rawWallet && accounts.some((a) => a.wallet === rawWallet && a.coin === coin)) {
        res.status(409).json({ error: `Esta carteira (${coin}) já está cadastrada.` });
        return;
      }

      const derivedUsername =
        rawUsername ||
        (method === 'email'
          ? rawEmail.split('@')[0].replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 24) || 'miner'
          : `w_${rawWallet.slice(0, 6)}_${rawWallet.slice(-4)}`);
      const safeWorker = derivedUsername.replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 32) || 'miner';
      const { salt, hash } = this.hashPassword(password);

      const newAcc: VirtualAccountConfig = {
        id: `usr_${crypto.randomBytes(8).toString('hex')}`,
        username: derivedUsername,
        email: rawEmail || undefined,
        authMethod: method,
        coin,
        wallet: rawWallet,
        workerName: safeWorker,
        algorithm: getDefaultAlgoForCoin(coin),
        allocatedThreads: 1,
        earningsMultiplier: 1.0,
        active: false,
        createdAt: new Date().toISOString(),
        passwordSalt: salt,
        passwordHash: hash,
      };

      accounts.push(newAcc);
      this.stored.virtualAccounts = accounts;
      this.stored.updatedAt = new Date().toISOString();
      this.saveToDisk();
      this.addLog(
        'info',
        `Novo usuário cadastrado (${method === 'email' ? 'e-mail' : 'wallet'}): @${newAcc.username}`
      );

      const token = this.issueUserToken(newAcc.id);
      res.status(201).json({
        message: 'Cadastro realizado com sucesso!',
        token,
        user: this.sanitizeVirtualAccount(newAcc),
      });
    });

    app.post('/api/users/login', (req, res) => {
      const ip = req.ip || 'unknown';
      if (!this.checkRateLimit(ip)) {
        res.status(429).json({ error: 'Muitas tentativas incorretas. Aguarde 5 minutos.' });
        return;
      }
      const identifier = typeof req.body?.identifier === 'string' ? req.body.identifier.trim() : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      if (!identifier || !password) {
        res.status(400).json({ error: 'Informe e-mail ou carteira e sua senha.' });
        return;
      }

      const idLower = identifier.toLowerCase();
      const accounts = this.stored.virtualAccounts ?? [];
      const user = accounts.find(
        (a) =>
          (a.email && a.email.toLowerCase() === idLower) ||
          (a.wallet && a.wallet === identifier)
      );

      if (!user || !user.passwordHash || !user.passwordSalt || !this.verifyUserPassword(user, password)) {
        this.recordFailure(ip);
        res.status(401).json({ error: 'E-mail/carteira ou senha incorretos.' });
        return;
      }

      this.authFailures.delete(ip);
      const token = this.issueUserToken(user.id);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        token,
        user: this.sanitizeVirtualAccount(user),
      });
    });

    app.get('/api/users/me', requireUser, (req, res) => {
      const userId = (req as express.Request & { userId?: string }).userId;
      const user = (this.stored.virtualAccounts ?? []).find((a) => a.id === userId);
      if (!user) {
        res.status(404).json({ error: 'Conta não encontrada.' });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json({ user: this.sanitizeVirtualAccount(user) });
    });

    app.post('/api/users/me', requireUser, (req, res) => {
      const userId = (req as express.Request & { userId?: string }).userId;
      const accounts = this.stored.virtualAccounts ?? [];
      const idx = accounts.findIndex((a) => a.id === userId);
      if (idx < 0) {
        res.status(404).json({ error: 'Conta não encontrada.' });
        return;
      }

      const cur = accounts[idx];
      const body = req.body ?? {};
      const nextUsername =
        typeof body.username === 'string' && body.username.trim()
          ? body.username.trim().slice(0, 48)
          : cur.username;
      const nextEmail =
        typeof body.email === 'string'
          ? body.email.trim().toLowerCase()
          : cur.email ?? '';
      const nextWallet =
        typeof body.wallet === 'string' ? body.wallet.trim() : cur.wallet;
      const nextCoin = (VALID_COINS.has(body.coin as VpsCoinCode) ? body.coin : cur.coin) as VpsCoinCode;
      const nextWorker =
        typeof body.workerName === 'string' && body.workerName.trim()
          ? body.workerName.trim().replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 32) || cur.workerName
          : cur.workerName;
      const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';

      if (nextEmail && (nextEmail.length > 160 || !EMAIL_REGEX.test(nextEmail))) {
        res.status(400).json({ error: 'Endereço de e-mail inválido.' });
        return;
      }
      if (nextWallet && !WALLET_REGEX.test(nextWallet)) {
        res.status(400).json({ error: 'Endereço de carteira inválido.' });
        return;
      }
      if (
        nextEmail &&
        accounts.some((a, i) => i !== idx && a.email?.toLowerCase() === nextEmail)
      ) {
        res.status(409).json({ error: 'Este e-mail já está em uso por outra conta.' });
        return;
      }
      if (
        nextWallet &&
        accounts.some((a, i) => i !== idx && a.wallet === nextWallet && a.coin === nextCoin)
      ) {
        res.status(409).json({ error: `Esta carteira (${nextCoin}) já está em uso por outra conta.` });
        return;
      }
      if (newPassword && (newPassword.length < 6 || newPassword.length > 128)) {
        res.status(400).json({ error: 'A nova senha deve ter entre 6 e 128 caracteres.' });
        return;
      }

      const updated: VirtualAccountConfig = {
        ...cur,
        username: nextUsername,
        email: nextEmail || undefined,
        coin: nextCoin,
        wallet: nextWallet,
        workerName: nextWorker,
        algorithm: getDefaultAlgoForCoin(nextCoin),
      };
      if (newPassword) {
        const { salt, hash } = this.hashPassword(newPassword);
        updated.passwordSalt = salt;
        updated.passwordHash = hash;
      }

      accounts[idx] = updated;
      this.stored.virtualAccounts = accounts;
      this.stored.updatedAt = new Date().toISOString();
      this.saveToDisk();

      if (this.running && updated.active) {
        this.stopMining();
        this.startMining();
      }

      res.json({
        message: 'Perfil atualizado com sucesso.',
        user: this.sanitizeVirtualAccount(updated),
      });
    });

    app.get('/api/admin/virtual-accounts', requireAdmin, (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        virtualAccounts: this.sanitizeVirtualAccounts(),
        slots: this.slots.map((s) => ({
          id: s.id,
          label: s.label,
          coin: s.coin,
          algorithm: s.algorithm,
          walletMasked: maskWallet(s.wallet),
          active: true,
          connected: s.connected,
          authorized: s.authorized,
          sharesAccepted: s.sharesAccepted,
          hashesDone: s.hashesDone,
          activeMs: s.activeMs,
        })),
      });
    });

    app.post('/api/admin/virtual-accounts', requireAdmin, async (req, res) => {
      const body = req.body ?? {};
      const accounts = this.stored.virtualAccounts ?? [];
      const id = String(body.id || `acc_${Date.now()}`).slice(0, 80);
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      const wallet = typeof body.wallet === 'string' ? body.wallet.trim() : '';
      const rawPassword = typeof body.password === 'string' ? body.password : '';
      const coin = (VALID_COINS.has(body.coin as VpsCoinCode) ? body.coin : 'LTC') as VpsCoinCode;
      const algorithm = (VALID_ALGOS.has(body.algorithm as VpsMiningAlgorithm)
        ? body.algorithm
        : getDefaultAlgoForCoin(coin)) as VpsMiningAlgorithm;
      const allocatedThreads = Math.max(1, Math.min(64, Math.round(Number(body.allocatedThreads) || 2)));
      const earningsMultiplier = Math.max(0.1, Math.min(10, Number(body.earningsMultiplier) || 1.0));
      const active = Boolean(body.active ?? true);

      if (!email && !wallet) {
        res.status(400).json({ error: 'Informe pelo menos um e-mail ou endereço de carteira.' });
        return;
      }
      if (email && (email.length > 160 || !EMAIL_REGEX.test(email))) {
        res.status(400).json({ error: 'Endereço de e-mail inválido.' });
        return;
      }
      if (wallet && !WALLET_REGEX.test(wallet)) {
        res.status(400).json({ error: 'Endereço de carteira inválido.' });
        return;
      }
      if (rawPassword && (rawPassword.length < 6 || rawPassword.length > 128)) {
        res.status(400).json({ error: 'A senha deve ter entre 6 e 128 caracteres.' });
        return;
      }

      const existingIndex = accounts.findIndex((a) => a.id === id);
      const existing = existingIndex >= 0 ? accounts[existingIndex] : undefined;

      if (email && accounts.some((a) => a.id !== id && a.email?.toLowerCase() === email)) {
        res.status(409).json({ error: 'Este e-mail já está cadastrado em outra conta.' });
        return;
      }
      if (wallet && accounts.some((a) => a.id !== id && a.wallet === wallet && a.coin === coin)) {
        res.status(409).json({ error: `Esta carteira (${coin}) já está cadastrada em outra conta.` });
        return;
      }

      const authMethod: 'email' | 'wallet' =
        body.authMethod === 'email' || body.authMethod === 'wallet'
          ? body.authMethod
          : email
            ? 'email'
            : 'wallet';
      const username =
        (typeof body.username === 'string' && body.username.trim()
          ? body.username.trim().slice(0, 48)
          : email
            ? email.split('@')[0]
            : `w_${wallet.slice(0, 6)}`) || 'miner_user';
      const workerName =
        (typeof body.workerName === 'string' && body.workerName.trim()
          ? body.workerName.trim().slice(0, 40)
          : username.replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 32)) || 'miner';

      let passwordSalt = existing?.passwordSalt;
      let passwordHash = existing?.passwordHash;
      if (rawPassword) {
        const hashed = this.hashPassword(rawPassword);
        passwordSalt = hashed.salt;
        passwordHash = hashed.hash;
      }

      const newAcc: VirtualAccountConfig = {
        id,
        username,
        email: email || undefined,
        authMethod,
        coin,
        wallet,
        workerName,
        algorithm,
        allocatedThreads,
        earningsMultiplier,
        active: wallet ? active : false,
        createdAt: existing?.createdAt ?? new Date().toISOString(),
        passwordSalt,
        passwordHash,
      };

      if (existingIndex >= 0) {
        accounts[existingIndex] = newAcc;
      } else {
        accounts.push(newAcc);
      }

      this.stored.virtualAccounts = accounts;
      this.stored.updatedAt = new Date().toISOString();
      this.saveToDisk();

      if (this.running) {
        this.stopMining();
        this.startMining();
      }

      res.json({
        message: wallet
          ? `Conta @${username} salva${newAcc.active ? ' e ativada' : ''} no servidor!`
          : `Conta @${username} cadastrada por e-mail! Adicione uma carteira para ativar a mineração VPS.`,
        virtualAccounts: this.sanitizeVirtualAccounts(),
        status: this.getRuntimeStatus(),
      });
    });

    app.post('/api/admin/virtual-accounts/toggle', requireAdmin, (req, res) => {
      const id = String(req.body?.id || '');
      const accounts = this.stored.virtualAccounts ?? [];
      const acc = accounts.find((a) => a.id === id);
      if (!acc) {
        res.status(404).json({ error: 'Conta não encontrada.' });
        return;
      }
      if (!acc.active && !acc.wallet.trim()) {
        res.status(400).json({ error: 'Cadastre uma carteira antes de ativar esta conta na mineração VPS.' });
        return;
      }
      acc.active = !acc.active;
      this.stored.updatedAt = new Date().toISOString();
      this.saveToDisk();
      if (this.running) {
        this.stopMining();
        this.startMining();
      }
      res.json({
        message: `Conta @${acc.username} ${acc.active ? 'ativada' : 'pausada'}.`,
        virtualAccounts: this.sanitizeVirtualAccounts(),
        status: this.getRuntimeStatus(),
      });
    });

    app.post('/api/admin/virtual-accounts/delete', requireAdmin, async (req, res) => {
      const id = String(req.body?.id || '');
      const accounts = (this.stored.virtualAccounts ?? []).filter((a) => a.id !== id);
      this.stored.virtualAccounts = accounts;
      this.stored.updatedAt = new Date().toISOString();
      this.saveToDisk();

      if (this.running) {
        this.stopMining();
        this.startMining();
      }

      res.json({
        message: 'Conta removida com sucesso.',
        virtualAccounts: this.sanitizeVirtualAccounts(),
        status: this.getRuntimeStatus(),
      });
    });

    app.get('/api/admin/miner-install-scripts', requireAdmin, (_req, res) => {
      const host = this.stored.poolHost || 'yespower.na.mine.zpool.ca';
      const port = this.stored.poolPort || 6243;
      const wallet = this.stored.wallet || 'SEU_ENDERECO';
      const worker = this.stored.workerName || 'VPS_Node';

      res.json({
        termux: `pkg update && pkg install -y git build-essential cmake\ngit clone https://github.com/pooler/cpuminer\ncd cpuminer\n./autogen.sh && ./configure CFLAGS="-O3 -march=native"\nmake -j$(nproc)\n./minerd -a yespower -o stratum+tcp://${host}:${port} -u ${wallet}.${worker} -p x`,
        linuxSystemd: `sudo bash -c 'cat <<EOF > /etc/systemd/system/armhash-miner.service\n[Unit]\nDescription=ARMHash Dedicated VPS Miner\nAfter=network.target\n\n[Service]\nUser=root\nExecStart=/usr/local/bin/node /app/applet/server.js\nRestart=always\nRestartSec=10\n\n[Install]\nWantedBy=multi-user.target\nEOF'\nsudo systemctl daemon-reload && sudo systemctl enable --now armhash-miner`,
        docker: `docker run -d --restart always --name armhash-vps-miner -p 3000:3000 -e ADMIN_PASSCODE=secret ghcr.io/filiperibgame/armhash-vps:latest`,
      });
    });

    app.post('/api/admin/optimize-disk-swap', requireAdmin, async (req, res) => {
      const requestedMb = Math.max(512, Math.min(2048, Math.round(Number(req.body?.swapMb) || 1024)));
      const telemetry = this.getMemoryTelemetry();

      if (!telemetry.canManageLinuxSwap) {
        res.status(400).json({
          error:
            'A criação automática de swap no sistema requer privilégio root na VPS Linux. O cache em disco (data/vps-disk-cache.bin) já está ativo normalmente.',
          status: this.getRuntimeStatus(),
        });
        return;
      }

      if (telemetry.swapTotalMb >= requestedMb) {
        res.json({
          message: `Swap em disco já ativo (${telemetry.swapTotalMb} MB) liberando RAM para o minerador.`,
          status: this.getRuntimeStatus(),
        });
        return;
      }

      if (telemetry.diskFreeMb < requestedMb + 1024) {
        res.status(400).json({
          error: `Espaço livre insuficiente em disco (${telemetry.diskFreeMb} MB) para criar swap de ${requestedMb} MB.`,
          status: this.getRuntimeStatus(),
        });
        return;
      }

      try {
        const swapPath = '/swapfile-armhash';
        if (!fs.existsSync(swapPath)) {
          try {
            await execFileAsync('fallocate', ['-l', `${requestedMb}M`, swapPath], { timeout: 15_000 });
          } catch {
            await execFileAsync('dd', ['if=/dev/zero', `of=${swapPath}`, 'bs=1M', `count=${requestedMb}`], {
              timeout: 45_000,
            });
          }
          await execFileAsync('chmod', ['600', swapPath]);
          await execFileAsync('mkswap', [swapPath]);
        }
        await execFileAsync('swapon', [swapPath]);
        this.addLog(
          'info',
          `Memória virtual (Swap) de ${requestedMb} MB ativada no HD/SSD para liberar RAM ao minerador.`
        );
        res.json({
          message: `Swap de ${requestedMb} MB ativado no HD/SSD com sucesso! Páginas ociosas do sistema serão movidas para o disco.`,
          status: this.getRuntimeStatus(),
        });
      } catch (err) {
        res.status(500).json({
          error: `Não foi possível ativar swap neste kernel/VPS: ${(err as Error).message}`,
          status: this.getRuntimeStatus(),
        });
      }
    });

    app.post('/api/admin/vps-control', requireAdmin, (req, res) => {
      const action = String(req.body?.action ?? '').trim();
      if (action === 'start') {
        this.exclusiveAdminTest = false;
        if (!this.stored.wallet.trim()) {
          res.status(400).json({ error: 'Configure a carteira antes de iniciar a mineração na VPS.' });
          return;
        }
        this.stored.enabled = true;
        this.stored.updatedAt = new Date().toISOString();
        this.saveToDisk();
        this.startMining();
      } else if (action === 'test-exclusive') {
        const masterWallet = this.stored.wallet.trim();
        if (!masterWallet) {
          res.status(400).json({ error: 'Configure uma carteira master válida nas configurações acima antes de iniciar o teste exclusivo para o administrador.' });
          return;
        }
        this.exclusiveAdminTest = true;
        this.stored.enabled = true;
        this.stored.updatedAt = new Date().toISOString();
        this.saveToDisk();
        this.startMining();
        this.addLog('info', 'Teste de mineração da CPU exclusivo para o administrador iniciado (100% dos threads dedicados ao admin).');
      } else if (action === 'stop') {
        this.exclusiveAdminTest = false;
        this.stored.enabled = false;
        this.stored.updatedAt = new Date().toISOString();
        this.saveToDisk();
        this.stopMining();
        this.addLog('info', 'Minerador da VPS parado pelo administrador.');
      } else {
        res.status(400).json({ error: 'Ação inválida.' });
        return;
      }

      res.json({
        config: this.getPublicConfig(),
        status: this.getRuntimeStatus(),
      });
    });
  }
}
