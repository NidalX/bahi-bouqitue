import { GoogleAuthProvider, getAuth } from 'firebase/auth';
import { getStorage } from 'firebase/storage';
import { app } from './firebase';

export const auth = getAuth(app);
export const storage = getStorage(app);
storage.maxUploadRetryTime = 3500;
storage.maxOperationRetryTime = 3500;
export const googleProvider = new GoogleAuthProvider();
