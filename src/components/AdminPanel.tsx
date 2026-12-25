import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Cpu,
  Download,
  HardDrive,
  KeyRound,
  Lock,
  LogOut,
  Play,
  RefreshCw,
  Save,
  Server,
  ShieldCheck,
  Square,
  Upload,
  Zap,
  Users,
  Terminal,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  ZPOOL_COINS,
  formatClock,
  formatHashrate,
  validateVpsWalletAddress,
} from '../lib/ecoEngine';
import { downloadVerifiedProjectZip } from '../lib/projectZipDownload';

type VpsCoinCode = 'BTC' | 'LTC' | 'SUGAR' | 'ADVC' | 'VRSC' | 'DASH' | 'BCH' | 'CUSTOM';
type VpsMiningAlgorithm =
  | 'yespower_advc'
  | 'yespower_sugar'
  | 'yespower_tide'
  | 'yespower_r16'
  | 'yespower_arm'
  | 'yescrypt'
  | 'yescrypt_r16'
  | 'minotaurx'
  | 'sha256d';
type VpsMinerEngine = 'armhash-native' | 'srbminer-multi' | 'cpuminer-opt';

interface VpsConfig {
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
  updatedAt: string | null;
}

interface VpsLogEntry {
  id: string;
  time: string;
  kind: 'info' | 'job' | 'accepted' | 'rejected' | 'error';
  message: string;
}

interface VpsMemoryTelemetry {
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

interface VpsNativeTelemetry {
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
  arch?: string;
  srbminerInstalled?: boolean;
  srbminerSupported?: boolean;
  srbminerPath?: string;
  cpuminerInstalled?: boolean;
  cpuminerPath?: string;
  installingEngine?: 'srbminer-multi' | 'cpuminer-opt' | 'all' | null;
  lastInstallMessage?: string | null;
  lastInstallError?: string | null;
}

interface VpsVirtualSlotPublic {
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

interface VpsVirtualizationTelemetry {
  activeSlotIndex: number;
  activeSlotLabel: string;
  totalSlots: number;
  cpuLoadAvg1m: number;
  cpuLoadAvg5m?: number;
  cpuLoadAvg15m?: number;
  cpuLoadRatioPct: number;
  totalCpuPct?: number;
  perCoreLoadPct?: number[];
  stealPct?: number;
  maxCpuLoadPct: number;
  effectiveMaxCpuLoadPct?: number;
  previewSafeLimitActive?: boolean;
  governorThrottled: boolean;
  effectiveDutyCycle: number;
  slots: VpsVirtualSlotPublic[];
}

interface VpsRuntimeStatus {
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
  memory?: VpsMemoryTelemetry;
  native?: VpsNativeTelemetry;
  virtualization?: VpsVirtualizationTelemetry;
  logs: VpsLogEntry[];
}

interface PublicSummary {
  requiresClaim: boolean;
  envPasscodeActive: boolean;
  enabled: boolean;
  autoStartOnBoot: boolean;
  running: boolean;
  connected: boolean;
  authorized: boolean;
  coin: VpsCoinCode;
  algorithm: VpsMiningAlgorithm;
  hasWallet: boolean;
  walletMasked: string;
  hashrate: number;
  acceptedCount: number;
  rejectedCount: number;
  uptimeSec: number;
  cpuCores: number;
  autoShutdownUnconfigured?: boolean;
  autoShutdownIdleMin?: number;
}

interface ZpoolPoolBucket {
  hashrate: number;
  workers: number;
  hashrateLast24h: number;
}

interface ZpoolPoolStatsMap {
  advc: ZpoolPoolBucket;
  sugar: ZpoolPoolBucket;
  tide: ZpoolPoolBucket;
  r16: ZpoolPoolBucket;
  yescrypt: ZpoolPoolBucket;
  yescryptR16: ZpoolPoolBucket;
  minotaurx: ZpoolPoolBucket;
  yespower: ZpoolPoolBucket;
}

interface AdminPanelProps {
  adminToken: string | null;
  onSetAdminToken: (token: string | null) => void;
  onSyncClientWallet: (coin: string, address: string) => void;
  zpoolPoolStats?: ZpoolPoolStatsMap;
}

const PRESET_BY_COIN: Record<
  Exclude<VpsCoinCode, 'CUSTOM'>,
  { host: string; port: number; algo: VpsMiningAlgorithm; password: string }
> = {
  LTC: { host: 'yespowerADVC.na.mine.zpool.ca', port: 6248, algo: 'yespower_advc', password: 'c=LTC,d=0.005' },
  BTC: { host: 'yespowerADVC.na.mine.zpool.ca', port: 6248, algo: 'yespower_advc', password: 'c=BTC,d=0.005' },
  SUGAR: { host: 'yespowerSUGAR.na.mine.zpool.ca', port: 6241, algo: 'yespower_sugar', password: 'c=SUGAR,d=0.005' },
  ADVC: { host: 'yespowerADVC.na.mine.zpool.ca', port: 6248, algo: 'yespower_advc', password: 'c=ADVC,d=0.005' },
  VRSC: { host: 'yespowerADVC.na.mine.zpool.ca', port: 6248, algo: 'yespower_advc', password: 'c=VRSC,d=0.005' },
  DASH: { host: 'yespowerADVC.na.mine.zpool.ca', port: 6248, algo: 'yespower_advc', password: 'c=DASH,d=0.005' },
  BCH: { host: 'yespowerADVC.na.mine.zpool.ca', port: 6248, algo: 'yespower_advc', password: 'c=BCH,d=0.005' },
};

const LOCAWEB_DEPLOY_CMD = `command -v apt-get >/dev/null && apt-get update -y && apt-get install -y unzip curl || dnf install -y unzip curl || yum install -y unzip curl
mkdir -p /opt/armhash && cd /opt/armhash
ZIP=$(find /root /home /tmp . -maxdepth 3 -type f -name "armhash-projeto*.zip" 2>/dev/null | head -n 1)
unzip -o "$ZIP" -x "data/*" "ssl/*" && bash instalar-vps.sh`;

export const AdminPanel: React.FC<AdminPanelProps> = ({
  adminToken,
  onSetAdminToken,
  onSyncClientWallet,
  zpoolPoolStats,
}) => {
  const [summary, setSummary] = useState<PublicSummary | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(true);

  // Auth inputs (kept strictly in React state)
  const [passcodeInput, setPasscodeInput] = useState('');
  const [confirmInput, setConfirmInput] = useState('');
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Authenticated state
  const [config, setConfig] = useState<VpsConfig | null>(null);
  const [status, setStatus] = useState<VpsRuntimeStatus | null>(null);
  const [envPasscodeActive, setEnvPasscodeActive] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [optimizingPerf, setOptimizingPerf] = useState(false);
  const [turboBoosting, setTurboBoosting] = useState(false);
  const [perfFeedback, setPerfFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Wallet balance quick check inside admin
  const [walletCheckMsg, setWalletCheckMsg] = useState<string | null>(null);
  const [checkingWallet, setCheckingWallet] = useState(false);

  // Change password state
  const [newPasscode, setNewPasscode] = useState('');
  const [changingPass, setChangingPass] = useState(false);
  const [passChangeMsg, setPassChangeMsg] = useState<string | null>(null);

  // Disk swap & native / external engines
  const [optimizingSwap, setOptimizingSwap] = useState(false);
  const [swapFeedback, setSwapFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [compilingNative, setCompilingNative] = useState(false);
  const [installingEngine, setInstallingEngine] = useState<'srbminer-multi' | 'cpuminer-opt' | 'all' | null>(null);
  const [nativeFeedback, setNativeFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [updatingCode, setUpdatingCode] = useState(false);
  const [updateFeedback, setUpdateFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const [copiedDeploy, setCopiedDeploy] = useState(false);
  const [downloadingZip, setDownloadingZip] = useState(false);
  const [zipError, setZipError] = useState<string | null>(null);

  interface VirtualAccountConfig {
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
  }

  const [virtualAccounts, setVirtualAccounts] = useState<VirtualAccountConfig[]>([]);
  const [accountForm, setAccountForm] = useState({
    authMethod: 'email' as 'email' | 'wallet',
    email: '',
    password: '',
    username: '',
    coin: 'LTC' as VpsCoinCode,
    wallet: '',
    workerName: '',
    algorithm: 'yespower_advc' as VpsMiningAlgorithm,
    allocatedThreads: 2,
    earningsMultiplier: 1.0,
  });
  const [accFeedback, setAccFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [savingAcc, setSavingAcc] = useState(false);
  const [installScripts, setInstallScripts] = useState<{ termux: string; linuxSystemd: string; docker: string } | null>(null);
  const [copiedScriptKey, setCopiedScriptKey] = useState<string | null>(null);

  const loadVirtualAccounts = useCallback(async (token: string) => {
    try {
      const resp = await fetch('/api/admin/virtual-accounts', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (resp.ok) {
        const data = await resp.json();
        if (data.virtualAccounts) setVirtualAccounts(data.virtualAccounts);
      }
    } catch {
      // ignore
    }
  }, []);

  const loadInstallScripts = useCallback(async (token: string) => {
    try {
      const resp = await fetch('/api/admin/miner-install-scripts', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (resp.ok) {
        const data = await resp.json();
        setInstallScripts(data);
      }
    } catch {
      // ignore
    }
  }, []);

  const handleSaveVirtualAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminToken) return;
    if (!accountForm.email.trim() && !accountForm.wallet.trim()) {
      setAccFeedback({ kind: 'err', text: 'Informe pelo menos um e-mail ou endereço de carteira (wallet).' });
      return;
    }
    setSavingAcc(true);
    setAccFeedback(null);
    try {
      const resp = await fetch('/api/admin/virtual-accounts', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          id: `acc_${Date.now()}`,
          ...accountForm,
          active: Boolean(accountForm.wallet.trim()),
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setAccFeedback({ kind: 'err', text: data.error ?? 'Falha ao salvar conta.' });
      } else {
        setAccFeedback({ kind: 'ok', text: data.message ?? 'Usuário cadastrado com sucesso!' });
        if (data.virtualAccounts) setVirtualAccounts(data.virtualAccounts);
        setAccountForm({
          authMethod: accountForm.authMethod,
          email: '',
          password: '',
          username: '',
          coin: 'LTC',
          wallet: '',
          workerName: '',
          algorithm: 'yespower_advc',
          allocatedThreads: 2,
          earningsMultiplier: 1.0,
        });
      }
    } catch {
      setAccFeedback({ kind: 'err', text: 'Erro de rede ao salvar usuário.' });
    } finally {
      setSavingAcc(false);
    }
  };

  const handleToggleVirtualAccount = async (id: string) => {
    if (!adminToken) return;
    setAccFeedback(null);
    try {
      const resp = await fetch('/api/admin/virtual-accounts/toggle', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ id }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setAccFeedback({ kind: 'err', text: data.error ?? 'Falha ao alterar status da conta.' });
      } else if (data.virtualAccounts) {
        setVirtualAccounts(data.virtualAccounts);
        setAccFeedback({ kind: 'ok', text: data.message ?? 'Status atualizado.' });
      }
    } catch {
      setAccFeedback({ kind: 'err', text: 'Erro de rede ao alterar status da conta.' });
    }
  };

  const handleDeleteVirtualAccount = async (id: string) => {
    if (!adminToken) return;
    try {
      const resp = await fetch('/api/admin/virtual-accounts/delete', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ id }),
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok && data.virtualAccounts) {
        setVirtualAccounts(data.virtualAccounts);
      }
    } catch {
      // ignore
    }
  };

  const loadSummary = useCallback(async () => {
    try {
      const resp = await fetch('/api/vps/public-summary', { cache: 'no-store' });
      if (resp.ok) {
        setSummary((await resp.json()) as PublicSummary);
      }
    } catch {
      // ignore
    } finally {
      setSummaryLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  const loadAdminState = useCallback(
    async (token: string, fullLoad = false) => {
      try {
        const endpoint = fullLoad ? '/api/admin/vps-config' : '/api/admin/vps-status';
        const resp = await fetch(endpoint, {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
        });
        if (resp.status === 401) {
          onSetAdminToken(null);
          setAuthError('Sessão expirada. Entre novamente.');
          return;
        }
        if (!resp.ok) return;
        const data = await resp.json();
        if (fullLoad && data.config) {
          setConfig(data.config as VpsConfig);
        }
        if (data.status) {
          setStatus(data.status as VpsRuntimeStatus);
        }
        if (typeof data.envPasscodeActive === 'boolean') {
          setEnvPasscodeActive(data.envPasscodeActive);
        }
      } catch {
        // ignore transient network error
      }
    },
    [onSetAdminToken]
  );

  useEffect(() => {
    if (!adminToken) return;
    void loadAdminState(adminToken, true);
    void loadVirtualAccounts(adminToken);
    void loadInstallScripts(adminToken);
    const id = window.setInterval(() => {
      void loadAdminState(adminToken, false);
      void loadVirtualAccounts(adminToken);
    }, 4000);
    return () => window.clearInterval(id);
  }, [adminToken, loadAdminState, loadVirtualAccounts, loadInstallScripts]);

  const handleClaim = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    if (passcodeInput.length < 6) {
      setAuthError('A senha administrativa deve ter pelo menos 6 caracteres.');
      return;
    }
    if (passcodeInput !== confirmInput) {
      setAuthError('As duas senhas digitadas não conferem.');
      return;
    }
    setAuthLoading(true);
    try {
      const resp = await fetch('/api/admin/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode: passcodeInput }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setAuthError(data.error ?? 'Falha ao configurar senha inicial.');
        return;
      }
      setPasscodeInput('');
      setConfirmInput('');
      setConfig(data.config as VpsConfig);
      setStatus(data.status as VpsRuntimeStatus);
      onSetAdminToken(data.token as string);
      void loadSummary();
    } catch {
      setAuthError('Erro de comunicação com o servidor.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    if (!passcodeInput) {
      setAuthError('Digite a senha administrativa.');
      return;
    }
    setAuthLoading(true);
    try {
      const resp = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode: passcodeInput }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setAuthError(data.error ?? 'Falha ao autenticar.');
        return;
      }
      setPasscodeInput('');
      setConfig(data.config as VpsConfig);
      setStatus(data.status as VpsRuntimeStatus);
      onSetAdminToken(data.token as string);
    } catch {
      setAuthError('Erro de comunicação com o servidor.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleSelectCoin = (coin: VpsCoinCode) => {
    if (!config) return;
    setWalletCheckMsg(null);
    setFeedback(null);
    if (coin === 'CUSTOM') {
      setConfig({ ...config, coin });
      return;
    }
    const preset = PRESET_BY_COIN[coin];
    setConfig({
      ...config,
      coin,
      poolHost: preset.host,
      poolPort: preset.port,
      algorithm: preset.algo,
      password: preset.password,
      useTls: false,
    });
  };

  const saveVpsConfig = async (overrideEnabled?: boolean) => {
    if (!adminToken || !config) return;
    setFeedback(null);
    const nextEnabled = typeof overrideEnabled === 'boolean' ? overrideEnabled : config.enabled;

    if (nextEnabled || config.wallet.trim()) {
      const check = validateVpsWalletAddress(config.coin, config.wallet);
      if (!check.valid) {
        setFeedback({
          kind: 'err',
          text: check.error ?? `Carteira ${config.coin} inválida.`,
        });
        return;
      }
    }

    setSaving(true);
    try {
      const payload: VpsConfig = { ...config, enabled: nextEnabled };
      const resp = await fetch('/api/admin/vps-config', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify(payload),
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.status === 401) {
        onSetAdminToken(null);
        return;
      }
      if (!resp.ok) {
        setFeedback({ kind: 'err', text: data.error ?? 'Falha ao salvar configuração.' });
        return;
      }
      const saved = data.config as VpsConfig;
      setConfig(saved);
      setStatus(data.status as VpsRuntimeStatus);
      if (saved.syncClientWallet && saved.wallet.trim() && saved.coin !== 'CUSTOM') {
        onSyncClientWallet(saved.coin, saved.wallet.trim());
      }
      setFeedback({
        kind: 'ok',
        text: saved.enabled
          ? 'Configuração salva! Minerador VPS ativo em segundo plano 24h.'
          : 'Configuração salva no servidor VPS.',
      });
      void loadSummary();
    } catch {
      setFeedback({ kind: 'err', text: 'Erro de rede ao salvar configuração na VPS.' });
    } finally {
      setSaving(false);
    }
  };

  const controlVpsMiner = async (action: 'start' | 'stop' | 'test-exclusive') => {
    if (!adminToken) return;
    setSaving(true);
    setFeedback(null);
    try {
      const resp = await fetch('/api/admin/vps-control', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ action }),
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.status === 401) {
        onSetAdminToken(null);
        return;
      }
      if (!resp.ok) {
        setFeedback({ kind: 'err', text: data.error ?? 'Erro ao controlar minerador VPS.' });
        return;
      }
      setConfig(data.config as VpsConfig);
      setStatus(data.status as VpsRuntimeStatus);
      setFeedback({
        kind: 'ok',
        text:
          action === 'start'
            ? 'Minerador VPS iniciado.'
            : action === 'test-exclusive'
              ? 'Teste de mineração exclusivo para o administrador iniciado (100% CPU).'
              : 'Minerador VPS encerrado.',
      });
      void loadSummary();
    } catch {
      setFeedback({ kind: 'err', text: 'Erro de rede ao controlar minerador VPS.' });
    } finally {
      setSaving(false);
    }
  };

  const checkConfiguredWalletBalance = async () => {
    if (!config || !config.wallet.trim()) return;
    setCheckingWallet(true);
    setWalletCheckMsg(null);
    try {
      const resp = await fetch(`/api/pool/zpool-wallet/${encodeURIComponent(config.wallet.trim())}`, {
        cache: 'no-store',
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setWalletCheckMsg(data.error ?? 'Erro ao consultar saldo na Zpool.');
      } else {
        setWalletCheckMsg(
          `Não pago: ${Number(data.unpaid ?? 0).toFixed(8)} ${data.currency || config.coin} · Pago: ${Number(data.balance ?? 0).toFixed(8)}`
        );
      }
    } catch {
      setWalletCheckMsg('Erro de conexão ao consultar carteira.');
    } finally {
      setCheckingWallet(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminToken) return;
    setPassChangeMsg(null);
    if (newPasscode.length < 6) {
      setPassChangeMsg('A nova senha precisa ter no mínimo 6 caracteres.');
      return;
    }
    setChangingPass(true);
    try {
      const resp = await fetch('/api/admin/change-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ newPasscode }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setPassChangeMsg(data.error ?? 'Não foi possível alterar a senha.');
      } else {
        setNewPasscode('');
        setPassChangeMsg('Senha administrativa atualizada com sucesso.');
      }
    } catch {
      setPassChangeMsg('Erro de conexão ao atualizar senha.');
    } finally {
      setChangingPass(false);
    }
  };

  const handleOptimizeDiskSwap = async () => {
    if (!adminToken) return;
    setOptimizingSwap(true);
    setSwapFeedback(null);
    try {
      const resp = await fetch('/api/admin/optimize-disk-swap', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ swapMb: 1024 }),
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.status === 401) {
        onSetAdminToken(null);
        return;
      }
      if (data.status) {
        setStatus(data.status as VpsRuntimeStatus);
      }
      if (!resp.ok) {
        setSwapFeedback({
          kind: 'err',
          text: data.error ?? 'Não foi possível configurar swap no HD agora.',
        });
      } else {
        setSwapFeedback({
          kind: 'ok',
          text: data.message ?? 'Swap em disco ativado com sucesso.',
        });
      }
    } catch {
      setSwapFeedback({ kind: 'err', text: 'Erro de rede ao otimizar swap em disco.' });
    } finally {
      setOptimizingSwap(false);
    }
  };

  const handleOptimizePerformance = async () => {
    if (!adminToken) return;
    setOptimizingPerf(true);
    setPerfFeedback(null);
    try {
      const resp = await fetch('/api/admin/optimize-performance', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.status === 401) {
        onSetAdminToken(null);
        return;
      }
      if (data.config) setConfig(data.config as VpsConfig);
      if (data.status) setStatus(data.status as VpsRuntimeStatus);
      if (!resp.ok) {
        setPerfFeedback({ kind: 'err', text: data.error ?? 'Falha ao otimizar performance.' });
      } else {
        setPerfFeedback({ kind: 'ok', text: data.message ?? 'Performance maximizada com sucesso!' });
      }
      void loadSummary();
    } catch {
      setPerfFeedback({ kind: 'err', text: 'Erro de rede ao otimizar performance.' });
    } finally {
      setOptimizingPerf(false);
    }
  };

  const handleTurboBoost = async () => {
    if (!adminToken) return;
    setTurboBoosting(true);
    setPerfFeedback(null);
    try {
      const resp = await fetch('/api/admin/turbo-boost', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.status === 401) {
        onSetAdminToken(null);
        return;
      }
      if (data.config) setConfig(data.config as VpsConfig);
      if (data.status) setStatus(data.status as VpsRuntimeStatus);
      if (!resp.ok) {
        setPerfFeedback({ kind: 'err', text: data.error ?? 'Falha ao ativar Turbo Boost.' });
      } else {
        setPerfFeedback({ kind: 'ok', text: data.message ?? '⚡ Turbo Boost ativado com sucesso!' });
      }
      void loadSummary();
    } catch {
      setPerfFeedback({ kind: 'err', text: 'Erro de rede ao ativar Turbo Boost.' });
    } finally {
      setTurboBoosting(false);
    }
  };

  const handleCompileNative = async () => {
    if (!adminToken) return;
    setCompilingNative(true);
    setNativeFeedback(null);
    try {
      const resp = await fetch('/api/admin/compile-native', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.status === 401) {
        onSetAdminToken(null);
        return;
      }
      if (data.status) {
        setStatus(data.status as VpsRuntimeStatus);
      }
      if (!resp.ok) {
        setNativeFeedback({
          kind: 'err',
          text: data.error ?? 'Falha ao compilar o minerador nativo C na VPS.',
        });
      } else {
        setNativeFeedback({
          kind: 'ok',
          text: data.message ?? 'Minerador nativo C compilado com sucesso!',
        });
      }
    } catch {
      setNativeFeedback({ kind: 'err', text: 'Erro de rede ao acionar compilação nativa.' });
    } finally {
      setCompilingNative(false);
    }
  };

  const handleInstallEngine = async (engine: 'srbminer-multi' | 'cpuminer-opt' | 'all') => {
    if (!adminToken) return;
    setInstallingEngine(engine);
    setNativeFeedback(null);
    try {
      const resp = await fetch('/api/admin/install-engine', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ engine }),
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.status === 401) {
        onSetAdminToken(null);
        return;
      }
      if (data.status) {
        setStatus(data.status as VpsRuntimeStatus);
      }
      if (!resp.ok) {
        setNativeFeedback({
          kind: 'err',
          text: data.error ?? `Falha ao instalar ${engine} na VPS.`,
        });
      } else {
        setNativeFeedback({
          kind: 'ok',
          text: data.message ?? `Motor ${engine} instalado com sucesso!`,
        });
      }
    } catch {
      setNativeFeedback({ kind: 'err', text: 'Erro de rede ao instalar motor de mineração.' });
    } finally {
      setInstallingEngine(null);
    }
  };

  const handleUpdateCode = async () => {
    if (!adminToken) return;
    setUpdatingCode(true);
    setUpdateFeedback(null);
    try {
      const resp = await fetch('/api/admin/update-code', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.status === 401) {
        onSetAdminToken(null);
        return;
      }
      if (data.status) {
        setStatus(data.status as VpsRuntimeStatus);
      }
      if (data.config) {
        setConfig(data.config as VpsConfig);
      }
      if (!resp.ok) {
        setUpdateFeedback({
          kind: 'err',
          text: data.error ?? 'Falha ao atualizar código via nuvem.',
        });
      } else {
        setUpdateFeedback({
          kind: 'ok',
          text: data.message ?? 'Código atualizado e minerador nativo C recompilado com PGO + LTO!',
        });
      }
      void loadSummary();
    } catch {
      setUpdateFeedback({ kind: 'err', text: 'Erro de rede ao solicitar atualização de código.' });
    } finally {
      setUpdatingCode(false);
    }
  };

  const handleUploadZip = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !adminToken) return;
    setUpdatingCode(true);
    setUpdateFeedback(null);
    try {
      const resp = await fetch('/api/admin/upload-zip', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/zip',
          Authorization: `Bearer ${adminToken}`,
        },
        body: file,
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.status === 401) {
        onSetAdminToken(null);
        return;
      }
      if (data.status) {
        setStatus(data.status as VpsRuntimeStatus);
      }
      if (data.config) {
        setConfig(data.config as VpsConfig);
      }
      if (!resp.ok) {
        setUpdateFeedback({
          kind: 'err',
          text: data.error ?? 'Falha ao aplicar o pacote armhash-projeto.zip.',
        });
      } else {
        setUpdateFeedback({
          kind: 'ok',
          text: data.message ?? 'Pacote ZIP aplicado e minerador nativo C recompilado!',
        });
      }
      void loadSummary();
    } catch {
      setUpdateFeedback({ kind: 'err', text: 'Erro de rede ao enviar o pacote ZIP.' });
    } finally {
      setUpdatingCode(false);
    }
  };

  const copyDeployCmd = async () => {
    try {
      await navigator.clipboard.writeText(LOCAWEB_DEPLOY_CMD);
      setCopiedDeploy(true);
      window.setTimeout(() => setCopiedDeploy(false), 1800);
    } catch {
      // ignore
    }
  };

  if (!adminToken) {
    const needsClaim = summary?.requiresClaim ?? false;
    return (
      <div className="max-w-3xl mx-auto space-y-6">
        <div>
          <h1 className="text-2xl sm:text-3xl font-display font-bold text-slate-100 tracking-tight text-balance">
            Painel Administrativo do Servidor VPS
          </h1>
          <p className="text-xs sm:text-sm text-slate-400 mt-1">
            Configure a carteira de recebimento e ative a mineração autônoma 24h diretamente na CPU do servidor (Locaweb Cloud / Linux VPS).
          </p>
        </div>

        {/* Public VPS Status Overview */}
        <section className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-xl bg-[#121821] border border-[#1E293B] p-4 text-xs font-mono tabular-nums">
          <div>
            <span className="text-slate-400 block font-sans">Estado VPS</span>
            <span className={`font-semibold ${summary?.running ? 'text-emerald-400' : 'text-slate-300'}`}>
              {summaryLoading ? 'Verificando...' : summary?.running ? 'Minerando 24h' : 'Parado'}
            </span>
          </div>
          <div>
            <span className="text-slate-400 block font-sans">Hashrate VPS</span>
            <span className="text-slate-100 font-semibold">{formatHashrate(summary?.hashrate ?? 0)}</span>
          </div>
          <div>
            <span className="text-slate-400 block font-sans">Carteira</span>
            <span className="text-slate-200 truncate block">
              {summary?.hasWallet ? `${summary.coin} · ${summary.walletMasked}` : 'Não configurada'}
            </span>
          </div>
          <div>
            <span className="text-slate-400 block font-sans">Shares / vCPUs</span>
            <span className="text-slate-200">
              {summary?.acceptedCount ?? 0} aceitos · {summary?.cpuCores ?? '—'} vCPUs
            </span>
          </div>
        </section>

        {/* Auth Form */}
        <section className="rounded-xl bg-[#121821] border border-[#1E293B] p-6 space-y-5">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-lg bg-[#0B0F14] border border-[#1E293B] flex items-center justify-center shrink-0">
              <Lock className="w-5 h-5 text-emerald-400" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-100">
                {needsClaim ? 'Primeiro Acesso — Definir Senha de Administrador' : 'Acesso Restrito ao Administrador'}
              </h2>
              <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                {needsClaim
                  ? 'Nenhuma senha foi definida ainda neste servidor. Crie uma senha mestre (mínimo 6 caracteres) para proteger a carteira e o controle da VPS.'
                  : summary?.envPasscodeActive
                    ? 'Autenticação protegida pela variável de ambiente ADMIN_PASSCODE no servidor.'
                    : 'Digite sua senha administrativa salva neste servidor para gerenciar a carteira e a mineração 24h.'}
              </p>
            </div>
          </div>

          <form onSubmit={needsClaim ? handleClaim : handleLogin} className="space-y-4">
            <div>
              <label className="text-xs text-slate-400 block mb-1.5" htmlFor="admin-pass">
                {needsClaim ? 'Nova Senha Administrativa' : 'Senha Administrativa'}
              </label>
              <input
                id="admin-pass"
                type="password"
                autoComplete={needsClaim ? 'new-password' : 'current-password'}
                value={passcodeInput}
                onChange={(e) => setPasscodeInput(e.target.value)}
                placeholder="Mínimo 6 caracteres..."
                className="w-full min-h-[44px] px-3 rounded-lg bg-[#0B0F14] border border-[#243041] text-sm text-slate-100"
              />
            </div>

            {needsClaim && (
              <div>
                <label className="text-xs text-slate-400 block mb-1.5" htmlFor="admin-pass-confirm">
                  Confirmar Senha Administrativa
                </label>
                <input
                  id="admin-pass-confirm"
                  type="password"
                  autoComplete="new-password"
                  value={confirmInput}
                  onChange={(e) => setConfirmInput(e.target.value)}
                  placeholder="Repita a senha..."
                  className="w-full min-h-[44px] px-3 rounded-lg bg-[#0B0F14] border border-[#243041] text-sm text-slate-100"
                />
              </div>
            )}

            {authError && (
              <p className="text-xs text-rose-400 bg-rose-950/30 border border-rose-500/30 rounded-lg p-3">
                {authError}
              </p>
            )}

            <button
              type="submit"
              disabled={authLoading}
              className="min-h-[44px] px-5 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white inline-flex items-center gap-2 whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <KeyRound className="w-4 h-4" />
              <span>
                {authLoading
                  ? 'Verificando...'
                  : needsClaim
                    ? 'Definir Senha e Entrar'
                    : 'Entrar no Painel Admin'}
              </span>
            </button>
          </form>
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-display font-bold text-slate-100 tracking-tight text-balance">
            Administração & Mineração Contínua VPS
          </h1>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-400 mt-1.5 font-mono tabular-nums">
            <span>{status?.cpuCores ?? '—'} vCPUs no servidor</span>
            <span aria-hidden="true">·</span>
            <span>{status?.totalMemMb ? `${status.totalMemMb} MB RAM` : '—'}</span>
            <span aria-hidden="true">·</span>
            <span>
              {status?.native?.engineActive === 'srbminer-multi'
                ? 'SRBMiner-MULTI 3.2.2'
                : status?.native?.engineActive === 'cpuminer-opt'
                  ? 'cpuminer-opt v26.1'
                  : status?.native?.engineActive === 'native-c'
                    ? 'Nativo C (-O3)'
                    : status?.simdActive
                      ? 'WASM SIMD v128'
                      : 'WASM Node'}
            </span>
            {config?.updatedAt && (
              <>
                <span aria-hidden="true">·</span>
                <span>Salvo em {new Date(config.updatedAt).toLocaleString('pt-BR')}</span>
              </>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => onSetAdminToken(null)}
          className="min-h-[40px] px-4 py-2 rounded-lg bg-[#121821] hover:bg-[#1A222E] border border-[#1E293B] text-xs font-medium text-slate-200 inline-flex items-center gap-2 self-start sm:self-auto whitespace-nowrap shrink-0"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>Bloquear Painel</span>
        </button>
      </div>

      {/* 4-Column KPI Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl bg-[#121821] border border-[#1E293B] p-4">
          <span className="text-xs text-slate-400">Estado na VPS</span>
          <p
            className={`text-xl font-mono font-bold mt-1 ${
              status?.running
                ? status.reconnecting
                  ? 'text-amber-300'
                  : 'text-emerald-400'
                : 'text-slate-200'
            }`}
          >
            {status?.running ? (status.reconnecting ? 'Reconectando' : 'Minerando 24h') : 'Parado'}
          </p>
          <p className="text-[11px] font-mono text-slate-400 mt-1">
            {status?.connected
              ? status.authorized
                ? 'Pool autorizado'
                : status.subscribed
                  ? 'Subscrito ao pool'
                  : 'Handshake TCP'
              : 'Stratum offline'}
          </p>
        </div>

        <div className="rounded-xl bg-[#121821] border border-[#1E293B] p-4">
          <span className="text-xs text-slate-400">Hashrate do Servidor</span>
          <p className="text-xl font-mono font-bold text-slate-100 mt-1 tabular-nums">
            {formatHashrate(status?.hashrate ?? 0)}
          </p>
          <p className="text-[11px] font-mono text-slate-400 mt-1 tabular-nums">
            {status?.activeThreads ?? 0} / {status?.cpuCores ?? '—'} vCPUs ativas
          </p>
        </div>

        <div className="rounded-xl bg-[#121821] border border-[#1E293B] p-4">
          <span className="text-xs text-slate-400">Shares Enviados (VPS)</span>
          <p className="text-xl font-mono font-bold text-emerald-400 mt-1 tabular-nums">
            {status?.acceptedCount ?? 0} aceitos
          </p>
          <p className="text-[11px] font-mono text-slate-400 mt-1 tabular-nums">
            {status?.rejectedCount ?? 0} rejeitados · Diff {status?.difficulty ?? '—'}
          </p>
        </div>

        <div className="rounded-xl bg-[#121821] border border-[#1E293B] p-4">
          <span className="text-xs text-slate-400">Tempo Contínuo & Boot</span>
          <p className="text-xl font-mono font-bold text-slate-100 mt-1 tabular-nums">
            {formatClock(status?.uptimeSec ?? 0)}
          </p>
          <p className="text-[11px] font-mono text-slate-400 mt-1">
            Boot automático: {config?.autoStartOnBoot ? 'Ativo' : 'Desligado'}
          </p>
        </div>
      </section>

      {/* Main 2-Column Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Wallet & VPS Miner Configuration */}
        <section className="lg:col-span-7 rounded-xl bg-[#121821] border border-[#1E293B] p-5 space-y-5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-slate-100">
                Configuração da Carteira e Mineração Automática
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Salva diretamente no disco da VPS (<span className="font-mono">data/vps-config.json</span>) para iniciar sozinho mesmo após reiniciar o servidor.
              </p>
            </div>
            <Server className="w-5 h-5 text-slate-400 shrink-0" />
          </div>

          {!config ? (
            <p className="text-xs text-slate-400 py-6">Carregando configuração da VPS...</p>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                <div className="sm:col-span-4">
                  <label className="text-xs text-slate-400 block mb-1.5" htmlFor="vps-coin">
                    Moeda / Pool
                  </label>
                  <select
                    id="vps-coin"
                    value={config.coin}
                    onChange={(e) => handleSelectCoin(e.target.value as VpsCoinCode)}
                    className="w-full min-h-[44px] px-3 rounded-lg bg-[#0B0F14] border border-[#243041] text-sm text-slate-100"
                  >
                    {ZPOOL_COINS.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.label}
                      </option>
                    ))}
                    <option value="CUSTOM">Pool Stratum Customizado</option>
                  </select>
                </div>

                <div className="sm:col-span-8">
                  <label className="text-xs text-slate-400 block mb-1.5" htmlFor="vps-wallet">
                    Endereço da Carteira de Recebimento ({config.coin})
                  </label>
                  <div className="flex gap-2">
                    <input
                      id="vps-wallet"
                      type="text"
                      value={config.wallet}
                      onChange={(e) => {
                        setConfig({ ...config, wallet: e.target.value });
                        setWalletCheckMsg(null);
                      }}
                      placeholder={
                        config.coin === 'CUSTOM'
                          ? 'Carteira ou usuário do pool...'
                          : ZPOOL_COINS.find((c) => c.code === config.coin)?.placeholder
                      }
                      className="flex-1 min-h-[44px] px-3 rounded-lg bg-[#0B0F14] border border-[#243041] text-sm font-mono text-slate-100"
                    />
                    {config.coin !== 'CUSTOM' && (
                      <button
                        type="button"
                        disabled={checkingWallet || !config.wallet.trim()}
                        onClick={checkConfiguredWalletBalance}
                        className="min-h-[44px] px-3 rounded-lg bg-[#1A222E] hover:bg-[#232D3D] border border-[#283344] text-xs font-medium text-slate-200 flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Saldo</span>
                      </button>
                    )}
                  </div>
                  {walletCheckMsg && (
                    <p className="text-[11px] font-mono text-emerald-400 mt-1.5">{walletCheckMsg}</p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="text-xs text-slate-400 block mb-1.5" htmlFor="vps-worker">
                    Nome do Worker na VPS
                  </label>
                  <input
                    id="vps-worker"
                    type="text"
                    value={config.workerName}
                    onChange={(e) => setConfig({ ...config, workerName: e.target.value })}
                    placeholder="LocawebVPS"
                    className="w-full min-h-[44px] px-3 rounded-lg bg-[#0B0F14] border border-[#243041] text-sm font-mono text-slate-100"
                  />
                </div>

                <div>
                  <label className="text-xs text-slate-400 block mb-1.5" htmlFor="vps-algo">
                    Algoritmo
                  </label>
                  <select
                    id="vps-algo"
                    value={config.algorithm}
                    onChange={(e) => {
                      const nextAlgo = e.target.value as VpsMiningAlgorithm;
                      const algoEndpoints: Partial<Record<VpsMiningAlgorithm, { host: string; port: number }>> = {
                        yespower_advc: { host: 'yespowerADVC.na.mine.zpool.ca', port: 6248 },
                        yespower_sugar: { host: 'yespowerSUGAR.na.mine.zpool.ca', port: 6241 },
                        yespower_tide: { host: 'yespowerTIDE.na.mine.zpool.ca', port: 6239 },
                        yespower_r16: { host: 'yespowerR16.na.mine.zpool.ca', port: 6534 },
                        yespower_arm: { host: 'yespower.na.mine.zpool.ca', port: 6234 },
                        yescrypt: { host: 'yescrypt.na.mine.zpool.ca', port: 6233 },
                        yescrypt_r16: { host: 'yescryptR16.na.mine.zpool.ca', port: 6333 },
                        minotaurx: { host: 'minotaurx.na.mine.zpool.ca', port: 7019 },
                      };
                      const ep = algoEndpoints[nextAlgo];
                      setConfig({
                        ...config,
                        algorithm: nextAlgo,
                        ...(ep ? { poolHost: ep.host, poolPort: ep.port } : {}),
                      });
                    }}
                    className="w-full min-h-[44px] px-3 rounded-lg bg-[#0B0F14] border border-[#243041] text-sm text-slate-100"
                  >
                    <option value="yespower_advc">Yespower-ADVC (Zpool · 6248)</option>
                    <option value="yespower_tide">Yespower-TIDE (Tidecoin · 6239)</option>
                    <option value="yespower_r16">Yespower-R16 (Yenten · 6534)</option>
                    <option value="yespower_sugar">Yespower-SUGAR (Sugarchain · 6241)</option>
                    <option value="yespower_arm">Yespower 1.0 Genérico (6234)</option>
                    <option value="yescrypt">Yescrypt (Zpool · 6233)</option>
                    <option value="yescrypt_r16">Yescrypt-R16 (Zpool · 6333)</option>
                    <option value="minotaurx">MinotaurX (Zpool · 7019)</option>
                    <option value="sha256d">SHA-256d Midstate</option>
                  </select>
                </div>

                <div>
                  <label className="text-xs text-slate-400 block mb-1.5" htmlFor="vps-pass">
                    Senha / Parâmetro Stratum
                  </label>
                  <input
                    id="vps-pass"
                    type="text"
                    value={config.password}
                    onChange={(e) => setConfig({ ...config, password: e.target.value })}
                    className="w-full min-h-[44px] px-3 rounded-lg bg-[#0B0F14] border border-[#243041] text-sm font-mono text-slate-100"
                  />
                </div>
              </div>

              {/* Engine Selection (User Choice) */}
              <div className="rounded-lg bg-[#0B0F14] border border-[#1E293B] p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-medium text-slate-200" htmlFor="vps-engine">
                    Motor de Mineração na VPS
                  </label>
                  <span className="text-[11px] font-mono text-slate-400">
                    Escolha o binário ativo para a CPU
                  </span>
                </div>
                <select
                  id="vps-engine"
                  value={config.minerEngine ?? 'armhash-native'}
                  onChange={(e) =>
                    setConfig({ ...config, minerEngine: e.target.value as VpsMinerEngine })
                  }
                  className="w-full min-h-[44px] px-3 rounded-lg bg-[#121821] border border-[#243041] text-sm text-slate-100"
                >
                  <option value="armhash-native">
                    ARMHash Nativo C (-O3 / WASM SIMD) — 0% taxa {status?.native?.compiled ? '(Pronto)' : ''}
                  </option>
                  <option value="srbminer-multi">
                    SRBMiner-MULTI 3.2.2 (AVX2/AVX-512 Assembly · 0.85% fee) — {status?.native?.srbminerInstalled ? 'Instalado' : 'Não instalado'}
                  </option>
                  <option value="cpuminer-opt">
                    cpuminer-opt v26.1 JayDDee (C/Assembly -march=native · 0% taxa) — {status?.native?.cpuminerInstalled ? 'Instalado' : 'Não instalado'}
                  </option>
                </select>
                {config.minerEngine === 'srbminer-multi' && !status?.native?.srbminerInstalled && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-amber-300 bg-amber-950/20 border border-amber-500/30 rounded-md px-2.5 py-2">
                    <span>SRBMiner-MULTI 3.2.2 ainda não foi baixado nesta máquina.</span>
                    <button
                      type="button"
                      disabled={installingEngine !== null}
                      onClick={() => void handleInstallEngine('srbminer-multi')}
                      className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-semibold disabled:opacity-50"
                    >
                      {installingEngine === 'srbminer-multi' ? 'Instalando...' : 'Instalar SRBMiner agora'}
                    </button>
                  </div>
                )}
                {config.minerEngine === 'cpuminer-opt' && !status?.native?.cpuminerInstalled && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-amber-300 bg-amber-950/20 border border-amber-500/30 rounded-md px-2.5 py-2">
                    <span>cpuminer-opt ainda não foi compilado nesta VPS.</span>
                    <button
                      type="button"
                      disabled={installingEngine !== null}
                      onClick={() => void handleInstallEngine('cpuminer-opt')}
                      className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-semibold disabled:opacity-50"
                    >
                      {installingEngine === 'cpuminer-opt' ? 'Compilando...' : 'Instalar cpuminer-opt'}
                    </button>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="text-xs text-slate-400 block mb-1.5" htmlFor="vps-host">
                    Host Stratum da Pool
                  </label>
                  <input
                    id="vps-host"
                    type="text"
                    value={config.poolHost}
                    onChange={(e) => setConfig({ ...config, poolHost: e.target.value })}
                    className="w-full min-h-[44px] px-3 rounded-lg bg-[#0B0F14] border border-[#243041] text-sm font-mono text-slate-100"
                  />
                </div>

                <div>
                  <label className="text-xs text-slate-400 block mb-1.5" htmlFor="vps-port">
                    Porta TCP/SSL
                  </label>
                  <input
                    id="vps-port"
                    type="number"
                    min={1}
                    max={65535}
                    value={config.poolPort}
                    onChange={(e) =>
                      setConfig({ ...config, poolPort: Number(e.target.value) || 6248 })
                    }
                    className="w-full min-h-[44px] px-3 rounded-lg bg-[#0B0F14] border border-[#243041] text-sm font-mono text-slate-100 tabular-nums"
                  />
                </div>
              </div>

              {/* Quick CPU Overload Limit Presets */}
              <div className="space-y-2 pt-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs text-slate-300 font-medium">
                    Perfil de Carga & Proteção de CPU
                  </span>
                  {status?.virtualization?.previewSafeLimitActive && (
                    <span className="text-[11px] font-mono text-amber-300">
                      Preview local: teto automático {status.virtualization.effectiveMaxCpuLoadPct ?? 85}% (nice +5)
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {([
                    { label: 'Eco', pct: 60, duty: 65, desc: '60% teto' },
                    { label: 'Equilibrado', pct: 85, duty: 85, desc: '85% teto' },
                    { label: 'Máximo', pct: 100, duty: 100, desc: '100% teto' },
                  ] as const).map((preset) => {
                    const isSelected = (config.maxCpuLoadPct ?? 85) === preset.pct && config.dutyCycle === preset.duty;
                    const maxCores = Math.max(1, status?.cpuCores ?? config.threads);
                    return (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() =>
                          setConfig({
                            ...config,
                            threads: preset.pct === 60 ? Math.max(1, Math.floor(maxCores * 0.75)) : maxCores,
                            dutyCycle: preset.duty,
                            maxCpuLoadPct: preset.pct,
                          })
                        }
                        className={`px-3 py-2 rounded-lg border text-xs font-medium text-left ${
                          isSelected
                            ? 'bg-emerald-500/15 border-emerald-500/60 text-emerald-300'
                            : 'bg-[#0B0F14] border-[#1E293B] text-slate-300 hover:border-slate-500'
                        }`}
                      >
                        <span className="block font-semibold">{preset.label}</span>
                        <span className="block text-[11px] font-mono text-slate-400">{preset.desc}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* CPU, Duty Cycle & Disk Cache Sliders */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                <div>
                  <div className="flex justify-between text-xs mb-1.5">
                    <span className="text-slate-400">Threads CPU na VPS</span>
                    <span className="font-mono text-slate-200 tabular-nums">
                      {config.threads} / {status?.cpuCores ?? config.threads} vCPUs
                    </span>
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={Math.max(1, status?.cpuCores ?? 8)}
                    value={config.threads}
                    onChange={(e) => setConfig({ ...config, threads: Number(e.target.value) })}
                    className="w-full accent-emerald-500 h-2 bg-[#0B0F14] rounded-lg cursor-pointer"
                  />
                </div>

                <div>
                  <div className="flex justify-between text-xs mb-1.5">
                    <span className="text-slate-400">Uso de CPU na VPS</span>
                    <span className="font-mono text-slate-200 tabular-nums">{config.dutyCycle}%</span>
                  </div>
                  <input
                    type="range"
                    min={20}
                    max={100}
                    step={5}
                    value={config.dutyCycle}
                    onChange={(e) => setConfig({ ...config, dutyCycle: Number(e.target.value) })}
                    className="w-full accent-emerald-500 h-2 bg-[#0B0F14] rounded-lg cursor-pointer"
                  />
                </div>
              </div>

              <div>
                <div className="flex justify-between text-xs mb-1.5">
                  <span className="text-slate-400">Alocação de Cache / Journal em Disco (HD/SSD)</span>
                  <span className="font-mono text-slate-200 tabular-nums">{config.diskCacheMb ?? 256} MB</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={2048}
                  step={128}
                  value={config.diskCacheMb ?? 256}
                  onChange={(e) => setConfig({ ...config, diskCacheMb: Number(e.target.value) })}
                  className="w-full accent-emerald-500 h-2 bg-[#0B0F14] rounded-lg cursor-pointer"
                />
              </div>

              <div>
                <div className="flex justify-between text-xs mb-1.5">
                  <span className="text-slate-400">Limite Carga CPU (Anti-Sobrecarga)</span>
                  <span className="font-mono text-slate-200 tabular-nums">
                    {config.maxCpuLoadPct ?? 85}%
                    {status?.virtualization?.previewSafeLimitActive &&
                    (config.maxCpuLoadPct ?? 85) > (status.virtualization.effectiveMaxCpuLoadPct ?? 85)
                      ? ` (efetivo ${status.virtualization.effectiveMaxCpuLoadPct ?? 85}% no preview)`
                      : ''}
                  </span>
                </div>
                <input
                  type="range"
                  min={50}
                  max={100}
                  step={5}
                  value={config.maxCpuLoadPct ?? 85}
                  onChange={(e) => setConfig({ ...config, maxCpuLoadPct: Number(e.target.value) })}
                  className="w-full accent-emerald-500 h-2 bg-[#0B0F14] rounded-lg cursor-pointer"
                />
              </div>

              {/* Live per-vCPU Processing Stats & Real Pool Hashrate */}
              <div className="rounded-lg bg-[#0B0F14] border border-[#1E293B] p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-200">
                    Estatística ao Vivo por vCPU
                  </span>
                  <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                    Total: {(status?.virtualization?.totalCpuPct ?? 0).toFixed(0)}% · Ativas:{' '}
                    {status?.activeThreads ?? 0}/{status?.cpuCores ?? '—'} threads
                  </span>
                </div>

                {status?.virtualization?.perCoreLoadPct && status.virtualization.perCoreLoadPct.length > 0 ? (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {status.virtualization.perCoreLoadPct.map((pct, idx) => {
                      const barClass =
                        pct >= 90 ? 'bg-rose-500' : pct >= 70 ? 'bg-amber-400' : 'bg-emerald-500';
                      return (
                        <div key={idx} className="space-y-1">
                          <div className="flex justify-between text-[11px] font-mono tabular-nums">
                            <span className="text-slate-400">vCPU {idx}</span>
                            <span className="text-slate-100">{pct.toFixed(0)}%</span>
                          </div>
                          <div className="h-2 w-full rounded bg-[#121821] overflow-hidden">
                            <div
                              className={`h-full ${barClass}`}
                              style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-[11px] font-mono text-slate-500">
                    Aguardando amostragem ao vivo das vCPUs...
                  </p>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-[#1E293B] text-[11px] font-mono tabular-nums">
                  <div>
                    <span className="text-slate-500 block font-sans">Load Avg (1/5/15m)</span>
                    <span className="text-slate-200">
                      {status?.virtualization
                        ? `${status.virtualization.cpuLoadAvg1m.toFixed(2)} / ${(status.virtualization.cpuLoadAvg5m ?? 0).toFixed(2)} / ${(status.virtualization.cpuLoadAvg15m ?? 0).toFixed(2)}`
                        : '—'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block font-sans">Teto Efetivo</span>
                    <span className={status?.virtualization?.governorThrottled ? 'text-amber-300' : 'text-emerald-400'}>
                      {status?.virtualization?.effectiveMaxCpuLoadPct ?? config.maxCpuLoadPct ?? 85}%
                      {status?.virtualization?.governorThrottled ? ' (Ativo)' : ''}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block font-sans">Steal (Host)</span>
                    <span className="text-slate-200">
                      {(status?.virtualization?.stealPct ?? 0).toFixed(1)}%
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block font-sans">Ambiente</span>
                    <span className={status?.virtualization?.previewSafeLimitActive ? 'text-amber-300' : 'text-emerald-400'}>
                      {status?.virtualization?.previewSafeLimitActive ? 'Preview Seguro' : 'VPS Produção'}
                    </span>
                  </div>
                </div>

                {zpoolPoolStats && (() => {
                  const algoBucket =
                    config.algorithm === 'yespower_sugar'
                      ? { label: 'YespowerSUGAR', ...zpoolPoolStats.sugar }
                      : config.algorithm === 'yespower_tide'
                        ? { label: 'YespowerTIDE', ...zpoolPoolStats.tide }
                        : config.algorithm === 'yespower_r16'
                          ? { label: 'YespowerR16', ...zpoolPoolStats.r16 }
                          : config.algorithm === 'yescrypt'
                            ? { label: 'Yescrypt', ...zpoolPoolStats.yescrypt }
                            : config.algorithm === 'yescrypt_r16'
                              ? { label: 'YescryptR16', ...zpoolPoolStats.yescryptR16 }
                              : config.algorithm === 'minotaurx'
                                ? { label: 'MinotaurX', ...zpoolPoolStats.minotaurx }
                                : config.algorithm === 'yespower_arm'
                                  ? { label: 'Yespower', ...zpoolPoolStats.yespower }
                                  : { label: 'YespowerADVC', ...zpoolPoolStats.advc };
                  const vpsHr = status?.hashrate ?? 0;
                  const sharePct = algoBucket.hashrate > 0 && vpsHr > 0 ? (vpsHr / algoBucket.hashrate) * 100 : 0;
                  return (
                    <div className="pt-2 border-t border-[#1E293B] flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
                      <span className="text-slate-400 font-sans">
                        Pool Real ({algoBucket.label} · Zpool):{' '}
                        <strong className="font-mono text-slate-100">
                          {algoBucket.hashrate > 0 ? formatHashrate(algoBucket.hashrate) : '—'}
                        </strong>
                        {algoBucket.workers > 0 ? ` · ${algoBucket.workers} workers` : ''}
                      </span>
                      <span className="text-emerald-400">
                        24h: {algoBucket.hashrateLast24h > 0 ? formatHashrate(algoBucket.hashrateLast24h) : '—'} ·
                        Participação: {sharePct > 0 ? `${sharePct.toFixed(2)}%` : '0.00%'}
                      </span>
                    </div>
                  );
                })()}
              </div>

              {/* Auto-Shutdown Unconfigured & Idle Protection */}
              <div className="rounded-lg bg-[#0B0F14] border border-[#1E293B] p-3.5 space-y-3">
                <div>
                  <div className="flex justify-between text-xs mb-1.5">
                    <span className="text-slate-300 font-medium">
                      Desligar Automaticamente por Falta de Uso (Ociosidade)
                    </span>
                    <span className="font-mono font-semibold text-emerald-400 tabular-nums">
                      {(config.autoShutdownIdleMin ?? 30) === 0
                        ? 'Desativado'
                        : `${config.autoShutdownIdleMin ?? 30} min`}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={Math.max(180, config.autoShutdownIdleMin ?? 30)}
                    step={5}
                    value={config.autoShutdownIdleMin ?? 30}
                    onChange={(e) =>
                      setConfig({ ...config, autoShutdownIdleMin: Number(e.target.value) })
                    }
                    className="w-full accent-emerald-500 h-2 bg-[#121821] rounded-lg cursor-pointer"
                  />
                  <p className="text-[11px] text-slate-400 mt-1 leading-relaxed">
                    {(config.autoShutdownIdleMin ?? 30) > 0
                      ? `O minerador VPS sem shares/atividade por ${config.autoShutdownIdleMin} min é desligado automaticamente para economizar CPU.`
                      : 'Desligamento por ociosidade desativado (a VPS permanece ativa mesmo sem interação).'}
                  </p>
                </div>

                <label className="flex items-center gap-3 text-xs text-slate-200 cursor-pointer pt-1 border-t border-[#1E293B]">
                  <input
                    type="checkbox"
                    checked={config.autoShutdownUnconfigured ?? true}
                    onChange={(e) =>
                      setConfig({ ...config, autoShutdownUnconfigured: e.target.checked })
                    }
                    className="w-4 h-4 accent-emerald-500 rounded"
                  />
                  <span>
                    Desligar automaticamente mineradores sem configuração válida (sem carteira ou sem jobs ativos)
                  </span>
                </label>
              </div>

              {/* Persistent Checkboxes */}
              <div className="space-y-2.5 pt-2 border-t border-[#1E293B]">
                <label className="flex items-center gap-3 text-xs text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.preferNativeMiner ?? true}
                    onChange={(e) => setConfig({ ...config, preferNativeMiner: e.target.checked })}
                    className="w-4 h-4 accent-emerald-500 rounded"
                  />
                  <span>Usar minerador nativo C (-O3) compilado na VPS (fallback automático para WASM SIMD)</span>
                </label>

                <label className="flex items-center gap-3 text-xs text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.autoStartOnBoot}
                    onChange={(e) => setConfig({ ...config, autoStartOnBoot: e.target.checked })}
                    className="w-4 h-4 accent-emerald-500 rounded"
                  />
                  <span>Sempre iniciar mineração automaticamente ao ligar ou reiniciar a VPS</span>
                </label>

                <label className="flex items-center gap-3 text-xs text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.syncClientWallet}
                    onChange={(e) => setConfig({ ...config, syncClientWallet: e.target.checked })}
                    className="w-4 h-4 accent-emerald-500 rounded"
                  />
                  <span>Aplicar esta carteira como padrão para quem abrir o app web</span>
                </label>

                <label className="flex items-center gap-3 text-xs text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.useTls}
                    onChange={(e) => setConfig({ ...config, useTls: e.target.checked })}
                    className="w-4 h-4 accent-emerald-500 rounded"
                  />
                  <span>Usar Stratum+SSL (TLS) na conexão da VPS com o pool</span>
                </label>
              </div>

              {feedback && (
                <p
                  className={`text-xs rounded-lg p-3 border ${
                    feedback.kind === 'ok'
                      ? 'text-emerald-300 bg-emerald-950/30 border-emerald-500/30'
                      : 'text-rose-400 bg-rose-950/30 border-rose-500/30'
                  }`}
                >
                  {feedback.text}
                </p>
              )}

              <div className="flex flex-wrap gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void saveVpsConfig()}
                  className="min-h-[44px] px-4 py-2 rounded-lg bg-[#1A222E] hover:bg-[#232D3D] border border-[#283344] text-xs font-medium text-slate-100 inline-flex items-center gap-2 whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  <Save className="w-4 h-4" />
                  <span>Salvar Configuração</span>
                </button>

                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void saveVpsConfig(true)}
                  className="min-h-[44px] px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white inline-flex items-center gap-2 whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  <Play className="w-4 h-4" />
                  <span>{status?.running ? 'Aplicar e Reiniciar 24h' : 'Salvar e Minerar 24h na VPS'}</span>
                </button>

                {status?.running && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void controlVpsMiner('stop')}
                    className="min-h-[44px] px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white inline-flex items-center gap-2 whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    <Square className="w-3.5 h-3.5" />
                    <span>Parar Minerador VPS</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={saving || !config.wallet.trim()}
                  title={!config.wallet.trim() ? 'Configure uma carteira master antes de testar mineração exclusiva' : undefined}
                  onClick={() => void controlVpsMiner('test-exclusive')}
                  className="min-h-[44px] px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white inline-flex items-center gap-2 whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  <Cpu className="w-4 h-4" />
                  <span>Testar Mineração Exclusiva Admin (100% CPU)</span>
                </button>
              </div>

              {status?.exclusiveAdminTest && (
                <div className="rounded-lg bg-indigo-950/40 border border-indigo-500/40 p-3 text-xs text-indigo-300 font-mono flex items-center gap-2">
                  <Cpu className="w-4 h-4 text-indigo-400 shrink-0" />
                  <span>TESTE DE CPU EXCLUSIVO PARA O ADMINISTRADOR ATIVO: 100% dos threads da VPS dedicados exclusivamente à carteira configurada.</span>
                </div>
              )}
            </div>
          )}
        </section>

        {/* Right: VPS Live Logs & Security / Deploy */}
        <div className="lg:col-span-5 space-y-6">
          <section className="rounded-xl bg-[#121821] border border-[#1E293B] p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-slate-100">
                Atividade do Servidor VPS
              </h2>
              <span className="text-xs font-mono text-slate-400 tabular-nums">
                {(status?.totalHashes ?? 0).toLocaleString('pt-BR')} hashes
              </span>
            </div>

            {status?.currentJobId && (
              <p className="text-xs font-mono text-emerald-300 bg-[#0B0F14] border border-[#1E293B] rounded-lg px-3 py-2">
                Job ativo: {status.currentJobId} · Dificuldade {status.difficulty}
              </p>
            )}

            {status?.authError && (
              <p className="text-xs text-rose-400 bg-rose-950/30 border border-rose-500/30 rounded-lg p-3">
                Erro de autorização no pool: {status.authError}
              </p>
            )}

            <div className="space-y-1.5 max-h-64 overflow-y-auto pr-1">
              {!status || status.logs.length === 0 ? (
                <p className="text-xs text-slate-500 py-6 text-center">
                  Logs da mineração em segundo plano na VPS aparecerão aqui após salvar e iniciar.
                </p>
              ) : (
                status.logs.map((entry) => (
                  <div
                    key={entry.id}
                    className="flex gap-2.5 text-xs font-mono py-1.5 border-b border-[#1A222E]"
                  >
                    <span className="text-slate-500 shrink-0 tabular-nums">{entry.time}</span>
                    <span
                      className={
                        entry.kind === 'accepted'
                          ? 'text-emerald-400'
                          : entry.kind === 'error' || entry.kind === 'rejected'
                            ? 'text-rose-400'
                            : entry.kind === 'job'
                              ? 'text-sky-400'
                              : 'text-slate-300'
                      }
                    >
                      {entry.message}
                    </span>
                  </div>
                ))
              )}
            </div>
          </section>

          {/* Disk & RAM Allocation Panel */}
          <section className="rounded-xl bg-[#121821] border border-[#1E293B] p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <HardDrive className="w-4 h-4 text-emerald-400 shrink-0" />
                <h2 className="text-base font-semibold text-slate-100">
                  Memória RAM & Alocação no HD/SSD
                </h2>
              </div>
              {status?.memory && (
                <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                  {status.memory.diskCacheAllocatedMb} MB reservados
                </span>
              )}
            </div>

            {status?.memory && (
              <div className="grid grid-cols-2 gap-3 text-xs font-mono tabular-nums bg-[#0B0F14] border border-[#1E293B] rounded-lg p-3.5">
                <div>
                  <span className="text-slate-400 font-sans block text-[11px]">RAM Livre / Total</span>
                  <span className="text-slate-100 font-semibold">
                    {status.memory.ramFreeMb} / {status.memory.ramTotalMb} MB
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 font-sans block text-[11px]">Swap no HD/SSD</span>
                  <span className={status.memory.swapTotalMb > 0 ? 'text-emerald-400 font-semibold' : 'text-amber-300 font-semibold'}>
                    {status.memory.swapTotalMb > 0
                      ? `${status.memory.swapFreeMb} / ${status.memory.swapTotalMb} MB`
                      : 'Desativado (0 MB)'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 font-sans block text-[11px]">Disco VPS Livre</span>
                  <span className="text-slate-200">
                    {(status.memory.diskFreeMb / 1024).toFixed(1)} / {(status.memory.diskTotalMb / 1024).toFixed(1)} GB
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 font-sans block text-[11px]">Arquivo Cache Disco</span>
                  <span className="text-slate-200 truncate block">{status.memory.diskCachePath}</span>
                </div>
              </div>
            )}

            <p className="text-[11px] text-slate-400 leading-relaxed">
              O cálculo ativo do Yespower permanece na RAM rápida (9 MB/thread) para velocidade máxima. O Swap no HD/SSD move processos ociosos do Linux para o disco, evitando queda por falta de memória enquanto grava o histórico contínuo no disco.
            </p>

            {swapFeedback && (
              <p
                className={`text-xs rounded-lg p-3 border ${
                  swapFeedback.kind === 'ok'
                    ? 'text-emerald-300 bg-emerald-950/30 border-emerald-500/30'
                    : 'text-amber-300 bg-amber-950/30 border-amber-500/30'
                }`}
              >
                {swapFeedback.text}
              </p>
            )}

            <button
              type="button"
              disabled={optimizingSwap}
              onClick={() => void handleOptimizeDiskSwap()}
              className="w-full min-h-[40px] px-4 py-2 rounded-lg bg-[#1A222E] hover:bg-[#232D3D] border border-[#283344] text-xs font-medium text-slate-100 inline-flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <HardDrive className="w-3.5 h-3.5 text-emerald-400" />
              <span>
                {optimizingSwap
                  ? 'Configurando Swap no HD...'
                  : status?.memory && status.memory.swapTotalMb >= 1024
                    ? `Swap no HD Ativo (${status.memory.swapTotalMb} MB)`
                    : 'Ativar Swap 1 GB no HD'}
              </span>
            </button>
          </section>

          {/* Engines & Anti-Overload CPU Governor */}
          <section className="rounded-xl bg-[#121821] border border-[#1E293B] p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Cpu className="w-4 h-4 text-emerald-400 shrink-0" />
                <h2 className="text-base font-semibold text-slate-100">
                  Motores de Mineração & Governador CPU
                </h2>
              </div>
              <span
                className={`text-[11px] font-mono ${
                  status?.native?.engineActive && status.native.engineActive !== 'stopped'
                    ? 'text-emerald-400'
                    : 'text-slate-400'
                }`}
              >
                {status?.native?.engineActive === 'srbminer-multi'
                  ? 'SRBMiner 3.2.2 Ativo'
                  : status?.native?.engineActive === 'cpuminer-opt'
                    ? 'cpuminer-opt Ativo'
                    : status?.native?.engineActive === 'native-c'
                      ? 'Nativo C Ativo'
                      : status?.native?.engineActive === 'wasm-simd'
                        ? 'WASM SIMD Ativo'
                        : 'Parado'}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs font-mono tabular-nums bg-[#0B0F14] border border-[#1E293B] rounded-lg p-3.5">
              <div>
                <span className="text-slate-400 font-sans block text-[11px]">ARMHash Nativo C</span>
                <span className={status?.native?.compiled ? 'text-emerald-400 font-semibold' : 'text-amber-300 font-semibold'}>
                  {status?.native?.compiled ? 'Compilado (-O3)' : 'Não compilado'}
                </span>
              </div>
              <div>
                <span className="text-slate-400 font-sans block text-[11px]">SRBMiner-MULTI 3.2.2</span>
                <span
                  className={
                    status?.native?.srbminerInstalled
                      ? 'text-emerald-400 font-semibold'
                      : status?.native?.srbminerSupported === false
                        ? 'text-slate-500 font-semibold'
                        : 'text-amber-300 font-semibold'
                  }
                >
                  {status?.native?.srbminerInstalled
                    ? 'Instalado (x86_64)'
                    : status?.native?.srbminerSupported === false
                      ? `Somente x86_64 (${status?.native?.arch ?? 'arm'})`
                      : 'Não instalado'}
                </span>
              </div>
              <div>
                <span className="text-slate-400 font-sans block text-[11px]">cpuminer-opt v26.1</span>
                <span className={status?.native?.cpuminerInstalled ? 'text-emerald-400 font-semibold' : 'text-amber-300 font-semibold'}>
                  {status?.native?.cpuminerInstalled ? 'Compilado (JayDDee)' : 'Não instalado'}
                </span>
              </div>
              <div>
                <span className="text-slate-400 font-sans block text-[11px]">Compilador C (VPS)</span>
                <span className={status?.native?.compilerAvailable ? 'text-emerald-400 font-semibold' : 'text-amber-300'}>
                  {status?.native?.compilerAvailable ? 'GCC / Clang Pronto' : 'Indisponível'}
                </span>
              </div>
              <div>
                <span className="text-slate-400 font-sans block text-[11px]">Carga Real (1 min)</span>
                <span
                  className={
                    status?.virtualization?.governorThrottled
                      ? 'text-amber-300 font-semibold'
                      : 'text-slate-100 font-semibold'
                  }
                >
                  {status?.virtualization
                    ? `${status.virtualization.cpuLoadAvg1m.toFixed(2)} (${status.virtualization.cpuLoadRatioPct}%)`
                    : '—'}
                </span>
              </div>
              <div>
                <span className="text-slate-400 font-sans block text-[11px]">Duty / Teto Efetivo</span>
                <span className="text-emerald-400 font-semibold">
                  {status?.virtualization?.effectiveDutyCycle ?? config?.dutyCycle ?? 90}% /{' '}
                  {status?.virtualization?.effectiveMaxCpuLoadPct ?? config?.maxCpuLoadPct ?? 85}%
                  {status?.virtualization?.previewSafeLimitActive
                    ? ' (Preview)'
                    : status?.virtualization?.governorThrottled
                      ? ' (Governador)'
                      : ''}
                </span>
              </div>
              <div className="col-span-2 pt-2 border-t border-[#1E293B] flex items-center justify-between">
                <span className="text-slate-400 font-sans text-[11px]">Última Compilação Nativa:</span>
                <span className="text-slate-200 font-mono text-[11px]">
                  {status?.native?.lastCompileAt
                    ? new Date(status.native.lastCompileAt).toLocaleString('pt-BR')
                    : 'Aguardando compilação'}
                </span>
              </div>
            </div>

            {status?.native?.lastCompileError && (
              <p className="text-[11px] text-rose-400 bg-rose-950/30 border border-rose-500/30 rounded-lg p-2.5">
                Último erro de compilação: {status.native.lastCompileError}
              </p>
            )}

            {updateFeedback && (
              <p
                className={`text-xs rounded-lg p-3 border ${
                  updateFeedback.kind === 'ok'
                    ? 'text-emerald-300 bg-emerald-950/30 border-emerald-500/30'
                    : 'text-rose-400 bg-rose-950/30 border-rose-500/30'
                }`}
              >
                {updateFeedback.text}
              </p>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                disabled={updatingCode}
                onClick={() => void handleUpdateCode()}
                className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white inline-flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>
                  {updatingCode ? 'Atualizando...' : 'Atualizar da Nuvem (OTA)'}
                </span>
              </button>

              <label
                className={`w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#1A222E] hover:bg-[#232D3D] border border-[#283344] text-xs font-medium text-slate-100 inline-flex items-center justify-center gap-2 cursor-pointer ${
                  updatingCode ? 'opacity-50 pointer-events-none' : ''
                }`}
              >
                <Upload className="w-3.5 h-3.5 text-emerald-400" />
                <span>Enviar ZIP Manualmente</span>
                <input
                  type="file"
                  accept=".zip,application/zip"
                  disabled={updatingCode}
                  onChange={handleUploadZip}
                  className="hidden"
                />
              </label>
            </div>

            {nativeFeedback && (
              <p
                className={`text-xs rounded-lg p-3 border ${
                  nativeFeedback.kind === 'ok'
                    ? 'text-emerald-300 bg-emerald-950/30 border-emerald-500/30'
                    : 'text-rose-400 bg-rose-950/30 border-rose-500/30'
                }`}
              >
                {nativeFeedback.text}
              </p>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                disabled={installingEngine !== null || status?.native?.srbminerSupported === false}
                onClick={() => void handleInstallEngine('srbminer-multi')}
                className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#1A222E] hover:bg-[#232D3D] border border-[#283344] text-xs font-medium text-slate-100 inline-flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5 text-emerald-400" />
                <span>
                  {installingEngine === 'srbminer-multi'
                    ? 'Instalando SRBMiner...'
                    : status?.native?.srbminerInstalled
                      ? 'Reinstalar SRBMiner 3.2.2'
                      : 'Instalar SRBMiner 3.2.2'}
                </span>
              </button>

              <button
                type="button"
                disabled={installingEngine !== null}
                onClick={() => void handleInstallEngine('cpuminer-opt')}
                className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#1A222E] hover:bg-[#232D3D] border border-[#283344] text-xs font-medium text-slate-100 inline-flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <Terminal className="w-3.5 h-3.5 text-sky-400" />
                <span>
                  {installingEngine === 'cpuminer-opt'
                    ? 'Compilando cpuminer-opt...'
                    : status?.native?.cpuminerInstalled
                      ? 'Recompilar cpuminer-opt'
                      : 'Compilar cpuminer-opt'}
                </span>
              </button>
            </div>

            <button
              type="button"
              disabled={compilingNative || status?.native?.compilerAvailable === false}
              onClick={() => void handleCompileNative()}
              className="w-full min-h-[40px] px-4 py-2 rounded-lg bg-[#1A222E] hover:bg-[#232D3D] border border-[#283344] text-xs font-medium text-slate-100 inline-flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <Cpu className="w-3.5 h-3.5 text-emerald-400" />
              <span>
                {compilingNative
                  ? 'Compilando Minerador Nativo C (PGO + LTO)...'
                  : status?.native?.compiled
                    ? 'Recompilar ARMHash Nativo C (PGO + LTO)'
                    : 'Compilar ARMHash Nativo C (-O3) na VPS'}
              </span>
            </button>

            {perfFeedback && (
              <p
                className={`text-xs rounded-lg p-3 border mt-2 ${
                  perfFeedback.kind === 'ok'
                    ? 'text-emerald-300 bg-emerald-950/30 border-emerald-500/30'
                    : 'text-rose-400 bg-rose-950/30 border-rose-500/30'
                }`}
              >
                {perfFeedback.text}
              </p>
            )}

            <div className="flex flex-col sm:flex-row gap-2.5 mt-2">
              <button
                type="button"
                disabled={turboBoosting}
                onClick={() => void handleTurboBoost()}
                className="flex-1 min-h-[44px] px-4 py-2.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-xs font-bold text-white inline-flex items-center justify-center gap-2 disabled:opacity-50 shadow-lg shadow-amber-900/30"
              >
                <Zap className="w-4 h-4 text-amber-200" />
                <span>
                  {turboBoosting ? 'Ativando Turbo Boost...' : '⚡ FORÇAR TURBO BOOST (100% GANHOS)'}
                </span>
              </button>

              <button
                type="button"
                disabled={optimizingPerf}
                onClick={() => void handleOptimizePerformance()}
                className="flex-1 min-h-[44px] px-4 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white inline-flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <Cpu className="w-3.5 h-3.5" />
                <span>
                  {optimizingPerf ? 'Otimizando...' : '🚀 Ativar Eficiência Máxima'}
                </span>
              </button>
            </div>
          </section>

          <section className="rounded-xl bg-[#121821] border border-[#1E293B] p-5 space-y-4">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
              <h2 className="text-base font-semibold text-slate-100">
                Segurança & Instalação Locaweb VPS
              </h2>
            </div>

            {envPasscodeActive ? (
              <p className="text-xs text-slate-400 leading-relaxed">
                A senha administrativa está sendo gerenciada pela variável de ambiente{' '}
                <span className="font-mono text-slate-200">ADMIN_PASSCODE</span> no servidor.
              </p>
            ) : (
              <form onSubmit={handleChangePassword} className="space-y-2.5">
                <label className="text-xs text-slate-400 block" htmlFor="admin-new-pass">
                  Alterar Senha Administrativa
                </label>
                <div className="flex gap-2">
                  <input
                    id="admin-new-pass"
                    type="password"
                    autoComplete="new-password"
                    value={newPasscode}
                    onChange={(e) => setNewPasscode(e.target.value)}
                    placeholder="Nova senha (mín. 6 caracteres)"
                    className="flex-1 min-h-[40px] px-3 rounded-lg bg-[#0B0F14] border border-[#243041] text-xs text-slate-100"
                  />
                  <button
                    type="submit"
                    disabled={changingPass}
                    className="min-h-[40px] px-3.5 rounded-lg bg-[#1A222E] hover:bg-[#232D3D] border border-[#283344] text-xs font-medium text-slate-200 whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    {changingPass ? 'Salvando...' : 'Atualizar'}
                  </button>
                </div>
                {passChangeMsg && (
                  <p className="text-[11px] text-emerald-400">{passChangeMsg}</p>
                )}
              </form>
            )}

            <div className="pt-3 border-t border-[#1E293B] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-300">
                  Instalar / Atualizar no Servidor Dedicado ou VPS (root)
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={downloadingZip}
                    onClick={async () => {
                      setDownloadingZip(true);
                      setZipError(null);
                      try {
                        await downloadVerifiedProjectZip();
                      } catch (err) {
                        setZipError(
                          err instanceof Error ? err.message : 'Falha ao baixar armhash-projeto.zip.'
                        );
                      } finally {
                        setDownloadingZip(false);
                      }
                    }}
                    className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-[11px] font-semibold text-white inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                  >
                    <Download className="w-3 h-3" />
                    <span>{downloadingZip ? 'Baixando...' : 'Baixar ZIP'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={copyDeployCmd}
                    className="px-2.5 py-1 rounded bg-[#1A222E] hover:bg-[#232D3D] border border-[#283344] text-[11px] font-medium text-slate-200 inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                  >
                    {copiedDeploy ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedDeploy ? 'Copiado' : 'Copiar'}</span>
                  </button>
                </div>
              </div>
              {zipError && (
                <p className="text-[11px] text-rose-300 bg-rose-950/30 border border-rose-500/40 rounded px-2.5 py-1.5">
                  {zipError}
                </p>
              )}
              <p className="text-[11px] text-slate-400 leading-relaxed">
                1. Clique em <strong className="text-slate-200">Baixar ZIP</strong> acima e envie o arquivo{' '}
                <span className="font-mono text-slate-300">armhash-projeto.zip</span> para{' '}
                <span className="font-mono text-slate-300">/root/</span> no servidor dedicado (via Termius, WinSCP ou{' '}
                <span className="font-mono text-slate-300">scp</span>). Depois cole no terminal root:
              </p>
              <pre className="p-3 rounded-lg bg-[#0B0F14] border border-[#1E293B] overflow-x-auto text-[11px] font-mono text-slate-300 leading-relaxed">
                <code>{LOCAWEB_DEPLOY_CMD}</code>
              </pre>
            </div>
          </section>

          {/* Virtual Accounts & Earnings Control Section */}
          <section className="rounded-xl bg-[#121821] border border-[#1E293B] p-5 space-y-5 lg:col-span-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-emerald-400 shrink-0" />
                <h2 className="text-base font-semibold text-slate-100">
                  Gerenciamento de Contas e Usuários Virtualizados (Controle de Ganhos)
                </h2>
              </div>
              <span className="text-xs font-mono text-emerald-400 bg-emerald-950/40 border border-emerald-500/30 px-2.5 py-1 rounded-full">
                {virtualAccounts.length} conta(s) ativa(s)
              </span>
            </div>

            <p className="text-xs text-slate-400 leading-relaxed">
              Cadastre usuários por <strong className="text-slate-200">e-mail</strong> ou <strong className="text-slate-200">wallet</strong> (ou ambos), defina senha opcional para login na aba <strong className="text-slate-200">Conta</strong> e aprove/pause quem usa threads reais da VPS.
            </p>

            {/* Add User / Virtual Account Form */}
            <form onSubmit={handleSaveVirtualAccount} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 bg-[#0B0F14] border border-[#1E293B] p-4 rounded-xl">
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">Cadastro por</label>
                <select
                  value={accountForm.authMethod}
                  onChange={(e) =>
                    setAccountForm({ ...accountForm, authMethod: e.target.value as 'email' | 'wallet' })
                  }
                  className="w-full min-h-[38px] px-3 rounded-lg bg-[#121821] border border-[#243041] text-xs text-slate-100"
                >
                  <option value="email">E-mail</option>
                  <option value="wallet">Wallet (Carteira)</option>
                </select>
              </div>
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">
                  E-mail {accountForm.authMethod === 'email' ? '*' : '(opcional)'}
                </label>
                <input
                  type="email"
                  required={accountForm.authMethod === 'email'}
                  value={accountForm.email}
                  onChange={(e) => setAccountForm({ ...accountForm, email: e.target.value })}
                  placeholder="usuario@email.com"
                  className="w-full min-h-[38px] px-3 rounded-lg bg-[#121821] border border-[#243041] text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">Nome de Usuário (opcional)</label>
                <input
                  type="text"
                  value={accountForm.username}
                  onChange={(e) => setAccountForm({ ...accountForm, username: e.target.value })}
                  placeholder="ex: joao_miner"
                  className="w-full min-h-[38px] px-3 rounded-lg bg-[#121821] border border-[#243041] text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">Senha de Login (opcional)</label>
                <input
                  type="password"
                  minLength={6}
                  value={accountForm.password}
                  onChange={(e) => setAccountForm({ ...accountForm, password: e.target.value })}
                  placeholder="Mínimo 6 caracteres"
                  className="w-full min-h-[38px] px-3 rounded-lg bg-[#121821] border border-[#243041] text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">Moeda / Cripto</label>
                <select
                  value={accountForm.coin}
                  onChange={(e) => {
                    const c = e.target.value as VpsCoinCode;
                    const p = PRESET_BY_COIN[c as Exclude<VpsCoinCode, 'CUSTOM'>];
                    setAccountForm({
                      ...accountForm,
                      coin: c,
                      algorithm: p ? p.algo : accountForm.algorithm,
                    });
                  }}
                  className="w-full min-h-[38px] px-3 rounded-lg bg-[#121821] border border-[#243041] text-xs text-slate-100"
                >
                  <option value="SUGAR">Sugar (SUGAR)</option>
                  <option value="LTC">Litecoin (LTC)</option>
                  <option value="BTC">Bitcoin (BTC)</option>
                  <option value="ADVC">AduC (ADVC)</option>
                  <option value="VRSC">VerusCoin (VRSC)</option>
                  <option value="DASH">Dash (DASH)</option>
                  <option value="BCH">Bitcoin Cash (BCH)</option>
                </select>
              </div>
              <div className="sm:col-span-2 lg:col-span-3">
                <label className="text-[11px] text-slate-400 block mb-1">
                  Endereço da Carteira (Wallet) {accountForm.authMethod === 'wallet' ? '*' : '(opcional)'}
                </label>
                <input
                  type="text"
                  required={accountForm.authMethod === 'wallet'}
                  value={accountForm.wallet}
                  onChange={(e) => setAccountForm({ ...accountForm, wallet: e.target.value })}
                  placeholder="Cole o endereço da carteira do usuário..."
                  className="w-full min-h-[38px] px-3 rounded-lg bg-[#121821] border border-[#243041] text-xs text-slate-100 font-mono"
                />
              </div>
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">Threads Alocadas</label>
                <input
                  type="number"
                  min={1}
                  max={64}
                  value={accountForm.allocatedThreads}
                  onChange={(e) => setAccountForm({ ...accountForm, allocatedThreads: Number(e.target.value) })}
                  className="w-full min-h-[38px] px-3 rounded-lg bg-[#121821] border border-[#243041] text-xs text-slate-100 font-mono"
                />
              </div>
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">Multiplicador de Ganhos</label>
                <input
                  type="number"
                  step="0.1"
                  min="0.5"
                  max="5.0"
                  value={accountForm.earningsMultiplier}
                  onChange={(e) => setAccountForm({ ...accountForm, earningsMultiplier: Number(e.target.value) })}
                  className="w-full min-h-[38px] px-3 rounded-lg bg-[#121821] border border-[#243041] text-xs text-slate-100 font-mono"
                />
              </div>
              <div className="sm:col-span-2 flex items-end">
                <button
                  type="submit"
                  disabled={savingAcc}
                  className="w-full min-h-[38px] px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white inline-flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{savingAcc ? 'Salvando...' : 'Cadastrar Usuário'}</span>
                </button>
              </div>
            </form>

            {accFeedback && (
              <p
                className={`text-xs rounded-lg p-3 border ${
                  accFeedback.kind === 'ok'
                    ? 'text-emerald-300 bg-emerald-950/30 border-emerald-500/30'
                    : 'text-rose-400 bg-rose-950/30 border-rose-500/30'
                }`}
              >
                {accFeedback.text}
              </p>
            )}

            {/* Virtual Accounts List Table */}
            {virtualAccounts.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#1E293B] text-slate-400 font-medium">
                      <th className="pb-2.5 px-3">Usuário / Tipo</th>
                      <th className="pb-2.5 px-3">E-mail</th>
                      <th className="pb-2.5 px-3">Moeda</th>
                      <th className="pb-2.5 px-3">Carteira</th>
                      <th className="pb-2.5 px-3">Status VPS</th>
                      <th className="pb-2.5 px-3 text-right">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1E293B] font-mono">
                    {virtualAccounts.map((acc) => (
                      <tr key={acc.id} className="hover:bg-[#1A222E]/40">
                        <td className="py-3 px-3 text-slate-200 font-sans font-medium">
                          @{acc.username}
                          <span className="block text-[10px] text-slate-400 font-mono">
                            {acc.authMethod === 'wallet' ? 'Wallet' : 'E-mail'} · {acc.allocatedThreads} thr · {acc.earningsMultiplier}x
                          </span>
                        </td>
                        <td className="py-3 px-3 text-slate-300 font-sans truncate max-w-[160px]" title={acc.email ?? ''}>
                          {acc.email || '—'}
                        </td>
                        <td className="py-3 px-3 text-emerald-400 font-bold">{acc.coin}</td>
                        <td className="py-3 px-3 text-slate-300 truncate max-w-[160px]" title={acc.wallet}>
                          {acc.wallet || '—'}
                        </td>
                        <td className="py-3 px-3">
                          <span
                            className={`text-[11px] font-sans font-medium ${
                              acc.active ? 'text-emerald-400' : 'text-amber-300'
                            }`}
                          >
                            {acc.active ? 'Ativo' : 'Pausado'}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-right whitespace-nowrap space-x-1.5">
                          <button
                            type="button"
                            onClick={() => void handleToggleVirtualAccount(acc.id)}
                            className={`px-2 py-1 rounded border text-[11px] font-sans font-medium ${
                              acc.active
                                ? 'bg-amber-950/40 hover:bg-amber-900/50 border-amber-500/30 text-amber-300'
                                : 'bg-emerald-950/40 hover:bg-emerald-900/50 border-emerald-500/30 text-emerald-300'
                            }`}
                          >
                            {acc.active ? 'Pausar' : 'Ativar'}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteVirtualAccount(acc.id)}
                            className="p-1.5 rounded bg-rose-950/40 hover:bg-rose-900/60 border border-rose-500/30 text-rose-400 inline-flex items-center gap-1 align-middle"
                            title="Remover Conta"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-xs text-slate-500 italic text-center py-4 bg-[#0B0F14] rounded-lg border border-[#1E293B]">
                Nenhum usuário cadastrado ainda. Use o formulário acima ou a aba Conta para cadastrar por e-mail ou wallet.
              </p>
            )}
          </section>

          {/* Miner Installation Scripts Section */}
          <section className="rounded-xl bg-[#121821] border border-[#1E293B] p-5 space-y-4 lg:col-span-2">
            <div className="flex items-center gap-2">
              <Terminal className="w-4 h-4 text-emerald-400 shrink-0" />
              <h2 className="text-base font-semibold text-slate-100">
                Instaladores Prontos de Mineradores no Servidor (Termux, VPS Linux & Docker)
              </h2>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              Copie os comandos abaixo para instalar e conectar mineradores nativos em qualquer servidor dedicado ou dispositivo secundário instantaneamente.
            </p>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="bg-[#0B0F14] border border-[#1E293B] rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-200">Termux (Android)</span>
                  <button
                    type="button"
                    onClick={() => {
                      if (installScripts?.termux) {
                        void navigator.clipboard.writeText(installScripts.termux);
                        setCopiedScriptKey('termux');
                        setTimeout(() => setCopiedScriptKey(null), 2000);
                      }
                    }}
                    className="px-2 py-1 rounded bg-[#1A222E] text-[11px] text-slate-200 inline-flex items-center gap-1"
                  >
                    {copiedScriptKey === 'termux' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedScriptKey === 'termux' ? 'Copiado' : 'Copiar'}</span>
                  </button>
                </div>
                <pre className="p-2.5 rounded bg-[#121821] border border-[#1E293B] text-[10px] font-mono text-slate-300 overflow-x-auto max-h-32">
                  {installScripts?.termux ?? 'Carregando...'}
                </pre>
              </div>

              <div className="bg-[#0B0F14] border border-[#1E293B] rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-200">VPS Linux (Systemd)</span>
                  <button
                    type="button"
                    onClick={() => {
                      if (installScripts?.linuxSystemd) {
                        void navigator.clipboard.writeText(installScripts.linuxSystemd);
                        setCopiedScriptKey('linuxSystemd');
                        setTimeout(() => setCopiedScriptKey(null), 2000);
                      }
                    }}
                    className="px-2 py-1 rounded bg-[#1A222E] text-[11px] text-slate-200 inline-flex items-center gap-1"
                  >
                    {copiedScriptKey === 'linuxSystemd' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedScriptKey === 'linuxSystemd' ? 'Copiado' : 'Copiar'}</span>
                  </button>
                </div>
                <pre className="p-2.5 rounded bg-[#121821] border border-[#1E293B] text-[10px] font-mono text-slate-300 overflow-x-auto max-h-32">
                  {installScripts?.linuxSystemd ?? 'Carregando...'}
                </pre>
              </div>

              <div className="bg-[#0B0F14] border border-[#1E293B] rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-200">Docker Container</span>
                  <button
                    type="button"
                    onClick={() => {
                      if (installScripts?.docker) {
                        void navigator.clipboard.writeText(installScripts.docker);
                        setCopiedScriptKey('docker');
                        setTimeout(() => setCopiedScriptKey(null), 2000);
                      }
                    }}
                    className="px-2 py-1 rounded bg-[#1A222E] text-[11px] text-slate-200 inline-flex items-center gap-1"
                  >
                    {copiedScriptKey === 'docker' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedScriptKey === 'docker' ? 'Copiado' : 'Copiar'}</span>
                  </button>
                </div>
                <pre className="p-2.5 rounded bg-[#121821] border border-[#1E293B] text-[10px] font-mono text-slate-300 overflow-x-auto max-h-32">
                  {installScripts?.docker ?? 'Carregando...'}
                </pre>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
