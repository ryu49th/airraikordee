import { useCallback, useEffect, useRef, useState } from "react";
import { MotionConfig } from "framer-motion";
import type { Backend } from "./lib/backend";
import { ALREADY_HAS_DEVICE, BackendError, type LeaveChoice } from "./lib/backend";
import { activeDeviceOf } from "./lib/activeDevice";
import { DETACHED_NOTICE } from "./lib/detachDevice";
import { useHouse } from "./lib/useHouse";
import { Register } from "./screens/Register";
import { useControlCentre, useWideLayout, visiblePanel, type DetailsTab, type Panel } from "./lib/layout";
import { isLinkedAddRoute, type Route } from "./lib/route";
import { Home } from "./screens/Home";
import { Members } from "./screens/Members";
import { SignOutButton } from "./ui/SignOutButton";
import { LoadState, OfflineBanner } from "./ui/states";
import { reportFetch, useOnline } from "./lib/online";
import { createSheetDrag } from "./lib/swipe";
import { SheetHost } from "./ui/Sheet";
import { DetailsSheet, preloadDetails } from "./screens/DetailsSheet";

const shell = "entry-surface grid h-full place-items-center px-8 text-center bg-[#13222f] text-ink-dim";

function Notice({ title, text, action, onAction, signOut }: { signOut?: () => Promise<void>; title: string; text: string; action: string; onAction: () => void }) {
  return (
    <div className={shell} role="alert">
      <div className="entry-card"><h1 className="text-[22px] font-semibold text-ink">{title}</h1><p className="mt-2 text-[16px]">{text}</p>
        <button onClick={onAction} className="mt-6 min-h-12 rounded-full bg-white px-8 text-[16px] font-semibold text-[#12222e]">{action}</button>{signOut && <div className="mx-auto mt-3 max-w-48"><SignOutButton signOut={signOut} /></div>}</div>
    </div>
  );
}

export function AppRoot({ be, modal = true, phone = false, start = null }: { be: Backend; modal?: boolean; phone?: boolean; start?: Route }) {
  const [route, setRoute] = useState(start);
  const [houseId, setHouseId] = useState<string | null | undefined>(undefined);
  const [missing, setMissing] = useState(false);
  const [reload, setReload] = useState(0);
  const [loadErr, setLoadErr] = useState(false);
  const [detached, setDetached] = useState(false);
  const [removed, setRemoved] = useState(false);
  const [selection, setSelection] = useState<Panel | null>();
  const [detailsTab, setDetailsTab] = useState<DetailsTab>("history");
  const wide = useWideLayout(phone);
  const desktop = useControlCentre(phone);
  const inline = wide && !desktop;
  const [drag] = useState(createSheetDrag);
  const panel = visiblePanel(inline, selection);
  const [host, setHost] = useState<HTMLElement | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const openPanel = (next: Panel, trigger: HTMLButtonElement) => {
    opener.current = trigger;
    setSelection(next);
  };
  const closePanel = useCallback(() => {
    setSelection(null);
    requestAnimationFrame(() => {
      const trigger = opener.current?.isConnected ? opener.current : host?.querySelector<HTMLButtonElement>("[data-details-trigger]");
      trigger?.focus();
    });
  }, [host]);
  useEffect(() => {
    if (!inline || !panel || !host) return;
    const onEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) closePanel();
    };
    window.addEventListener("keydown", onEscape);
    return () => window.removeEventListener("keydown", onEscape);
  }, [inline, panel, host, closePanel]);
  const leaving = useRef(false);   // our own leave also makes the listener say "denied": that is not "removed"
  const { house, error } = useHouse(be, houseId ?? null);
  useEffect(() => {
    let active = true;
    setLoadErr(false);
    setHouseId(undefined);
    activeDeviceOf(be).then((device) => {
      if (!active) return;
      setMissing(device.status === "missing");
      setHouseId(device.status === "found" ? device.id : null);
      reportFetch(true);
    }, () => { if (active) { setLoadErr(true); reportFetch(false); } });
    return () => { active = false; };
  }, [be, reload]);
  useEffect(() => { if (error?.code === "denied" && !leaving.current) { setRemoved(true); setSelection(undefined); setHouseId(null); } }, [error]);
  useEffect(() => { leaving.current = false; }, [houseId]);   // cleared only after the old listener is gone
  useEffect(() => { if (!house && houseId) { const t = setTimeout(() => setLoadErr(true), 12000); return () => clearTimeout(t); } }, [house, houseId]);

  const ready = !!house;
  useEffect(() => {
    if (!ready) return;
    if (!window.requestIdleCallback) {
      const t = setTimeout(preloadDetails, 500);
      return () => clearTimeout(t);
    }
    const idle = window.requestIdleCallback(preloadDetails, { timeout: 2000 });
    return () => window.cancelIdleCallback(idle);
  }, [ready]);

  const detach = async (choice: LeaveChoice) => {
    if (!houseId) return;
    leaving.current = true;
    try {
      const result = await be.leaveDevice(houseId, choice);
      if (!result.ok) throw new BackendError("denied", "ถอดเครื่องไม่สำเร็จ ลองใหม่อีกครั้ง");
      setDetached(true);
      setRoute(null);
      setSelection(undefined);
      setHouseId(null);
    } catch (error) {
      leaving.current = false;
      throw error;
    }
  };

  const online = useOnline();
  const lost = error && error.code !== "denied";
  const retry = () => setReload((n) => n + 1);
  const offline = !online || (!!house && !!lost);
  return (
    <MotionConfig reducedMotion="user">
      <div className={(wide ? "web-layout h-full" : "mx-auto h-full max-w-[480px]") + (offline ? " has-banner" : "")}>
        <OfflineBanner show={offline} text={online ? "เชื่อมต่อไม่สำเร็จ กำลังแสดงค่าล่าสุด" : undefined} />
        {loadErr || (lost && !house) ? <div className={shell}><LoadState loading={false} failed hasData={false} label="" errorText="เชื่อมต่อไม่ได้ ตรวจอินเทอร์เน็ตแล้วลองใหม่" onRetry={retry} /></div>
          : houseId === undefined ? <div className={shell}><LoadState loading failed={false} hasData={false} label="กำลังเปิดแอป" errorText="" onRetry={retry} /></div>
          : missing ? <Notice title="ไม่พบเครื่อง" signOut={be.signOut} text="เครื่องที่ผูกกับบัญชีนี้อาจถูกถอดแล้ว" action="ลองใหม่" onAction={() => setReload((n) => n + 1)} />
          : isLinkedAddRoute(route, houseId) ? (
            <Notice title={ALREADY_HAS_DEVICE} signOut={be.signOut} text={be.householdEditing ? "ใช้เครื่องร่วมกันได้ด้วยรหัสเชิญ" : "เปิดเครื่องที่ผูกกับบัญชีนี้"} action={be.householdEditing ? "ชวนคนในบ้าน" : "เปิดเครื่อง"} onAction={() => {
              setRoute(null);
              setSelection(be.householdEditing ? "members" : undefined);
            }} />
          )
          : houseId === null ? (removed ? <Notice title="คุณไม่ได้อยู่ในบ้านนี้แล้ว" text={be.householdEditing ? "เจ้าของเชิญคุณออก ถ้าเป็นความผิดพลาด ขอรหัสเชิญใหม่จากเจ้าของ" : "บัญชีนี้เข้าใช้เครื่องเดิมไม่ได้แล้ว"} action="ตกลง" onAction={() => setRemoved(false)} />
              : <Register be={be} initial={detached ? "code" : "login"} notice={detached ? DETACHED_NOTICE : undefined}
                  onDone={(h) => { setDetached(false); setHouseId(h.id); }} />)
          : !house ? <div className={shell}><LoadState loading failed={false} hasData={false} label="กำลังโหลดข้อมูลเครื่อง" errorText="" onRetry={retry} /></div>
          : (
            <SheetHost.Provider value={{ el: host, modal, inline, desktop, focusOnOpen: selection != null, drag: desktop ? undefined : drag }}>
              <div ref={setHost} className={desktop ? "control-centre-host" : wide ? "dashboard" : "relative h-full overflow-hidden"}
                data-split={inline && panel !== null}>
                <Home be={be} house={house} desktop={desktop} paused={!wide && panel !== null} panel={panel}
                  onDetails={(trigger, tab = "history") => {
                    setDetailsTab(tab);
                    if (panel === "details" && inline) closePanel();
                    else openPanel("details", trigger);
                  }}
                  onMembers={(trigger) => panel === "members" && inline ? closePanel() : openPanel("members", trigger)} />
                {panel === "details" && <DetailsSheet be={be} house={house} initialTab={desktop ? detailsTab : undefined} onClose={closePanel} onDetach={detach} />}
                {panel === "members" && <Members be={be} house={house} onClose={closePanel} onDetach={detach} />}
              </div>
            </SheetHost.Provider>
          )}
      </div>
    </MotionConfig>
  );
}
