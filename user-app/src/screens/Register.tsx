import { useId, useState } from "react";
import { ScanLine, Keyboard, ChevronLeft, Check } from "lucide-react";
import type { Backend } from "../lib/backend";
import { BackendError } from "../lib/backend";
import { normalizeClaimCode } from "../lib/logic.js";
import { SignOutButton } from "../ui/SignOutButton";
import { Avatar } from "../ui/kit";
import { codeFromQr, codeOf, getScanner } from "../lib/scan";
import { ErrorNote, invalidProps } from "../ui/ErrorNote";
import { Mark } from "../ui/Mark";

type Step = "login" | "code" | "name" | "join";

export const DEFAULT_ROOM = "ห้องนั่งเล่น";
export const DEFAULT_HOUSE = "บ้านของเรา";
const field = "min-h-12 w-full rounded-xl border border-glass-line bg-black/25 px-4 text-[18px] tracking-wider";
const primary = "min-h-12 w-full rounded-full bg-white text-[16px] font-semibold text-[#12222e] disabled:opacity-60";

export function Register({ be, onDone, initial = "login", notice, onCancel }: { be: Backend; onDone: (h: { id: string }) => void; initial?: "login" | "code"; notice?: string; onCancel?: () => void }) {
  const [urlCode] = useState(() => notice ? null : codeOf(location));
  const [step, setStep] = useState<Step>(initial);
  const [mode, setMode] = useState<"scan" | "type">(be.demoCode ? "scan" : "type");
  const [code, setCode] = useState(urlCode ?? "");
  const [house, setHouse] = useState(DEFAULT_HOUSE);
  const [room, setRoom] = useState(DEFAULT_ROOM);
  const [confirm, setConfirm] = useState<string | null>(urlCode);
  const [claimed, setClaimed] = useState<{ id: string; code: string } | null>(null);
  const [invite, setInvite] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const me = be.me();
  const uid = useId().replace(/:/g, "");
  const fail = (e: unknown) => setErr(e instanceof BackendError ? e.message : "ทำไม่สำเร็จ ลองใหม่อีกครั้ง");
  const back = step === "code" ? "login" : step === "join" ? "login" : null;

  // claim first so a naming error doesn't undo the registration
  const claim = async (value = code) => {
    setBusy(true); setErr(null); setConfirm(null);
    try {
      const h = await be.claimDevice(normalizeClaimCode(value) || value, DEFAULT_ROOM);
      if (h.canName === false) return onDone(h);
      setClaimed({ id: h.id, code: normalizeClaimCode(value) || value }); setStep("name");
    } catch (e) {
      fail(e); setCode(value); setMode("type"); setStep("code");
    } finally { setBusy(false); }
  };
  const saveNames = async () => {
    if (!claimed) return;
    const names = { house: house.trim() || DEFAULT_HOUSE, room: room.trim() || DEFAULT_ROOM };
    setBusy(true); setErr(null);
    try {
      await be.nameDevice(claimed.id, claimed.code, names);
      onDone({ id: claimed.id });
    } catch (e) { fail(e); } finally { setBusy(false); }
  };
  const scan = async () => {
    setErr(null);
    try {
      const value = await getScanner()!();
      if (value === undefined) return;
      const c = codeFromQr(value ?? "");
      if (!c) return setErr("QR นี้ไม่ใช่รหัสเครื่อง ลองสแกนใหม่หรือพิมพ์รหัสเอง");
      setCode(c); setConfirm(c);
    } catch { setErr("เปิดกล้องสแกนไม่ได้ พิมพ์รหัสเองได้เลย"); }
  };
  const join = async () => { setBusy(true); setErr(null); try { onDone(await be.joinHouse(invite)); } catch (e) { fail(e); } finally { setBusy(false); } };

  return (
    <section className="entry-surface register-surface relative flex h-full flex-col" aria-label="ลงทะเบียนอุปกรณ์">
      <div className="entry-card register-card relative flex min-h-0 flex-1 flex-col px-6 pt-[max(18px,env(safe-area-inset-top))] pb-[max(18px,env(safe-area-inset-bottom))]">
        <div className="flex min-h-11 items-start justify-between gap-2"><div>{onCancel && step === initial ? <button onClick={onCancel} aria-label="ยกเลิก" className="grid size-11 place-items-center rounded-full bg-glass"><ChevronLeft size={20} /></button> : back && <button onClick={() => { setErr(null); setStep(back); }} aria-label="ย้อนกลับ" className="grid size-11 place-items-center rounded-full bg-glass"><ChevronLeft size={20} /></button>}</div>{be.signOut && !busy && <SignOutButton signOut={be.signOut} />}</div>

        {step === "login" && (
          <div className="flex flex-1 flex-col">
            <Mark size={56} className="mt-4" />
            <div className="mt-3 text-[13px] text-ink-dim">ขั้นที่ 1 จาก 3</div>
            <h1 className="mt-1 text-[28px] font-semibold leading-tight">ลงทะเบียน<br />พัดลมฟอกอากาศ</h1>
            <p className="mt-3 text-[16px] text-ink-dim">ผูกเครื่องกับบัญชีนี้ด้วยรหัสบนสติกเกอร์</p>
            <div className="mt-8 flex items-center gap-3 rounded-2xl border border-glass-line bg-glass p-3"><Avatar p={me} size={44} /><div><div className="text-[13px] text-ink-dim">เข้าสู่ระบบในชื่อ</div><div className="text-[17px] font-semibold">{me.name}</div></div></div>
            {me.photo && <p className="mt-2 text-[13px] text-ink-dim">คนในบ้านจะเห็นชื่อและรูป{me.photo.startsWith("https://profile.line-scdn.net/") ? " LINE " : ""}ของคุณ</p>}
            <div className="register-spacer flex-1" />
            <button className={primary} onClick={() => setStep("code")}>ดำเนินการต่อ</button>
            {be.householdEditing && <button className="mt-2 min-h-12 w-full text-[15px] text-ink-dim" onClick={() => setStep("join")}>มีรหัสเชิญจากคนในบ้าน</button>}
          </div>
        )}

        {step === "code" && (
          <div className="flex flex-1 flex-col">
            {notice && <p role="status" className="text-[14px] text-ink-dim">{notice}</p>}
            <div className="mt-2 text-[13px] text-ink-dim">ขั้นที่ 2 จาก 3</div>
            <h1 className="mt-1 text-[26px] font-semibold">รหัสบนตัวเครื่อง</h1>
            {be.demoCode && <div role="radiogroup" aria-label="วิธีใส่รหัส" className="mt-4 flex rounded-full bg-black/25 p-1">
              {([["scan", "สแกน QR", ScanLine], ["type", "พิมพ์รหัส", Keyboard]] as const).map(([id, l, I]) => (
                <button key={id} role="radio" aria-checked={mode === id} onClick={() => setMode(id)} className={"flex min-h-11 flex-1 items-center justify-center gap-2 rounded-full text-[15px] " + (mode === id ? "bg-white font-semibold text-[#12222e]" : "text-ink-dim")}><I size={16} aria-hidden /> {l}</button>
              ))}
            </div>}
            {mode === "scan" ? (
              <div className="mt-5 flex flex-1 flex-col">
                <div className="register-scanner relative grid aspect-square place-items-center overflow-hidden rounded-3xl bg-black/50" aria-label="กล้องสแกน QR (จำลอง)">
                  <div className="absolute inset-8 rounded-2xl border-2 border-dashed border-white/60" />
                  <ScanLine size={44} className="text-white/70" aria-hidden />
                </div>
                <p className="mt-3 text-center text-[14px] text-ink-dim">เล็งกล้องไปที่ QR ใต้เครื่องหรือบนกล่อง</p>
                {err && <ErrorNote id={uid + "err"} text={err} className="mt-2 text-center" />}
                <div className="register-spacer flex-1" />
                <button className={primary} onClick={() => { setCode(be.demoCode!); setConfirm(be.demoCode!); }}>จำลอง: สแกนสำเร็จ</button>
              </div>
            ) : (
              <div className="mt-5 flex flex-1 flex-col">
                {getScanner() && <button type="button" onClick={scan} disabled={busy} className="mb-4 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-full border border-glass-line text-[16px] font-semibold"><ScanLine size={18} aria-hidden /> สแกน QR บนตัวเครื่อง</button>}
                <label htmlFor={uid + "code"} className="text-[14px] text-ink-dim">รหัส 8 ตัว เช่น AB12-CD34</label>
                <input id={uid + "code"} {...invalidProps(uid + "err", !!err)} className={field + " mt-1 text-center uppercase"} value={code} maxLength={9} autoCapitalize="characters" autoComplete="off" onChange={(e) => { setErr(null); setCode(e.target.value); }} />
                {err && <ErrorNote id={uid + "err"} text={err} className="mt-2" />}
                <div className="register-spacer flex-1" />
                <button className={primary} disabled={!normalizeClaimCode(code) || busy} onClick={() => claim()}>{busy ? "กำลังลงทะเบียน…" : "ลงทะเบียน"}</button>
              </div>
            )}
          </div>
        )}

        {step === "name" && (
          <div className="flex flex-1 flex-col">
            <p role="status" className="mt-2 flex items-center gap-2 text-[14px] text-ink-dim"><Check size={16} aria-hidden /> ลงทะเบียนเครื่องแล้ว</p>
            <div className="mt-3 text-[13px] text-ink-dim">ขั้นที่ 3 จาก 3</div>
            <h1 className="mt-1 text-[26px] font-semibold">ตั้งชื่อสถานที่และห้อง</h1>
            <label htmlFor={uid + "house"} className="mt-5 text-[14px] text-ink-dim">ชื่อสถานที่</label>
            <input id={uid + "house"} className={field + " mt-1"} value={house} maxLength={30} onFocus={(e) => e.target.select()} onChange={(e) => { setErr(null); setHouse(e.target.value); }} />
            <label htmlFor={uid + "room"} className="mt-4 text-[14px] text-ink-dim">ชื่อห้อง</label>
            <input id={uid + "room"} {...invalidProps(uid + "err", !!err)} className={field + " mt-1"} value={room} maxLength={30} onFocus={(e) => e.target.select()} onChange={(e) => { setErr(null); setRoom(e.target.value); }} />
            <div className="mt-3 flex flex-wrap gap-2">{["ห้องนั่งเล่น", "ห้องนอน", "ห้องทำงาน"].map((r) => <button key={r} onClick={() => setRoom(r)} className="min-h-11 rounded-full border border-glass-line px-4 text-[15px]">{r}</button>)}</div>
            {err && <ErrorNote id={uid + "err"} text={err} className="mt-3" />}
            <div className="register-spacer flex-1" />
            <button className={primary} disabled={busy} onClick={saveNames}>{busy ? "กำลังบันทึก…" : "บันทึก"}</button>
            <button className="mt-2 min-h-12 w-full text-[15px] text-ink-dim" disabled={busy} onClick={() => claimed && onDone({ id: claimed.id })}>ข้าม ใช้ชื่อเริ่มต้น</button>
          </div>
        )}

        {step === "join" && (
          <div className="flex flex-1 flex-col">
            <h1 className="mt-6 text-[26px] font-semibold">เข้าร่วมบ้าน</h1>
            <p className="mt-2 text-[15px] text-ink-dim">ขอรหัสเชิญ 6 ตัวจากเจ้าของเครื่อง (ในแอปที่หน้า สมาชิกในบ้าน)</p>
            <label htmlFor={uid + "inv"} className="mt-5 text-[14px] text-ink-dim">รหัสเชิญ</label>
            <input id={uid + "inv"} {...invalidProps(uid + "err", !!err)} className={field + " mt-1 text-center uppercase"} value={invite} maxLength={10} autoCapitalize="characters" autoComplete="off" onChange={(e) => { setErr(null); setInvite(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6)); }} />
            {err && <ErrorNote id={uid + "err"} text={err} className="mt-2" />}
            <div className="register-spacer flex-1" />
            <button className={primary} disabled={invite.length < 6 || busy} onClick={join}>{busy ? "กำลังเข้าร่วม…" : "เข้าร่วม"}</button>
          </div>
        )}
      </div>
      {confirm && (
        <div className="absolute inset-0 z-20 flex items-end bg-black/50">
          <div role="dialog" aria-modal="true" aria-labelledby={uid + "ct"} className="w-full rounded-t-3xl bg-[#1a2733] px-6 pb-[max(18px,env(safe-area-inset-bottom))] pt-6">
            <h2 id={uid + "ct"} className="text-[20px] font-semibold">ลงทะเบียนเครื่อง {confirm}?</h2>
            <p className="mt-2 text-[15px] text-ink-dim">เครื่องจะผูกกับบัญชีนี้ทันที</p>
            <button className={primary + " mt-5"} autoFocus onClick={() => claim(confirm)}>ลงทะเบียน</button>
            <button className="mt-2 min-h-12 w-full text-[15px] text-ink-dim" onClick={() => { setConfirm(null); setStep("code"); setMode("type"); }}>ยกเลิก</button>
          </div>
        </div>
      )}
    </section>
  );
}
