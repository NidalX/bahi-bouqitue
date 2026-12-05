import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import {
  getRedirectResult,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import {
  OperationType,
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  isAllowedAdminEmail,
} from '../firebase';

interface FirebaseContextValue {
  user: User | null;
  authReady: boolean;
  isAdmin: boolean;
  serverVerified: boolean;
  authError: string;
  signInWithGoogle: () => Promise<void>;
  signOutUser: () => Promise<void>;
  getAuthToken: () => Promise<string | null>;
}

const FirebaseContext = createContext<FirebaseContextValue | null>(null);

export function FirebaseProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [serverVerified, setServerVerified] = useState(false);
  const [authError, setAuthError] = useState('');

  useEffect(() => {
    void getRedirectResult(auth).catch((err: unknown) => {
      if (err instanceof Error && !err.message.includes('no-auth-event')) {
        setAuthError(err.message);
      }
    });

    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthError('');

      if (!nextUser) {
        setIsAdmin(false);
        setServerVerified(false);
        setAuthReady(true);
        return;
      }

      let adminAllowed =
        Boolean(nextUser.emailVerified) && isAllowedAdminEmail(nextUser.email);

      if (!adminAllowed && nextUser.emailVerified) {
        const adminDocPath = `admins/${nextUser.uid}`;
        try {
          const snap = await getDoc(doc(db, 'admins', nextUser.uid));
          adminAllowed = snap.exists() && snap.data()?.role === 'admin';
        } catch (err) {
          // Non-admins get permission-denied reading admins/{uid}; treat cleanly as non-admin
          if (err instanceof Error && !err.message.toLowerCase().includes('permission')) {
            handleFirestoreError(err, OperationType.GET, adminDocPath);
          }
          adminAllowed = false;
        }
      }

      let backendOk = false;
      try {
        const token = await nextUser.getIdToken();
        const res = await fetch('/api/admin/session', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
          },
        });
        if (res.ok) {
          const ct = res.headers.get('content-type') || '';
          if (ct.includes('application/json')) {
            const payload = (await res.json()) as { isAdmin?: boolean };
            backendOk = Boolean(payload.isAdmin);
          }
        }
      } catch {
        backendOk = false;
      }

      setIsAdmin(adminAllowed);
      setServerVerified(backendOk);
      setAuthReady(true);
    });

    return () => unsub();
  }, []);

  const signInWithGoogle = useCallback(async () => {
    setAuthError('');
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (
        code === 'auth/popup-blocked' ||
        code === 'auth/operation-not-supported-in-this-environment'
      ) {
        try {
          await signInWithRedirect(auth, googleProvider);
          return;
        } catch (redirErr) {
          setAuthError(
            redirErr instanceof Error ? redirErr.message : 'تعذر تسجيل الدخول عبر حساب Google'
          );
          return;
        }
      }
      setAuthError(
        err instanceof Error ? err.message : 'تعذر تسجيل الدخول عبر حساب Google'
      );
    }
  }, []);

  const signOutUser = useCallback(async () => {
    await signOut(auth);
    setIsAdmin(false);
    setServerVerified(false);
  }, []);

  const getAuthToken = useCallback(async () => {
    if (!auth.currentUser) return null;
    return auth.currentUser.getIdToken();
  }, []);

  return (
    <FirebaseContext.Provider
      value={{
        user,
        authReady,
        isAdmin,
        serverVerified,
        authError,
        signInWithGoogle,
        signOutUser,
        getAuthToken,
      }}
    >
      {children}
    </FirebaseContext.Provider>
  );
}

export function useFirebase(): FirebaseContextValue {
  const ctx = useContext(FirebaseContext);
  if (!ctx) {
    throw new Error('useFirebase must be used inside FirebaseProvider');
  }
  return ctx;
}
