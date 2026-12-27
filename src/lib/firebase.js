// Public routes import auth only. Data SDKs share the same app, auth and
// App Check instance and load when authenticated features need them.
import { getFirestore } from 'firebase/firestore'
import { getStorage } from 'firebase/storage'
import { app } from './firebaseAuth'
export * from './firebaseAuth'
export const db = getFirestore(app)
export const storage = getStorage(app)
