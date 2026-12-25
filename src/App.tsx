import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Battery,
  BatteryCharging,
  Cloud,
  Cpu,
  Gauge,
  HardDrive,
  Moon,
  Play,
  Plug,
  RefreshCw,
  Server,
  ShieldCheck,
  Smartphone,
  Square,
  TrendingUp,
  Unplug,
  User,
  Wallet,
  X,
  Zap,
} from 'lucide-react';
import {
  ALGORITHM_SPECS,
  POWER_PROFILES,
  ZPOOL_COINS,
  createBlockHeader,
  difficultyToZeroBits,
  formatClock,
  formatHashrate,
  getDeviceHardware,
  recommendThreadsForProfile,
  validateZpoolWalletAddress,
  type PowerProfileId,
  type ZpoolCoinSpec,
} from './lib/ecoEngine';
import type { MiningAlgorithm } from './workers/miner.worker';
import { HashChart, type HashSample } from './components/HashChart';
import {
  PoolsPanel,
  type MarketPrices,
  type PoolLogItem,
  type StratumConnectOverride,
  type StratumJobState,
  type ZpoolWalletInfo,
} from './components/PoolsPanel';
import { AlgorithmsPanel } from './components/AlgorithmsPanel';
import { AndroidExportPanel } from './components/AndroidExportPanel';
import { GoogleDrivePanel } from './components/GoogleDrivePanel';
import { AdminPanel } from './components/AdminPanel';
import { UserAuthPanel, type RegisteredUserProfile } from './components/UserAuthPanel';
import { FirebaseSyncCard } from './components/FirebaseSyncCard';
import { PWAInstallControl } from './components/PWAInstallControl';
import type { ArmhashDriveBackup } from './lib/googleDrive';
import type { CloudCoinCode, CloudPowerProfile } from './lib/firebase';

type NavTab = 'miner' | 'pools' | 'algorithms' | 'android' | 'drive' | 'account' | 'admin';
type MiningMode = 'local' | 'cloud';

interface VpsPublicSummaryState {
  enabled: boolean;
  running: boolean;
  connected: boolean;
  authorized: boolean;
  coin: string;
  algorithm: string;
  hasWallet: boolean;
  walletMasked: string;
  hashrate: number;
  acceptedCount: number;
  rejectedCount: number;
  uptimeSec: number;
  cpuCores: number;
  activeThreads?: number;
  totalCpuPct?: number;
  perCoreLoadPct?: number[];
  maxCpuLoadPct?: number;
  effectiveMaxCpuLoadPct?: number;
  previewSafeLimitActive?: boolean;
  governorThrottled?: boolean;
  engineActive?:
    | 'native-c'
    | 'srbminer-multi'
    | 'cpuminer-opt'
    | 'wasm-simd'
    | 'wasm-scalar'
    | 'stopped';
  autoShutdownUnconfigured?: boolean;
  autoShutdownIdleMin?: number;
}

interface ProofRow {
  id: string;
  time: string;
  algorithm: MiningAlgorithm;
  jobId: string;
  headerHex: string;
  nonce: number;
  nonceHex: string;
  digestHex: string;
  zeroBits: number;
  status: 'local' | 'submitted' | 'accepted' | 'rejected';
  verified?: boolean;
}

interface BatteryLike extends EventTarget {
  level: number;
  charging: boolean;
}

export default function App() {
  const hw = useMemo(() => getDeviceHardware(), []);
  const defaultThreads = recommendThreadsForProfile(hw.cores, hw.isAndroid, 'balanced', hw.deviceMemoryGb, 'yespower_advc');

  const savedUiCfg = useMemo(() => {
    try {
      const raw = localStorage.getItem('armhash_ui_config_v1');
      if (!raw) return null;
      return JSON.parse(raw) as Partial<{
        tab: NavTab;
        miningMode: MiningMode;
        algorithm: MiningAlgorithm;
        powerProfile: PowerProfileId;
        threads: number;
        dutyCycle: number;
        pauseLowBat: boolean;
        keepAwake: boolean;
        autoThermalGuard: boolean;
        useRamCache: boolean;
        neverDisconnect: boolean;
        stratumHost: string;
        stratumPort: string;
        stratumWorker: string;
        stratumPass: string;
        resumeStratum: boolean;
        forceAutoConnect: boolean;
      }>;
    } catch {
      return null;
    }
  }, []);

  const [tab, setTab] = useState<NavTab>(() => {
    const allowed: NavTab[] = ['miner', 'pools', 'algorithms', 'android', 'drive', 'account', 'admin'];
    return savedUiCfg?.tab && allowed.includes(savedUiCfg.tab) ? savedUiCfg.tab : 'miner';
  });
  const [miningMode, setMiningMode] = useState<MiningMode>(() =>
    savedUiCfg?.miningMode === 'cloud' ? 'cloud' : 'local'
  );
  const [vpsSummary, setVpsSummary] = useState<VpsPublicSummaryState | null>(null);
  const [cloudSaving, setCloudSaving] = useState<boolean>(false);
  const [cloudFeedback, setCloudFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [userToken, setUserToken] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<RegisteredUserProfile | null>(null);
  const [poolsInitialSubTab, setPoolsInitialSubTab] = useState<'zpool' | 'unmineable' | 'verus' | 'custom'>('zpool');
  const [algorithm, setAlgorithm] = useState<MiningAlgorithm>(() => {
    const saved = savedUiCfg?.algorithm;
    return saved && saved in ALGORITHM_SPECS ? saved : 'yespower_advc';
  });
  const [powerProfile, setPowerProfile] = useState<PowerProfileId>(() => {
    const saved = savedUiCfg?.powerProfile;
    return saved && saved in POWER_PROFILES ? saved : 'balanced';
  });
  const [threads, setThreads] = useState<number>(() => {
    const t = savedUiCfg?.threads;
    return typeof t === 'number' && Number.isFinite(t)
      ? Math.max(1, Math.min(Math.max(1, hw.cores), Math.round(t)))
      : defaultThreads;
  });
  const [dutyCycle, setDutyCycle] = useState<number>(() => {
    const d = savedUiCfg?.dutyCycle;
    return typeof d === 'number' && Number.isFinite(d)
      ? Math.max(20, Math.min(100, Math.round(d)))
      : POWER_PROFILES.balanced.dutyCycle;
  });
  const [localDiff, setLocalDiff] = useState<number>(7);

  const [isMining, setIsMining] = useState(false);
  const [batteryLevel, setBatteryLevel] = useState<number | null>(null);
  const [isCharging, setIsCharging] = useState(true);
  const [pauseLowBat, setPauseLowBat] = useState<boolean>(() =>
    typeof savedUiCfg?.pauseLowBat === 'boolean' ? savedUiCfg.pauseLowBat : true
  );
  const [pausedByBat, setPausedByBat] = useState(false);
  const [keepAwake, setKeepAwake] = useState<boolean>(() =>
    typeof savedUiCfg?.keepAwake === 'boolean' ? savedUiCfg.keepAwake : true
  );
  const [amoledMode, setAmoledMode] = useState(false);
  const [autoThermalGuard, setAutoThermalGuard] = useState<boolean>(() =>
    typeof savedUiCfg?.autoThermalGuard === 'boolean' ? savedUiCfg.autoThermalGuard : true
  );
  const [thermalLevel, setThermalLevel] = useState<0 | 1 | 2>(0);
  const thermalCooling = thermalLevel > 0;
  const [useRamCache, setUseRamCache] = useState<boolean>(() =>
    typeof savedUiCfg?.useRamCache === 'boolean' ? savedUiCfg.useRamCache : true
  );
  const [neverDisconnect, setNeverDisconnect] = useState<boolean>(() =>
    typeof savedUiCfg?.neverDisconnect === 'boolean' ? savedUiCfg.neverDisconnect : true
  );

  const [hashrate, setHashrate] = useState(0);
  const [totalHashes, setTotalHashes] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [samples, setSamples] = useState<HashSample[]>([]);
  const [proofs, setProofs] = useState<ProofRow[]>([]);
  const [blockHeight, setBlockHeight] = useState(1);
  const [headerHex, setHeaderHex] = useState(() => createBlockHeader(1, 7).headerHex);
  const [jobId, setJobId] = useState('blk-1');

  // Direct Wallet & Earnings State (Zpool real payouts)
  const [zCoin, setZCoin] = useState<ZpoolCoinSpec['code']>(() => {
    try {
      const saved = localStorage.getItem('armhash_zpool_coin');
      if (saved && ZPOOL_COINS.some((c) => c.code === saved)) {
        return saved as ZpoolCoinSpec['code'];
      }
    } catch {
      // ignore
    }
    return 'LTC';
  });
  const [zAddress, setZAddress] = useState<string>(() => {
    try {
      return localStorage.getItem('armhash_zpool_address') ?? '';
    } catch {
      return '';
    }
  });
  const [zWallet, setZWallet] = useState<ZpoolWalletInfo | null>(null);
  const [zLoading, setZLoading] = useState(false);
  const [zError, setZError] = useState<string | null>(null);
  const [prices, setPrices] = useState<MarketPrices>({});
  const [zpoolEstimateBtcPerKhDay, setZpoolEstimateBtcPerKhDay] = useState<{ advc: number; sugar: number }>({
    advc: 0,
    sugar: 0,
  });
  const [zpoolPoolStats, setZpoolPoolStats] = useState<{
    advc: { hashrate: number; workers: number; hashrateLast24h: number };
    sugar: { hashrate: number; workers: number; hashrateLast24h: number };
    tide: { hashrate: number; workers: number; hashrateLast24h: number };
    r16: { hashrate: number; workers: number; hashrateLast24h: number };
    yescrypt: { hashrate: number; workers: number; hashrateLast24h: number };
    yescryptR16: { hashrate: number; workers: number; hashrateLast24h: number };
    minotaurx: { hashrate: number; workers: number; hashrateLast24h: number };
    yespower: { hashrate: number; workers: number; hashrateLast24h: number };
  }>({
    advc: { hashrate: 0, workers: 0, hashrateLast24h: 0 },
    sugar: { hashrate: 0, workers: 0, hashrateLast24h: 0 },
    tide: { hashrate: 0, workers: 0, hashrateLast24h: 0 },
    r16: { hashrate: 0, workers: 0, hashrateLast24h: 0 },
    yescrypt: { hashrate: 0, workers: 0, hashrateLast24h: 0 },
    yescryptR16: { hashrate: 0, workers: 0, hashrateLast24h: 0 },
    minotaurx: { hashrate: 0, workers: 0, hashrateLast24h: 0 },
    yespower: { hashrate: 0, workers: 0, hashrateLast24h: 0 },
  });
  const [autoProfitSwitch, setAutoProfitSwitch] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('armhash_auto_profit_switch_v2');
      return saved === 'true';
    } catch {
      return false;
    }
  });

  // Stratum State
  const [stratumHost, setStratumHost] = useState(() =>
    typeof savedUiCfg?.stratumHost === 'string' && savedUiCfg.stratumHost.trim()
      ? savedUiCfg.stratumHost
      : 'yespowerADVC.na.mine.zpool.ca'
  );
  const [stratumPort, setStratumPort] = useState(() =>
    typeof savedUiCfg?.stratumPort === 'string' && savedUiCfg.stratumPort.trim()
      ? savedUiCfg.stratumPort
      : '6248'
  );
  const [stratumWorker, setStratumWorker] = useState(() =>
    typeof savedUiCfg?.stratumWorker === 'string' ? savedUiCfg.stratumWorker : ''
  );
  const [stratumPass, setStratumPass] = useState(() =>
    typeof savedUiCfg?.stratumPass === 'string' && savedUiCfg.stratumPass.trim()
      ? savedUiCfg.stratumPass
      : 'c=LTC,d=0.005'
  );
  const [resumeStratum, setResumeStratum] = useState<boolean>(() =>
    typeof savedUiCfg?.resumeStratum === 'boolean' ? savedUiCfg.resumeStratum : true
  );
  const [forceAutoConnect, setForceAutoConnect] = useState<boolean>(() =>
    typeof savedUiCfg?.forceAutoConnect === 'boolean' ? savedUiCfg.forceAutoConnect : true
  );
  const autoResumedOnceRef = useRef<boolean>(false);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [connected, setConnected] = useState(false);
  const [subscribed, setSubscribed] = useState(false);
  const [authorized, setAuthorized] = useState(false);
  const [acceptedCount, setAcceptedCount] = useState(0);
  const [rejectedCount, setRejectedCount] = useState(0);
  const [poolError, setPoolError] = useState<string | null>(null);
  const [stratumJob, setStratumJob] = useState<StratumJobState | null>(null);
  const [poolLogs, setPoolLogs] = useState<PoolLogItem[]>([]);
  const [wasmActive, setWasmActive] = useState<boolean>(true);
  const [simdActive, setSimdActive] = useState<boolean>(true);
  const [cacheMbPerThread, setCacheMbPerThread] = useState<number>(9);
  const [memoryGuardActive, setMemoryGuardActive] = useState<boolean>(false);
  const [reconnecting, setReconnecting] = useState<boolean>(false);

  const workersRef = useRef<Worker[]>([]);
  const ratesRef = useRef<Map<number, number>>(new Map());
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);
  const esRef = useRef<EventSource | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const activeHeaderRef = useRef<string>(headerHex);
  const pendingAutoStartRef = useRef<boolean>(false);
  const pendingAlgoRef = useRef<MiningAlgorithm>('yespower_advc');
  const authLoggedRef = useRef<boolean | null>(null);
  const walletInputRef = useRef<HTMLInputElement | null>(null);
  const manualDisconnectRef = useRef<boolean>(false);
  const lastConnectConfigRef = useRef<StratumConnectOverride | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptsRef = useRef<number>(0);
  const msPerHashRef = useRef<Map<number, number>>(new Map());
  const baselineMsPerHashRef = useRef<number | null>(null);
  const throttleStrikesRef = useRef<number>(0);
  const coolRecoverStrikesRef = useRef<number>(0);
  const miningStartedAtRef = useRef<number>(0);
  const neverDisconnectRef = useRef<boolean>(neverDisconnect);
  const isMiningRef = useRef<boolean>(isMining);
  const connectedRef = useRef<boolean>(connected);
  const connectingRef = useRef<boolean>(connecting);
  const wasMiningBeforeDropRef = useRef<boolean>(false);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const audioOscRef = useRef<OscillatorNode | null>(null);
  const bgLockAbortRef = useRef<AbortController | null>(null);
  const blockHeightRef = useRef<number>(blockHeight);
  const hashrateRef = useRef<number>(hashrate);
  const pendingHashesRef = useRef<number>(0);
  const workerMetaRef = useRef<{
    wasmActive: boolean;
    simdActive: boolean;
    cacheMb: number;
    memoryGuardActive: boolean;
  }>({ wasmActive: true, simdActive: true, cacheMb: 9, memoryGuardActive: false });
  const lastProfitSwitchAtRef = useRef<number>(0);
  useEffect(() => {
    hashrateRef.current = hashrate;
  }, [hashrate]);
  useEffect(() => {
    neverDisconnectRef.current = neverDisconnect;
  }, [neverDisconnect]);
  useEffect(() => {
    isMiningRef.current = isMining;
    if (isMining) wasMiningBeforeDropRef.current = true;
  }, [isMining]);
  useEffect(() => {
    connectedRef.current = connected;
  }, [connected]);
  useEffect(() => {
    connectingRef.current = connecting;
  }, [connecting]);

  useEffect(() => {
    try {
      localStorage.setItem('armhash_zpool_coin', zCoin);
    } catch {
      // ignore
    }
  }, [zCoin]);

  useEffect(() => {
    try {
      localStorage.setItem('armhash_zpool_address', zAddress);
    } catch {
      // ignore
    }
  }, [zAddress]);

  useEffect(() => {
    try {
      localStorage.setItem('armhash_auto_profit_switch_v2', String(autoProfitSwitch));
    } catch {
      // ignore
    }
  }, [autoProfitSwitch]);

  useEffect(() => {
    try {
      localStorage.setItem(
        'armhash_ui_config_v1',
        JSON.stringify({
          tab,
          miningMode,
          algorithm,
          powerProfile,
          threads,
          dutyCycle,
          pauseLowBat,
          keepAwake,
          autoThermalGuard,
          useRamCache,
          neverDisconnect,
          stratumHost,
          stratumPort,
          stratumWorker,
          stratumPass,
          resumeStratum,
          forceAutoConnect,
        })
      );
    } catch {
      // ignore
    }
  }, [
    tab,
    miningMode,
    algorithm,
    powerProfile,
    threads,
    dutyCycle,
    pauseLowBat,
    keepAwake,
    autoThermalGuard,
    useRamCache,
    neverDisconnect,
    stratumHost,
    stratumPort,
    stratumWorker,
    stratumPass,
    resumeStratum,
    forceAutoConnect,
  ]);

  useEffect(() => {
    if (connected && !manualDisconnectRef.current) {
      setResumeStratum(true);
    }
  }, [connected]);

  useEffect(() => {
    if (autoResumedOnceRef.current) return;
    if ((!forceAutoConnect && !resumeStratum) || miningMode !== 'local') return;
    if (connectedRef.current || connectingRef.current || manualDisconnectRef.current) return;
    const worker = stratumWorker.trim() || zAddress.trim();
    const host = stratumHost.trim();
    const port = stratumPort.trim();
    if (!worker || !host || !port || worker.includes('SeuEnderecoAqui')) return;
    const timer = window.setTimeout(() => {
      if (autoResumedOnceRef.current) return;
      if (connectedRef.current || connectingRef.current || manualDisconnectRef.current) return;
      autoResumedOnceRef.current = true;
      if (forceAutoConnect) {
        neverDisconnectRef.current = true;
      }
      void connectStratumRef.current({
        host,
        port,
        worker,
        password: stratumPass.trim() || `c=${zCoin},d=0.005`,
        algorithm: algorithm === 'blake3_eco' ? 'yespower_advc' : algorithm,
        autoStartMining: true,
      });
    }, 800);
    return () => window.clearTimeout(timer);
  }, [
    forceAutoConnect,
    resumeStratum,
    miningMode,
    stratumWorker,
    zAddress,
    stratumHost,
    stratumPort,
    stratumPass,
    zCoin,
    algorithm,
  ]);

  useEffect(() => {
    const fetchMarketPrices = () => {
      fetch('/api/market-prices')
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d) setPrices(d);
        })
        .catch(() => {});
    };

    const fetchZpoolProfit = () => {
      fetch('/api/pool/zpool-status')
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d) {
            setZpoolEstimateBtcPerKhDay({
              advc: Number(d.yespowerADVC?.estimate_current ?? 0),
              sugar: Number(d.yespowerSUGAR?.estimate_current ?? 0),
            });
            setZpoolPoolStats({
              advc: {
                hashrate: Number(d.yespowerADVC?.hashrate ?? 0),
                workers: Number(d.yespowerADVC?.workers ?? 0),
                hashrateLast24h: Number(d.yespowerADVC?.hashrate_last24h ?? 0),
              },
              sugar: {
                hashrate: Number(d.yespowerSUGAR?.hashrate ?? 0),
                workers: Number(d.yespowerSUGAR?.workers ?? 0),
                hashrateLast24h: Number(d.yespowerSUGAR?.hashrate_last24h ?? 0),
              },
              tide: {
                hashrate: Number(d.yespowerTIDE?.hashrate ?? 0),
                workers: Number(d.yespowerTIDE?.workers ?? 0),
                hashrateLast24h: Number(d.yespowerTIDE?.hashrate_last24h ?? 0),
              },
              r16: {
                hashrate: Number(d.yespowerR16?.hashrate ?? 0),
                workers: Number(d.yespowerR16?.workers ?? 0),
                hashrateLast24h: Number(d.yespowerR16?.hashrate_last24h ?? 0),
              },
              yescrypt: {
                hashrate: Number(d.yescrypt?.hashrate ?? 0),
                workers: Number(d.yescrypt?.workers ?? 0),
                hashrateLast24h: Number(d.yescrypt?.hashrate_last24h ?? 0),
              },
              yescryptR16: {
                hashrate: Number(d.yescryptR16?.hashrate ?? 0),
                workers: Number(d.yescryptR16?.workers ?? 0),
                hashrateLast24h: Number(d.yescryptR16?.hashrate_last24h ?? 0),
              },
              minotaurx: {
                hashrate: Number(d.minotaurx?.hashrate ?? 0),
                workers: Number(d.minotaurx?.workers ?? 0),
                hashrateLast24h: Number(d.minotaurx?.hashrate_last24h ?? 0),
              },
              yespower: {
                hashrate: Number(d.yespower?.hashrate ?? 0),
                workers: Number(d.yespower?.workers ?? 0),
                hashrateLast24h: Number(d.yespower?.hashrate_last24h ?? 0),
              },
            });
          }
        })
        .catch(() => {});
    };
    const fetchVpsSummary = () => {
      fetch('/api/vps/public-summary', { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d) {
            setVpsSummary(d as VpsPublicSummaryState);
          }
          if (d?.publicWallet?.address) {
            setZAddress((prev) => {
              if (prev.trim()) return prev;
              const coinMatch = ZPOOL_COINS.find((c) => c.code === d.publicWallet.coin);
              if (coinMatch) setZCoin(coinMatch.code);
              return String(d.publicWallet.address);
            });
          }
        })
        .catch(() => {});
    };

    fetchMarketPrices();
    fetchZpoolProfit();
    fetchVpsSummary();
    const pricesTimer = window.setInterval(fetchMarketPrices, 300_000);
    const profitTimer = window.setInterval(fetchZpoolProfit, 120_000);
    const summaryTimer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      fetchVpsSummary();
    }, 20_000);
    return () => {
      window.clearInterval(pricesTimer);
      window.clearInterval(profitTimer);
      window.clearInterval(summaryTimer);
    };
  }, []);

  useEffect(() => {
    if (miningMode !== 'cloud' || !adminToken) return;
    const sendHeartbeat = () => {
      fetch('/api/vps/cloud-heartbeat', {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d?.summary) setVpsSummary(d.summary as VpsPublicSummaryState);
        })
        .catch(() => {});
    };
    sendHeartbeat();
    const hbId = window.setInterval(sendHeartbeat, 60_000);
    return () => window.clearInterval(hbId);
  }, [miningMode, adminToken]);

  useEffect(() => {
    sessionIdRef.current = sessionId;
  }, [sessionId]);

  useEffect(() => {
    activeHeaderRef.current = headerHex;
  }, [headerHex]);

  const addLog = useCallback((kind: PoolLogItem['kind'], message: string) => {
    const time = new Date().toTimeString().slice(0, 8);
    setPoolLogs((prev) => [{ id: `${Date.now()}-${Math.random()}`, time, kind, message }, ...prev.slice(0, 49)]);
  }, []);

  // Battery API
  useEffect(() => {
    const nav = navigator as Navigator & { getBattery?: () => Promise<BatteryLike> };
    if (!nav.getBattery) return;
    let bat: BatteryLike | null = null;
    const sync = () => {
      if (!bat) return;
      setBatteryLevel(Math.round(bat.level * 100));
      setIsCharging(bat.charging);
    };
    nav
      .getBattery()
      .then((b) => {
        bat = b;
        sync();
        b.addEventListener('levelchange', sync);
        b.addEventListener('chargingchange', sync);
      })
      .catch(() => {});
    return () => {
      if (bat) {
        bat.removeEventListener('levelchange', sync);
        bat.removeEventListener('chargingchange', sync);
      }
    };
  }, []);

  // Screen WakeLock + automatic re-acquire on Android visibility return
  useEffect(() => {
    const acquire = async () => {
      if (!isMining || !keepAwake || !('wakeLock' in navigator)) return;
      try {
        wakeLockRef.current = await navigator.wakeLock.request('screen');
      } catch {
        // ignore
      }
    };
    const release = async () => {
      if (wakeLockRef.current) {
        try {
          await wakeLockRef.current.release();
        } catch {
          // ignore
        }
        wakeLockRef.current = null;
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && isMining && keepAwake) {
        void acquire();
      }
    };
    if (isMining && keepAwake) {
      void acquire();
      document.addEventListener('visibilitychange', onVisibility);
    } else {
      void release();
    }
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      void release();
    };
  }, [isMining, keepAwake]);

  // Silent Background Keep-Alive (AudioContext + Web Lock) so mobile OS doesn't suspend mining
  const stopBgKeepAlive = useCallback(() => {
    if (audioOscRef.current) {
      try {
        audioOscRef.current.stop();
        audioOscRef.current.disconnect();
      } catch {
        // ignore
      }
      audioOscRef.current = null;
    }
    if (audioCtxRef.current) {
      try {
        void audioCtxRef.current.close();
      } catch {
        // ignore
      }
      audioCtxRef.current = null;
    }
    if (bgLockAbortRef.current) {
      try {
        bgLockAbortRef.current.abort();
      } catch {
        // ignore
      }
      bgLockAbortRef.current = null;
    }
  }, []);

  const ensureBgKeepAlive = useCallback(() => {
    if (!neverDisconnectRef.current) return;
    if (typeof window !== 'undefined' && !audioCtxRef.current) {
      try {
        const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (Ctx) {
          const ctx = new Ctx();
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.frequency.value = 1;
          gain.gain.value = 0.00001;
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start();
          if (ctx.state === 'suspended') {
            void ctx.resume().catch(() => {});
          }
          audioCtxRef.current = ctx;
          audioOscRef.current = osc;
        }
      } catch {
        // ignore
      }
    }
    if (typeof navigator !== 'undefined' && 'locks' in navigator && !bgLockAbortRef.current) {
      try {
        const ac = new AbortController();
        bgLockAbortRef.current = ac;
        void navigator.locks
          .request('armhash-mining-keepalive', { signal: ac.signal }, () => new Promise(() => {}))
          .catch(() => {});
      } catch {
        // ignore
      }
    }
  }, []);

  useEffect(() => {
    if (isMining && neverDisconnect) {
      ensureBgKeepAlive();
    } else {
      stopBgKeepAlive();
    }
    return () => {
      stopBgKeepAlive();
    };
  }, [isMining, neverDisconnect, ensureBgKeepAlive, stopBgKeepAlive]);

  const stopWorkers = useCallback(() => {
    workersRef.current.forEach((w) => {
      w.postMessage({ type: 'stop' });
      w.terminate();
    });
    workersRef.current = [];
    ratesRef.current.clear();
    pendingHashesRef.current = 0;
    hashrateRef.current = 0;
    setHashrate(0);
  }, []);

  useEffect(() => {
    if (isMining && pauseLowBat && batteryLevel !== null && !isCharging && batteryLevel < 25) {
      stopWorkers();
      setIsMining(false);
      setPausedByBat(true);
      addLog('info', `Proteção de bateria ativada (${batteryLevel}% fora do carregador) — mineração pausada até >= 28% ou conectar carregador.`);
    }
  }, [isMining, pauseLowBat, batteryLevel, isCharging, stopWorkers, addLog]);

  const batteryDutyCap = useMemo(() => {
    if (!autoThermalGuard || isCharging || batteryLevel === null) return 100;
    if (batteryLevel <= 35) return 60;
    if (batteryLevel <= 50) return 75;
    return 100;
  }, [autoThermalGuard, isCharging, batteryLevel]);

  const effectiveDutyCycle = useMemo(() => {
    const capped = Math.min(dutyCycle, batteryDutyCap);
    if (!autoThermalGuard || thermalLevel === 0) return capped;
    if (thermalLevel === 2) return Math.max(25, capped - 25);
    return Math.max(35, capped - 12);
  }, [autoThermalGuard, thermalLevel, dutyCycle, batteryDutyCap]);

  const startMining = useCallback(
    (opts?: {
      algorithmOverride?: MiningAlgorithm;
      jobOverride?: StratumJobState;
      threadsOverride?: number;
    }) => {
      stopWorkers();
      setPausedByBat(false);

      const algoToUse = opts?.algorithmOverride ?? algorithm;
      const activeJob = opts?.jobOverride ?? (connected && stratumJob ? stratumJob : null);
      const targetBits = activeJob ? difficultyToZeroBits(activeJob.difficulty, algoToUse) : localDiff;
      const poolDifficulty = activeJob ? activeJob.difficulty : 0;
      const activeHeader = activeJob ? activeJob.headerHex : headerHex;
      const activeJobId = activeJob ? activeJob.jobId : jobId;
      activeHeaderRef.current = activeHeader;
      const requestedThreads = opts?.threadsOverride ?? threads;
      const n = Math.max(1, Math.min(hw.cores, requestedThreads));

      msPerHashRef.current.clear();
      baselineMsPerHashRef.current = null;
      throttleStrikesRef.current = 0;
      coolRecoverStrikesRef.current = 0;
      miningStartedAtRef.current = Date.now();
      setThermalLevel(0);

      const list: Worker[] = [];
      for (let i = 0; i < n; i++) {
        const w = new Worker(new URL('./workers/miner.worker.ts', import.meta.url), {
          type: 'module',
        });
        w.onerror = (err) => {
          addLog('error', `Worker #${i} falhou: ${err.message || 'erro de execução'}`);
        };
        w.onmessage = (ev) => {
          const msg = ev.data;
          if (!msg) return;
          if (msg.type === 'stats') {
            if (typeof msg.wasmActive === 'boolean') workerMetaRef.current.wasmActive = msg.wasmActive;
            if (typeof msg.simdActive === 'boolean') workerMetaRef.current.simdActive = msg.simdActive;
            if (typeof msg.cacheMb === 'number' && msg.cacheMb > 0) {
              workerMetaRef.current.cacheMb = msg.cacheMb;
            }
            if (typeof msg.memoryGuardActive === 'boolean') {
              workerMetaRef.current.memoryGuardActive = msg.memoryGuardActive;
            }
            ratesRef.current.set(msg.workerId, Number(msg.hashrate ?? 0));
            if (typeof msg.msPerHash === 'number' && Number.isFinite(msg.msPerHash) && msg.msPerHash > 0) {
              msPerHashRef.current.set(msg.workerId, msg.msPerHash);
            }
            pendingHashesRef.current += Number(msg.hashes ?? 0);
          } else if (msg.type === 'share') {
            const sid = sessionIdRef.current;
            const time = new Date().toTimeString().slice(0, 8);
            const canSubmit = Boolean(sid && ALGORITHM_SPECS[msg.algorithm as MiningAlgorithm]?.stratumReady);
            const proofHeaderHex =
              typeof msg.headerHex === 'string' && msg.headerHex.length > 0
                ? msg.headerHex
                : activeHeaderRef.current;
            setProofs((prev) => [
              {
                id: `${Date.now()}-${msg.nonceHex}`,
                time,
                algorithm: msg.algorithm,
                jobId: msg.jobId,
                headerHex: proofHeaderHex,
                nonce: msg.nonce,
                nonceHex: msg.nonceHex,
                digestHex: msg.digestHex,
                zeroBits: msg.leadingZeroBits,
                status: canSubmit ? 'submitted' : 'local',
              },
              ...prev.slice(0, 39),
            ]);

            if (canSubmit && sid) {
              fetch('/api/stratum/submit', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  sessionId: sid,
                  jobId: msg.jobId,
                  extranonce2: msg.extranonce2 ?? '00000001',
                  ntime: msg.ntime ?? '',
                  nonceHex: msg.nonceHex,
                }),
              })
                .then(() => addLog('info', `Share submetido: nonce=${msg.nonceHex}`))
                .catch(() => addLog('error', `Erro ao enviar share nonce=${msg.nonceHex}`));
            } else {
              const nextH = blockHeightRef.current + 1;
              blockHeightRef.current = nextH;
              const nextBlk = createBlockHeader(nextH, localDiff);
              activeHeaderRef.current = nextBlk.headerHex;
              setBlockHeight(nextH);
              setHeaderHex(nextBlk.headerHex);
              setJobId(nextBlk.jobId);
              workersRef.current.forEach((wk) => {
                wk.postMessage({
                  type: 'config',
                  headerHex: nextBlk.headerHex,
                  jobId: nextBlk.jobId,
                });
              });
            }
          }
        };

        const navMem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
        const perfMem = (performance as Performance & { memory?: { jsHeapSizeLimit?: number; usedJSHeapSize?: number } }).memory;
        const freeHeapMbHint =
          perfMem?.jsHeapSizeLimit && perfMem?.usedJSHeapSize !== undefined
            ? Math.max(16, Math.round((perfMem.jsHeapSizeLimit - perfMem.usedJSHeapSize) / (1024 * 1024)))
            : undefined;

        w.postMessage({
          type: 'start',
          workerId: i,
          algorithm: algoToUse,
          headerHex: activeHeader,
          targetZeroBits: targetBits,
          poolDifficulty,
          startNonce: i,
          stride: n,
          dutyCycle: effectiveDutyCycle,
          useRamCache,
          deviceMemoryGb: typeof navMem === 'number' ? navMem : undefined,
          freeHeapMbHint,
          startDelayMs: i * 7,
          hidden: typeof document !== 'undefined' ? document.hidden : false,
          jobId: activeJobId,
          extranonce2: activeJob?.extranonce2 ?? '00000001',
          ntime: activeJob?.ntime ?? '',
        });
        list.push(w);
      }

      workersRef.current = list;
      setIsMining(true);
      wasMiningBeforeDropRef.current = true;
      ensureBgKeepAlive();
    },
    [
      stopWorkers,
      connected,
      stratumJob,
      localDiff,
      headerHex,
      jobId,
      hw.cores,
      threads,
      algorithm,
      effectiveDutyCycle,
      useRamCache,
      addLog,
      ensureBgKeepAlive,
    ]
  );

  const stopMining = useCallback(() => {
    wasMiningBeforeDropRef.current = false;
    stopWorkers();
    setIsMining(false);
    setThermalLevel(0);
    stopBgKeepAlive();
  }, [stopWorkers, stopBgKeepAlive]);

  // Auto-shutdown unconfigured local test mining (no pool/wallet connected) after 10 minutes idle
  useEffect(() => {
    if (!isMining || connected) return;
    const timer = window.setTimeout(() => {
      stopMining();
      addLog('info', 'Mineração local sem pool/carteira configurada desligada automaticamente após 10 min.');
    }, 600_000);
    return () => window.clearTimeout(timer);
  }, [isMining, connected, stopMining, addLog]);

  useEffect(() => {
    if (!isMining) return;
    const targetBits = connected && stratumJob ? difficultyToZeroBits(stratumJob.difficulty, algorithm) : localDiff;
    const poolDifficulty = connected && stratumJob ? stratumJob.difficulty : 0;
    workersRef.current.forEach((w, idx) => {
      const workerDuty =
        autoThermalGuard && thermalLevel === 2 && idx % 2 === 1
          ? Math.max(20, effectiveDutyCycle - 12)
          : effectiveDutyCycle;
      w.postMessage({
        type: 'config',
        dutyCycle: workerDuty,
        targetZeroBits: targetBits,
        poolDifficulty,
      });
    });
  }, [effectiveDutyCycle, autoThermalGuard, thermalLevel, localDiff, isMining, connected, stratumJob, algorithm]);

  useEffect(() => {
    if (!isMining) return;
    workersRef.current.forEach((w) => {
      w.postMessage({
        type: 'config',
        useRamCache,
      });
    });
  }, [isMining, useRamCache]);

  useEffect(() => {
    if (!isMining) return;
    const syncVisibility = () => {
      const isHidden = document.hidden;
      workersRef.current.forEach((w) => {
        w.postMessage({ type: 'config', hidden: isHidden });
      });
    };
    document.addEventListener('visibilitychange', syncVisibility);
    return () => document.removeEventListener('visibilitychange', syncVisibility);
  }, [isMining]);

  useEffect(() => {
    if (pausedByBat && (isCharging || (batteryLevel !== null && batteryLevel >= 28))) {
      setPausedByBat(false);
      addLog('info', 'Bateria restabelecida — retomando mineração automaticamente.');
      startMining();
    }
  }, [pausedByBat, isCharging, batteryLevel, addLog, startMining]);

  // 2-Stage Adaptive Thermal Governor: monitors ms/hash drift for Android SoC throttling
  useEffect(() => {
    if (!isMining || !autoThermalGuard) {
      setThermalLevel(0);
      return;
    }
    const id = window.setInterval(() => {
      if (msPerHashRef.current.size === 0) return;
      let sum = 0;
      msPerHashRef.current.forEach((v) => {
        sum += v;
      });
      const avgMs = sum / msPerHashRef.current.size;
      const elapsedMs = Date.now() - miningStartedAtRef.current;

      if (elapsedMs < 8000) {
        baselineMsPerHashRef.current =
          baselineMsPerHashRef.current === null
            ? avgMs
            : baselineMsPerHashRef.current * 0.7 + avgMs * 0.3;
        return;
      }

      const base = baselineMsPerHashRef.current;
      if (!base || base <= 0) {
        baselineMsPerHashRef.current = avgMs;
        return;
      }

      if (avgMs > base * 1.25) {
        throttleStrikesRef.current += 1;
        coolRecoverStrikesRef.current = 0;
        if (throttleStrikesRef.current >= 2 && thermalLevel < 2) {
          setThermalLevel(2);
          addLog('info', 'Aquecimento severo detectado — ativando Estágio 2 de resfriamento (micro-rajadas + alívio de threads).');
        }
      } else if (avgMs > base * 1.12) {
        throttleStrikesRef.current += 1;
        coolRecoverStrikesRef.current = 0;
        if (throttleStrikesRef.current >= 2 && thermalLevel === 0) {
          setThermalLevel(1);
          addLog('info', 'Throttling térmico leve detectado — reduzindo duty-cycle em 12% para resfriar o SoC.');
        }
      } else if (avgMs < base * 1.08) {
        throttleStrikesRef.current = 0;
        if (thermalLevel > 0) {
          coolRecoverStrikesRef.current += 1;
          if (coolRecoverStrikesRef.current >= 6) {
            const nextLevel = (thermalLevel - 1) as 0 | 1;
            setThermalLevel(nextLevel);
            coolRecoverStrikesRef.current = 0;
            addLog(
              'info',
              nextLevel === 0
                ? 'Temperatura estabilizada — restaurando velocidade configurada.'
                : 'Temperatura melhorou — reduzindo resfriamento para Estágio 1.'
            );
          }
        } else {
          baselineMsPerHashRef.current = base * 0.92 + avgMs * 0.08;
        }
      }
    }, 1500);
    return () => window.clearInterval(id);
  }, [isMining, autoThermalGuard, thermalLevel, addLog]);

  const spec = ALGORITHM_SPECS[algorithm];
  const estWatts = useMemo(
    () => (isMining ? Number((threads * spec.wattsPerThread * (effectiveDutyCycle / 100)).toFixed(2)) : 0),
    [isMining, threads, spec.wattsPerThread, effectiveDutyCycle]
  );
  const efficiencyHpW = isMining && estWatts > 0 ? hashrate / estWatts : 0;

  useEffect(() => {
    if (!isMining) return;
    const id = window.setInterval(() => {
      let sum = 0;
      ratesRef.current.forEach((v) => {
        sum += v;
      });
      hashrateRef.current = sum;
      setHashrate(sum);
      const pending = pendingHashesRef.current;
      if (pending > 0) {
        pendingHashesRef.current = 0;
        setTotalHashes((prev) => prev + pending);
      }
      const meta = workerMetaRef.current;
      setWasmActive((prev) => (prev === meta.wasmActive ? prev : meta.wasmActive));
      setSimdActive((prev) => (prev === meta.simdActive ? prev : meta.simdActive));
      setCacheMbPerThread((prev) => (prev === meta.cacheMb ? prev : meta.cacheMb));
      setMemoryGuardActive((prev) => (prev === meta.memoryGuardActive ? prev : meta.memoryGuardActive));
      setElapsedSec((s) => s + 1);
      setSamples((prev) => [...prev, { ts: Date.now(), hps: sum }].slice(-60));
    }, 1000);
    return () => window.clearInterval(id);
  }, [isMining]);

  useEffect(() => {
    return () => {
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      stopWorkers();
      if (esRef.current) {
        esRef.current.close();
        esRef.current = null;
      }
      if (sessionIdRef.current) {
        fetch('/api/stratum/disconnect', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId: sessionIdRef.current }),
          keepalive: true,
        }).catch(() => {});
        sessionIdRef.current = null;
      }
    };
  }, [stopWorkers]);

  const handleSelectAlgorithm = (next: MiningAlgorithm) => {
    setAlgorithm(next);
    if (!connected) {
      const isYp = next === 'yespower_advc' || next === 'yespower_sugar' || next === 'yespower_arm';
      setLocalDiff(isYp ? 7 : 15);
    }
    if (isMining) {
      stopWorkers();
      setIsMining(false);
    }
  };

  const handleSelectPower = (mode: PowerProfileId) => {
    setPowerProfile(mode);
    const p = POWER_PROFILES[mode];
    setDutyCycle(p.dutyCycle);
    setThreads(recommendThreadsForProfile(hw.cores, hw.isAndroid, mode, hw.deviceMemoryGb, algorithm));
  };

  const connectStratumRef = useRef<(override?: StratumConnectOverride) => Promise<void>>(async () => {});

  const scheduleAutoReconnect = useCallback(
    (reason: string, immediate = false) => {
      if (manualDisconnectRef.current || !lastConnectConfigRef.current) return;
      if (!neverDisconnectRef.current && reconnectAttemptsRef.current >= 5) {
        setReconnecting(false);
        return;
      }
      if (reconnectTimerRef.current !== null) {
        if (!immediate) return;
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      reconnectAttemptsRef.current += 1;
      const cappedAttempt = Math.min(8, reconnectAttemptsRef.current);
      const delayMs = immediate ? 400 : Math.min(15000, 2000 * cappedAttempt);
      setReconnecting(true);
      addLog('info', `${reason} Reconectando automaticamente em ${Math.max(1, Math.round(delayMs / 1000))}s...`);
      reconnectTimerRef.current = window.setTimeout(() => {
        reconnectTimerRef.current = null;
        if (!manualDisconnectRef.current && lastConnectConfigRef.current) {
          void connectStratumRef.current({
            ...lastConnectConfigRef.current,
            autoStartMining: wasMiningBeforeDropRef.current || isMiningRef.current || Boolean(lastConnectConfigRef.current.autoStartMining),
          });
        }
      }, delayMs);
    },
    [addLog]
  );

  const connectStratum = async (override?: StratumConnectOverride) => {
    const targetHost = (override?.host ?? stratumHost).trim();
    const targetPort = (override?.port ?? stratumPort).trim();
    const targetWorker = (override?.worker ?? stratumWorker).trim();
    const targetPass = override?.password ?? stratumPass;
    const targetAlgo: MiningAlgorithm =
      override?.algorithm ?? (algorithm === 'blake3_eco' ? 'yespower_advc' : algorithm);

    if (override?.host !== undefined) setStratumHost(override.host);
    if (override?.port !== undefined) setStratumPort(override.port);
    if (override?.worker !== undefined) setStratumWorker(override.worker);
    if (override?.password !== undefined) setStratumPass(override.password);

    if (!targetHost) {
      setPoolError('Informe o host do pool Stratum (ex: yespowerADVC.na.mine.zpool.ca).');
      return;
    }
    if (!targetWorker || targetWorker.includes('SeuEnderecoAqui')) {
      setPoolError('Informe o endereço da sua carteira real antes de conectar ao pool.');
      return;
    }

    if (esRef.current) {
      esRef.current.close();
      esRef.current = null;
    }
    if (sessionIdRef.current) {
      fetch('/api/stratum/disconnect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: sessionIdRef.current }),
      }).catch(() => {});
      sessionIdRef.current = null;
    }

    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    manualDisconnectRef.current = false;
    lastConnectConfigRef.current = {
      host: targetHost,
      port: targetPort,
      worker: targetWorker,
      password: targetPass,
      algorithm: targetAlgo,
      autoStartMining: override?.autoStartMining ?? true,
    };

    setPoolError(null);
    setSubscribed(false);
    setAuthorized(false);
    if (!override?.autoStartMining) {
      setAcceptedCount(0);
      setRejectedCount(0);
    }
    setStratumJob(null);
    authLoggedRef.current = null;
    pendingAlgoRef.current = targetAlgo;
    pendingAutoStartRef.current = Boolean(override?.autoStartMining);

    if (algorithm !== targetAlgo) {
      setAlgorithm(targetAlgo);
    }

    setConnecting(true);
    try {
      const resp = await fetch('/api/stratum/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          host: targetHost,
          port: Number(targetPort) || 3333,
          worker: targetWorker,
          password: targetPass,
          algorithm: targetAlgo,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        pendingAutoStartRef.current = false;
        setPoolError(data.error ?? 'Falha ao conectar.');
        setConnecting(false);
        if (neverDisconnectRef.current && !manualDisconnectRef.current) {
          scheduleAutoReconnect(data.error ?? 'Falha ao conectar.');
        }
        return;
      }
      reconnectAttemptsRef.current = 0;
      setReconnecting(false);
      const sid = String(data.sessionId);
      sessionIdRef.current = sid;
      setSessionId(sid);
      setConnected(true);
      setStratumHost(String(data.host ?? targetHost));
      setStratumPort(String(data.port ?? targetPort));
      addLog('info', `Socket TCP conectado em ${data.host}:${data.port} (${ALGORITHM_SPECS[targetAlgo].shortName})`);

      const es = new EventSource(`/api/stratum/stream?sessionId=${encodeURIComponent(sid)}`);
      esRef.current = es;

      const safeParseJson = <T,>(raw: string): T | null => {
        try {
          return JSON.parse(raw) as T;
        } catch {
          return null;
        }
      };

      es.addEventListener('status', (ev) => {
        const p = safeParseJson<{
          connected?: boolean;
          reconnecting?: boolean;
          subscribed?: boolean;
          authorized?: boolean;
          authResolved?: boolean;
          authError?: string | null;
          reason?: string;
        }>((ev as MessageEvent).data);
        if (!p) return;
        if (p.connected === false) {
          pendingAutoStartRef.current = false;
          setConnected(false);
          setSubscribed(false);
          setAuthorized(false);
          setSessionId(null);
          sessionIdRef.current = null;
          setPoolError(p.reason ?? 'Desconectado pelo pool.');
          addLog('error', p.reason ?? 'Desconectado.');
          es.close();
          scheduleAutoReconnect('Conexão encerrada.');
          return;
        }
        setReconnecting(Boolean(p.reconnecting));
        if (typeof p.subscribed === 'boolean') setSubscribed(p.subscribed);
        if (typeof p.authorized === 'boolean') {
          setAuthorized(p.authorized);
          if ((p.authResolved || p.authorized) && authLoggedRef.current !== p.authorized) {
            authLoggedRef.current = p.authorized;
            if (p.authorized) {
              addLog('accepted', 'Worker autorizado pelo pool.');
            } else {
              const reason = p.authError ? ` (${p.authError})` : '';
              setPoolError(`Autorização recusada pelo pool${reason}. Verifique o endereço da carteira.`);
              addLog('error', `Autorização recusada pelo pool${reason}.`);
            }
          }
        }
      });

      es.addEventListener('difficulty', (ev) => {
        const p = safeParseJson<{ difficulty?: number }>((ev as MessageEvent).data);
        if (!p || typeof p.difficulty !== 'number') return;
        const nextDiff = p.difficulty;
        addLog('info', `Dificuldade do pool: ${nextDiff}`);
        setStratumJob((prev) => (prev ? { ...prev, difficulty: nextDiff } : prev));
        if (workersRef.current.length > 0) {
          workersRef.current.forEach((wk) => {
            wk.postMessage({
              type: 'config',
              poolDifficulty: nextDiff,
              targetZeroBits: difficultyToZeroBits(nextDiff, pendingAlgoRef.current),
            });
          });
        }
      });

      es.addEventListener('job', (ev) => {
        const job = safeParseJson<StratumJobState>((ev as MessageEvent).data);
        if (!job) return;
        setStratumJob(job);
        activeHeaderRef.current = job.headerHex;
        setHeaderHex(job.headerHex);
        setJobId(job.jobId);
        addLog('job', `Novo trabalho recebido: ${job.jobId} (diff=${job.difficulty})`);

        if (pendingAutoStartRef.current) {
          pendingAutoStartRef.current = false;
          const algo = pendingAlgoRef.current;
          setAlgorithm(algo);
          startMining({ algorithmOverride: algo, jobOverride: job });
          addLog('info', `Workers ${ALGORITHM_SPECS[algo].shortName} iniciados com o job do pool.`);
        } else if (workersRef.current.length > 0) {
          workersRef.current.forEach((wk) => {
            wk.postMessage({
              type: 'config',
              headerHex: job.headerHex,
              jobId: job.jobId,
              extranonce2: job.extranonce2,
              ntime: job.ntime,
              poolDifficulty: job.difficulty,
              targetZeroBits: difficultyToZeroBits(job.difficulty, pendingAlgoRef.current),
            });
          });
        }
      });

      es.addEventListener('share_result', (ev) => {
        const r = safeParseJson<{
          accepted?: boolean;
          nonceHex?: string;
          jobId?: string;
          error?: string | null;
        }>((ev as MessageEvent).data);
        if (!r) return;
        if (r.accepted) {
          setAcceptedCount((c) => c + 1);
        } else {
          setRejectedCount((c) => c + 1);
        }
        addLog(r.accepted ? 'accepted' : 'rejected', r.accepted ? `Share ACEITO (${r.nonceHex})` : `Share rejeitado: ${r.error ?? 'inválido'}`);
        setProofs((prev) =>
          prev.map((row) =>
            row.nonceHex === r.nonceHex && row.jobId === r.jobId
              ? { ...row, status: r.accepted ? 'accepted' : 'rejected' }
              : row
          )
        );
      });

      es.onerror = () => {
        if (sessionIdRef.current === sid) {
          fetch('/api/stratum/disconnect', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sessionId: sid }),
            keepalive: true,
          }).catch(() => {});
          setConnected(false);
          setSubscribed(false);
          setAuthorized(false);
          setSessionId(null);
          sessionIdRef.current = null;
          es.close();
          setPoolError('Conexão SSE com o servidor de pool foi interrompida.');
          addLog('error', 'Stream de eventos Stratum interrompido.');
          scheduleAutoReconnect('Stream SSE caiu.');
        }
      };
    } catch {
      pendingAutoStartRef.current = false;
      setPoolError('Não foi possível conectar ao pool Stratum.');
      if (neverDisconnectRef.current && !manualDisconnectRef.current) {
        scheduleAutoReconnect('Erro de rede ao conectar.');
      }
    } finally {
      setConnecting(false);
    }
  };
  connectStratumRef.current = connectStratum;

  // Global Keep-Alive Watchers: recover immediately on network/visibility return & ping server every 20s
  useEffect(() => {
    const tryImmediateRecovery = (label: string) => {
      if (manualDisconnectRef.current || !lastConnectConfigRef.current || !neverDisconnectRef.current) return;
      if (!connectedRef.current && !connectingRef.current) {
        scheduleAutoReconnect(label, true);
      }
    };

    const onOnline = () => tryImmediateRecovery('Rede restabelecida.');
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        tryImmediateRecovery('Tela reativada.');
      }
    };

    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisible);

    const heartbeat = window.setInterval(() => {
      if (!neverDisconnectRef.current || manualDisconnectRef.current) return;
      const sid = sessionIdRef.current;
      if (!sid) {
        if (lastConnectConfigRef.current && !connectedRef.current && !connectingRef.current) {
          scheduleAutoReconnect('Sessão inativa.', true);
        }
        return;
      }
      fetch(`/api/stratum/ping?sessionId=${encodeURIComponent(sid)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d && !d.active && sessionIdRef.current === sid && !manualDisconnectRef.current) {
            if (esRef.current) {
              esRef.current.close();
              esRef.current = null;
            }
            sessionIdRef.current = null;
            setSessionId(null);
            setConnected(false);
            setSubscribed(false);
            setAuthorized(false);
            scheduleAutoReconnect('Sessão expirou no servidor.', true);
          }
        })
        .catch(() => {
          // ignore transient offline ping failure; SSE onerror or next tick handles recovery
        });
    }, 20_000);

    return () => {
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisible);
      window.clearInterval(heartbeat);
    };
  }, [scheduleAutoReconnect]);

  const disconnectStratum = async () => {
    manualDisconnectRef.current = true;
    if (!forceAutoConnect) {
      setResumeStratum(false);
    }
    lastConnectConfigRef.current = null;
    setReconnecting(false);
    setPoolError(null);
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    pendingAutoStartRef.current = false;
    if (esRef.current) {
      esRef.current.close();
      esRef.current = null;
    }
    const sid = sessionIdRef.current ?? sessionId;
    if (sid) {
      await fetch('/api/stratum/disconnect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: sid }),
      }).catch(() => {});
    }
    sessionIdRef.current = null;
    setSessionId(null);
    setConnected(false);
    setSubscribed(false);
    setAuthorized(false);
    setStratumJob(null);
    addLog('info', 'Desconectado manualmente pelo usuário.');
  };

  const selectedZpoolCoin = useMemo(
    () => ZPOOL_COINS.find((c) => c.code === zCoin) ?? ZPOOL_COINS[0],
    [zCoin]
  );

  const checkZpoolWallet = useCallback(async (addrOverride?: string) => {
    const rawWorker = stratumWorker.trim();
    const hostLower = stratumHost.toLowerCase();
    const stripWorkerSuffix = (val: string) => {
      const dotIdx = val.indexOf('.');
      return dotIdx > 15 ? val.slice(0, dotIdx).trim() : val.trim();
    };
    const nowLabel = () => new Date().toLocaleTimeString('pt-BR', { hour12: false });

    setZLoading(true);
    setZError(null);
    try {
      if (!addrOverride && hostLower.includes('unmineable') && rawWorker.includes(':')) {
        const colonIdx = rawWorker.indexOf(':');
        const coin = rawWorker.slice(0, colonIdx).trim().toUpperCase();
        const addr = stripWorkerSuffix(rawWorker.slice(colonIdx + 1));
        if (!coin || !addr) {
          setZError('Informe sua carteira no formato MOEDA:ENDEREÇO para atualizar o saldo.');
          return;
        }
        const resp = await fetch(
          `/api/pool/unmineable/${encodeURIComponent(coin)}/${encodeURIComponent(addr)}`,
          { cache: 'no-store' }
        );
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) {
          setZError(data.error ?? 'Falha ao consultar saldo no unMineable.');
          return;
        }
        const unpaidVal = Number(data.balance ?? 0) || 0;
        const paidVal = Number(data.paid ?? 0) || 0;
        setZWallet({
          currency: coin,
          unsold: 0,
          unpaid: unpaidVal,
          balance: paidVal,
          total: unpaidVal + paidVal,
          paid24h: Number(data.past_24h ?? 0) || 0,
          hasActivity: true,
          checkedAt: nowLabel(),
        });
        return;
      }

      if (!addrOverride && hostLower.includes('luckpool')) {
        const addr = stripWorkerSuffix(rawWorker || zAddress);
        if (!addr) {
          setZError('Informe o endereço da carteira Verus (R...) para atualizar o saldo.');
          return;
        }
        const resp = await fetch(`/api/pool/verus-miner/${encodeURIComponent(addr)}`, {
          cache: 'no-store',
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) {
          setZError(data.error ?? 'Endereço sem atividade registrada ainda no Luckpool.');
          return;
        }
        const bal = Number(data.balance ?? 0) || 0;
        const imm = Number(data.immature ?? 0) || 0;
        const paid = Number(data.paid ?? 0) || 0;
        setZWallet({
          currency: 'VRSC',
          unsold: 0,
          unpaid: imm,
          balance: bal,
          total: bal + paid,
          paid24h: 0,
          hasActivity: true,
          checkedAt: nowLabel(),
        });
        return;
      }

      const cleanAddr = stripWorkerSuffix(addrOverride ?? (zAddress.trim() || rawWorker));
      if (!cleanAddr) {
        setZError('Informe o endereço da sua carteira para consultar o saldo.');
        return;
      }
      const resp = await fetch(`/api/pool/zpool-wallet/${encodeURIComponent(cleanAddr)}`, {
        cache: 'no-store',
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setZError(data.error ?? 'Falha ao consultar Zpool.');
      } else {
        setZWallet({
          ...data,
          checkedAt: nowLabel(),
        });
      }
    } catch {
      setZError('Erro de conexão ao consultar carteira no pool.');
    } finally {
      setZLoading(false);
    }
  }, [zAddress, stratumWorker, stratumHost]);

  useEffect(() => {
    if (!connected || (!zAddress.trim() && !stratumWorker.trim())) return;
    void checkZpoolWallet();
    const id = window.setInterval(() => {
      void checkZpoolWallet();
    }, 45_000);
    return () => window.clearInterval(id);
  }, [connected, zAddress, stratumWorker, checkZpoolWallet]);

  const getZpoolDiffParam = useCallback(
    (threadCount: number) => (hw.isAndroid || threadCount <= 4 ? '0.002' : '0.005'),
    [hw.isAndroid]
  );

  const zpoolLeaderInfo = useMemo(() => {
    const { advc, sugar } = zpoolEstimateBtcPerKhDay;
    if (advc <= 0 && sugar <= 0) return null;
    if (sugar > advc * 1.01) {
      const pct = advc > 0 ? Math.round(((sugar - advc) / advc) * 100) : 0;
      return { bestAlgo: 'yespower_sugar' as MiningAlgorithm, label: 'YespowerSUGAR', pct };
    }
    const pct = sugar > 0 ? Math.round(((advc - sugar) / sugar) * 100) : 0;
    return { bestAlgo: 'yespower_advc' as MiningAlgorithm, label: 'YespowerADVC', pct };
  }, [zpoolEstimateBtcPerKhDay]);

  const connectZpoolAndMine = () => {
    const check = validateZpoolWalletAddress(zCoin, zAddress);
    if (!check.valid) {
      setZError(check.error ?? 'Endereço de carteira inválido.');
      walletInputRef.current?.focus();
      return;
    }
    setZError(null);
    const isAutoConverted = selectedZpoolCoin.code !== 'ADVC' && selectedZpoolCoin.code !== 'SUGAR';
    const preferSugar =
      isAutoConverted &&
      autoProfitSwitch &&
      zpoolEstimateBtcPerKhDay.sugar > 0 &&
      zpoolEstimateBtcPerKhDay.sugar > zpoolEstimateBtcPerKhDay.advc * 1.05;
    const targetHost = preferSugar ? 'yespowerSUGAR.na.mine.zpool.ca' : selectedZpoolCoin.host;
    const targetPort = preferSugar ? '6241' : selectedZpoolCoin.port;
    const targetAlgo: MiningAlgorithm = preferSugar ? 'yespower_sugar' : selectedZpoolCoin.algo;
    if (isAutoConverted && autoProfitSwitch && (zpoolEstimateBtcPerKhDay.advc > 0 || zpoolEstimateBtcPerKhDay.sugar > 0)) {
      lastProfitSwitchAtRef.current = Date.now();
      addLog(
        'info',
        `Auto-Lucro Zpool: ${preferSugar ? 'YespowerSUGAR' : 'YespowerADVC'} selecionado automaticamente por maior rendimento atual.`
      );
    }
    const diffParam = getZpoolDiffParam(threads);
    const zpoolPassword = `c=${selectedZpoolCoin.code},d=${diffParam}`;
    void connectStratum({
      host: targetHost,
      port: targetPort,
      worker: check.clean,
      password: zpoolPassword,
      algorithm: targetAlgo,
      autoStartMining: true,
    });
  };

  // Continuous Live Zpool Auto-Profitability Switcher (when mining auto-converted coins on Zpool)
  useEffect(() => {
    if (!connected || !isMining || !autoProfitSwitch || connecting || reconnecting) return;
    if (!stratumHost.toLowerCase().includes('zpool.ca')) return;
    if (selectedZpoolCoin.code === 'ADVC' || selectedZpoolCoin.code === 'SUGAR') return;

    const { advc, sugar } = zpoolEstimateBtcPerKhDay;
    if (advc <= 0 || sugar <= 0) return;

    const now = Date.now();
    if (now - lastProfitSwitchAtRef.current < 180_000) return;

    let nextAlgo: MiningAlgorithm | null = null;
    let nextHost = '';
    let nextPort = '';
    let gainPct = 0;

    if (algorithm === 'yespower_advc' && sugar > advc * 1.06) {
      nextAlgo = 'yespower_sugar';
      nextHost = 'yespowerSUGAR.na.mine.zpool.ca';
      nextPort = '6241';
      gainPct = Math.round(((sugar - advc) / advc) * 100);
    } else if (algorithm === 'yespower_sugar' && advc > sugar * 1.06) {
      nextAlgo = 'yespower_advc';
      nextHost = 'yespowerADVC.na.mine.zpool.ca';
      nextPort = '6248';
      gainPct = Math.round(((advc - sugar) / sugar) * 100);
    }

    if (!nextAlgo || !stratumWorker.trim()) return;
    lastProfitSwitchAtRef.current = now;
    const diffParam = getZpoolDiffParam(threads);
    const zpoolPassword = `c=${selectedZpoolCoin.code},d=${diffParam}`;
    addLog(
      'info',
      `[Auto-Lucro] ${nextAlgo === 'yespower_sugar' ? 'YespowerSUGAR' : 'YespowerADVC'} pagando +${gainPct}% agora — alternando Stratum sem perder sessão.`
    );
    void connectStratumRef.current({
      host: nextHost,
      port: nextPort,
      worker: stratumWorker,
      password: zpoolPassword,
      algorithm: nextAlgo,
      autoStartMining: true,
    });
  }, [
    connected,
    isMining,
    autoProfitSwitch,
    connecting,
    reconnecting,
    stratumHost,
    stratumWorker,
    selectedZpoolCoin.code,
    zpoolEstimateBtcPerKhDay,
    algorithm,
    threads,
    getZpoolDiffParam,
    addLog,
  ]);

  const handleSelectMiningMode = (nextMode: MiningMode) => {
    setMiningMode(nextMode);
    setCloudFeedback(null);
    if (nextMode === 'cloud' && isMining && !connected) {
      stopMining();
      addLog('info', 'Teste local sem carteira parado ao alternar para VPS Cloud.');
    }
  };

  const handleToggleCloudVps = async (overrideEnable?: boolean) => {
    setCloudFeedback(null);
    if (!adminToken) {
      setTab('admin');
      return;
    }

    setCloudSaving(true);
    try {
      const action = typeof overrideEnable === 'boolean' ? (overrideEnable ? 'start' : 'stop') : vpsSummary?.running ? 'stop' : 'start';
      const resp = await fetch('/api/admin/vps-control', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ action }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setCloudFeedback({ kind: 'err', text: data.error ?? 'Erro ao controlar VPS Cloud.' });
        return;
      }
      if (data.status) {
        setVpsSummary((prev) =>
          prev
            ? {
                ...prev,
                running: Boolean(data.status.running),
                hashrate: Number(data.status.hashrate ?? 0),
                acceptedCount: Number(data.status.acceptedCount ?? 0),
              }
            : prev
        );
      }
      setCloudFeedback({
        kind: 'ok',
        text: action === 'start' ? 'Motor VPS Cloud iniciado.' : 'Motor VPS Cloud desligado.',
      });
    } catch {
      setCloudFeedback({ kind: 'err', text: 'Erro de comunicação ao controlar VPS Cloud.' });
    } finally {
      setCloudSaving(false);
    }
  };

  const handlePrimaryMineClick = () => {
    if (miningMode === 'cloud') {
      if (adminToken) {
        setTab('miner');
        void handleToggleCloudVps(!vpsSummary?.running);
      } else {
        setTab('admin');
      }
      return;
    }
    if (isMining) {
      stopMining();
      return;
    }
    if (connected) {
      startMining();
      return;
    }
    const check = validateZpoolWalletAddress(zCoin, zAddress);
    if (check.valid) {
      connectZpoolAndMine();
      return;
    }
    setTab('miner');
    setZError(
      check.error ??
        `Informe sua carteira ${zCoin} no campo abaixo para minerar com ganhos reais na Zpool.`
    );
    window.setTimeout(() => walletInputRef.current?.focus(), 60);
  };

  const getCoinUsdPrice = useCallback(
    (coinCode: string): number => {
      switch (coinCode) {
        case 'LTC':
          return prices.litecoin?.usd ?? 0;
        case 'BTC':
          return prices.bitcoin?.usd ?? 0;
        case 'VRSC':
          return prices['verus-coin']?.usd ?? 0;
        case 'DASH':
          return prices.dash?.usd ?? 0;
        case 'BCH':
          return prices['bitcoin-cash']?.usd ?? 0;
        default:
          return 0;
      }
    },
    [prices]
  );

  // Zpool /api/status estimate_current is reported in BTC per kH/s per day
  // Only apply yespowerADVC / yespowerSUGAR quotes when mining those exact algorithms.
  // Also guard against mismatched pool hosts (e.g. sha3-256t/sha256d/blake3) inflating MH/s by yespower rates.
  const isLocalYespowerQuotedAlgo =
    (algorithm === 'yespower_advc' || algorithm === 'yespower_sugar') &&
    !/sha3|sha256|blake3|scrypt|equihash/i.test(stratumHost);
  const estDailyUsd = useMemo(() => {
    if (!isMining || hashrate <= 0 || !prices.bitcoin?.usd || !isLocalYespowerQuotedAlgo) return 0;
    const btcPerKhDay =
      algorithm === 'yespower_sugar' ? zpoolEstimateBtcPerKhDay.sugar : zpoolEstimateBtcPerKhDay.advc;
    if (!btcPerKhDay) return 0;
    const btcPerDay = (hashrate / 1000) * btcPerKhDay;
    return btcPerDay * prices.bitcoin.usd;
  }, [isMining, hashrate, prices.bitcoin, algorithm, zpoolEstimateBtcPerKhDay, isLocalYespowerQuotedAlgo]);

  const estDailyBrl = useMemo(() => {
    if (!estDailyUsd || !prices.bitcoin?.usd || !prices.bitcoin?.brl) return 0;
    return estDailyUsd * (prices.bitcoin.brl / prices.bitcoin.usd);
  }, [estDailyUsd, prices.bitcoin]);

  const estMonthlyBrl = useMemo(() => estDailyBrl * 30, [estDailyBrl]);

  const estMonthlyCoin = useMemo(() => {
    if (!estDailyUsd) return 0;
    const coinUsd = getCoinUsdPrice(zCoin);
    if (!coinUsd) return 0;
    return (estDailyUsd * 30) / coinUsd;
  }, [estDailyUsd, getCoinUsdPrice, zCoin]);

  const isVpsYespowerQuotedAlgo =
    vpsSummary?.algorithm === 'yespower_advc' || vpsSummary?.algorithm === 'yespower_sugar';
  const vpsEstDailyUsd = useMemo(() => {
    if (!vpsSummary?.running || vpsSummary.hashrate <= 0 || !prices.bitcoin?.usd || !isVpsYespowerQuotedAlgo) return 0;
    const btcPerKhDay =
      vpsSummary.algorithm === 'yespower_sugar'
        ? zpoolEstimateBtcPerKhDay.sugar
        : zpoolEstimateBtcPerKhDay.advc;
    if (!btcPerKhDay) return 0;
    return (vpsSummary.hashrate / 1000) * btcPerKhDay * prices.bitcoin.usd;
  }, [vpsSummary, prices.bitcoin, zpoolEstimateBtcPerKhDay, isVpsYespowerQuotedAlgo]);

  const vpsEstMonthlyBrl = useMemo(() => {
    if (!vpsEstDailyUsd || !prices.bitcoin?.usd || !prices.bitcoin?.brl) return 0;
    return vpsEstDailyUsd * (prices.bitcoin.brl / prices.bitcoin.usd) * 30;
  }, [vpsEstDailyUsd, prices.bitcoin]);

  const vpsEstMonthlyCoin = useMemo(() => {
    if (!vpsEstDailyUsd || !vpsSummary?.coin) return 0;
    const coinUsd = getCoinUsdPrice(vpsSummary.coin);
    if (!coinUsd) return 0;
    return (vpsEstDailyUsd * 30) / coinUsd;
  }, [vpsEstDailyUsd, vpsSummary?.coin, getCoinUsdPrice]);

  const sameHybridAlgo = Boolean(vpsSummary?.running && vpsSummary.algorithm === algorithm);
  const combinedHashrate = sameHybridAlgo
    ? (isMining ? hashrate : 0) + (vpsSummary?.running ? vpsSummary.hashrate : 0)
    : 0;
  const combinedMonthlyBrl = estMonthlyBrl + vpsEstMonthlyBrl;

  const activateMaxProfitMode = useCallback(() => {
    setPowerProfile('max');
    setDutyCycle(100);
    setUseRamCache(true);
    setAutoProfitSwitch(false);
    setNeverDisconnect(true);
    setThreads(hw.cores);
    addLog('info', `Modo Lucro Máximo ativado: ${hw.cores} threads · 100% CPU · Fixo em ADVC (saque ${selectedZpoolCoin.code}).`);
    if (isMining && threads !== hw.cores) {
      startMining({ threadsOverride: hw.cores });
    }
  }, [hw.cores, isMining, threads, selectedZpoolCoin.code, addLog, startMining]);

  const verifyProof = async (row: ProofRow) => {
    try {
      const resp = await fetch('/api/verify-pow', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          headerHex: row.headerHex,
          nonce: row.nonce,
          algorithm: row.algorithm,
        }),
      });
      const data = await resp.json();
      if (data.verified) {
        setProofs((prev) => prev.map((p) => (p.id === row.id ? { ...p, verified: true } : p)));
      }
    } catch {
      // ignore
    }
  };

  const currentDriveBackup = useMemo<ArmhashDriveBackup>(
    () => ({
      app: 'ARMHash',
      schemaVersion: 1,
      savedAt: new Date().toISOString(),
      appUrl: typeof window !== 'undefined' ? window.location.origin : '',
      wallet: {
        coin: zCoin,
        address: zAddress.trim(),
      },
      stratum: {
        host: stratumHost,
        port: stratumPort,
        worker: stratumWorker,
        password: stratumPass,
      },
      minerConfig: {
        algorithm,
        powerProfile,
        threads,
        dutyCycle,
      },
      sessionSummary: {
        acceptedCount,
        rejectedCount,
        totalHashes,
        recentProofs: proofs.slice(0, 20).map((p) => ({
          time: p.time,
          algorithm: p.algorithm,
          jobId: p.jobId,
          nonceHex: p.nonceHex,
          digestHex: p.digestHex,
          status: p.status,
        })),
      },
    }),
    [
      zCoin,
      zAddress,
      stratumHost,
      stratumPort,
      stratumWorker,
      stratumPass,
      algorithm,
      powerProfile,
      threads,
      dutyCycle,
      acceptedCount,
      rejectedCount,
      totalHashes,
      proofs,
    ]
  );

  const handleRestoreDriveBackup = useCallback(
    (backup: ArmhashDriveBackup) => {
      const coinMatch = ZPOOL_COINS.find((c) => c.code === backup.wallet?.coin);
      if (coinMatch) {
        setZCoin(coinMatch.code);
      }
      if (typeof backup.wallet?.address === 'string') {
        setZAddress(backup.wallet.address);
      }
      if (backup.stratum) {
        if (backup.stratum.host) setStratumHost(backup.stratum.host);
        if (backup.stratum.port) setStratumPort(backup.stratum.port);
        if (typeof backup.stratum.worker === 'string') setStratumWorker(backup.stratum.worker);
        if (typeof backup.stratum.password === 'string') setStratumPass(backup.stratum.password);
      }
      if (backup.minerConfig) {
        if (
          backup.minerConfig.algorithm &&
          backup.minerConfig.algorithm in ALGORITHM_SPECS
        ) {
          setAlgorithm(backup.minerConfig.algorithm as MiningAlgorithm);
        }
        if (
          backup.minerConfig.powerProfile &&
          backup.minerConfig.powerProfile in POWER_PROFILES
        ) {
          setPowerProfile(backup.minerConfig.powerProfile as PowerProfileId);
        }
        if (typeof backup.minerConfig.threads === 'number' && backup.minerConfig.threads >= 1) {
          setThreads(Math.min(hw.cores, Math.max(1, Math.round(backup.minerConfig.threads))));
        }
        if (typeof backup.minerConfig.dutyCycle === 'number') {
          setDutyCycle(Math.min(100, Math.max(20, Math.round(backup.minerConfig.dutyCycle))));
        }
      }
      addLog('info', 'Configuração restaurada do backup no Google Drive.');
    },
    [hw.cores, addLog]
  );

  return (
    <div className="min-h-screen bg-[#0B0F14] text-slate-100 pb-20 md:pb-8">
      {/* Desktop Top Bar — 3-Zone Contract */}
      <header className="hidden md:flex items-center justify-between gap-8 px-6 lg:px-10 h-16 border-b border-[#1E293B] bg-[#0B0F14] sticky top-0 z-30">
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            setTab('miner');
          }}
          className="text-lg font-display font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0"
        >
          ARMHash
        </a>

        <nav className="flex items-center gap-7 text-sm font-medium" aria-label="Navegação principal">
          {(
            [
              { id: 'miner', label: 'Minerador' },
              { id: 'pools', label: 'Pools e Ganhos' },
              { id: 'algorithms', label: 'Algoritmos' },
              { id: 'account', label: currentUser ? currentUser.username : 'Conta' },
              { id: 'admin', label: 'Admin VPS' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`h-16 px-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                tab === item.id ? 'border-emerald-500 text-slate-100' : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={handlePrimaryMineClick}
            disabled={connecting || cloudSaving}
            className={`min-h-[40px] px-4 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 ${
              (miningMode === 'cloud' ? Boolean(adminToken && vpsSummary?.running) : isMining)
                ? 'bg-rose-600 hover:bg-rose-500 text-white'
                : 'bg-emerald-600 hover:bg-emerald-500 text-white'
            }`}
          >
            {(miningMode === 'cloud' ? Boolean(adminToken && vpsSummary?.running) : isMining) ? (
              <Square className="w-3.5 h-3.5" />
            ) : (
              <Play className="w-3.5 h-3.5" />
            )}
            <span>
              {miningMode === 'cloud'
                ? cloudSaving
                  ? 'Atualizando...'
                  : adminToken
                    ? vpsSummary?.running
                      ? 'Parar VPS Cloud'
                      : 'Ligar VPS Cloud'
                    : 'Configurar VPS'
                : connecting
                  ? 'Conectando...'
                  : isMining
                    ? 'Pausar Mineração'
                    : 'Iniciar Mineração'}
            </span>
          </button>
        </div>
      </header>

      {/* Mobile Header */}
      <header className="md:hidden sticky top-0 z-30 h-[52px] px-4 border-b border-[#1E293B] bg-[#0B0F14] flex items-center justify-between gap-2">
        <span className="text-base font-display font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0">
          ARMHash
        </span>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setTab('account')}
            className={`min-h-[38px] px-2.5 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0 ${
              tab === 'account'
                ? 'bg-emerald-950/50 border-emerald-500/50 text-emerald-300'
                : 'bg-[#121821] border-[#1E293B] text-slate-300'
            }`}
            aria-label="Conta de usuário"
          >
            <User className="w-3.5 h-3.5" />
            <span>{currentUser ? currentUser.username.slice(0, 10) : 'Conta'}</span>
          </button>
          <button
            type="button"
            onClick={handlePrimaryMineClick}
            disabled={connecting || cloudSaving}
            className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-60 ${
              (miningMode === 'cloud' ? Boolean(adminToken && vpsSummary?.running) : isMining)
                ? 'bg-rose-600 text-white'
                : 'bg-emerald-600 text-white'
            }`}
          >
            {(miningMode === 'cloud' ? Boolean(adminToken && vpsSummary?.running) : isMining) ? (
              <Square className="w-3.5 h-3.5" />
            ) : (
              <Play className="w-3.5 h-3.5" />
            )}
            <span>
              {miningMode === 'cloud'
                ? adminToken
                  ? vpsSummary?.running
                    ? 'Parar VPS'
                    : 'Ligar VPS'
                  : 'Admin VPS'
                : connecting
                  ? 'Conectando'
                  : isMining
                    ? 'Pausar'
                    : 'Minerar'}
            </span>
          </button>
        </div>
      </header>

      <main id="top" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-10 py-6 space-y-6">
        {tab === 'miner' && (
          <>
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
              <div>
                <h1 className="text-2xl sm:text-3xl font-display font-bold text-slate-100 tracking-tight text-balance">
                  {miningMode === 'cloud'
                    ? 'Mineração em Nuvem (VPS Cloud)'
                    : 'Mineração Local no Dispositivo'}
                </h1>
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-400 mt-1.5">
                  {miningMode === 'cloud' ? (
                    <>
                      <span>{vpsSummary?.cpuCores ?? '—'} vCPUs VPS</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {vpsSummary?.engineActive === 'srbminer-multi'
                          ? 'SRBMiner-MULTI 3.2.2'
                          : vpsSummary?.engineActive === 'cpuminer-opt'
                            ? 'cpuminer-opt v26.1'
                            : vpsSummary?.engineActive === 'native-c'
                              ? 'Motor Nativo C (-O3)'
                              : 'WASM SIMD / Nativo C'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {vpsSummary?.coin ?? 'LTC'} ({vpsSummary?.algorithm ?? 'yespower_advc'})
                      </span>
                    </>
                  ) : (
                    <>
                      <span>{hw.arch}</span>
                      <span aria-hidden="true">·</span>
                      <span>{hw.deviceLabel}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{hw.cores} núcleos</span>
                      {batteryLevel !== null && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            Bateria {batteryLevel}% ({isCharging ? 'Carregando' : 'Bateria'})
                          </span>
                        </>
                      )}
                    </>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <div
                  className="inline-flex items-center p-1 rounded-lg bg-[#121821] border border-[#1E293B]"
                  role="tablist"
                  aria-label="Modo de mineração"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={miningMode === 'local'}
                    onClick={() => handleSelectMiningMode('local')}
                    className={`min-h-[36px] px-3 py-1.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                      miningMode === 'local'
                        ? 'bg-[#1C2532] text-emerald-400 border border-emerald-500/30'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Smartphone className="w-3.5 h-3.5" />
                    <span>Local</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={miningMode === 'cloud'}
                    onClick={() => handleSelectMiningMode('cloud')}
                    className={`min-h-[36px] px-3 py-1.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                      miningMode === 'cloud'
                        ? 'bg-[#1C2532] text-emerald-400 border border-emerald-500/30'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Cloud className="w-3.5 h-3.5" />
                    <span>VPS Cloud</span>
                  </button>
                </div>

                {miningMode === 'local' && (
                  <>
                    <button
                      type="button"
                      onClick={() => setAmoledMode(true)}
                      className="min-h-[44px] px-4 py-2 rounded-lg bg-[#121821] hover:bg-[#19212D] border border-[#1E293B] text-xs font-medium text-slate-200 flex items-center gap-2 whitespace-nowrap shrink-0"
                    >
                      <Moon className="w-4 h-4 text-slate-400" />
                      <span>Tela Escura AMOLED</span>
                    </button>
                  </>
                )}
              </div>
            </div>

            {miningMode === 'cloud' ? (
              <div className="space-y-6">
                {/* 4-Column Cloud KPI Strip */}
                <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className="rounded-xl bg-[#121821] border border-[#1E293B] p-4 sm:p-5">
                    <span className="text-xs text-slate-400 block">Estado VPS Cloud</span>
                    <p
                      className={`text-2xl font-mono font-semibold mt-2 ${
                        vpsSummary?.running ? 'text-emerald-400' : 'text-slate-200'
                      }`}
                    >
                      {vpsSummary?.running ? 'Minerando 24h' : 'Parado'}
                    </p>
                    <p className="text-xs text-slate-400 mt-1 font-mono">
                      {vpsSummary?.connected
                        ? vpsSummary.authorized
                          ? 'Pool autorizado'
                          : 'Conectado ao pool'
                        : 'Aguardando trabalho'}
                    </p>
                  </div>

                  <div className="rounded-xl bg-[#121821] border border-[#1E293B] p-4 sm:p-5">
                    <span className="text-xs text-slate-400 block">Hashrate Cloud (VPS)</span>
                    <p className="text-2xl font-mono font-semibold text-slate-100 mt-2 tabular-nums">
                      {formatHashrate(vpsSummary?.hashrate ?? 0)}
                    </p>
                    <p className="text-xs text-slate-400 mt-1 font-mono tabular-nums">
                      {vpsSummary?.cpuCores ?? '—'} vCPUs · {vpsSummary?.coin ?? 'LTC'}
                    </p>
                  </div>

                  <div className="rounded-xl bg-[#121821] border border-[#1E293B] p-4 sm:p-5">
                    <span className="text-xs text-slate-400 block">Motor & Auto-Stop</span>
                    <p
                      className={`text-2xl font-mono font-semibold mt-2 tabular-nums ${
                        vpsSummary?.engineActive === 'stopped' || !vpsSummary?.running
                          ? 'text-slate-300'
                          : 'text-emerald-400'
                      }`}
                    >
                      {!vpsSummary?.running || vpsSummary?.engineActive === 'stopped'
                        ? 'Parado'
                        : vpsSummary?.engineActive === 'srbminer-multi'
                          ? 'SRBMiner'
                          : vpsSummary?.engineActive === 'cpuminer-opt'
                            ? 'cpuminer-opt'
                            : vpsSummary?.engineActive === 'native-c'
                              ? 'Nativo C'
                              : 'WASM'}
                    </p>
                    <p className="text-xs text-slate-400 mt-1 font-mono">
                      {vpsSummary?.autoShutdownIdleMin ? `Auto-stop ${vpsSummary.autoShutdownIdleMin}m` : 'Contínuo 24h'}
                    </p>
                  </div>

                  <div className="rounded-xl bg-[#121821] border border-[#1E293B] p-4 sm:p-5">
                    <span className="text-xs text-slate-400 block">Shares & Tempo Cloud</span>
                    <p className="text-2xl font-mono font-semibold text-slate-100 mt-2 tabular-nums">
                      {vpsSummary?.acceptedCount ?? 0} aceitos
                    </p>
                    <p className="text-xs text-slate-400 mt-1 font-mono tabular-nums">
                      Uptime {formatClock(vpsSummary?.uptimeSec ?? 0)}
                    </p>
                  </div>
                </section>

                {/* Real Pool Hashrate & Live vCPU Strip */}
                {(() => {
                  const activeAlgo = vpsSummary?.algorithm ?? 'yespower_advc';
                  const poolBucket =
                    activeAlgo === 'yespower_sugar'
                      ? { label: 'YespowerSUGAR', ...zpoolPoolStats.sugar }
                      : activeAlgo === 'yespower_tide'
                        ? { label: 'YespowerTIDE', ...zpoolPoolStats.tide }
                        : activeAlgo === 'yespower_r16'
                          ? { label: 'YespowerR16', ...zpoolPoolStats.r16 }
                          : activeAlgo === 'yescrypt'
                            ? { label: 'Yescrypt', ...zpoolPoolStats.yescrypt }
                            : activeAlgo === 'yescrypt_r16'
                              ? { label: 'YescryptR16', ...zpoolPoolStats.yescryptR16 }
                              : activeAlgo === 'minotaurx'
                                ? { label: 'MinotaurX', ...zpoolPoolStats.minotaurx }
                                : activeAlgo === 'yespower' || activeAlgo === 'yespower_arm'
                                  ? { label: 'Yespower', ...zpoolPoolStats.yespower }
                                  : { label: 'YespowerADVC', ...zpoolPoolStats.advc };
                  const vpsHr = vpsSummary?.hashrate ?? 0;
                  const sharePct = poolBucket.hashrate > 0 && vpsHr > 0 ? (vpsHr / poolBucket.hashrate) * 100 : 0;
                  const perCores = vpsSummary?.perCoreLoadPct ?? [];
                  const totalCpuPct = vpsSummary?.totalCpuPct ?? 0;
                  const effectiveLimit =
                    vpsSummary?.effectiveMaxCpuLoadPct ?? vpsSummary?.maxCpuLoadPct ?? 100;
                  return (
                    <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                      <div className="rounded-xl bg-[#121821] border border-[#1E293B] p-4 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs text-slate-400">
                            Hashrate Real Total da Pool ({poolBucket.label})
                          </span>
                          <span className="text-[11px] font-mono text-emerald-400 tabular-nums">
                            {poolBucket.workers > 0 ? `${poolBucket.workers} workers` : 'Consultando...'}
                          </span>
                        </div>
                        <div className="flex items-baseline justify-between gap-3">
                          <p className="text-xl font-mono font-semibold text-slate-100 tabular-nums">
                            {poolBucket.hashrate > 0 ? formatHashrate(poolBucket.hashrate) : '—'}
                          </p>
                          <span className="text-xs font-mono text-slate-300 tabular-nums">
                            Sua parte: {sharePct > 0 ? `${sharePct.toFixed(2)}%` : '0.00%'}
                          </span>
                        </div>
                        <p className="text-[11px] font-mono text-slate-400 tabular-nums">
                          Média 24h:{' '}
                          {poolBucket.hashrateLast24h > 0
                            ? formatHashrate(poolBucket.hashrateLast24h)
                            : '—'}{' '}
                          · Zpool ao vivo
                        </p>
                      </div>

                      <div className="rounded-xl bg-[#121821] border border-[#1E293B] p-4 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs text-slate-400">
                            Processamento das vCPUs ao Vivo
                          </span>
                          <span className="text-[11px] font-mono text-slate-300 tabular-nums">
                            {totalCpuPct.toFixed(0)}% · {vpsSummary?.activeThreads ?? 0}/
                            {vpsSummary?.cpuCores ?? '—'} threads · Teto {effectiveLimit}%
                            {vpsSummary?.previewSafeLimitActive ? ' (Preview)' : ''}
                            {vpsSummary?.governorThrottled ? ' (Limitado)' : ''}
                          </span>
                        </div>
                        {perCores.length > 0 ? (
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                            {perCores.map((pct, idx) => {
                              const barColor =
                                pct >= 90 ? 'bg-rose-500' : pct >= 70 ? 'bg-amber-400' : 'bg-emerald-500';
                              return (
                                <div key={idx} className="space-y-1">
                                  <div className="flex justify-between text-[11px] font-mono tabular-nums">
                                    <span className="text-slate-400">vCPU {idx}</span>
                                    <span className="text-slate-200">{pct.toFixed(0)}%</span>
                                  </div>
                                  <div className="h-1.5 w-full rounded bg-[#0B0F14] overflow-hidden">
                                    <div
                                      className={`h-full ${barColor}`}
                                      style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
                                    />
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          <p className="text-[11px] font-mono text-slate-500">
                            Aguardando leitura ao vivo das vCPUs...
                          </p>
                        )}
                      </div>
                    </section>
                  );
                })()}

                {/* Cloud Mining Setup & Control Card */}
                <section className="rounded-xl bg-[#121821] border border-[#1E293B] p-5 sm:p-6 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="space-y-1">
                      <h2 className="text-base font-semibold text-slate-100">
                        Mineração Direta na VPS Cloud (Sem Contas)
                      </h2>
                      <p className="text-xs text-slate-400 leading-relaxed">
                        {vpsSummary?.hasWallet
                          ? `Carteira configurada na VPS: ${vpsSummary.coin} (${vpsSummary.walletMasked}). Todo o poder da CPU vai direto para a carteira configurada no servidor.`
                          : 'Configure a carteira de recebimento diretamente no painel Admin VPS para minerar 24h sem gastar bateria do celular.'}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                      {adminToken && (
                        <button
                          type="button"
                          disabled={cloudSaving}
                          onClick={() => void handleToggleCloudVps(!vpsSummary?.running)}
                          className={`min-h-[44px] px-4 py-2 rounded-lg text-xs font-semibold text-white inline-flex items-center gap-2 whitespace-nowrap shrink-0 disabled:opacity-50 ${
                            vpsSummary?.running ? 'bg-rose-600 hover:bg-rose-500' : 'bg-emerald-600 hover:bg-emerald-500'
                          }`}
                        >
                          {vpsSummary?.running ? <Square className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                          <span>{cloudSaving ? 'Aplicando...' : vpsSummary?.running ? 'Parar VPS' : 'Ligar VPS'}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setTab('admin')}
                        className="min-h-[44px] px-4 py-2 rounded-lg bg-[#0B0F14] hover:bg-[#19212D] border border-[#1E293B] text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                      >
                        <Server className="w-4 h-4 text-emerald-400" />
                        <span>Painel Admin VPS</span>
                      </button>
                    </div>
                  </div>

                  {vpsSummary?.running && (
                    <div className="rounded-lg bg-[#0B0F14] border border-emerald-500/25 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums">
                      <span className="text-slate-300">
                        Projeção VPS Cloud (base Zpool ao vivo):
                      </span>
                      <span className="text-emerald-300 font-semibold">
                        {vpsEstMonthlyBrl > 0
                          ? `~R$ ${(vpsEstMonthlyBrl / 30).toFixed(2)}/dia · ~R$ ${vpsEstMonthlyBrl.toFixed(2)}/mês${
                              vpsEstMonthlyCoin > 0
                                ? ` (~${vpsEstMonthlyCoin.toFixed(5)} ${vpsSummary.coin}/mês)`
                                : ''
                            }`
                          : 'Calculando com taxa atual...'}
                      </span>
                    </div>
                  )}

                  {cloudFeedback && (
                    <p
                      className={`text-xs rounded-lg p-3 border ${
                        cloudFeedback.kind === 'ok'
                          ? 'text-emerald-300 bg-emerald-950/30 border-emerald-500/30'
                          : 'text-rose-400 bg-rose-950/30 border-rose-500/30'
                      }`}
                    >
                      {cloudFeedback.text}
                    </p>
                  )}
                </section>
              </div>
            ) : (
              <>
            {pausedByBat && (
              <div className="rounded-xl bg-amber-950/30 border border-amber-500/40 p-4 text-sm text-amber-200 flex items-center justify-between gap-4">
                <span>Mineração pausada automaticamente pela proteção de bateria (&lt; 25% fora do carregador).</span>
                <button
                  type="button"
                  onClick={() => setPausedByBat(false)}
                  className="text-xs underline shrink-0"
                >
                  Fechar
                </button>
              </div>
            )}

            {/* Direct Real-Pool Wallet Card on Minerador */}
            <section className="rounded-xl bg-[#121821] border border-[#1E293B] p-4 sm:p-5 space-y-4">
              {!connected ? (
                <>
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <h2 className="text-base font-semibold text-slate-100">
                        Carteira para Ganhos Reais (Pool Zpool · Hardware CPU)
                      </h2>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Escolha a moeda (BTC, LTC, SUGAR, ADVC, VRSC, DASH ou BCH) e cole sua carteira para receber os pagamentos reais do pool.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setPoolsInitialSubTab('unmineable');
                        setTab('pools');
                      }}
                      className="text-xs text-sky-400 hover:text-sky-300 inline-flex items-center gap-1 shrink-0 self-start sm:self-center"
                    >
                      <span>XMR, TRX, TON ou USDT</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                    <div className="sm:col-span-3">
                      <label className="text-xs text-slate-400 block mb-1.5" htmlFor="home-coin">
                        Moeda
                      </label>
                      <select
                        id="home-coin"
                        value={zCoin}
                        onChange={(e) => {
                          setZCoin(e.target.value as ZpoolCoinSpec['code']);
                          setZWallet(null);
                          setZError(null);
                        }}
                        className="w-full min-h-[44px] px-3 rounded-lg bg-[#0B0F14] border border-[#243041] text-sm text-slate-100"
                      >
                        {ZPOOL_COINS.map((c) => (
                          <option key={c.code} value={c.code}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="sm:col-span-6">
                      <label className="text-xs text-slate-400 block mb-1.5" htmlFor="home-wallet">
                        Endereço da Sua Carteira ({zCoin})
                      </label>
                      <input
                        ref={walletInputRef}
                        id="home-wallet"
                        type="text"
                        value={zAddress}
                        onChange={(e) => {
                          setZAddress(e.target.value);
                          if (zError) setZError(null);
                        }}
                        placeholder={selectedZpoolCoin.placeholder}
                        className="w-full min-h-[44px] px-3 rounded-lg bg-[#0B0F14] border border-[#243041] text-sm font-mono text-slate-100"
                      />
                    </div>

                    <div className="sm:col-span-3 flex items-end">
                      <button
                        type="button"
                        disabled={connecting}
                        onClick={connectZpoolAndMine}
                        className="w-full min-h-[44px] px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white flex items-center justify-center gap-2 disabled:opacity-50"
                      >
                        <Plug className="w-4 h-4" />
                        <span>{connecting ? 'Conectando...' : 'Conectar e Minerar'}</span>
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs">
                    <label className="inline-flex items-center gap-2 cursor-pointer text-slate-300">
                      <input
                        type="checkbox"
                        checked={autoProfitSwitch}
                        onChange={(e) => setAutoProfitSwitch(e.target.checked)}
                        className="w-4 h-4 accent-emerald-500"
                      />
                      <span>Troca automática ADVC ⇄ SUGAR (desativada por padrão — fixo em ADVC, saque {selectedZpoolCoin.code})</span>
                    </label>
                    {zpoolLeaderInfo && (
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-emerald-300 bg-emerald-950/40 border border-emerald-500/30 rounded-md px-2.5 py-1">
                        <TrendingUp className="w-3.5 h-3.5" />
                        <span>
                          Melhor agora: {zpoolLeaderInfo.label}
                          {zpoolLeaderInfo.pct > 0 ? ` (+${zpoolLeaderInfo.pct}%)` : ''}
                        </span>
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                    <span>{selectedZpoolCoin.note}</span>
                    {!isMining && (
                      <button
                        type="button"
                        onClick={() => startMining()}
                        className="text-slate-400 hover:text-slate-200 underline shrink-0"
                      >
                        Testar hardware offline (sem carteira)
                      </button>
                    )}
                  </div>

                  {reconnecting && (
                    <div className="text-xs text-amber-200 bg-amber-950/30 border border-amber-500/40 rounded-lg p-3 flex items-center justify-between gap-3">
                      <span>Conexão oscilou — reconectando automaticamente ao pool (só encerra se você clicar em parar)...</span>
                      <button
                        type="button"
                        onClick={disconnectStratum}
                        className="px-2.5 py-1 rounded bg-rose-600 hover:bg-rose-500 text-white font-semibold shrink-0"
                      >
                        Desconectar
                      </button>
                    </div>
                  )}

                  {(zError || poolError) && (
                    <p className="text-xs text-rose-400 bg-rose-950/30 border border-rose-500/30 rounded-lg p-3">
                      {zError ?? poolError}
                    </p>
                  )}
                </>
              ) : (
                <div className="space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                            reconnecting ? 'text-amber-300' : 'text-emerald-400'
                          }`}
                        >
                          <span
                            className={`w-2 h-2 rounded-full ${
                              reconnecting ? 'bg-amber-400' : 'bg-emerald-400'
                            }`}
                          />
                          {reconnecting
                            ? `Reconectando Zpool (${zCoin})...`
                            : `Minerando Real na Zpool (${zCoin})`}
                        </span>
                        <span className="text-xs font-mono text-slate-400">
                          {stratumHost}:{stratumPort} · {authorized ? 'Autorizado' : subscribed ? 'Subscrito' : 'Conectando'}
                          {neverDisconnect ? ' · Contínuo' : ''}
                        </span>
                      </div>
                      <p className="text-xs font-mono text-slate-300 break-all">
                        Carteira: {stratumWorker}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={zLoading}
                        onClick={() => void checkZpoolWallet()}
                        className="min-h-[40px] px-3 py-1.5 rounded-lg bg-[#1A222E] hover:bg-[#232D3D] border border-[#283344] text-xs font-medium text-slate-200 flex items-center gap-1.5 disabled:opacity-50"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>{zLoading ? 'Atualizando...' : 'Atualizar Saldo'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={disconnectStratum}
                        className="min-h-[40px] px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white flex items-center gap-1.5"
                      >
                        <Unplug className="w-3.5 h-3.5" />
                        <span>Desconectar</span>
                      </button>
                    </div>
                  </div>

                  {(zError || poolError) && (
                    <p className="text-xs text-rose-400 bg-rose-950/30 border border-rose-500/30 rounded-lg p-3">
                      {zError ?? poolError}
                    </p>
                  )}

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-lg bg-[#0B0F14] border border-[#1E293B] p-3 text-xs font-mono tabular-nums">
                    <div>
                      <span className="text-slate-400 block">Shares Aceitos</span>
                      <span className="text-emerald-400 font-semibold">{acceptedCount} aceitos</span>
                      <span className="text-slate-500 text-[11px] block">
                        {acceptedCount + rejectedCount > 0
                          ? `${Math.round((acceptedCount / (acceptedCount + rejectedCount)) * 100)}% aceitação · ${rejectedCount} rej.`
                          : simdActive
                            ? `SIMD v128 · ${threads * cacheMbPerThread} MB Cache`
                            : wasmActive
                              ? 'Motor WASM 64-bit'
                              : 'Motor JS'}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400 block">Não Pago ({zWallet?.currency || zCoin})</span>
                      <span className="text-slate-100 font-semibold">
                        {zWallet ? `${zWallet.unpaid.toFixed(8)} ${zWallet.currency || zCoin}` : `0.00000000 ${zCoin}`}
                      </span>
                      <span className="text-slate-500 text-[11px] block">
                        {(zWallet?.unsold ?? 0) > 0
                          ? `Em troca: ${(zWallet?.unsold ?? 0).toFixed(8)}`
                          : `Saque mín: ${selectedZpoolCoin.minPayout}`}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400 block">Confirmado / Pago</span>
                      <span className="text-slate-100 font-semibold">
                        {zWallet ? `${zWallet.balance.toFixed(8)}` : '0.00000000'}
                      </span>
                      <span className="text-slate-500 text-[11px] block">
                        Total: {zWallet ? zWallet.total.toFixed(8) : '0.00000000'}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400 block">Estimativa (24h / 30d)</span>
                      <span className="text-emerald-300 font-semibold">
                        {estDailyBrl > 0
                          ? `~R$ ${estDailyBrl.toFixed(2)}/dia · R$ ${estMonthlyBrl.toFixed(2)}/mês`
                          : isLocalYespowerQuotedAlgo
                            ? 'Calculando...'
                            : 'Sem cotação p/ este pool/algoritmo'}
                      </span>
                      <span className="text-slate-500 text-[11px] block">
                        {estMonthlyCoin > 0
                          ? `~${estMonthlyCoin.toFixed(5)} ${zCoin}/mês (~$${estDailyUsd.toFixed(3)}/dia)`
                          : estDailyUsd > 0
                            ? `~$${estDailyUsd.toFixed(4)} USD/dia`
                            : !isLocalYespowerQuotedAlgo
                              ? 'Use YespowerADVC p/ estimativa real'
                              : `Diff ${stratumJob?.difficulty ?? '—'}`}
                      </span>
                    </div>
                  </div>

                  {vpsSummary?.running && isMining && (
                    <div className="rounded-lg bg-emerald-950/25 border border-emerald-500/30 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums">
                      <span className="text-emerald-200">
                        {sameHybridAlgo
                          ? `Soma Híbrida (App + VPS): ${formatHashrate(combinedHashrate)}`
                          : 'App e VPS em algoritmos diferentes (não somados)'}
                      </span>
                      <span className="text-emerald-300 font-semibold">
                        {combinedMonthlyBrl > 0 ? `~R$ ${combinedMonthlyBrl.toFixed(2)} / mês combinados` : 'Ativo 24h'}
                      </span>
                    </div>
                  )}

                  {zWallet?.checkedAt && (
                    <p className="text-[11px] font-mono text-slate-400">
                      Atualizado às {zWallet.checkedAt} · Auto-Lucro {autoProfitSwitch ? 'ATIVO' : 'manual'}
                      {!zWallet.hasActivity && zWallet.unpaid === 0 && zWallet.balance === 0
                        ? ' · Carteira válida aguardando confirmação dos primeiros shares/blocos pelo pool.'
                        : ''}
                    </p>
                  )}

                  {(() => {
                    const earned = (zWallet?.balance ?? 0) + (zWallet?.unpaid ?? 0);
                    const pct = Math.min(100, (earned / selectedZpoolCoin.minPayoutNum) * 100);
                    return (
                      <div className="space-y-1">
                        <div className="flex justify-between text-[11px] font-mono text-slate-400 tabular-nums">
                          <span>Progresso até saque automático ({selectedZpoolCoin.minPayout})</span>
                          <span className="text-emerald-400">{pct.toFixed(2)}%</span>
                        </div>
                        <div className="h-1.5 rounded-full bg-[#0B0F14] border border-[#1E293B] overflow-hidden">
                          <div
                            className="h-full bg-emerald-500"
                            style={{ width: `${Math.max(earned > 0 ? 2 : 0, pct)}%` }}
                          />
                        </div>
                      </div>
                    );
                  })()}
                </div>
              )}
            </section>

            {/* 4-Column KPI Strip */}
            <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="rounded-xl bg-[#121821] border border-[#1E293B] p-4 sm:p-5">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span>Taxa de Hash Real</span>
                  {isMining && (
                    <span className="flex items-center gap-1.5 text-emerald-400 font-medium">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                      Ativo
                    </span>
                  )}
                </div>
                <p className="text-2xl sm:text-3xl font-mono font-semibold text-slate-100 mt-2 tabular-nums">
                  {formatHashrate(hashrate)}
                </p>
                <p className="text-xs text-slate-400 mt-1 font-mono tabular-nums">
                  {totalHashes.toLocaleString('pt-BR')} hashes · {threads} thread(s)
                  {isMining && simdActive && useRamCache
                    ? ` · ${threads * cacheMbPerThread} MB Cache${memoryGuardActive ? ' (Auto-OOM)' : ''}`
                    : ''}
                </p>
              </div>

              <div className="rounded-xl bg-[#121821] border border-[#1E293B] p-4 sm:p-5">
                <span className="text-xs text-slate-400 block">Eficiência Energética</span>
                <p className="text-2xl sm:text-3xl font-mono font-semibold text-emerald-400 mt-2 tabular-nums">
                  {isMining ? `${Math.round(efficiencyHpW).toLocaleString('pt-BR')} H/W` : '0 H/W'}
                </p>
                <p className="text-xs text-slate-400 mt-1 font-mono tabular-nums">
                  {estWatts.toFixed(2)} W est. · {effectiveDutyCycle}%{' '}
                  {thermalLevel === 2
                    ? '(resfriando N2)'
                    : thermalLevel === 1
                      ? '(resfriando N1)'
                      : batteryDutyCap < dutyCycle
                        ? `(modo bateria ${batteryLevel}%)`
                        : effectiveDutyCycle <= 85
                          ? '(micro-rajadas EAS)'
                          : 'duty'}
                </p>
              </div>

              <div className="rounded-xl bg-[#121821] border border-[#1E293B] p-4 sm:p-5">
                <span className="text-xs text-slate-400 block">Shares Encontrados</span>
                <p className="text-2xl sm:text-3xl font-mono font-semibold text-slate-100 mt-2 tabular-nums">
                  {proofs.length}
                </p>
                <p className="text-xs text-slate-400 mt-1 font-mono tabular-nums">
                  {connected ? `Aceitos: ${acceptedCount} · ${stratumHost}` : `Alvo local: ${localDiff} bits`}
                </p>
              </div>

              <div className="rounded-xl bg-[#121821] border border-[#1E293B] p-4 sm:p-5">
                <span className="text-xs text-slate-400 block">Sessão & Bateria</span>
                <p className="text-2xl sm:text-3xl font-mono font-semibold text-slate-100 mt-2 tabular-nums">
                  {formatClock(elapsedSec)}
                </p>
                <p className="text-xs text-slate-400 mt-1 flex items-center gap-1.5">
                  {isCharging ? (
                    <BatteryCharging className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Battery className="w-3.5 h-3.5 text-amber-400" />
                  )}
                  <span className="font-mono tabular-nums">
                    {batteryLevel !== null ? `${batteryLevel}%` : 'AC / Monitor'}
                  </span>
                </p>
              </div>
            </section>

            {/* 2-Column Split */}
            <section className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
              <div className="lg:col-span-7 rounded-xl bg-[#121821] border border-[#1E293B] p-5 flex flex-col justify-between">
                <div>
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
                    <div>
                      <h2 className="text-base font-semibold text-slate-100">Telemetria em Tempo Real</h2>
                      <p className="text-xs text-slate-400 mt-0.5">
                        {spec.name} · {connected ? `Stratum (${stratumHost})` : `Bloco local #${blockHeight}`}
                      </p>
                    </div>
                    <span className="text-xs font-mono text-slate-400 tabular-nums">Job {jobId}</span>
                  </div>
                  <HashChart samples={samples} active={isMining} />
                </div>

                <div className="mt-4 pt-4 border-t border-[#1E293B] space-y-2">
                  <div className="flex justify-between text-xs text-slate-400">
                    <span>Cabeçalho PoW (80 bytes)</span>
                    <span className="font-mono tabular-nums">
                      {connected && stratumJob
                        ? `Diff ${stratumJob.difficulty} (~${difficultyToZeroBits(stratumJob.difficulty, algorithm)} bits)`
                        : `≥ ${localDiff} bits zero`}
                    </span>
                  </div>
                  <p className="text-[11px] font-mono text-slate-300 bg-[#0B0F14] border border-[#1E293B] rounded-lg p-2.5 break-all">
                    {headerHex}
                  </p>
                </div>
              </div>

              <div className="lg:col-span-5 rounded-xl bg-[#121821] border border-[#1E293B] p-5 space-y-5">
                <div>
                  <h2 className="text-base font-semibold text-slate-100">Controle Térmico e Energia</h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Ajuste o ciclo de trabalho para preservar a bateria e evitar aquecimento no Android.
                  </p>
                </div>

                <div>
                  <label className="text-xs text-slate-400 block mb-2" htmlFor="algo-sel">
                    Algoritmo
                  </label>
                  <select
                    id="algo-sel"
                    value={algorithm}
                    onChange={(e) => handleSelectAlgorithm(e.target.value as MiningAlgorithm)}
                    className="w-full min-h-[44px] px-3 rounded-lg bg-[#0B0F14] border border-[#243041] text-sm text-slate-100"
                  >
                    <option value="yespower_advc">Yespower-ADVC (CPU Real → LTC/DASH/ADVC)</option>
                    <option value="yespower_sugar">Yespower-SUGAR (Sugarchain CPU Real)</option>
                    <option value="yespower_arm">Yespower 1.0 Genérico (Stratum v1)</option>
                    <option value="blake3_eco">BLAKE3-Eco (Benchmark Local)</option>
                    <option value="sha256d">SHA-256d Midstate (ASIC / unMineable)</option>
                  </select>
                </div>

                <div>
                  <span className="text-xs text-slate-400 block mb-2">Perfil</span>
                  <div className="grid grid-cols-3 gap-1.5 p-1 bg-[#0B0F14] rounded-lg border border-[#1E293B]">
                    {(['eco', 'balanced', 'max'] as const).map((id) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => handleSelectPower(id)}
                        className={`min-h-[40px] px-2 rounded-md text-xs font-medium transition-colors ${
                          powerProfile === id
                            ? 'bg-[#1C2532] text-emerald-300 border border-emerald-500/30'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {POWER_PROFILES[id].label}
                      </button>
                    ))}
                  </div>
                  <p className="text-xs text-slate-400 mt-1.5">{POWER_PROFILES[powerProfile].note}</p>
                  {thermalCooling && (
                    <p className="text-xs text-amber-300 bg-amber-950/30 border border-amber-500/30 rounded-lg px-3 py-2 mt-2">
                      Proteção anti-aquecimento Estágio {thermalLevel} ativa: duty-cycle reduzido para {effectiveDutyCycle}%{thermalLevel === 2 ? ' + alívio de threads alternadas' : ''} para resfriar o processador.
                    </p>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-2.5">
                    <button
                      type="button"
                      onClick={activateMaxProfitMode}
                      className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-xs font-semibold text-emerald-300 flex items-center justify-center gap-2"
                    >
                      <Zap className="w-3.5 h-3.5" />
                      <span>Lucro Máximo (100% CPU)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        handleSelectPower('eco');
                        setAutoThermalGuard(true);
                        setAmoledMode(true);
                      }}
                      className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#0B0F14] hover:bg-[#161E29] border border-[#243041] text-xs font-medium text-slate-300 flex items-center justify-center gap-2"
                    >
                      <Moon className="w-3.5 h-3.5" />
                      <span>Modo Frio (Eco + AMOLED)</span>
                    </button>
                  </div>
                </div>

                <div>
                  <div className="flex justify-between text-xs mb-1.5">
                    <label htmlFor="threads-sl" className="text-slate-400">
                      Threads
                    </label>
                    <span className="font-mono text-slate-200 tabular-nums">
                      {threads} / {hw.cores}
                    </span>
                  </div>
                  <input
                    id="threads-sl"
                    type="range"
                    min={1}
                    max={hw.cores}
                    value={threads}
                    onChange={(e) => {
                      setThreads(Number(e.target.value));
                      if (isMining) {
                        stopWorkers();
                        setIsMining(false);
                      }
                    }}
                    className="w-full accent-emerald-500 cursor-pointer"
                  />
                </div>

                <div>
                  <div className="flex justify-between text-xs mb-1.5">
                    <label htmlFor="duty-sl" className="text-slate-400">
                      Duty-Cycle
                    </label>
                    <span className="font-mono text-slate-200 tabular-nums">{dutyCycle}%</span>
                  </div>
                  <input
                    id="duty-sl"
                    type="range"
                    min={20}
                    max={100}
                    step={5}
                    value={dutyCycle}
                    onChange={(e) => setDutyCycle(Number(e.target.value))}
                    className="w-full accent-emerald-500 cursor-pointer"
                  />
                </div>

                {!connected && (
                  <div>
                    <div className="flex justify-between text-xs mb-1.5">
                      <label htmlFor="diff-sl" className="text-slate-400">
                        Dificuldade Local
                      </label>
                      <span className="font-mono text-slate-200 tabular-nums">{localDiff} bits</span>
                    </div>
                    <input
                      id="diff-sl"
                      type="range"
                      min={4}
                      max={24}
                      value={localDiff}
                      onChange={(e) => setLocalDiff(Number(e.target.value))}
                      className="w-full accent-emerald-500 cursor-pointer"
                    />
                  </div>
                )}

                <div className="pt-2 border-t border-[#1E293B] space-y-2 text-xs">
                  <label className="flex items-center justify-between gap-2 cursor-pointer min-h-[34px]">
                    <span className="text-slate-300">
                      Cache RAM Dinâmico + SIMD ({cacheMbPerThread} MB/thread{memoryGuardActive ? ' · Auto-OOM' : ''})
                    </span>
                    <input
                      type="checkbox"
                      checked={useRamCache}
                      onChange={(e) => setUseRamCache(e.target.checked)}
                      className="w-4 h-4 accent-emerald-500"
                    />
                  </label>
                  <label className="flex items-center justify-between gap-2 cursor-pointer min-h-[34px]">
                    <span className="text-slate-300">Nunca desconectar (reconexão contínua)</span>
                    <input
                      type="checkbox"
                      checked={neverDisconnect}
                      onChange={(e) => setNeverDisconnect(e.target.checked)}
                      className="w-4 h-4 accent-emerald-500"
                    />
                  </label>
                  <label className="flex items-center justify-between gap-2 cursor-pointer min-h-[34px]">
                    <span className="text-slate-300">Forçar conexão automática ao reiniciar</span>
                    <input
                      type="checkbox"
                      checked={forceAutoConnect}
                      onChange={(e) => {
                        const next = e.target.checked;
                        setForceAutoConnect(next);
                        if (next) {
                          setNeverDisconnect(true);
                          setResumeStratum(true);
                        }
                      }}
                      className="w-4 h-4 accent-emerald-500"
                    />
                  </label>
                  <label className="flex items-center justify-between gap-2 cursor-pointer min-h-[34px]">
                    <span className="text-slate-300">Anti-aquecimento automático (throttling)</span>
                    <input
                      type="checkbox"
                      checked={autoThermalGuard}
                      onChange={(e) => setAutoThermalGuard(e.target.checked)}
                      className="w-4 h-4 accent-emerald-500"
                    />
                  </label>
                  <label className="flex items-center justify-between gap-2 cursor-pointer min-h-[34px]">
                    <span className="text-slate-300">Pausar com bateria abaixo de 25%</span>
                    <input
                      type="checkbox"
                      checked={pauseLowBat}
                      onChange={(e) => setPauseLowBat(e.target.checked)}
                      className="w-4 h-4 accent-emerald-500"
                    />
                  </label>
                  <label className="flex items-center justify-between gap-2 cursor-pointer min-h-[34px]">
                    <span className="text-slate-300">Manter tela ativa (Wake Lock)</span>
                    <input
                      type="checkbox"
                      checked={keepAwake}
                      onChange={(e) => setKeepAwake(e.target.checked)}
                      className="w-4 h-4 accent-emerald-500"
                    />
                  </label>
                </div>
              </div>
            </section>

            {/* Proofs Table */}
            <section className="rounded-xl bg-[#121821] border border-[#1E293B] overflow-hidden">
              <div className="p-5 border-b border-[#1E293B] flex items-center justify-between">
                <div>
                  <h2 className="text-base font-semibold text-slate-100">Provas e Shares Encontrados</h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Nonces reais calculados pelos Web Workers e auditáveis criptograficamente.
                  </p>
                </div>
                {proofs.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setProofs([])}
                    className="text-xs text-slate-400 hover:text-slate-200"
                  >
                    Limpar
                  </button>
                )}
              </div>

              {proofs.length === 0 ? (
                <div className="p-8 text-center space-y-3">
                  <p className="text-sm text-slate-400">
                    {isMining && connected
                      ? `Minerando blocos reais (${stratumJob ? `diff ${stratumJob.difficulty}` : 'Yespower 1.0'}) com ${threads} thread(s)... O primeiro share costuma ser encontrado em 10 a 30 segundos.`
                      : 'Nenhum share encontrado ainda.'}
                  </p>
                  {!isMining && (
                    <button
                      type="button"
                      onClick={handlePrimaryMineClick}
                      className="min-h-[44px] px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center gap-2"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>Iniciar Mineração Real</span>
                    </button>
                  )}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#1E293B] text-[11px] text-slate-400 font-medium">
                        <th className="py-3 px-4">Hora</th>
                        <th className="py-3 px-4">Algoritmo</th>
                        <th className="py-3 px-4">Job</th>
                        <th className="py-3 px-4">Nonce</th>
                        <th className="py-3 px-4">Digest</th>
                        <th className="py-3 px-4 text-right">Zeros</th>
                        <th className="py-3 px-4 text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1A222E] text-xs font-mono tabular-nums">
                      {proofs.map((row) => (
                        <tr key={row.id} className="hover:bg-[#161E29] h-11">
                          <td className="py-2.5 px-4 text-slate-400 whitespace-nowrap">{row.time}</td>
                          <td className="py-2.5 px-4 text-slate-200 font-sans whitespace-nowrap">
                            {ALGORITHM_SPECS[row.algorithm].shortName}
                          </td>
                          <td className="py-2.5 px-4 text-slate-400 whitespace-nowrap">{row.jobId}</td>
                          <td className="py-2.5 px-4 text-emerald-400 whitespace-nowrap">0x{row.nonceHex}</td>
                          <td className="py-2.5 px-4 text-slate-300 max-w-[240px] truncate">{row.digestHex}</td>
                          <td className="py-2.5 px-4 text-right text-slate-200 whitespace-nowrap">{row.zeroBits} b</td>
                          <td className="py-2.5 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-2">
                              <span
                                className={`font-sans font-medium ${
                                  row.status === 'accepted'
                                    ? 'text-emerald-400'
                                    : row.status === 'rejected'
                                      ? 'text-rose-400'
                                      : 'text-slate-300'
                                }`}
                              >
                                {row.status === 'accepted'
                                  ? 'Aceito'
                                  : row.status === 'rejected'
                                    ? 'Rejeitado'
                                    : row.status === 'submitted'
                                      ? 'Enviado'
                                      : 'Válido'}
                              </span>
                              {ALGORITHM_SPECS[row.algorithm].stratumReady &&
                                (row.verified ? (
                                  <ShieldCheck className="w-4 h-4 text-emerald-400" />
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => verifyProof(row)}
                                    className="font-sans text-[11px] text-sky-400 underline"
                                  >
                                    Auditar
                                  </button>
                                ))}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
              </>
            )}
          </>
        )}

        {tab === 'pools' && (
          <PoolsPanel
            host={stratumHost}
            port={stratumPort}
            worker={stratumWorker}
            password={stratumPass}
            onChangeHost={setStratumHost}
            onChangePort={setStratumPort}
            onChangeWorker={setStratumWorker}
            onChangePassword={setStratumPass}
            connected={connected}
            connecting={connecting}
            subscribed={subscribed}
            authorized={authorized}
            isMining={isMining}
            hashrate={hashrate}
            totalHashes={totalHashes}
            acceptedCount={acceptedCount}
            rejectedCount={rejectedCount}
            poolError={poolError}
            activeJob={stratumJob}
            logs={poolLogs}
            onConnect={connectStratum}
            onDisconnect={disconnectStratum}
            onOpenMiner={() => setTab('miner')}
            activeAlgorithm={algorithm}
            onSelectAlgorithm={handleSelectAlgorithm}
            zCoin={zCoin}
            zAddress={zAddress}
            onChangeZCoin={(c) => {
              setZCoin(c);
              setZWallet(null);
              setZError(null);
            }}
            onChangeZAddress={(a) => {
              setZAddress(a);
              if (zError) setZError(null);
            }}
            zWallet={zWallet}
            zLoading={zLoading}
            zError={zError}
            onCheckZpoolWallet={() => void checkZpoolWallet()}
            onConnectZpool={connectZpoolAndMine}
            prices={prices}
            initialSubTab={poolsInitialSubTab}
          />
        )}

        {tab === 'algorithms' && (
          <AlgorithmsPanel
            activeAlgorithm={algorithm}
            onSelectAlgorithm={(a) => {
              handleSelectAlgorithm(a);
              setTab('miner');
            }}
            threads={threads}
            dutyCycle={dutyCycle}
            isMining={isMining}
          />
        )}

        {tab === 'android' && <AndroidExportPanel />}

        {tab === 'drive' && (
          <GoogleDrivePanel
            currentBackup={currentDriveBackup}
            onRestoreBackup={handleRestoreDriveBackup}
          />
        )}

        {tab === 'account' && (
          <div className="space-y-6">
            <FirebaseSyncCard
              currentConfig={{
                coin: (zCoin as CloudCoinCode) || 'LTC',
                walletAddress: zAddress,
                stratumHost,
                stratumPort,
                stratumWorker,
                stratumPass,
                algorithm,
                powerProfile: (powerProfile === 'eco' || powerProfile === 'max'
                  ? powerProfile
                  : 'balanced') as CloudPowerProfile,
                threads,
                dutyCycle,
                forceAutoConnect,
                neverDisconnect,
              }}
              currentSession={{
                mode: miningMode,
                algorithm: miningMode === 'cloud' ? vpsSummary?.algorithm ?? algorithm : algorithm,
                coin: ((miningMode === 'cloud' ? vpsSummary?.coin : zCoin) as CloudCoinCode) || 'LTC',
                poolHost: stratumHost,
                hashrateAvg: miningMode === 'cloud' ? vpsSummary?.hashrate ?? 0 : hashrate,
                acceptedCount: miningMode === 'cloud' ? vpsSummary?.acceptedCount ?? 0 : acceptedCount,
                rejectedCount: miningMode === 'cloud' ? vpsSummary?.rejectedCount ?? 0 : rejectedCount,
                totalHashes,
                durationSec: miningMode === 'cloud' ? vpsSummary?.uptimeSec ?? 0 : elapsedSec,
              }}
              onRestoreConfig={(cfg) => {
                const coinMatch = ZPOOL_COINS.find((c) => c.code === cfg.coin);
                if (coinMatch) setZCoin(coinMatch.code);
                if (cfg.walletAddress) setZAddress(cfg.walletAddress);
                if (cfg.stratumHost) setStratumHost(cfg.stratumHost);
                if (cfg.stratumPort) setStratumPort(cfg.stratumPort);
                setStratumWorker(cfg.stratumWorker);
                if (cfg.stratumPass) setStratumPass(cfg.stratumPass);
                if (cfg.algorithm in ALGORITHM_SPECS) {
                  setAlgorithm(cfg.algorithm as MiningAlgorithm);
                }
                if (cfg.powerProfile === 'eco' || cfg.powerProfile === 'balanced' || cfg.powerProfile === 'max') {
                  setPowerProfile(cfg.powerProfile as PowerProfileId);
                }
                setThreads(Math.max(1, Math.min(Math.max(1, hw.cores), cfg.threads)));
                setDutyCycle(Math.max(10, Math.min(100, cfg.dutyCycle)));
                setForceAutoConnect(cfg.forceAutoConnect);
                setNeverDisconnect(cfg.neverDisconnect);
                setZWallet(null);
                setZError(null);
              }}
            />
            <UserAuthPanel
              userToken={userToken}
              currentUser={currentUser}
              onAuthChange={(token, user) => {
                setUserToken(token);
                setCurrentUser(user);
              }}
              onApplyWalletToMiner={(coin, address) => {
                const coinMatch = ZPOOL_COINS.find((c) => c.code === coin);
                if (coinMatch) setZCoin(coinMatch.code);
                setZAddress(address);
                setZWallet(null);
                setZError(null);
                setTab('miner');
              }}
            />
          </div>
        )}

        {tab === 'admin' && (
          <AdminPanel
            adminToken={adminToken}
            onSetAdminToken={setAdminToken}
            zpoolPoolStats={zpoolPoolStats}
            onSyncClientWallet={(coin, address) => {
              const coinMatch = ZPOOL_COINS.find((c) => c.code === coin);
              if (coinMatch) setZCoin(coinMatch.code);
              setZAddress(address);
              setZWallet(null);
              setZError(null);
            }}
          />
        )}
      </main>

      {/* Mobile Bottom Tab Bar */}
      <nav
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#0B0F14] border-t border-[#1E293B] pb-safe"
        aria-label="Navegação mobile"
      >
        <div className="grid grid-cols-4 h-16">
          {(
            [
              { id: 'miner', label: 'Minerador', icon: Cpu },
              { id: 'pools', label: 'Pools', icon: Wallet },
              { id: 'algorithms', label: 'Algoritmos', icon: Gauge },
              { id: 'admin', label: 'Admin', icon: Server },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`min-h-[44px] flex flex-col items-center justify-center gap-1 ${
                  tab === item.id ? 'text-emerald-400' : 'text-slate-400'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span className="text-[10px] font-medium">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* AMOLED Dark Mode Overlay */}
      {amoledMode && (
        <div
          className="fixed inset-0 z-50 bg-black text-slate-300 flex flex-col items-center justify-between p-6"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md flex items-center justify-between pt-4">
            <span className="text-xs text-slate-500">Modo AMOLED Econômico</span>
            <button
              type="button"
              onClick={() => setAmoledMode(false)}
              className="min-h-[44px] px-3 py-2 rounded-lg border border-slate-800 text-xs flex items-center gap-1.5"
            >
              <X className="w-4 h-4" />
              <span>Sair</span>
            </button>
          </div>
          <div className="text-center space-y-3">
            <p className="text-xs text-slate-500">{spec.name}</p>
            <p className="text-4xl font-mono font-semibold text-emerald-400 tabular-nums">
              {formatHashrate(hashrate)}
            </p>
            <p className="text-xs font-mono text-slate-400 tabular-nums">
              Shares: {proofs.length} · {formatClock(elapsedSec)}
            </p>
          </div>
          <p className="text-xs text-slate-600 text-center max-w-xs pb-6">
            Pixels pretos economizam bateria em telas OLED/AMOLED durante a mineração.
          </p>
        </div>
      )}
    </div>
  );
}
