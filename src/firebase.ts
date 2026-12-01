import { getApps, initializeApp } from 'firebase/app';
import { browserLocalPersistence, getAuth, setPersistence, type Auth } from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = getApps().find((a) => a.name === '[DEFAULT]') ?? initializeApp(firebaseConfig);

function createFirestoreClient(): Firestore {
  if (typeof window !== 'undefined') {
    try {
      return initializeFirestore(
        app,
        {
          experimentalForceLongPolling: true,
          localCache: memoryLocalCache(),
        },
        firebaseConfig.firestoreDatabaseId
      );
    } catch {
      // Fallback if Firestore instance was already initialized in this runtime
    }
  }
  return getFirestore(app, firebaseConfig.firestoreDatabaseId);
}

export const db = createFirestoreClient();
export const auth = getAuth(app);
if (typeof window !== 'undefined') {
  void setPersistence(auth, browserLocalPersistence).catch(() => {});
}

const phoneApiKey = import.meta.env.VITE_PHONE_FIREBASE_API_KEY?.trim();
const phoneAuthDomain = import.meta.env.VITE_PHONE_FIREBASE_AUTH_DOMAIN?.trim();
const phoneProjectId = import.meta.env.VITE_PHONE_FIREBASE_PROJECT_ID?.trim();
const phoneStorageBucket = import.meta.env.VITE_PHONE_FIREBASE_STORAGE_BUCKET?.trim();
const phoneMessagingSenderId = import.meta.env.VITE_PHONE_FIREBASE_MESSAGING_SENDER_ID?.trim();
const phoneAppId = import.meta.env.VITE_PHONE_FIREBASE_APP_ID?.trim();

export const isFirebasePhoneAuthConfigured = Boolean(
  phoneApiKey && phoneAuthDomain && phoneProjectId && phoneAppId
);

const existingPhoneApp = getApps().find((a) => a.name === 'phone-auth');
const phoneAuthApp = isFirebasePhoneAuthConfigured
  ? existingPhoneApp ??
    initializeApp(
      {
        apiKey: phoneApiKey,
        authDomain: phoneAuthDomain,
        projectId: phoneProjectId,
        ...(phoneStorageBucket ? { storageBucket: phoneStorageBucket } : {}),
        ...(phoneMessagingSenderId ? { messagingSenderId: phoneMessagingSenderId } : {}),
        appId: phoneAppId,
      },
      'phone-auth'
    )
  : null;

export const phoneAuth: Auth | null = phoneAuthApp ? getAuth(phoneAuthApp) : null;
if (phoneAuth && typeof window !== 'undefined') {
  void setPersistence(phoneAuth, browserLocalPersistence).catch(() => {});
}
export const phoneFirebaseProjectId = phoneProjectId || '';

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
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await getDocFromServer(doc(db, 'test', 'connection'));
      return;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      const isOffline = msg.includes('the client is offline') || msg.includes('client is offline');
      if (!isOffline) {
        return;
      }
      if (attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        continue;
      }
      console.error('Please check your Firebase configuration.');
    }
  }
}

if (typeof window !== 'undefined') {
  void testConnection();
}

