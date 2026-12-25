import express from 'express';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import { YESPOWER_PERS, YespowerWorkspace, countLeadingZeroBitsLE } from './src/lib/yespower.ts';
import { VpsMinerController, isBlockedVpsPoolHost } from './server-vps-miner.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function resolveServerPort(): number {
  const portArgIdx = process.argv.indexOf('--port');
  if (portArgIdx !== -1 && process.argv[portArgIdx + 1]) {
    const p = Number(process.argv[portArgIdx + 1]);
    if (Number.isInteger(p) && p > 0) return p;
  }
  if (process.env.APP_PORT) {
    const p = Number(process.env.APP_PORT);
    if (Number.isInteger(p) && p > 0) return p;
  }
  // When running inside container where PORT=8080 is bound by nginx reverse proxy, dev server must run on 3000
  if (process.env.PORT && process.env.PORT !== '8080') {
    const p = Number(process.env.PORT);
    if (Number.isInteger(p) && p > 0) return p;
  }
  return 3000;
}

const PORT = resolveServerPort();

interface StratumJob {
  jobId: string;
  prevhash: string;
  coinb1: string;
  coinb2: string;
  merkleBranch: string[];
  version: string;
  nbits: string;
  ntime: string;
  cleanJobs: boolean;
  extranonce2: string;
  headerHex: string;
  difficulty: number;
  receivedAt: number;
}

interface StratumSession {
  id: string;
  host: string;
  port: number;
  useTls: boolean;
  worker: string;
  password: string;
  socket: net.Socket | tls.TLSSocket | null;
  extranonce1: string;
  extranonce2Size: number;
  extranonce2Counter: number;
  difficulty: number;
  authorized: boolean;
  authResolved: boolean;
  authError: string | null;
  subscribed: boolean;
  reconnecting: boolean;
  closedByUser: boolean;
  reconnectAttempt: number;
  reconnectTimer: NodeJS.Timeout | null;
  buffer: string;
  msgId: number;
  pendingSubmits: Map<number, { jobId: string; nonceHex: string; submittedAt: number }>;
  clients: Set<express.Response>;
  lastJob: StratumJob | null;
  lastActivityAt: number;
}

const sessions = new Map<string, StratumSession>();

let cachedPrices: {
  fetchedAt: number;
  data: Record<string, { usd: number; brl: number }>;
} | null = null;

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

function buildStratumHeader(session: StratumSession, params: unknown[]): StratumJob {
  const jobId = String(params[0] ?? '');
  const prevhash = String(params[1] ?? '');
  const coinb1 = String(params[2] ?? '');
  const coinb2 = String(params[3] ?? '');
  const merkleBranch = Array.isArray(params[4]) ? params[4].map(String) : [];
  const version = String(params[5] ?? '20000000');
  const nbits = String(params[6] ?? '1d00ffff');
  const ntime = String(params[7] ?? '');
  const cleanJobs = Boolean(params[8]);

  session.extranonce2Counter = (session.extranonce2Counter + 1) >>> 0;
  const en2Bytes = Math.max(1, Math.min(8, session.extranonce2Size || 4));
  const extranonce2 = session.extranonce2Counter
    .toString(16)
    .padStart(en2Bytes * 2, '0')
    .slice(-(en2Bytes * 2));

  const coinbaseHex = coinb1 + session.extranonce1 + extranonce2 + coinb2;
  let merkleRoot = doubleSha256(Buffer.from(coinbaseHex, 'hex'));

  for (const branchHex of merkleBranch) {
    const branchBuf = Buffer.from(branchHex, 'hex');
    merkleRoot = doubleSha256(Buffer.concat([merkleRoot, branchBuf]));
  }

  const versionLE = reverseBytesHex(version.padStart(8, '0'));
  const prevhashLE = swapEndian32(prevhash.padStart(64, '0'));
  const merkleRootLE = merkleRoot.toString('hex');
  const ntimeLE = reverseBytesHex(ntime.padStart(8, '0'));
  const nbitsLE = reverseBytesHex(nbits.padStart(8, '0'));
  const nonceLE = '00000000';

  const headerHex = (
    versionLE +
    prevhashLE +
    merkleRootLE +
    ntimeLE +
    nbitsLE +
    nonceLE
  ).slice(0, 160);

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
    receivedAt: Date.now(),
  };
}

function broadcastEvent(session: StratumSession, event: string, payload: unknown) {
  const data = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of session.clients) {
    try {
      res.write(data);
    } catch {
      session.clients.delete(res);
    }
  }
}

function closeSession(sessionId: string, reason = 'Desconectado') {
  const session = sessions.get(sessionId);
  if (!session) return;
  session.closedByUser = true;
  if (session.reconnectTimer) {
    clearTimeout(session.reconnectTimer);
    session.reconnectTimer = null;
  }
  broadcastEvent(session, 'status', { connected: false, reconnecting: false, reason });
  for (const res of session.clients) {
    try {
      res.end();
    } catch {
      // ignore
    }
  }
  session.clients.clear();
  try {
    session.socket?.destroy();
  } catch {
    // ignore
  }
  sessions.delete(sessionId);
}

function attachStratumSocket(
  session: StratumSession,
  initial?: {
    onReady: () => void;
    onInitialError: (message: string, status: number) => void;
  }
) {
  if (session.closedByUser) return;
  if (session.reconnectTimer) {
    clearTimeout(session.reconnectTimer);
    session.reconnectTimer = null;
  }

  const onConnected = () => {
    clearTimeout(connectTimer);
    socket.setTimeout(0);
    socket.setKeepAlive(true, 15_000);
    socket.setNoDelay(true);
    session.reconnecting = false;
    session.reconnectAttempt = 0;

    try {
      socket.write(JSON.stringify({ id: 1, method: 'mining.subscribe', params: ['ARMHash/2.0'] }) + '\n');
      socket.write(
        JSON.stringify({ id: 2, method: 'mining.authorize', params: [session.worker, session.password] }) + '\n'
      );
    } catch {
      try {
        socket.destroy();
      } catch {
        // ignore
      }
      scheduleServerReconnect('Falha ao enviar handshake inicial Stratum.');
      return;
    }

    if (!settled) {
      settled = true;
      initial?.onReady();
    } else {
      broadcastEvent(session, 'status', {
        connected: true,
        reconnecting: false,
        subscribed: false,
        authorized: false,
        reason: 'Socket TCP Stratum reconectado.',
      });
    }
  };

  const tlsOptions: tls.ConnectionOptions = {
    host: session.host,
    port: session.port,
    rejectUnauthorized: false,
  };
  if (!net.isIP(session.host)) {
    tlsOptions.servername = session.host;
  }

  const socket: net.Socket | tls.TLSSocket = session.useTls
    ? tls.connect(tlsOptions, onConnected)
    : new net.Socket();
  session.socket = socket;
  session.buffer = '';
  session.subscribed = false;
  session.authorized = false;
  session.authResolved = false;
  session.authError = null;
  socket.setTimeout(15000);

  let settled = !initial;
  let reconnectScheduled = false;

  const scheduleServerReconnect = (reason: string) => {
    if (session.closedByUser || !sessions.has(session.id) || reconnectScheduled) return;
    reconnectScheduled = true;
    session.reconnecting = true;
    session.reconnectAttempt += 1;
    const delayMs = Math.min(15000, 2000 * session.reconnectAttempt);
    broadcastEvent(session, 'status', {
      connected: true,
      reconnecting: true,
      subscribed: false,
      authorized: false,
      reason: `${reason} Reconectando TCP em ${Math.round(delayMs / 1000)}s...`,
    });
    session.reconnectTimer = setTimeout(() => {
      session.reconnectTimer = null;
      attachStratumSocket(session);
    }, delayMs);
  };

  const connectTimer = setTimeout(() => {
    if (!settled) {
      settled = true;
      closeSession(session.id, 'Tempo limite de conexão TCP esgotado');
      initial?.onInitialError(`Tempo limite esgotado ao conectar em ${session.host}:${session.port}.`, 504);
    } else {
      try {
        socket.destroy();
      } catch {
        // ignore
      }
      scheduleServerReconnect('Tempo limite TCP com o pool.');
    }
  }, 10000);

  if (!session.useTls) {
    (socket as net.Socket).connect(session.port, session.host, onConnected);
  }

  socket.on('data', (chunk) => {
    session.buffer += chunk.toString('utf8');
    let newlineIdx = session.buffer.indexOf('\n');
    while (newlineIdx !== -1) {
      const line = session.buffer.slice(0, newlineIdx).trim();
      session.buffer = session.buffer.slice(newlineIdx + 1);
      newlineIdx = session.buffer.indexOf('\n');
      if (!line) continue;

      try {
        const msg = JSON.parse(line);

        if (msg.id === 1 && Array.isArray(msg.result)) {
          session.subscribed = true;
          session.extranonce1 = String(msg.result[1] ?? '00000000');
          session.extranonce2Size = Number(msg.result[2] ?? 4);
          broadcastEvent(session, 'status', {
            connected: true,
            reconnecting: false,
            subscribed: true,
            authorized: session.authorized,
            authResolved: session.authResolved,
            authError: session.authError,
            extranonce1: session.extranonce1,
          });
        } else if (msg.id === 2) {
          session.authResolved = true;
          session.authorized = Boolean(msg.result);
          session.authError = msg.error ? String(JSON.stringify(msg.error)) : null;
          broadcastEvent(session, 'status', {
            connected: true,
            reconnecting: false,
            subscribed: session.subscribed,
            authorized: session.authorized,
            authResolved: true,
            authError: session.authError,
          });
        } else if (typeof msg.id === 'number' && session.pendingSubmits.has(msg.id)) {
          const meta = session.pendingSubmits.get(msg.id)!;
          session.pendingSubmits.delete(msg.id);
          broadcastEvent(session, 'share_result', {
            jobId: meta.jobId,
            nonceHex: meta.nonceHex,
            accepted: Boolean(msg.result),
            error: msg.error ? String(JSON.stringify(msg.error)) : null,
            latencyMs: Date.now() - meta.submittedAt,
          });
        } else if (msg.method === 'mining.set_difficulty' && Array.isArray(msg.params)) {
          const diff = Number(msg.params[0]);
          if (Number.isFinite(diff) && diff > 0) {
            session.difficulty = diff;
            if (session.lastJob) {
              session.lastJob.difficulty = diff;
            }
            broadcastEvent(session, 'difficulty', { difficulty: diff });
          }
        } else if (msg.method === 'mining.notify' && Array.isArray(msg.params)) {
          const job = buildStratumHeader(session, msg.params);
          session.lastJob = job;
          broadcastEvent(session, 'job', job);
        }
      } catch {
        // ignore malformed pool line
      }
    }
  });

  socket.on('timeout', () => {
    socket.destroy(new Error('Tempo limite da conexão com o pool esgotado'));
  });

  socket.on('error', (err) => {
    clearTimeout(connectTimer);
    if (!settled) {
      settled = true;
      sessions.delete(session.id);
      initial?.onInitialError(`Falha ${session.useTls ? 'TLS/SSL' : 'TCP'} Stratum: ${err.message}`, 502);
    } else {
      scheduleServerReconnect(`Erro ${session.useTls ? 'TLS' : 'TCP'} (${err.message}).`);
    }
  });

  socket.on('close', () => {
    clearTimeout(connectTimer);
    if (!settled) {
      settled = true;
      sessions.delete(session.id);
      initial?.onInitialError('Conexão recusada pelo pool antes do handshake.', 502);
    } else if (!session.closedByUser && sessions.has(session.id)) {
      scheduleServerReconnect('Conexão interrompida pelo pool.');
    }
  });
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '256kb' }));

  let useHttps = false;
  let httpsCredentials: { key: Buffer; cert: Buffer } | null = null;
  const sslKeyPath = process.env.SSL_KEY || path.resolve(__dirname, 'ssl', 'key.pem');
  const sslCertPath = process.env.SSL_CERT || path.resolve(__dirname, 'ssl', 'cert.pem');
  if (process.env.DISABLE_SSL !== 'true' && fs.existsSync(sslKeyPath) && fs.existsSync(sslCertPath)) {
    try {
      const key = fs.readFileSync(sslKeyPath);
      const cert = fs.readFileSync(sslCertPath);
      // Valida par chave/certificado antes de subir o servidor HTTPS
      tls.createSecureContext({ key, cert });
      httpsCredentials = { key, cert };
      useHttps = true;
    } catch (sslErr) {
      console.error(
        `[SSL] Certificado ou chave inválida em ${sslCertPath} / ${sslKeyPath}: ${(sslErr as Error).message}. Iniciando em HTTP.`
      );
    }
  }

  const vpsController = new VpsMinerController(__dirname);
  vpsController.registerRoutes(app);

  app.post('/api/vps/cloud-heartbeat', (req, res) => {
    if (!vpsController.verifyAdminToken(req.headers.authorization)) {
      res.status(401).json({ error: 'Sessão administrativa expirada ou inválida.' });
      return;
    }
    vpsController.recordCloudActivity();
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, summary: vpsController.getPublicSummary() });
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      https: useHttps,
      activeStratumSessions: sessions.size,
      vpsMining: vpsController.getPublicSummary().running,
    });
  });

  app.get('/api/market-prices', async (_req, res) => {
    const now = Date.now();
    if (cachedPrices && now - cachedPrices.fetchedAt < 60_000) {
      res.json(cachedPrices.data);
      return;
    }
    try {
      const resp = await fetch(
        'https://api.coingecko.com/api/v3/simple/price?ids=verus-coin,bitcoin,bitcoin-cash,litecoin,monero,tron,the-open-network,tether,dogecoin,dash,solana&vs_currencies=usd,brl',
        { signal: AbortSignal.timeout(6000) }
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
      res.status(502).json({ error: `Falha ao buscar cotações: ${(err as Error).message}` });
    }
  });

  app.get('/api/pool/verus-stats', async (_req, res) => {
    try {
      const resp = await fetch('https://luckpool.net/verus/stats', {
        signal: AbortSignal.timeout(6000),
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      res.json({
        hashrateString: data?.poolStats?.hashrateString ?? '—',
        minerCount: Number(data?.poolStats?.minerCount ?? 0),
        workerCount: Number(data?.poolStats?.workerCount ?? 0),
        estimatedLuck: data?.poolStats?.estimatedLuck ?? '—',
        blockReward: Number(data?.coinStats?.blockReward ?? 6),
      });
    } catch (err) {
      res.status(502).json({ error: `Luckpool indisponível: ${(err as Error).message}` });
    }
  });

  app.get('/api/pool/verus-miner/:address', async (req, res) => {
    const address = String(req.params.address ?? '').trim();
    if (!address || !/^[a-zA-Z0-9]{20,64}$/.test(address)) {
      res.status(400).json({ error: 'Endereço Verus (R...) inválido.' });
      return;
    }
    try {
      const resp = await fetch(
        `https://luckpool.net/verus/miner/${encodeURIComponent(address)}`,
        { signal: AbortSignal.timeout(6000) }
      );
      const data = await resp.json();
      if (!resp.ok || data?.error) {
        res.status(404).json({ error: 'Endereço ainda sem shares registrados no Luckpool.' });
        return;
      }
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.json(data);
    } catch (err) {
      res.status(502).json({ error: `Erro ao consultar Luckpool: ${(err as Error).message}` });
    }
  });

  app.get('/api/pool/unmineable/:coin/:address', async (req, res) => {
    const coin = String(req.params.coin ?? '').trim().toUpperCase();
    const rawAddr = String(req.params.address ?? '').trim();
    const address = rawAddr.toUpperCase().startsWith(`${coin}:`)
      ? rawAddr.slice(coin.length + 1)
      : rawAddr;

    if (!/^[A-Z0-9]{2,10}$/.test(coin) || !/^[a-zA-Z0-9._:-]{16,128}$/.test(address)) {
      res.status(400).json({ error: 'Moeda ou endereço de carteira inválido.' });
      return;
    }
    try {
      const addrResp = await fetch(
        `https://api.unmineable.com/v4/address/${encodeURIComponent(address)}?coin=${encodeURIComponent(coin)}`,
        { signal: AbortSignal.timeout(6000) }
      );
      const addrJson = await addrResp.json();
      if (!addrJson?.success || !addrJson?.data) {
        res.status(404).json({
          error: addrJson?.msg
            ? `unMineable: ${addrJson.msg}`
            : `Endereço não reconhecido para ${coin} no unMineable.`,
        });
        return;
      }

      const addrData = addrJson.data;
      let statsData: Record<string, unknown> | null = null;
      if (addrData.uuid) {
        try {
          const statsResp = await fetch(
            `https://api.unmineable.com/v4/account/${encodeURIComponent(String(addrData.uuid))}/stats`,
            { signal: AbortSignal.timeout(5000) }
          );
          const statsJson = await statsResp.json();
          if (statsJson?.success && statsJson?.data) {
            statsData = statsJson.data as Record<string, unknown>;
          }
        } catch {
          // fallback to addrData
        }
      }

      const rewarded = (statsData?.rewarded as Record<string, unknown> | undefined) ?? {};
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.json({
        balance: String(statsData?.balance ?? addrData.balance ?? '0'),
        balance_payable: String(addrData.balance_payable ?? '0'),
        payment_threshold: String(statsData?.payment_threshold ?? addrData.payment_threshold ?? '—'),
        network: String(addrData.network ?? statsData?.network ?? ''),
        paid: String(statsData?.paid ?? '0'),
        past_24h: String(rewarded.past_24h ?? '0'),
        fresh: Boolean(addrData.fresh),
        uuid: addrData.uuid ? String(addrData.uuid) : null,
      });
    } catch (err) {
      res.status(502).json({ error: `Erro ao consultar unMineable: ${(err as Error).message}` });
    }
  });

  app.get('/api/pool/zpool-status', async (_req, res) => {
    try {
      const resp = await fetch('https://www.zpool.ca/api/status', {
        signal: AbortSignal.timeout(6000),
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      res.json({
        yespowerADVC: data?.yespowerADVC ?? null,
        yespowerSUGAR: data?.yespowerSUGAR ?? null,
        yespower: data?.yespower ?? null,
        yespowerTIDE: data?.yespowerTIDE ?? null,
        yespowerR16: data?.yespowerR16 ?? null,
        yescrypt: data?.yescrypt ?? null,
        yescryptR16: data?.yescryptR16 ?? null,
        minotaurx: data?.minotaurx ?? null,
      });
    } catch (err) {
      res.status(502).json({ error: `Zpool indisponível: ${(err as Error).message}` });
    }
  });

  app.get('/api/pool/zpool-wallet/:address', async (req, res) => {
    const rawAddress = String(req.params.address ?? '').trim();
    const dotIdx = rawAddress.indexOf('.');
    const address = dotIdx > 15 ? rawAddress.slice(0, dotIdx).trim() : rawAddress;
    if (!address || !/^[a-zA-Z0-9:_-]{18,120}$/.test(address)) {
      res.status(400).json({ error: 'Endereço de carteira inválido.' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const fetchHeaders = {
      Accept: 'application/json, text/plain, */*',
      'User-Agent':
        'Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
    };
    const fetchZpoolJson = async (endpoint: 'wallet' | 'walletEx') => {
      const resp = await fetch(
        `https://www.zpool.ca/api/${endpoint}?address=${encodeURIComponent(address)}`,
        { signal: AbortSignal.timeout(7000), headers: fetchHeaders }
      );
      const text = await resp.text();
      if (resp.status === 403 || resp.status === 429) {
        throw new Error(`Zpool limitou consultas (HTTP ${resp.status}). Aguarde alguns segundos e tente novamente.`);
      }
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }
      let data: Record<string, unknown>;
      try {
        data = JSON.parse(text) as Record<string, unknown>;
      } catch {
        throw new Error('Resposta inválida da API da Zpool.');
      }
      return data;
    };

    try {
      let data: Record<string, unknown>;
      try {
        data = await fetchZpoolJson('wallet');
      } catch (primaryErr) {
        try {
          data = await fetchZpoolJson('walletEx');
        } catch {
          throw primaryErr;
        }
      }

      if (typeof data?.error === 'string' && data.error.trim().length > 0) {
        res.status(400).json({ error: `Zpool: ${data.error.trim()}` });
        return;
      }

      const unsold = Number(data?.unsold ?? 0) || 0;
      const unpaid = Number(data?.unpaid ?? 0) || 0;
      const balance = Number(data?.balance ?? 0) || 0;
      const total = Number(data?.total ?? data?.paidtotal ?? 0) || 0;
      const paid24h = Number(data?.paid24h ?? 0) || 0;
      const currency = typeof data?.currency === 'string' ? data.currency : '';

      res.json({
        currency,
        unsold,
        unpaid,
        balance,
        total,
        paid24h,
        hasActivity: Boolean(
          currency || unsold > 0 || unpaid > 0 || balance > 0 || total > 0 || paid24h > 0
        ),
      });
    } catch (err) {
      res.status(502).json({ error: `Erro ao consultar Zpool: ${(err as Error).message}` });
    }
  });

  const serverYespowerWs = new YespowerWorkspace();

  app.post('/api/verify-pow', (req, res) => {
    const { headerHex, nonce, algorithm } = req.body ?? {};
    const cleanHex = typeof headerHex === 'string' ? headerHex.trim() : '';

    if (
      !cleanHex ||
      !/^[0-9a-fA-F]+$/.test(cleanHex) ||
      typeof nonce !== 'number' ||
      !Number.isFinite(nonce) ||
      nonce < 0
    ) {
      res.status(400).json({ error: 'Parâmetros inválidos.' });
      return;
    }

    const buf = Buffer.alloc(80);
    Buffer.from(cleanHex.padEnd(160, '0').slice(0, 160), 'hex').copy(buf);
    buf.writeUInt32LE(nonce >>> 0, 76);

    if (algorithm === 'sha256d') {
      const hash = doubleSha256(buf);
      const digestHex = Buffer.from(hash).reverse().toString('hex');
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

    if (algorithm === 'yespower_advc' || algorithm === 'yespower_sugar' || algorithm === 'yespower_arm') {
      const pers =
        algorithm === 'yespower_sugar'
          ? YESPOWER_PERS.SUGAR
          : algorithm === 'yespower_advc'
            ? YESPOWER_PERS.ADVC
            : null;
      const out = serverYespowerWs.hash(buf, { version: 10, N: 2048, r: 32, pers });
      const digestHex = Buffer.from(out).reverse().toString('hex');
      const leadingZeroBits = countLeadingZeroBitsLE(out);
      res.json({ verified: true, digestHex, leadingZeroBits });
      return;
    }

    res.status(400).json({ verified: false, error: 'Algoritmo não suportado para auditoria.' });
  });

  app.post('/api/stratum/connect', (req, res) => {
    const { host, port, worker, password, useTls: bodyTls } = req.body ?? {};
    const rawHost = typeof host === 'string' ? host.trim() : '';
    const useTls = /^(stratum\+(?:ssl|tls)|ssl|tls):\/\//i.test(rawHost) || Boolean(bodyTls);
    let cleanHost = rawHost.replace(/^(stratum\+(?:tcp|ssl|tls)|stratum|tcp|ssl|tls):\/\//i, '').replace(/\/+$/, '');
    let parsedPort = Number(port);
    if (cleanHost.includes(':') && !cleanHost.startsWith('[')) {
      const [hPart, pPart] = cleanHost.split(':');
      if (hPart && pPart && /^\d+$/.test(pPart)) {
        cleanHost = hPart.trim();
        if (!Number.isInteger(parsedPort) || parsedPort <= 0) {
          parsedPort = Number(pPart);
        }
      }
    }
    const cleanWorker = typeof worker === 'string' ? worker.trim() : '';
    const cleanPass = typeof password === 'string' && password.length > 0 ? password : 'x';

    if (!cleanHost || isBlockedVpsPoolHost(cleanHost)) {
      res.status(400).json({ error: 'Host Stratum inválido ou não permitido.' });
      return;
    }
    if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
      res.status(400).json({ error: 'Porta TCP inválida (1–65535).' });
      return;
    }
    if (!cleanWorker || cleanWorker.length > 180) {
      res.status(400).json({ error: 'Informe um endereço de carteira ou worker válido.' });
      return;
    }

    if (sessions.size >= 64) {
      const oldestKey = sessions.keys().next().value;
      if (oldestKey) closeSession(oldestKey, 'Limite de sessões atingido');
    }

    const sessionId = crypto.randomUUID();
    const session: StratumSession = {
      id: sessionId,
      host: cleanHost,
      port: parsedPort,
      useTls,
      worker: cleanWorker,
      password: cleanPass,
      socket: null,
      extranonce1: '00000000',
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
      buffer: '',
      msgId: 3,
      pendingSubmits: new Map(),
      clients: new Set(),
      lastJob: null,
      lastActivityAt: Date.now(),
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
      },
    });
  });

  app.get('/api/stratum/ping', (req, res) => {
    const sessionId = String(req.query.sessionId ?? '');
    const session = sessions.get(sessionId);
    if (session && !session.closedByUser) {
      session.lastActivityAt = Date.now();
    }
    res.json({
      ok: true,
      active: Boolean(session && !session.closedByUser),
      reconnecting: Boolean(session?.reconnecting),
      subscribed: Boolean(session?.subscribed),
      authorized: Boolean(session?.authorized),
    });
  });

  app.get('/api/stratum/stream', (req, res) => {
    const sessionId = String(req.query.sessionId ?? '');
    const session = sessions.get(sessionId);
    if (!session || session.closedByUser) {
      res.status(404).json({ error: 'Sessão Stratum não encontrada.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    session.clients.add(res);
    session.lastActivityAt = Date.now();
    try {
      res.write(
        `event: status\ndata: ${JSON.stringify({
          connected: true,
          reconnecting: session.reconnecting,
          subscribed: session.subscribed,
          authorized: session.authorized,
          authResolved: session.authResolved,
          authError: session.authError,
          difficulty: session.difficulty,
        })}\n\n`
      );

      if (session.lastJob) {
        res.write(`event: job\ndata: ${JSON.stringify(session.lastJob)}\n\n`);
      }
    } catch {
      session.clients.delete(res);
      return;
    }

    const keepalive = setInterval(() => {
      try {
        session.lastActivityAt = Date.now();
        res.write(': keepalive\n\n');
      } catch {
        clearInterval(keepalive);
      }
    }, 15_000);

    req.on('close', () => {
      clearInterval(keepalive);
      session.clients.delete(res);
      session.lastActivityAt = Date.now();
    });
  });

  // Automatically close abandoned browser Stratum proxy sessions (no SSE client & no ping for 90s)
  const stratumReaper = setInterval(() => {
    const now = Date.now();
    for (const [sid, session] of sessions.entries()) {
      if (session.clients.size === 0 && now - session.lastActivityAt > 90_000) {
        closeSession(sid, 'Sessão encerrada automaticamente por inatividade.');
      }
    }
  }, 30_000);
  stratumReaper.unref();

  app.post('/api/stratum/submit', (req, res) => {
    const { sessionId, jobId, extranonce2, ntime, nonceHex } = req.body ?? {};
    const session = sessions.get(String(sessionId ?? ''));
    if (!session || session.closedByUser) {
      res.status(404).json({ error: 'Sessão Stratum inativa.' });
      return;
    }
    session.lastActivityAt = Date.now();
    if (session.reconnecting || !session.socket || session.socket.destroyed || !session.socket.writable) {
      res.status(503).json({ error: 'Reconectando TCP ao pool, aguarde...' });
      return;
    }

    const id = session.msgId++;
    if (session.pendingSubmits.size >= 500) {
      const oldestId = session.pendingSubmits.keys().next().value;
      if (oldestId !== undefined) session.pendingSubmits.delete(oldestId);
    }
    session.pendingSubmits.set(id, {
      jobId: String(jobId ?? ''),
      nonceHex: String(nonceHex ?? ''),
      submittedAt: Date.now(),
    });

    const payload =
      JSON.stringify({
        id,
        method: 'mining.submit',
        params: [
          session.worker,
          String(jobId ?? ''),
          String(extranonce2 ?? '00000000'),
          String(ntime ?? ''),
          String(nonceHex ?? '00000000'),
        ],
      }) + '\n';

    try {
      session.socket.write(payload);
      res.json({ submitted: true, id });
    } catch {
      session.pendingSubmits.delete(id);
      res.status(503).json({ error: 'Conexão TCP com o pool instável, tentando reconectar...' });
    }
  });

  app.post('/api/stratum/disconnect', (req, res) => {
    const { sessionId } = req.body ?? {};
    closeSession(String(sessionId ?? ''), 'Encerrado pelo usuário');
    res.json({ disconnected: true });
  });

  app.get('/api/export/vps-install.sh', (req, res) => {
    const protoHeader = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim();
    const proto = protoHeader === 'https' || protoHeader === 'http' ? protoHeader : req.protocol;
    const hostHeader = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? `127.0.0.1:${PORT}`).split(',')[0].trim();
    const baseUrl = `${proto}://${hostHeader}`;

    const script = [
      '#!/usr/bin/env bash',
      'set -euo pipefail',
      'if [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1; then SUDO="sudo"; else SUDO=""; fi',
      'if command -v apt-get >/dev/null 2>&1; then',
      '  export DEBIAN_FRONTEND=noninteractive',
      '  $SUDO apt-get update -y >/dev/null 2>&1 || true',
      '  $SUDO apt-get install -y curl ca-certificates unzip >/dev/null 2>&1 || true',
      'elif command -v dnf >/dev/null 2>&1; then',
      '  $SUDO dnf install -y curl ca-certificates unzip >/dev/null 2>&1 || true',
      'fi',
      'mkdir -p /opt/armhash && cd /opt/armhash',
      `echo "Baixando pacote ARMHash de ${baseUrl}/api/export/zip ..."`,
      `curl -fL "${baseUrl}/api/export/zip" -o /opt/armhash/armhash-projeto.zip`,
      'if [ "$(head -c 2 /opt/armhash/armhash-projeto.zip 2>/dev/null || true)" != "PK" ] || ! unzip -tq /opt/armhash/armhash-projeto.zip >/dev/null 2>&1; then',
      '  echo "ERRO: O link nao retornou um arquivo ZIP valido (pode exigir login no navegador ou retornar 404)."',
      '  echo "Baixe armhash-projeto.zip pelo botao no app, envie para /root/ e execute: bash /opt/armhash/instalar-vps.sh /root/armhash-projeto.zip"',
      '  rm -f /opt/armhash/armhash-projeto.zip',
      '  exit 1',
      'fi',
      'unzip -o /opt/armhash/armhash-projeto.zip -x "data/*" "ssl/*"',
      'bash /opt/armhash/instalar-vps.sh',
      '',
    ].join('\n');

    res.setHeader('Content-Type', 'text/x-shellscript; charset=utf-8');
    res.setHeader('Content-Disposition', 'inline; filename="vps-install.sh"');
    res.send(script);
  });

  const buildProjectZipBuffer = async (): Promise<Buffer> => {
    const zip = new JSZip();
      const allowRootFiles = [
        'package.json',
        'tsconfig.json',
        'vite.config.ts',
        'index.html',
        'metadata.json',
        'server.ts',
        'server-vps-miner.ts',
        'instalar-vps.sh',
        'render.yaml',
        '.env.example',
        'firebase-applet-config.json',
      ];

      for (const rel of allowRootFiles) {
        const abs = path.join(__dirname, rel);
        if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
          zip.file(rel, fs.readFileSync(abs));
        }
      }

      const addDir = (relDir: string) => {
        const absDir = path.join(__dirname, relDir);
        if (!fs.existsSync(absDir)) return;
        for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
          if (entry.name.startsWith('.')) continue;
          const relPath = path.posix.join(relDir.replace(/\\/g, '/'), entry.name);
          if (
            relPath === 'public/assets/aistudio' ||
            relPath.startsWith('public/assets/aistudio/') ||
            relPath === 'dist/assets/aistudio' ||
            relPath.startsWith('dist/assets/aistudio/')
          ) {
            continue;
          }
          const fullPath = path.join(absDir, entry.name);
          if (entry.isDirectory()) {
            addDir(relPath);
          } else if (entry.isFile()) {
            zip.file(relPath, fs.readFileSync(fullPath));
          }
        }
      };

      addDir('src');
      addDir('native');
      addDir('public');
      addDir('dist');

      zip.file(
        'instalar-termux.sh',
        [
          '#!/usr/bin/env bash',
          'set -e',
          '',
          'echo "=== ARMHash — Instalador Completo Termux ==="',
          'case "$PWD" in',
          '  /sdcard*|/storage/*|*/storage/downloads*|*/storage/shared*)',
          '    echo "ERRO: Nao execute dentro de /sdcard ou Downloads (o Android bloqueia symlinks do npm)."',
          '    echo "Copie para ~/armhash primeiro:"',
          '    echo "  mkdir -p ~/armhash && cp -r ./* ~/armhash/ && cd ~/armhash && bash instalar-termux.sh"',
          '    exit 1',
          '    ;;',
          'esac',
          '',
          'echo "[1/5] Atualizando Termux e instalando dependencias do sistema..."',
          'export DEBIAN_FRONTEND=noninteractive',
          'pkg update -y || true',
          'apt-get upgrade -y -o Dpkg::Options::="--force-confold" || true',
          'pkg install -y nodejs-lts git curl unzip python clang make binutils pkg-config openssl-tool || \\',
          '  pkg install -y nodejs git curl unzip python clang make binutils pkg-config openssl-tool || {',
          '    echo "ERRO: Falha ao instalar pacotes do Termux. Use o Termux do F-Droid ou GitHub (nao o da Play Store)."',
          '    exit 1',
          '  }',
          'pkg install -y termux-api >/dev/null 2>&1 || true',
          '',
          'NODE_MAJOR=$(node -p "process.versions.node.split(\'.\')[0]" 2>/dev/null || echo 0)',
          'if [ "$NODE_MAJOR" -lt 22 ]; then',
          '  pkg install -y nodejs || true',
          'fi',
          '',
          'echo "[2/5] Configurando node-gyp para Android..."',
          'mkdir -p "$HOME/.gyp"',
          'printf \'{"variables":{"android_ndk_path":""}}\\n\' > "$HOME/.gyp/include.gypi"',
          '',
          'echo "[3/5] Instalando todas as dependencias Node.js (npm install)..."',
          'npm install --legacy-peer-deps --no-audit --no-fund',
          '',
          'echo "[4/5] Compilando app web (Vite + server.mjs)..."',
          'if ! npm run build; then',
          '  if [ -f "dist/index.html" ]; then',
          '    echo "AVISO: Build local falhou neste aparelho, usando dist/ pre-compilado do ZIP."',
          '  else',
          '    echo "ERRO: Falha ao compilar dist/."',
          '    exit 1',
          '  fi',
          'fi',
          'npx esbuild server.ts --bundle --platform=node --format=esm --packages=external --outfile=server.mjs >/dev/null 2>&1 || true',
          '',
          'echo "[5/5] Criando comandos globais (armhash, armhash-bg, armhash-parar) e iniciando..."',
          'mkdir -p "$PREFIX/bin"',
          'cat << \'BIN\' > "$PREFIX/bin/armhash"',
          '#!/usr/bin/env bash',
          'cd "$HOME/armhash" || exit 1',
          'if command -v termux-wake-lock >/dev/null 2>&1; then',
          '  timeout 3 termux-wake-lock >/dev/null 2>&1 || true',
          'fi',
          'if [ -f "server.mjs" ]; then',
          '  NODE_ENV=production exec node --max-old-space-size=256 server.mjs',
          'else',
          '  NODE_MAJOR=$(node -p "process.versions.node.split(\'.\')[0]" 2>/dev/null || echo 0)',
          '  NODE_MINOR=$(node -p "process.versions.node.split(\'.\')[1]" 2>/dev/null || echo 0)',
          '  if [ "$NODE_MAJOR" -gt 22 ] || { [ "$NODE_MAJOR" -eq 22 ] && [ "$NODE_MINOR" -ge 18 ]; }; then',
          '    NODE_ENV=production exec node --max-old-space-size=256 server.ts',
          '  else',
          '    NODE_ENV=production exec npx tsx server.ts',
          '  fi',
          'fi',
          'BIN',
          'cat << \'BGBIN\' > "$PREFIX/bin/armhash-bg"',
          '#!/usr/bin/env bash',
          'APP_DIR="$HOME/armhash"',
          'PID_FILE="$APP_DIR/armhash.pid"',
          'LOG_FILE="$APP_DIR/armhash.log"',
          'APP_PORT="${PORT:-3000}"',
          'cd "$APP_DIR" || exit 1',
          'if command -v termux-wake-lock >/dev/null 2>&1; then timeout 3 termux-wake-lock >/dev/null 2>&1 || true; fi',
          'if [ -f "$PID_FILE" ]; then',
          '  OLD_PID=$(cat "$PID_FILE" 2>/dev/null || true)',
          '  if [ -n "$OLD_PID" ] && kill -0 "$OLD_PID" 2>/dev/null; then',
          '    kill "$OLD_PID" 2>/dev/null || true',
          '    for _ in 1 2 3 4 5; do kill -0 "$OLD_PID" 2>/dev/null || break; sleep 0.5; done',
          '    kill -9 "$OLD_PID" 2>/dev/null || true',
          '  fi',
          '  rm -f "$PID_FILE"',
          'fi',
          'PORT_BUSY=$(node -e "const n=require(\'net\'),s=n.connect(${APP_PORT},\'127.0.0.1\');s.on(\'connect\',()=>{console.log(\'1\');s.destroy()});s.on(\'error\',()=>console.log(\'0\'));" 2>/dev/null || echo 0)',
          'if [ "$PORT_BUSY" = "1" ]; then',
          '  echo "ERRO: A porta $APP_PORT ja esta ocupada por outro processo. Encerre-o antes de iniciar."',
          '  exit 1',
          'fi',
          'if [ -f "$APP_DIR/server.mjs" ]; then',
          '  CMD=(node --max-old-space-size=256 "$APP_DIR/server.mjs")',
          'elif [ -f "$APP_DIR/server.ts" ]; then',
          '  NODE_MAJOR=$(node -p "process.versions.node.split(\'.\')[0]" 2>/dev/null || echo 0)',
          '  NODE_MINOR=$(node -p "process.versions.node.split(\'.\')[1]" 2>/dev/null || echo 0)',
          '  if [ "$NODE_MAJOR" -gt 22 ] || { [ "$NODE_MAJOR" -eq 22 ] && [ "$NODE_MINOR" -ge 18 ]; }; then',
          '    CMD=(node --max-old-space-size=256 "$APP_DIR/server.ts")',
          '  else',
          '    CMD=(npx tsx "$APP_DIR/server.ts")',
          '  fi',
          'else',
          '  echo "ERRO: server.mjs ou server.ts nao encontrado."',
          '  exit 1',
          'fi',
          'if command -v setsid >/dev/null 2>&1; then',
          '  PORT="$APP_PORT" NODE_ENV=production setsid nohup "${CMD[@]}" > "$LOG_FILE" 2>&1 < /dev/null &',
          'else',
          '  PORT="$APP_PORT" NODE_ENV=production nohup "${CMD[@]}" > "$LOG_FILE" 2>&1 < /dev/null &',
          'fi',
          'NEW_PID=$!',
          'echo "$NEW_PID" > "$PID_FILE"',
          'READY=0',
          'for _ in 1 2 3 4 5 6 7 8; do',
          '  kill -0 "$NEW_PID" 2>/dev/null || break',
          '  OK=$(node -e "const n=require(\'net\'),s=n.connect(${APP_PORT},\'127.0.0.1\');s.on(\'connect\',()=>{console.log(\'1\');s.destroy()});s.on(\'error\',()=>console.log(\'0\'));" 2>/dev/null || echo 0)',
          '  if [ "$OK" = "1" ]; then READY=1; break; fi',
          '  sleep 0.5',
          'done',
          'if [ "$READY" = "1" ] && kill -0 "$NEW_PID" 2>/dev/null; then',
          '  echo "ARMHash rodando em segundo plano (PID $NEW_PID)."',
          'else',
          '  echo "ERRO ao iniciar em segundo plano. Ultimas linhas de $LOG_FILE:"',
          '  tail -n 20 "$LOG_FILE" 2>/dev/null || true',
          '  rm -f "$PID_FILE"',
          '  exit 1',
          'fi',
          'BGBIN',
          'cat << \'STOPBIN\' > "$PREFIX/bin/armhash-parar"',
          '#!/usr/bin/env bash',
          'PID_FILE="$HOME/armhash/armhash.pid"',
          'if [ -f "$PID_FILE" ]; then',
          '  PID=$(cat "$PID_FILE" 2>/dev/null || true)',
          '  if [ -n "$PID" ] && kill -0 "$PID" 2>/dev/null; then',
          '    kill "$PID" 2>/dev/null || true',
          '    for _ in 1 2 3 4 5; do kill -0 "$PID" 2>/dev/null || break; sleep 0.5; done',
          '    kill -9 "$PID" 2>/dev/null || true',
          '  fi',
          '  rm -f "$PID_FILE"',
          'fi',
          'if command -v termux-wake-unlock >/dev/null 2>&1; then timeout 3 termux-wake-unlock >/dev/null 2>&1 || true; fi',
          'echo "ARMHash encerrado."',
          'STOPBIN',
          'chmod +x "$PREFIX/bin/armhash" "$PREFIX/bin/armhash-bg" "$PREFIX/bin/armhash-parar"',
          '',
          'if [ -f "ssl/cert.pem" ] && [ -f "ssl/key.pem" ]; then',
          '  echo "Pronto! Abra no Chrome: https://localhost:3000"',
          'else',
          '  echo "Pronto! Abra no Chrome: http://localhost:3000"',
          'fi',
          'echo "Para rodar em segundo plano: armhash-bg (parar: armhash-parar)"',
          'bash "$PREFIX/bin/armhash-bg"',
          '',
        ].join('\n')
      );

      zip.file(
        'README-TERMUX.txt',
        [
          'ARMHash — Como rodar no Termux (Android) ou em VPS Linux (Locaweb Cloud)',
          '',
          '1) No Termux (Android):',
          '   IMPORTANTE: Use o Termux do F-Droid ou GitHub (o da Play Store esta descontinuado).',
          '   IMPORTANTE: Extraia dentro de ~/armhash (NUNCA dentro de /sdcard ou Downloads).',
          '',
          '   Comandos prontos:',
          '     termux-setup-storage',
          '     pkg update -y && pkg install -y unzip',
          '     mkdir -p ~/armhash && cd ~/armhash',
          '     unzip -o ~/storage/downloads/armhash-projeto.zip',
          '     bash instalar-termux.sh',
          '',
          '   Depois que ja estiver instalado, para iniciar de novo basta rodar:',
          '     armhash',
          '   E abrir http://localhost:3000 no Chrome (Menu -> Instalar aplicativo).',
          '',
          '2) No Servidor Dedicado / VPS Linux (root — Ubuntu / Debian / AlmaLinux):',
          '   Envie o arquivo armhash-projeto.zip para /root/ e execute:',
          '     command -v apt-get >/dev/null && apt-get update -y && apt-get install -y unzip curl || dnf install -y unzip curl || yum install -y unzip curl',
          '     mkdir -p /opt/armhash && cd /opt/armhash',
          '     unzip -o ~/armhash-projeto.zip -x "data/*" "ssl/*"',
          '     bash instalar-vps.sh',
          '',
          '   Ou via GitHub:',
          '     git clone SEU_REPOSITORIO /opt/armhash && cd /opt/armhash',
          '     bash instalar-vps.sh',
          '',
          '   Depois acesse http://IP_DA_VPS:3000, abra "Admin VPS", defina sua senha e carteira',
          '   e ative "Sempre minerar automaticamente ao iniciar a VPS".',
          '',
          '3) Render / Koyeb / Cloud Run:',
          '   Build: npm install && npm run build',
          '   Start: npm start (com NODE_ENV=production; PORT e lida automaticamente)',
          '',
        ].join('\n')
      );

    return zip.generateAsync({
      type: 'nodebuffer',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
    });
  };

  app.get('/api/export/zip', async (_req, res) => {
    try {
      const archive = await buildProjectZipBuffer();
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="armhash-projeto.zip"');
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Length', String(archive.length));
      res.send(archive);
    } catch (err) {
      res.status(500).json({ error: `Falha ao gerar ZIP: ${(err as Error).message}` });
    }
  });

  app.get('/api/export/zip-b64', async (_req, res) => {
    try {
      const archive = await buildProjectZipBuffer();
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.json({
        filename: 'armhash-projeto.zip',
        size: archive.length,
        base64: archive.toString('base64'),
      });
    } catch (err) {
      res.status(500).json({ error: `Falha ao gerar ZIP: ${(err as Error).message}` });
    }
  });

  const httpsServer =
    useHttps && httpsCredentials ? https.createServer(httpsCredentials, app) : null;
  const plainHttpServer = httpsServer ? null : http.createServer(app);
  const httpRedirectServer = httpsServer
    ? http.createServer((req, res) => {
        const hostHeader = req.headers.host || `localhost:${PORT}`;
        res.writeHead(301, {
          Location: `https://${hostHeader}${req.url || '/'}`,
        });
        res.end();
      })
    : null;

  if (httpsServer) {
    httpsServer.on('tlsClientError', (_err, tlsSocket) => {
      if (tlsSocket && !tlsSocket.destroyed) {
        tlsSocket.destroy();
      }
    });
    httpsServer.on('clientError', (_err, socket) => {
      if (socket && !socket.destroyed) {
        socket.destroy();
      }
    });
  }

  const wsAttachTarget: http.Server | https.Server = httpsServer ?? plainHttpServer!;

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Endpoint API não encontrado.' });
  });

  const distDir = path.resolve(__dirname, 'dist');
  let viteMiddleware: express.RequestHandler | null = null;
  let viteInitDone = false;

  const viteReadyPromise: Promise<void> =
    process.env.NODE_ENV !== 'production'
      ? (async () => {
          try {
            const { createServer: createViteServer } = await import('vite');
            const hmrDisabled = process.env.DISABLE_HMR === 'true';
            const vite = await createViteServer({
              server: {
                middlewareMode: true,
                ws: false,
                hmr: false,
                watch: hmrDisabled
                  ? null
                  : { ignored: ['**/data/**', '**/native/**', '**/ssl/**', '**/dev-dist/**'] },
                allowedHosts: true,
              },
              plugins: [
                ...(hmrDisabled
                  ? [
                      {
                        name: 'disable-vite-client-ws-when-hmr-off',
                        enforce: 'post' as const,
                        transform(code: string, id: string) {
                          const normalizedId = id.replace(/\\/g, '/').split('?')[0];
                          if (
                            normalizedId.endsWith('/vite/dist/client/client.mjs') ||
                            normalizedId.endsWith('/vite/dist/client/bundledDevClient.mjs')
                          ) {
                            let next = code.replace(
                              /const transport = normalizeModuleRunnerTransport\(\(\(\) => \{[\s\S]*?\n\}\)\(\)\);/,
                              'const transport = normalizeModuleRunnerTransport({ async connect() {}, async disconnect() {}, send() {} });'
                            );
                            if (next === code) {
                              next = code.replace(
                                /createConnection:\s*\(\)\s*=>\s*new WebSocket\([^)]*\)/g,
                                'createConnection: () => ({ readyState: 1, OPEN: 1, addEventListener() {}, removeEventListener() {}, send() {}, close() {} })'
                              );
                            }
                            return next !== code ? { code: next, map: null } : null;
                          }
                          return null;
                        },
                      },
                    ]
                  : []),
              ],
              appType: 'spa',
            });
            viteMiddleware = vite.middlewares;
          } catch (err) {
            console.error('[Vite] Falha ao iniciar middleware dev:', (err as Error).message);
          } finally {
            viteInitDone = true;
          }
        })()
      : Promise.resolve().then(() => {
          viteInitDone = true;
        });

  const staticFallback = express.static(distDir);
  app.use(async (req, res, next) => {
    if (!viteInitDone) {
      await viteReadyPromise;
    }
    if (viteMiddleware) {
      viteMiddleware(req, res, next);
      return;
    }
    staticFallback(req, res, () => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(503).send('Servidor inicializando...');
      }
    });
  });

  const activeServer: http.Server | https.Server = httpsServer || plainHttpServer!;
  activeServer.listen(PORT, '0.0.0.0', () => {
    console.log(
      `ARMHash server listening on ${useHttps ? 'https' : 'http'}://0.0.0.0:${PORT}`
    );
    viteReadyPromise.finally(() => {
      vpsController.initOnBoot();
    });
  });

  const shutdown = () => {
    vpsController.stopMining();
    for (const sid of [...sessions.keys()]) {
      closeSession(sid, 'Servidor encerrado');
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
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  process.on('unhandledRejection', (reason) => {
    console.error('[ARMHash] Promessa rejeitada tratada sem reiniciar:', reason);
  });
  process.on('uncaughtException', (err) => {
    console.error('[ARMHash] Exceção não capturada tratada sem reiniciar:', err?.message || err);
  });
}

startServer();
