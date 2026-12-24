import React, { useEffect, useState } from 'react';
import { Cloud, Download, LogIn, LogOut, Save, Trash2 } from 'lucide-react';
import type { User } from 'firebase/auth';
import {
  deleteMiningSessionFromCloud,
  listMiningSessionsFromCloud,
  loadMinerConfigFromCloud,
  saveMinerConfigToCloud,
  saveMiningSessionToCloud,
  signInWithGoogleFirebase,
  signOutFirebase,
  subscribeFirebaseAuth,
  type CloudMinerConfig,
  type CloudMiningSession,
} from '../lib/firebase';
import { formatClock, formatHashrate } from '../lib/ecoEngine';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class FirebaseErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'Erro inesperado no módulo de sincronização Firebase.',
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="rounded-xl bg-rose-950/30 border border-rose-500/40 p-4 text-xs text-rose-200 space-y-2">
          <p className="font-semibold">Erro na sincronização em nuvem (Firebase)</p>
          <p className="font-mono break-all opacity-90">{this.state.message}</p>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false, message: '' })}
            className="px-3 py-1.5 rounded bg-rose-600 hover:bg-rose-500 text-white font-semibold"
          >
            Tentar novamente
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export interface FirebaseSyncCardProps {
  currentConfig: CloudMinerConfig;
  currentSession: {
    mode: 'local' | 'cloud';
    algorithm: string;
    coin: CloudMinerConfig['coin'];
    poolHost: string;
    hashrateAvg: number;
    acceptedCount: number;
    rejectedCount: number;
    totalHashes: number;
    durationSec: number;
  };
  onRestoreConfig: (cfg: CloudMinerConfig) => void;
}

const FirebaseSyncCardInner: React.FC<FirebaseSyncCardProps> = ({
  currentConfig,
  currentSession,
  onRestoreConfig,
}) => {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sessions, setSessions] = useState<CloudMiningSession[]>([]);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    return subscribeFirebaseAuth((nextUser, ready) => {
      setUser(nextUser);
      setAuthReady(ready);
    });
  }, []);

  useEffect(() => {
    if (!authReady || !user || !user.emailVerified) {
      setSessions([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const [cfg, list] = await Promise.all([
          loadMinerConfigFromCloud(user),
          listMiningSessionsFromCloud(user),
        ]);
        if (cancelled) return;
        if (cfg?.updatedAtMs) setLastSyncedAt(cfg.updatedAtMs);
        setSessions(list);
      } catch (err) {
        if (cancelled) return;
        setFeedback({
          kind: 'err',
          text: err instanceof Error ? 'Não foi possível carregar dados do Firestore.' : 'Erro de leitura.',
        });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authReady, user]);

  const handleSignIn = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      await signInWithGoogleFirebase();
      setFeedback({ kind: 'ok', text: 'Conectado ao Firebase com Google.' });
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Falha ao autenticar com Google.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSignOut = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      await signOutFirebase();
      setSessions([]);
      setLastSyncedAt(null);
      setFeedback({ kind: 'ok', text: 'Desconectado do Firebase.' });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveConfig = async () => {
    if (!user) return;
    setBusy(true);
    setFeedback(null);
    try {
      await saveMinerConfigToCloud(user, currentConfig);
      setLastSyncedAt(Date.now());
      setFeedback({ kind: 'ok', text: 'Configuração de mineração salva na nuvem (Firestore).' });
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Falha ao salvar configuração.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRestoreConfig = async () => {
    if (!user) return;
    setBusy(true);
    setFeedback(null);
    try {
      const cfg = await loadMinerConfigFromCloud(user);
      if (!cfg) {
        setFeedback({ kind: 'err', text: 'Nenhuma configuração salva ainda nesta conta.' });
        return;
      }
      onRestoreConfig(cfg);
      if (cfg.updatedAtMs) setLastSyncedAt(cfg.updatedAtMs);
      setFeedback({ kind: 'ok', text: 'Configuração restaurada do Firestore.' });
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Falha ao restaurar configuração.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSession = async () => {
    if (!user) return;
    setBusy(true);
    setFeedback(null);
    try {
      await saveMiningSessionToCloud(user, currentSession);
      const updated = await listMiningSessionsFromCloud(user);
      setSessions(updated);
      setFeedback({ kind: 'ok', text: 'Resumo da sessão salvo no histórico da nuvem.' });
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Falha ao salvar sessão.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteSession = async (sessionId: string) => {
    if (!user) return;
    setBusy(true);
    setFeedback(null);
    try {
      await deleteMiningSessionFromCloud(user, sessionId);
      setSessions((prev) => prev.filter((s) => s.id !== sessionId));
      setFeedback({ kind: 'ok', text: 'Sessão removida.' });
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Falha ao excluir sessão.',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-xl bg-[#121821] border border-[#1E293B] p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-lg bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center shrink-0">
            <Cloud className="w-4 h-4 text-emerald-400" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-100">
              Sincronização em Nuvem (Firebase Firestore)
            </h2>
            <p className="text-xs text-slate-400">
              Salve sua carteira, pool, algoritmo e histórico de sessões para restaurar em qualquer dispositivo.
            </p>
          </div>
        </div>

        {authReady && user ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleSignOut()}
            className="min-h-[38px] px-3 py-1.5 rounded-lg border border-[#1E293B] bg-[#0B0F14] hover:border-slate-500 text-xs text-slate-200 inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sair</span>
          </button>
        ) : (
          <button
            type="button"
            disabled={busy || !authReady}
            onClick={() => void handleSignIn()}
            className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            <LogIn className="w-3.5 h-3.5" />
            <span>{busy ? 'Conectando...' : 'Entrar com Google'}</span>
          </button>
        )}
      </div>

      {user && (
        <div className="space-y-4 pt-2 border-t border-[#1E293B]">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
            <span className="text-slate-300 truncate">
              Conta: <strong className="text-emerald-400">{user.email}</strong>
            </span>
            <span className="text-slate-400">
              {lastSyncedAt
                ? `Último sync: ${new Date(lastSyncedAt).toLocaleString('pt-BR')}`
                : 'Ainda não sincronizado'}
            </span>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleSaveConfig()}
              className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              <span>Salvar Config na Nuvem</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleRestoreConfig()}
              className="min-h-[38px] px-3.5 py-1.5 rounded-lg border border-[#1E293B] bg-[#0B0F14] hover:border-emerald-500/60 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Restaurar da Nuvem</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleSaveSession()}
              className="min-h-[38px] px-3.5 py-1.5 rounded-lg border border-[#1E293B] bg-[#0B0F14] hover:border-slate-500 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <Cloud className="w-3.5 h-3.5" />
              <span>Salvar Sessão Atual</span>
            </button>
          </div>

          {sessions.length > 0 && (
            <div className="space-y-2 pt-2 border-t border-[#1E293B]">
              <p className="text-xs font-medium text-slate-300">
                Histórico Salvo ({sessions.length})
              </p>
              <div className="space-y-1.5 max-h-60 overflow-y-auto">
                {sessions.map((s) => (
                  <div
                    key={s.id}
                    className="rounded-lg bg-[#0B0F14] border border-[#1E293B] px-3 py-2 flex items-center justify-between gap-2 text-[11px] font-mono"
                  >
                    <div className="min-w-0">
                      <span className="text-slate-100 font-semibold">
                        {s.algorithm} · {s.coin}
                      </span>{' '}
                      <span className="text-emerald-400">{formatHashrate(s.hashrateAvg)}</span>
                      <span className="block text-slate-400 truncate">
                        {s.acceptedCount} aceitos · {formatClock(s.durationSec)} ·{' '}
                        {new Date(s.createdAtMs).toLocaleString('pt-BR')}
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleDeleteSession(s.id)}
                      aria-label="Excluir sessão"
                      className="p-1.5 rounded text-slate-400 hover:text-rose-400 hover:bg-rose-950/30 disabled:opacity-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {feedback && (
        <p
          className={`text-xs rounded-lg px-3 py-2 border ${
            feedback.kind === 'ok'
              ? 'bg-emerald-950/30 border-emerald-500/30 text-emerald-300'
              : 'bg-rose-950/30 border-rose-500/30 text-rose-300'
          }`}
        >
          {feedback.text}
        </p>
      )}
    </section>
  );
};

export const FirebaseSyncCard: React.FC<FirebaseSyncCardProps> = (props) => (
  <FirebaseErrorBoundary>
    <FirebaseSyncCardInner {...props} />
  </FirebaseErrorBoundary>
);
