import React, { useEffect, useState } from 'react';
import { Check, LogOut, Mail, Save, UserCheck, UserPlus, Wallet } from 'lucide-react';
import { ZPOOL_COINS } from '../lib/ecoEngine';

export interface RegisteredUserProfile {
  id: string;
  username: string;
  email?: string;
  authMethod?: 'email' | 'wallet';
  coin: string;
  wallet: string;
  workerName: string;
  algorithm: string;
  allocatedThreads: number;
  earningsMultiplier: number;
  active: boolean;
  createdAt?: string;
}

interface UserAuthPanelProps {
  userToken: string | null;
  currentUser: RegisteredUserProfile | null;
  onAuthChange: (token: string | null, user: RegisteredUserProfile | null) => void;
  onApplyWalletToMiner: (coin: string, address: string) => void;
}

const SUPPORTED_COINS = ['LTC', 'BTC', 'SUGAR', 'ADVC', 'VRSC', 'DASH', 'BCH'] as const;

export const UserAuthPanel: React.FC<UserAuthPanelProps> = ({
  userToken,
  currentUser,
  onAuthChange,
  onApplyWalletToMiner,
}) => {
  const [mode, setMode] = useState<'register' | 'login'>('register');
  const [regMethod, setRegMethod] = useState<'email' | 'wallet'>('email');

  // Auth form fields
  const [identifier, setIdentifier] = useState('');
  const [email, setEmail] = useState('');
  const [wallet, setWallet] = useState('');
  const [username, setUsername] = useState('');
  const [coin, setCoin] = useState<string>('LTC');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  // Profile edit fields
  const [pUsername, setPUsername] = useState('');
  const [pEmail, setPEmail] = useState('');
  const [pCoin, setPCoin] = useState('LTC');
  const [pWallet, setPWallet] = useState('');
  const [pWorker, setPWorker] = useState('');
  const [pNewPassword, setPNewPassword] = useState('');

  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [appliedToMiner, setAppliedToMiner] = useState(false);

  useEffect(() => {
    if (!currentUser) return;
    setPUsername(currentUser.username || '');
    setPEmail(currentUser.email || '');
    setPCoin(currentUser.coin || 'LTC');
    setPWallet(currentUser.wallet || '');
    setPWorker(currentUser.workerName || '');
    setPNewPassword('');
  }, [currentUser]);

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (password.length < 6) {
      setFeedback({ kind: 'err', text: 'A senha deve ter pelo menos 6 caracteres.' });
      return;
    }
    if (password !== confirmPassword) {
      setFeedback({ kind: 'err', text: 'As senhas não conferem.' });
      return;
    }
    if (regMethod === 'email' && !email.trim()) {
      setFeedback({ kind: 'err', text: 'Informe seu e-mail.' });
      return;
    }
    if (regMethod === 'wallet' && !wallet.trim()) {
      setFeedback({ kind: 'err', text: 'Informe o endereço da sua carteira.' });
      return;
    }

    setBusy(true);
    try {
      const resp = await fetch('/api/users/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          authMethod: regMethod,
          email: email.trim(),
          wallet: wallet.trim(),
          username: username.trim(),
          coin,
          password,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setFeedback({ kind: 'err', text: data.error ?? 'Não foi possível concluir o cadastro.' });
        return;
      }
      onAuthChange(data.token as string, data.user as RegisteredUserProfile);
      setPassword('');
      setConfirmPassword('');
      setFeedback({ kind: 'ok', text: data.message ?? 'Cadastro realizado com sucesso!' });
    } catch {
      setFeedback({ kind: 'err', text: 'Erro de conexão com o servidor.' });
    } finally {
      setBusy(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (!identifier.trim() || !password) {
      setFeedback({ kind: 'err', text: 'Informe e-mail ou carteira e sua senha.' });
      return;
    }

    setBusy(true);
    try {
      const resp = await fetch('/api/users/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: identifier.trim(),
          password,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setFeedback({ kind: 'err', text: data.error ?? 'Falha ao entrar na conta.' });
        return;
      }
      onAuthChange(data.token as string, data.user as RegisteredUserProfile);
      setPassword('');
      setFeedback({ kind: 'ok', text: 'Login realizado com sucesso.' });
    } catch {
      setFeedback({ kind: 'err', text: 'Erro de conexão com o servidor.' });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userToken) return;
    setBusy(true);
    setFeedback(null);
    try {
      const resp = await fetch('/api/users/me', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userToken}`,
        },
        body: JSON.stringify({
          username: pUsername.trim(),
          email: pEmail.trim(),
          coin: pCoin,
          wallet: pWallet.trim(),
          workerName: pWorker.trim(),
          newPassword: pNewPassword,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.status === 401) {
        onAuthChange(null, null);
        setFeedback({ kind: 'err', text: 'Sua sessão expirou. Entre novamente.' });
        return;
      }
      if (!resp.ok) {
        setFeedback({ kind: 'err', text: data.error ?? 'Falha ao atualizar perfil.' });
        return;
      }
      onAuthChange(userToken, data.user as RegisteredUserProfile);
      setPNewPassword('');
      setFeedback({ kind: 'ok', text: data.message ?? 'Perfil salvo com sucesso.' });
    } catch {
      setFeedback({ kind: 'err', text: 'Erro de rede ao salvar perfil.' });
    } finally {
      setBusy(false);
    }
  };

  const handleLogout = () => {
    onAuthChange(null, null);
    setFeedback(null);
    setPassword('');
    setConfirmPassword('');
  };

  const handleApplyWallet = () => {
    if (!pWallet.trim()) return;
    const coinMatch = ZPOOL_COINS.find((c) => c.code === pCoin);
    onApplyWalletToMiner(coinMatch ? coinMatch.code : pCoin, pWallet.trim());
    setAppliedToMiner(true);
    window.setTimeout(() => setAppliedToMiner(false), 2000);
  };

  if (currentUser && userToken) {
    return (
      <div className="max-w-3xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#1E293B] pb-5">
          <div>
            <h1 className="text-xl font-semibold text-slate-100 flex items-center gap-2">
              <UserCheck className="w-5 h-5 text-emerald-400" />
              <span>Minha Conta ({currentUser.username})</span>
            </h1>
            <p className="text-xs text-slate-400 mt-1">
              Método principal: {currentUser.authMethod === 'wallet' ? 'Carteira (Wallet)' : 'E-mail'}
              {currentUser.email ? ` · ${currentUser.email}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="min-h-[40px] px-3.5 py-2 rounded-lg bg-[#1A222E] hover:bg-[#232D3D] border border-[#283344] text-xs font-medium text-slate-200 inline-flex items-center gap-1.5"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sair</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="rounded-xl bg-[#121821] border border-[#1E293B] p-4">
            <span className="text-[11px] text-slate-400 block">Status na VPS</span>
            <span
              className={`text-sm font-semibold mt-1 block ${
                currentUser.active ? 'text-emerald-400' : 'text-amber-300'
              }`}
            >
              {currentUser.active ? 'Ativo no servidor' : 'Aguardando aprovação'}
            </span>
          </div>
          <div className="rounded-xl bg-[#121821] border border-[#1E293B] p-4">
            <span className="text-[11px] text-slate-400 block">Threads Alocadas</span>
            <span className="text-sm font-mono font-semibold text-slate-100 mt-1 block">
              {currentUser.allocatedThreads} thread(s)
            </span>
          </div>
          <div className="rounded-xl bg-[#121821] border border-[#1E293B] p-4">
            <span className="text-[11px] text-slate-400 block">Multiplicador</span>
            <span className="text-sm font-mono font-semibold text-slate-100 mt-1 block">
              {currentUser.earningsMultiplier}x
            </span>
          </div>
        </div>

        <form
          onSubmit={handleSaveProfile}
          className="rounded-xl bg-[#121821] border border-[#1E293B] p-5 space-y-4"
        >
          <h2 className="text-sm font-semibold text-slate-100">Dados e Carteira de Recebimento</h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="text-[11px] text-slate-400 block mb-1">Nome de Usuário</label>
              <input
                type="text"
                required
                value={pUsername}
                onChange={(e) => setPUsername(e.target.value)}
                className="w-full min-h-[40px] px-3 rounded-lg bg-[#0B0F14] border border-[#243041] text-xs text-slate-100"
              />
            </div>

            <div>
              <label className="text-[11px] text-slate-400 block mb-1">Worker</label>
              <input
                type="text"
                value={pWorker}
                onChange={(e) => setPWorker(e.target.value)}
                className="w-full min-h-[40px] px-3 rounded-lg bg-[#0B0F14] border border-[#243041] text-xs text-slate-100 font-mono"
              />
            </div>

            <div>
              <label className="text-[11px] text-slate-400 block mb-1">E-mail (opcional para login)</label>
              <input
                type="email"
                value={pEmail}
                onChange={(e) => setPEmail(e.target.value)}
                placeholder="seu@email.com"
                className="w-full min-h-[40px] px-3 rounded-lg bg-[#0B0F14] border border-[#243041] text-xs text-slate-100"
              />
            </div>

            <div>
              <label className="text-[11px] text-slate-400 block mb-1">Moeda</label>
              <select
                value={pCoin}
                onChange={(e) => setPCoin(e.target.value)}
                className="w-full min-h-[40px] px-3 rounded-lg bg-[#0B0F14] border border-[#243041] text-xs text-slate-100"
              >
                {SUPPORTED_COINS.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="text-[11px] text-slate-400 block mb-1">
                Endereço da Carteira (Wallet)
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={pWallet}
                  onChange={(e) => setPWallet(e.target.value)}
                  placeholder="Cole sua carteira para receber pagamentos"
                  className="flex-1 min-h-[40px] px-3 rounded-lg bg-[#0B0F14] border border-[#243041] text-xs text-slate-100 font-mono"
                />
                <button
                  type="button"
                  disabled={!pWallet.trim()}
                  onClick={handleApplyWallet}
                  className="min-h-[40px] px-3.5 rounded-lg bg-[#1A222E] hover:bg-[#232D3D] border border-[#283344] text-xs font-medium text-slate-200 inline-flex items-center justify-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
                >
                  {appliedToMiner ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Wallet className="w-3.5 h-3.5 text-emerald-400" />}
                  <span>{appliedToMiner ? 'Aplicada no Minerador' : 'Usar no Minerador'}</span>
                </button>
              </div>
            </div>

            <div className="sm:col-span-2">
              <label className="text-[11px] text-slate-400 block mb-1">
                Nova Senha (deixe em branco para manter a atual)
              </label>
              <input
                type="password"
                minLength={6}
                value={pNewPassword}
                onChange={(e) => setPNewPassword(e.target.value)}
                placeholder="Mínimo 6 caracteres"
                className="w-full min-h-[40px] px-3 rounded-lg bg-[#0B0F14] border border-[#243041] text-xs text-slate-100"
              />
            </div>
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

          <button
            type="submit"
            disabled={busy}
            className="min-h-[42px] px-5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-xs font-semibold text-white inline-flex items-center gap-2"
          >
            <Save className="w-4 h-4" />
            <span>{busy ? 'Salvando...' : 'Salvar Alterações'}</span>
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="max-w-lg mx-auto space-y-6">
      <div className="border-b border-[#1E293B] pb-4">
        <h1 className="text-xl font-semibold text-slate-100 flex items-center gap-2">
          <UserPlus className="w-5 h-5 text-emerald-400" />
          <span>{mode === 'register' ? 'Criar Conta de Usuário' : 'Entrar na Conta'}</span>
        </h1>
        <p className="text-xs text-slate-400 mt-1">
          Cadastre-se ou acesse usando seu e-mail ou endereço de carteira (wallet).
        </p>
      </div>

      <div className="grid grid-cols-2 gap-2 p-1 rounded-lg bg-[#121821] border border-[#1E293B]">
        <button
          type="button"
          onClick={() => {
            setMode('register');
            setFeedback(null);
          }}
          className={`min-h-[40px] rounded-md text-xs font-semibold ${
            mode === 'register' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          Cadastrar
        </button>
        <button
          type="button"
          onClick={() => {
            setMode('login');
            setFeedback(null);
          }}
          className={`min-h-[40px] rounded-md text-xs font-semibold ${
            mode === 'login' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          Entrar
        </button>
      </div>

      {mode === 'register' ? (
        <form
          onSubmit={handleRegister}
          className="rounded-xl bg-[#121821] border border-[#1E293B] p-5 space-y-4"
        >
          <div>
            <span className="text-[11px] text-slate-400 block mb-2">Escolha como deseja cadastrar:</span>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setRegMethod('email');
                  setFeedback(null);
                }}
                className={`min-h-[40px] px-3 rounded-lg border text-xs font-medium inline-flex items-center justify-center gap-1.5 ${
                  regMethod === 'email'
                    ? 'bg-emerald-950/50 border-emerald-500/60 text-emerald-300'
                    : 'bg-[#0B0F14] border-[#243041] text-slate-400'
                }`}
              >
                <Mail className="w-3.5 h-3.5" />
                <span>Por E-mail</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setRegMethod('wallet');
                  setFeedback(null);
                }}
                className={`min-h-[40px] px-3 rounded-lg border text-xs font-medium inline-flex items-center justify-center gap-1.5 ${
                  regMethod === 'wallet'
                    ? 'bg-emerald-950/50 border-emerald-500/60 text-emerald-300'
                    : 'bg-[#0B0F14] border-[#243041] text-slate-400'
                }`}
              >
                <Wallet className="w-3.5 h-3.5" />
                <span>Por Wallet</span>
              </button>
            </div>
          </div>

          {regMethod === 'email' ? (
            <>
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">E-mail *</label>
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="voce@exemplo.com"
                  className="w-full min-h-[42px] px-3 rounded-lg bg-[#0B0F14] border border-[#243041] text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">Carteira / Wallet (opcional)</label>
                <input
                  type="text"
                  value={wallet}
                  onChange={(e) => setWallet(e.target.value)}
                  placeholder="Você pode informar agora ou depois"
                  className="w-full min-h-[42px] px-3 rounded-lg bg-[#0B0F14] border border-[#243041] text-xs text-slate-100 font-mono"
                />
              </div>
            </>
          ) : (
            <>
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">Endereço da Carteira (Wallet) *</label>
                <input
                  type="text"
                  required
                  value={wallet}
                  onChange={(e) => setWallet(e.target.value)}
                  placeholder="Cole seu endereço BTC, LTC, SUGAR, VRSC..."
                  className="w-full min-h-[42px] px-3 rounded-lg bg-[#0B0F14] border border-[#243041] text-xs text-slate-100 font-mono"
                />
              </div>
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">E-mail (opcional)</label>
                <input
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Para recuperar ou entrar também por e-mail"
                  className="w-full min-h-[42px] px-3 rounded-lg bg-[#0B0F14] border border-[#243041] text-xs text-slate-100"
                />
              </div>
            </>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] text-slate-400 block mb-1">Nome de usuário (opcional)</label>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="ex: joao_miner"
                className="w-full min-h-[42px] px-3 rounded-lg bg-[#0B0F14] border border-[#243041] text-xs text-slate-100"
              />
            </div>
            <div>
              <label className="text-[11px] text-slate-400 block mb-1">Moeda principal</label>
              <select
                value={coin}
                onChange={(e) => setCoin(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-lg bg-[#0B0F14] border border-[#243041] text-xs text-slate-100"
              >
                {SUPPORTED_COINS.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] text-slate-400 block mb-1">Senha *</label>
              <input
                type="password"
                required
                minLength={6}
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Mínimo 6 caracteres"
                className="w-full min-h-[42px] px-3 rounded-lg bg-[#0B0F14] border border-[#243041] text-xs text-slate-100"
              />
            </div>
            <div>
              <label className="text-[11px] text-slate-400 block mb-1">Confirmar senha *</label>
              <input
                type="password"
                required
                minLength={6}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Repita a senha"
                className="w-full min-h-[42px] px-3 rounded-lg bg-[#0B0F14] border border-[#243041] text-xs text-slate-100"
              />
            </div>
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

          <button
            type="submit"
            disabled={busy}
            className="w-full min-h-[44px] px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-xs font-semibold text-white"
          >
            {busy ? 'Cadastrando...' : regMethod === 'email' ? 'Cadastrar com E-mail' : 'Cadastrar com Wallet'}
          </button>
        </form>
      ) : (
        <form
          onSubmit={handleLogin}
          className="rounded-xl bg-[#121821] border border-[#1E293B] p-5 space-y-4"
        >
          <div>
            <label className="text-[11px] text-slate-400 block mb-1">E-mail ou Carteira (Wallet) *</label>
            <input
              type="text"
              required
              autoComplete="username"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder="seu@email.com ou endereço da wallet"
              className="w-full min-h-[42px] px-3 rounded-lg bg-[#0B0F14] border border-[#243041] text-xs text-slate-100"
            />
          </div>
          <div>
            <label className="text-[11px] text-slate-400 block mb-1">Senha *</label>
            <input
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Sua senha"
              className="w-full min-h-[42px] px-3 rounded-lg bg-[#0B0F14] border border-[#243041] text-xs text-slate-100"
            />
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

          <button
            type="submit"
            disabled={busy}
            className="w-full min-h-[44px] px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-xs font-semibold text-white"
          >
            {busy ? 'Entrando...' : 'Entrar'}
          </button>
        </form>
      )}
    </div>
  );
};
