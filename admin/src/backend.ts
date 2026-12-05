import { initializeApp, type FirebaseOptions } from 'firebase/app'
import {
  browserSessionPersistence, connectAuthEmulator, getAuth, setPersistence,
  signInWithEmailAndPassword, signInWithPopup, signOut, GoogleAuthProvider,
} from 'firebase/auth'
import { connectFunctionsEmulator, getFunctions, httpsCallable } from 'firebase/functions'
import type { Mutation, MutationResult, Snapshot } from './types'

async function getConfig(): Promise<FirebaseOptions> {
  if (import.meta.env.VITE_FIREBASE_API_KEY) {
    const projectId = import.meta.env.VITE_FIREBASE_PROJECT_ID || 'airraikordee'
    return {
      apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
      projectId,
      authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || `${projectId}.firebaseapp.com`,
      appId: import.meta.env.VITE_FIREBASE_APP_ID,
    }
  }
  const response = await fetch('/__/firebase/init.json')
  if (!response.ok) throw new Error('ยังไม่ได้ตั้งค่า Firebase')
  const config = await response.json() as FirebaseOptions
  if (!config.apiKey || !config.projectId) throw new Error('ยังไม่ได้ตั้งค่า Firebase')
  return config
}

export async function connect() {
  const config = await getConfig().catch(() => { throw new Error('ยังไม่ได้ตั้งค่า Firebase') })
  const app = initializeApp(config)
  const auth = getAuth(app)
  const functions = getFunctions(app, 'asia-southeast1')
  if (import.meta.env.VITE_USE_EMULATORS === 'true' && import.meta.env.DEV) {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true })
    connectFunctionsEmulator(functions, '127.0.0.1', 5001)
  }
  await setPersistence(auth, browserSessionPersistence)
  const read = httpsCallable<Record<string, never>, Snapshot>(functions, 'adminSnapshot')
  const write = httpsCallable<Mutation, MutationResult>(functions, 'adminMutate', { timeout: 65000 })
  return {
    auth,
    snapshot: async () => (await read({})).data,
    mutate: async (input: Mutation) => (await write(input)).data,
    login: (email: string, password: string) => signInWithEmailAndPassword(auth, email, password),
    loginGoogle: () => signInWithPopup(auth, new GoogleAuthProvider()),
    logout: () => signOut(auth),
  }
}

const messages: Record<string, string> = {
  'functions/unauthenticated': 'กรุณาเข้าสู่ระบบใหม่',
  'functions/permission-denied': 'บัญชีนี้ไม่มีสิทธิ์เข้าถึง',
  'functions/unavailable': 'ระบบขัดข้อง ลองใหม่อีกครั้ง',
  'functions/deadline-exceeded': 'หมดเวลารอ ลองใหม่อีกครั้ง',
  'functions/internal': 'ทำรายการไม่สำเร็จ ลองใหม่อีกครั้ง',
  'auth/invalid-credential': 'อีเมลหรือรหัสผ่านไม่ถูกต้อง',
  'auth/too-many-requests': 'ลองใหม่ในอีกสักครู่',
  'auth/network-request-failed': 'เชื่อมต่อไม่ได้',
  'auth/popup-closed-by-user': 'ปิดหน้าต่างเข้าสู่ระบบแล้ว',
  'auth/operation-not-allowed': 'ช่องทางเข้าสู่ระบบนี้ยังไม่เปิดใช้',
}

export function explain(error: unknown) {
  if (error && typeof error === 'object' && 'code' in error && typeof error.code === 'string') {
    return messages[error.code] ?? (error.code.startsWith('functions/') && error instanceof Error
      ? error.message : 'ทำรายการไม่สำเร็จ ลองใหม่อีกครั้ง')
  }
  return error instanceof Error ? error.message : 'ทำรายการไม่สำเร็จ ลองใหม่อีกครั้ง'
}
