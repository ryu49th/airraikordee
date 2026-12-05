import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { initializeApp } from "firebase/app";
import {
  createUserWithEmailAndPassword, getAuth, onAuthStateChanged, reload, sendEmailVerification,
  sendPasswordResetEmail, signInWithCustomToken, signInWithEmailAndPassword, signOut, type User,
} from "firebase/auth";
import { getFunctions } from "firebase/functions";
import { get, getDatabase, ref, update } from "firebase/database";
import { AppRoot } from "../AppRoot";
import type { Backend } from "../lib/backend";
import { loadConfig, type SiteConfig } from "../lib/config";
import { reportProbe, siteReachable, watchReachable } from "../lib/online";
import { firebaseDeviceCallables } from "../lib/deviceCallables";
import {
  emailErrorMessage, requiresEmailVerification, RESET_NOTICE, secondsUntilResend, UNVERIFIED_EMAIL, VERIFY_WAIT_MS,
} from "../lib/emailAuth";
import { FirebaseBackend } from "../lib/firebaseBackend";
import { lineToken, refreshLineProfile, type LiffSdk } from "../lib/lineSignIn";
import { LINK_ALPHABET } from "../lib/logic.js";
import { routeOf } from "../lib/route";
import { setScanner } from "../lib/scan";
import { CameraScanner } from "../ui/CameraScanner";
import { Mark } from "../ui/Mark";

const SDK = "https://static.line-scdn.net/liff/edge/2/sdk.js";
const stack = "flex min-w-0 flex-col gap-3 [&>*]:shrink-0";
const field = "min-h-12 w-full rounded-xl border border-glass-line bg-black/25 px-4 text-[16px]";
const primary = "min-h-12 rounded-full bg-white px-5 text-[16px] font-semibold text-[#12222e] disabled:opacity-60";
const secondary = "min-h-11 rounded-full border border-glass-line px-4 text-[15px] disabled:opacity-60";

function SignInFrame({ phone, children }: { phone: boolean; children: ReactNode }) {
  return (
    <main className={phone ? "mx-auto h-full max-w-[480px]" : "auth-viewport h-full"}>
      <div className="auth-surface scroll-y h-full bg-[#13222f]">{children}</div>
    </main>
  );
}

function loadLiff(): Promise<LiffSdk> {
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = SDK;
    s.onload = () => resolve((window as unknown as { liff: LiffSdk }).liff);
    s.onerror = () => reject(new Error("LIFF SDK"));
    document.head.appendChild(s);
  });
}

type State =
  | { step: "loading" | "signin" }
  | { step: "error"; text: string }
  | { step: "verify"; user: User; check: () => Promise<boolean> }
  | { step: "ready"; be: Backend };

export default function RealApp() {
  const [state, setState] = useState<State>({ step: "loading" });
  const [cfg, setCfg] = useState<SiteConfig | null>(null);
  const [liff, setLiff] = useState<LiffSdk | null>(null);
  const [email, setEmail] = useState("");
  const [pw, setPw] = useState("");
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [feedback, setFeedback] = useState<{ text: string; error: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const resend = useRef(new Map<string, number>());
  const [now, setNow] = useState(Date.now);
  const [route] = useState(() => routeOf(location));
  const [cameraScan, setCameraScan] = useState<((value?: string) => void) | null>(null);
  const finishCameraScan = useCallback((value?: string) => {
    setCameraScan(null);
    cameraScan?.(value);
  }, [cameraScan]);

  useEffect(() => watchReachable(() => siteReachable("/config.js"), reportProbe), []);

  useEffect(() => {
    let active = true;
    let off = () => {};
    (async () => {
      const c = await loadConfig();
      if (!active) return;
      if (!c) return setState({ step: "error", text: "ยังไม่ได้ตั้งค่าการเชื่อมต่อของเว็บนี้" });
      setCfg(c);
      const app = initializeApp(c.firebaseConfig);
      const auth = getAuth(app), db = getDatabase(app);
      auth.languageCode = "th";
      const callables = firebaseDeviceCallables(getFunctions(app, "asia-southeast1"));
      let sdk: LiffSdk | null = null;
      if (c.liff) {
        try {
          const client = await loadLiff();
          if (!active) return;
          await client.init({ liffId: c.liff.id });
          if (!active) return;
          sdk = client;
          setLiff(client);
          if (client.isInClient() && client.isApiAvailable?.("scanCodeV2")) {
            setScanner(async () => (await client.scanCodeV2!()).value);
          }
        } catch { sdk = null; }
      }

      if (!sdk?.isInClient()) {
        setScanner(() => new Promise((resolve) => setCameraScan(() => resolve)));
      }

      await auth.authStateReady();
      if (!active) return;
      if (!auth.currentUser && sdk && c.liff && (sdk.isInClient() || sdk.isLoggedIn())) {
        try {
          const token = await lineToken(sdk, c.liff.loginUrl);
          if (token && active) await signInWithCustomToken(auth, token);
        } catch {
          if (active) setFeedback({ text: "เข้าด้วย LINE ไม่สำเร็จ ลองใหม่อีกครั้ง", error: true });
        }
      }
      if (!active) return;

      let be: FirebaseBackend | undefined;
      const publish = (u: User | null) => {
        if (!u) {
          be = undefined;
          setCameraScan(null);
          return setState({ step: "signin" });
        }
        if (requiresEmailVerification(u)) {
          be = undefined;
          setCameraScan(null);
          return setState({
            step: "verify", user: u,
            check: async () => {
              await reload(u);
              if (requiresEmailVerification(u)) return false;
              await u.getIdToken(true);
              if (auth.currentUser?.uid !== u.uid) return false;
              publish(u);
              return true;
            },
          });
        }
        const profile = { name: u.displayName || u.email?.split("@")[0] || "ฉัน", color: 160, photo: u.photoURL ?? undefined };
        if (be?.me().id === u.uid) {
          be.setProfile(profile);
          return setState({ step: "ready", be });
        }
        be = new FirebaseBackend(db, u.uid, profile, callables, sdk?.isInClient() ? undefined : () => signOut(auth));
        if (!u.uid.startsWith("line:")) {
          be.lineLinkCode = async () => {
            const code = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => LINK_ALPHABET[b % LINK_ALPHABET.length]).join("");
            await update(ref(db, `users/${u.uid}`), { linkcode: code, linkcode_ts: Math.floor(Date.now() / 1000) });
            return code;
          };
        }
        setState({ step: "ready", be });
      };
      off = onAuthStateChanged(auth, publish);

      const saved = auth.currentUser;
      if (saved && sdk && c.liff) {
        let renewed = false;
        await refreshLineProfile(saved, sdk, c.liff.loginUrl, async () => {
          const link = (await get(ref(db, `users/${saved.uid}/line`))).val();
          return active && auth.currentUser?.uid === saved.uid && link?.userId === saved.uid.slice("line:".length);
        }, async (token) => {
          if (!active || auth.currentUser?.uid !== saved.uid) return;
          await signInWithCustomToken(auth, token);
          renewed = true;
        }).catch(() => {});
        // signing in again as the same account raises no auth change
        if (renewed && active && auth.currentUser?.uid === saved.uid) publish(auth.currentUser);
      }
    })().catch(() => {
      if (active) setState({ step: "error", text: "เข้าสู่ระบบไม่สำเร็จ ตรวจอินเทอร์เน็ตแล้วลองใหม่" });
    });
    return () => { active = false; off(); setScanner(null); };
  }, []);

  useEffect(() => {
    if (state.step !== "verify") return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [state.step]);

  const run = async (action: () => Promise<void>) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setFeedback(null);
    try { await action(); } finally { pending.current = false; setBusy(false); }
  };
  const message = (text: string, error = false) => setFeedback({ text, error });
  const sendVerification = async (user: User) => {
    const time = Date.now();
    if (secondsUntilResend(resend.current.get(user.uid) ?? 0, time)) return;
    resend.current.set(user.uid, time + VERIFY_WAIT_MS);
    setNow(time);
    try {
      await sendEmailVerification(user);
      message("ส่งอีเมลยืนยันแล้ว");
    } catch (error) {
      message(emailErrorMessage(error, "verify"), true);
    }
  };
  const status = feedback && <p role={feedback.error ? "alert" : "status"} className={feedback.error ? "text-[14px] text-danger" : "text-[14px] text-ink-dim"}>{feedback.text}</p>;
  const phone = liff?.isInClient() ?? false;

  if (state.step === "ready") return (
    <>
      <AppRoot key={state.be.me().id} be={state.be} start={route} phone={phone} />
      {cameraScan && <CameraScanner onFinish={finishCameraScan} />}
    </>
  );
  if (state.step === "loading") return <SignInFrame phone={phone}><div className="auth-page flex min-h-full flex-col items-center justify-center gap-4 px-6 py-5 text-center"><Mark size={72} /><p className="w-full" role="status">กำลังเปิด…</p></div></SignInFrame>;
  if (state.step === "error") {
    return <SignInFrame phone={phone}><div className={"auth-page min-h-full items-center justify-center px-6 py-5 text-center " + stack} role="alert"><p className="w-full">{state.text}</p><button onClick={() => location.reload()} className={primary}>ลองใหม่</button></div></SignInFrame>;
  }
  if (state.step === "verify") {
    const wait = secondsUntilResend(resend.current.get(state.user.uid) ?? 0, now);
    return (
      <SignInFrame phone={phone}>
        <section className={"auth-page auth-card mx-auto min-h-full justify-center px-6 py-5 " + stack}>
          <h1 className="text-[26px] font-semibold">{UNVERIFIED_EMAIL}</h1>
          <p className="break-words text-ink-dim">เปิดลิงก์ยืนยันในอีเมล {state.user.email} แล้วกลับมาลงทะเบียนเครื่อง</p>
          {status}
          <button disabled={busy} className={primary} onClick={() => void run(async () => {
            try {
              if (!await state.check()) message(UNVERIFIED_EMAIL, true);
            } catch (error) {
              message(emailErrorMessage(error, "verify"), true);
            }
          })}>ตรวจสอบการยืนยัน</button>
          <button disabled={busy || wait > 0} className={secondary} onClick={() => void run(() => sendVerification(state.user))}>
            {wait > 0 ? `ส่งอีเมลใหม่ได้อีกใน ${wait} วินาที` : "ส่งอีเมลยืนยันอีกครั้ง"}
          </button>
          {!phone && <button disabled={busy} className={secondary} onClick={() => void run(async () => {
              try { await signOut(getAuth()); }
              catch (error) { message(emailErrorMessage(error, "signout"), true); }
            })}>ออกจากระบบ</button>}
        </section>
      </SignInFrame>
    );
  }

  const viaLine = () => void run(async () => {
    if (!liff || !cfg?.liff) return;
    try {
      const token = await lineToken(liff, cfg.liff.loginUrl);
      if (token) await signInWithCustomToken(getAuth(), token);
    } catch { message("เข้าด้วย LINE ไม่สำเร็จ ลองใหม่อีกครั้ง", true); }
  });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void run(async () => {
      if (!email.trim()) return message(emailErrorMessage({ code: "auth/missing-email" }, mode), true);
      if (!pw) return message("กรอกรหัสผ่าน", true);
      try {
        if (mode === "signup") {
          const { user } = await createUserWithEmailAndPassword(getAuth(), email.trim(), pw);
          await sendVerification(user);
          setMode("signin");
        } else {
          await signInWithEmailAndPassword(getAuth(), email.trim(), pw);
        }
        setPw("");
      } catch (error) {
        message(emailErrorMessage(error, mode), true);
      }
    });
  };
  const reset = () => void run(async () => {
    if (!email.trim()) return message(emailErrorMessage({ code: "auth/missing-email" }, "reset"), true);
    try {
      await sendPasswordResetEmail(getAuth(), email.trim());
      message(RESET_NOTICE);
    } catch (error) {
      const text = emailErrorMessage(error, "reset");
      message(text, text !== RESET_NOTICE);
    }
  });

  return (
    <SignInFrame phone={phone}>
      <div className="auth-page auth-signin mx-auto flex min-h-full flex-col justify-center gap-3 px-6 py-5">
        <h1 className="auth-brand flex shrink-0 flex-col items-start gap-3 text-[26px] font-semibold"><Mark size={72} />พัดลมฟอกอากาศ</h1>
        <form className={"auth-card shrink-0 " + stack} noValidate onSubmit={submit}>
          {liff && <button type="button" disabled={busy} onClick={viaLine} className="min-h-12 rounded-full bg-[#06c755] text-[16px] font-semibold text-[#06210f] disabled:opacity-60">เข้าสู่ระบบด้วย LINE</button>}
          <p className="text-[14px] text-ink-dim">{mode === "signup" ? "สมัครด้วยอีเมล" : "หรือใช้อีเมล"}</p>
          <input className={field} type="email" autoComplete="username" aria-label="อีเมล" placeholder="อีเมล" value={email} onChange={(e) => setEmail(e.target.value)} />
          <input className={field} type="password" autoComplete={mode === "signup" ? "new-password" : "current-password"} aria-label="รหัสผ่าน" placeholder="รหัสผ่าน" value={pw} onChange={(e) => setPw(e.target.value)} />
          {status}
          <button disabled={busy} className={primary}>{mode === "signup" ? "สมัครด้วยอีเมล" : "เข้าสู่ระบบ"}</button>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} className={secondary + " flex-1"} onClick={() => {
              setMode(mode === "signin" ? "signup" : "signin");
              setPw("");
              setFeedback(null);
            }}>{mode === "signup" ? "กลับไปเข้าสู่ระบบ" : "สมัครด้วยอีเมล"}</button>
            {mode === "signin" && <button type="button" disabled={busy} className={secondary + " flex-1"} onClick={reset}>ลืมรหัสผ่าน</button>}
          </div>
        </form>
      </div>
    </SignInFrame>
  );
}
