import '@fontsource/ibm-plex-sans-thai/400.css'
import '@fontsource/ibm-plex-sans-thai/500.css'
import '@fontsource/ibm-plex-sans-thai/600.css'
import '@fontsource/ibm-plex-sans-thai/700.css'
import { onAuthStateChanged, type User } from 'firebase/auth'
import { Fan } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { connect, explain } from './backend'
import { demoBackend } from './demo'
import { staleAfter } from './logic'
import type { Mutation, MutationResult, Snapshot } from './types'
import './styles.css'

type Connection = Awaited<ReturnType<typeof connect>>
type Store = { snapshot: () => Promise<Snapshot>; mutate: (input: Mutation) => Promise<MutationResult> }

function Gate({ title, children }: { title: string; children: ReactNode }) {
  return <main className="gate"><section className="surface gate-panel">
    <div className="brand"><span className="brand-mark"><Fan size={22} /></span><div><strong>AirRaiKorDee</strong><small>พัดลมฟอกอากาศ</small></div></div>
    <h1>{title}</h1>
    {children}
  </section></main>
}

function SignIn({ store }: { store: Connection }) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  async function authenticate(action: () => Promise<unknown>) {
    setPending(true)
    setError('')
    try { await action() }
    catch (failure) { setError(explain(failure)) }
    finally { setPending(false) }
  }
  function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    void authenticate(() => store.login(String(form.get('email')).trim(), String(form.get('password'))))
  }
  return <Gate title="เข้าสู่ระบบ">
    <form className="gate-form" onSubmit={login}>
      <label>อีเมล<input type="email" name="email" autoComplete="username" required /></label>
      <label>รหัสผ่าน<input type="password" name="password" autoComplete="current-password" required /></label>
      {error && <p role="alert" className="error">{error}</p>}
      <button className="primary" disabled={pending}>{pending ? 'กำลังเข้าสู่ระบบ…' : 'เข้าสู่ระบบ'}</button>
      <button type="button" className="secondary" disabled={pending} onClick={() => void authenticate(store.loginGoogle)}>เข้าสู่ระบบด้วย Google</button>
    </form>
  </Gate>
}

function Workspace({ store, scope, demo, logout }: { store: Store; scope: string; demo?: boolean; logout?: () => void }) {
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const [error, setError] = useState('')
  const [denied, setDenied] = useState(false)
  const [offline, setOffline] = useState(!navigator.onLine)
  const sequence = useRef(0)
  const requested = useRef(0)
  const refresh = useCallback(async () => {
    if (!navigator.onLine) return
    const current = ++sequence.current
    requested.current = Date.now()
    try {
      const value = await store.snapshot()
      if (current === sequence.current) {
        setSnapshot(value)
        setDenied(false)
        setError('')
      }
    } catch (failure) {
      if (current === sequence.current) {
        setError(explain(failure))
        if (failure && typeof failure === 'object' && 'code' in failure &&
            (failure.code === 'functions/permission-denied' || failure.code === 'functions/unauthenticated')) {
          setSnapshot(undefined)
          setDenied(true)
        }
      }
    }
  }, [store])

  useEffect(() => {
    const online = () => { setOffline(false); void refresh() }
    const disconnected = () => setOffline(true)
    const poll = () => { if (document.visibilityState === 'visible' && Date.now() - requested.current >= staleAfter) void refresh() }
    document.addEventListener('visibilitychange', poll)
    window.addEventListener('online', online)
    window.addEventListener('offline', disconnected)
    const timer = window.setInterval(poll, 60_000)
    void refresh()
    return () => {
      ++sequence.current
      window.removeEventListener('online', online)
      window.removeEventListener('offline', disconnected)
      document.removeEventListener('visibilitychange', poll)
      window.clearInterval(timer)
    }
  }, [refresh])

  async function mutate(input: Mutation) {
    const result = await store.mutate(input)
    void refresh()
    return result
  }

  if (!snapshot || denied) return <Gate title={denied ? 'เข้าถึงไม่ได้' : 'ระบบจัดการเครื่อง'}>
    <p role={error ? 'alert' : 'status'} className={error ? 'error' : 'muted'}>{offline ? 'ออฟไลน์' : error || 'กำลังโหลด…'}</p>
    <div className="action-row">
      {(offline || error) && <button className="secondary" disabled={offline} onClick={() => void refresh()}>ลองใหม่</button>}
      {logout && <button className="secondary" onClick={logout}>ออกจากระบบ</button>}
    </div>
  </Gate>
  return <App snapshot={snapshot} demo={demo} scope={scope} offline={offline} warning={error} logout={logout} refresh={refresh} mutate={mutate} />
}

function Live({ session }: { session: Promise<Connection> }) {
  const [state, setState] = useState<{ store: Connection; user: User | null }>()
  const [failure, setFailure] = useState('')
  useEffect(() => {
    let active = true
    let unsubscribe: (() => void) | undefined
    session.then((store) => {
      if (active) unsubscribe = onAuthStateChanged(store.auth, (user) => setState({ store, user }))
    }).catch((error) => { if (active) setFailure(explain(error)) })
    return () => { active = false; unsubscribe?.() }
  }, [session])

  if (!state) return <Gate title="ระบบจัดการเครื่อง"><p role={failure ? 'alert' : 'status'}>{failure || 'กำลังโหลด…'}</p></Gate>
  if (!state.user) return <SignIn store={state.store} />
  return <Workspace key={state.user.uid} scope={state.user.uid} store={state.store} logout={() => void state.store.logout()} />
}

const demo = new URLSearchParams(location.search).get('demo') === '1'
createRoot(document.getElementById('root')!).render(demo
  ? <Workspace store={demoBackend()} scope="demo" demo />
  : <Live session={connect()} />)
