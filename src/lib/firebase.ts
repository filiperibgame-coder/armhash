import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut as firebaseSignOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Timestamp,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

const googleProvider = new GoogleAuthProvider();

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

export const ALLOWED_COINS = ['LTC', 'BTC', 'SUGAR', 'ADVC', 'VRSC', 'DASH', 'BCH', 'CUSTOM'] as const;
export type CloudCoinCode = (typeof ALLOWED_COINS)[number];

export const ALLOWED_POWER_PROFILES = ['eco', 'balanced', 'max'] as const;
export type CloudPowerProfile = (typeof ALLOWED_POWER_PROFILES)[number];

const ID_RE = /^[a-zA-Z0-9_\-]+$/;
const WALLET_RE = /^[a-zA-Z0-9_.:\-]*$/;
const HOST_RE = /^[a-zA-Z0-9._\-]+$/;
const PORT_RE = /^[0-9]{1,5}$/;
const ALGO_RE = /^[a-z0-9_\-]+$/;

function clampStr(val: string, maxLen: number): string {
  return String(val ?? '').trim().slice(0, maxLen);
}

function normalizeCoin(coin: string): CloudCoinCode {
  const upper = coin.trim().toUpperCase();
  return (ALLOWED_COINS as readonly string[]).includes(upper)
    ? (upper as CloudCoinCode)
    : 'LTC';
}

function normalizePowerProfile(profile: string): CloudPowerProfile {
  const lower = profile.trim().toLowerCase();
  return (ALLOWED_POWER_PROFILES as readonly string[]).includes(lower)
    ? (lower as CloudPowerProfile)
    : 'balanced';
}

export interface CloudMinerConfig {
  coin: CloudCoinCode;
  walletAddress: string;
  stratumHost: string;
  stratumPort: string;
  stratumWorker: string;
  stratumPass: string;
  algorithm: string;
  powerProfile: CloudPowerProfile;
  threads: number;
  dutyCycle: number;
  forceAutoConnect: boolean;
  neverDisconnect: boolean;
  updatedAtMs?: number;
}

export interface CloudMiningSession {
  id: string;
  mode: 'local' | 'cloud';
  algorithm: string;
  coin: CloudCoinCode;
  poolHost: string;
  hashrateAvg: number;
  acceptedCount: number;
  rejectedCount: number;
  totalHashes: number;
  durationSec: number;
  createdAtMs: number;
}

export function subscribeFirebaseAuth(cb: (user: User | null, ready: boolean) => void) {
  return onAuthStateChanged(auth, (user) => cb(user, true));
}

export async function signInWithGoogleFirebase(): Promise<User> {
  const cred = await signInWithPopup(auth, googleProvider);
  await upsertUserProfile(cred.user);
  return cred.user;
}

export async function signOutFirebase(): Promise<void> {
  await firebaseSignOut(auth);
}

export async function upsertUserProfile(user: User): Promise<void> {
  if (!user.emailVerified || !user.email || !ID_RE.test(user.uid)) return;
  const path = `users/${user.uid}/private/profile`;
  const ref = doc(db, 'users', user.uid, 'private', 'profile');
  const displayName = clampStr(user.displayName || user.email.split('@')[0] || 'Minerador', 120);
  const email = clampStr(user.email, 254);

  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        displayName,
        email,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerId: user.uid,
        email,
        displayName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveMinerConfigToCloud(
  user: User,
  cfg: CloudMinerConfig
): Promise<void> {
  const uid = user.uid;
  const path = `users/${uid}/minerConfig/default`;
  const ref = doc(db, 'users', uid, 'minerConfig', 'default');

  const safeWallet = clampStr(cfg.walletAddress, 128);
  const safeHost = clampStr(cfg.stratumHost, 128) || 'yespowerADVC.na.mine.zpool.ca';
  const safePort = clampStr(cfg.stratumPort, 5) || '6248';
  const safeAlgo = clampStr(cfg.algorithm.toLowerCase(), 32) || 'yespower_advc';

  if (!WALLET_RE.test(safeWallet)) {
    throw new Error('Endereço de carteira contém caracteres inválidos para sincronização.');
  }
  if (!HOST_RE.test(safeHost)) {
    throw new Error('Host do pool contém caracteres inválidos.');
  }
  if (!PORT_RE.test(safePort)) {
    throw new Error('Porta do pool inválida.');
  }
  if (!ALGO_RE.test(safeAlgo)) {
    throw new Error('Identificador de algoritmo inválido.');
  }

  const mutableFields = {
    coin: normalizeCoin(cfg.coin),
    walletAddress: safeWallet,
    stratumHost: safeHost,
    stratumPort: safePort,
    stratumWorker: clampStr(cfg.stratumWorker, 128),
    stratumPass: clampStr(cfg.stratumPass, 128),
    algorithm: safeAlgo,
    powerProfile: normalizePowerProfile(cfg.powerProfile),
    threads: Math.max(1, Math.min(128, Math.round(cfg.threads || 1))),
    dutyCycle: Math.max(10, Math.min(100, Math.round(cfg.dutyCycle || 85))),
    forceAutoConnect: Boolean(cfg.forceAutoConnect),
    neverDisconnect: Boolean(cfg.neverDisconnect),
    updatedAt: serverTimestamp(),
  };

  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, mutableFields);
    } else {
      await setDoc(ref, {
        ownerId: uid,
        ...mutableFields,
        createdAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function loadMinerConfigFromCloud(
  user: User
): Promise<CloudMinerConfig | null> {
  const path = `users/${user.uid}/minerConfig/default`;
  const ref = doc(db, 'users', user.uid, 'minerConfig', 'default');
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) return null;
    const d = snap.data();
    const updatedTs = d.updatedAt as Timestamp | undefined;
    return {
      coin: normalizeCoin(String(d.coin ?? 'LTC')),
      walletAddress: String(d.walletAddress ?? ''),
      stratumHost: String(d.stratumHost ?? 'yespowerADVC.na.mine.zpool.ca'),
      stratumPort: String(d.stratumPort ?? '6248'),
      stratumWorker: String(d.stratumWorker ?? ''),
      stratumPass: String(d.stratumPass ?? 'c=LTC,d=0.005'),
      algorithm: String(d.algorithm ?? 'yespower_advc'),
      powerProfile: normalizePowerProfile(String(d.powerProfile ?? 'balanced')),
      threads: Number(d.threads ?? 2),
      dutyCycle: Number(d.dutyCycle ?? 85),
      forceAutoConnect: Boolean(d.forceAutoConnect ?? true),
      neverDisconnect: Boolean(d.neverDisconnect ?? true),
      updatedAtMs: updatedTs?.toMillis ? updatedTs.toMillis() : undefined,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveMiningSessionToCloud(
  user: User,
  session: Omit<CloudMiningSession, 'id' | 'createdAtMs'>
): Promise<string> {
  const sessionId = `s-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const path = `users/${user.uid}/sessions/${sessionId}`;
  const ref = doc(db, 'users', user.uid, 'sessions', sessionId);

  const safeHost = clampStr(session.poolHost, 128) || 'yespowerADVC.na.mine.zpool.ca';
  const safeAlgo = clampStr(session.algorithm.toLowerCase(), 32) || 'yespower_advc';

  const payload = {
    ownerId: user.uid,
    mode: session.mode === 'cloud' ? 'cloud' : 'local',
    algorithm: ALGO_RE.test(safeAlgo) ? safeAlgo : 'yespower_advc',
    coin: normalizeCoin(session.coin),
    poolHost: HOST_RE.test(safeHost) ? safeHost : 'yespowerADVC.na.mine.zpool.ca',
    hashrateAvg: Math.max(0, Math.min(1e12, Number(session.hashrateAvg) || 0)),
    acceptedCount: Math.max(0, Math.min(1e9, Math.round(Number(session.acceptedCount) || 0))),
    rejectedCount: Math.max(0, Math.min(1e9, Math.round(Number(session.rejectedCount) || 0))),
    totalHashes: Math.max(0, Math.min(1e15, Math.round(Number(session.totalHashes) || 0))),
    durationSec: Math.max(0, Math.min(31536000, Math.round(Number(session.durationSec) || 0))),
    createdAt: serverTimestamp(),
  };

  try {
    await setDoc(ref, payload);
    return sessionId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function listMiningSessionsFromCloud(
  user: User
): Promise<CloudMiningSession[]> {
  const path = `users/${user.uid}/sessions`;
  try {
    const q = query(
      collection(db, 'users', user.uid, 'sessions'),
      where('ownerId', '==', user.uid),
      orderBy('createdAt', 'desc'),
      limit(20)
    );
    const snap = await getDocs(q);
    return snap.docs.map((docSnap) => {
      const d = docSnap.data();
      const createdTs = d.createdAt as Timestamp | undefined;
      return {
        id: docSnap.id,
        mode: d.mode === 'cloud' ? 'cloud' : 'local',
        algorithm: String(d.algorithm ?? 'yespower_advc'),
        coin: normalizeCoin(String(d.coin ?? 'LTC')),
        poolHost: String(d.poolHost ?? ''),
        hashrateAvg: Number(d.hashrateAvg ?? 0),
        acceptedCount: Number(d.acceptedCount ?? 0),
        rejectedCount: Number(d.rejectedCount ?? 0),
        totalHashes: Number(d.totalHashes ?? 0),
        durationSec: Number(d.durationSec ?? 0),
        createdAtMs: createdTs?.toMillis ? createdTs.toMillis() : Date.now(),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function deleteMiningSessionFromCloud(
  user: User,
  sessionId: string
): Promise<void> {
  if (!ID_RE.test(sessionId)) {
    throw new Error('ID de sessão inválido.');
  }
  const path = `users/${user.uid}/sessions/${sessionId}`;
  try {
    await deleteDoc(doc(db, 'users', user.uid, 'sessions', sessionId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
