import { initializeApp } from 'firebase/app';
import {
  ReCaptchaV3Provider,
  getToken as getAppCheckTokenFromSdk,
  initializeAppCheck,
  type AppCheck,
} from 'firebase/app-check';
import { doc, getDocFromServer, initializeFirestore } from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

export const app = initializeApp(firebaseConfig);

const recaptchaSiteKey = String(
  import.meta.env.VITE_RECAPTCHA_SITE_KEY || firebaseConfig.recaptchaSiteKey || ''
).trim();

let appCheckInstance: AppCheck | null = null;
if (typeof window !== 'undefined' && recaptchaSiteKey) {
  try {
    appCheckInstance = initializeAppCheck(app, {
      provider: new ReCaptchaV3Provider(recaptchaSiteKey),
      isTokenAutoRefreshEnabled: true,
    });
  } catch {
    appCheckInstance = null;
  }
}

export async function getOptionalAppCheckToken(): Promise<string | null> {
  if (!appCheckInstance) return null;
  try {
    const res = await getAppCheckTokenFromSdk(appCheckInstance, false);
    return res.token || null;
  } catch {
    return null;
  }
}

export const db = initializeFirestore(
  app,
  { experimentalAutoDetectLongPolling: true },
  firebaseConfig.firestoreDatabaseId
);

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

interface AuthUserSnapshot {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  isAnonymous: boolean;
  tenantId: string | null;
  providerData: Array<{
    providerId: string | null;
    email: string | null;
  }>;
}

let activeAuthSnapshot: AuthUserSnapshot | null = null;

export function setAuthUserContext(user: AuthUserSnapshot | null): void {
  activeAuthSnapshot = user;
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: activeAuthSnapshot?.uid ?? null,
      email: activeAuthSnapshot?.email ?? null,
      emailVerified: activeAuthSnapshot?.emailVerified ?? null,
      isAnonymous: activeAuthSnapshot?.isAnonymous ?? null,
      tenantId: activeAuthSnapshot?.tenantId ?? null,
      providerInfo:
        activeAuthSnapshot?.providerData?.map((provider) => ({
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

export async function testConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      return false;
    }
    return true;
  }
}
