import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import {
  db,
  setAuthUserContext,
} from '../firebase';
import { auth, googleProvider } from '../firebaseAdminClient';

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
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthUserContext(
        nextUser
          ? {
              uid: nextUser.uid,
              email: nextUser.email,
              emailVerified: nextUser.emailVerified,
              isAnonymous: nextUser.isAnonymous,
              tenantId: nextUser.tenantId,
              providerData: nextUser.providerData.map((p) => ({
                providerId: p.providerId,
                email: p.email,
              })),
            }
          : null
      );
      setAuthError('');

      if (!nextUser) {
        setIsAdmin(false);
        setServerVerified(false);
        setAuthReady(true);
        return;
      }

      const normalizedEmail = (nextUser.email || '').trim().toLowerCase();
      const isBootstrappedOwner =
        nextUser.emailVerified &&
        (normalizedEmail === 'mohnidal05@gmail.com' ||
          normalizedEmail === 'bahiisd798@gmail.com');

      let adminAllowed = isBootstrappedOwner;

      if (nextUser.emailVerified) {
        try {
          const snap = await getDoc(doc(db, 'admins', nextUser.uid));
          if (snap.exists()) {
            adminAllowed = adminAllowed || snap.data()?.role === 'admin';
          } else if (isBootstrappedOwner) {
            adminAllowed = true;
            if (nextUser.email) {
              void setDoc(doc(db, 'admins', nextUser.uid), {
                uid: nextUser.uid,
                email: nextUser.email,
                role: 'admin',
              }).catch(() => {});
            }
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message.toLowerCase() : '';
          if (msg.includes('permission') && !isBootstrappedOwner) {
            adminAllowed = false;
          }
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
          const payload = (await res.json()) as { isAdmin?: boolean };
          backendOk = Boolean(payload.isAdmin);
          if (backendOk) {
            adminAllowed = true;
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
