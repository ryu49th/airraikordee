import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import { Bell, Check, ChevronRight, Droplet, Filter, House as HouseIcon, RefreshCw, Thermometer, Users } from "lucide-react";
import type { Backend, FanMode, House } from "../lib/backend";
import type { DetailsTab, Panel } from "../lib/layout";
import { clockLabel, groupAlerts, useAlertHistory } from "../lib/alerts";
import { FAN_TARGET_PCT, fanRotationDurationMs } from "../lib/fan";
import { topMembers } from "../lib/members";
import { Avatar } from "../ui/kit";
import { Mark } from "../ui/Mark";
import { ActionToast } from "../ui/states";
import type { BandStyle } from "../ui/theme";
import "./desktopHome.css";

const DesktopHistory = lazy(() => import("./HistoryChart").then(({ DesktopHistory }) => ({ default: DesktopHistory })));

type FanOption = { id: FanMode; label: string };
const fanReason: Record<FanMode, string> = {
  auto: "อัตโนมัติ: ความแรงตามค่าฝุ่น",
  quiet: "กำหนดเอง: โหมดเงียบ",
  strong: "กำหนดเอง: โหมดแรง",
};

function FanGauge({ speed }: { speed: number | null }) {
  const gauge = useRef<HTMLDivElement>(null);
  const blades = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const duration = fanRotationDurationMs(speed);
  const previousDuration = useRef<number | null>(null);
  const turn = speed == null ? 0 : Math.min(100, Math.max(0, speed)) * 2.7;
  useEffect(() => {
    if (!gauge.current || typeof IntersectionObserver === "undefined") return;
    let inView = false;
    const updateVisibility = () => setVisible(inView && !document.hidden);
    const observer = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      updateVisibility();
    });
    observer.observe(gauge.current);
    document.addEventListener("visibilitychange", updateVisibility);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", updateVisibility);
    };
  }, []);
  useLayoutEffect(() => {
    const previous = previousDuration.current;
    previousDuration.current = duration;
    if (previous == null || duration == null) return;
    const animation = blades.current?.getAnimations?.()[0];
    if (animation && typeof animation.currentTime === "number") {
      // Keep the blade angle when CSS changes the length of a turn.
      animation.currentTime = animation.currentTime / previous * duration;
    }
  }, [duration]);

  return (
    <div ref={gauge} className="cc-gauge" aria-hidden="true" style={{
      "--cc-speed": `${turn}deg`,
      "--cc-fan-duration": duration == null ? undefined : `${duration}ms`,
    } as CSSProperties}>
      <div className="cc-gauge-ticks" />
      <div className="cc-gauge-arc" />
      <div className="cc-gauge-cage">
        <div ref={blades} className="cc-gauge-blades" data-spinning={duration != null} data-running={duration != null && visible}>
          <i /><i /><i /><i />
        </div>
        <div className="cc-gauge-hub" />
      </div>
    </div>
  );
}

function ModeButton({ option, selected, disabled, onFan }: {
  option: FanOption; selected: boolean; disabled: boolean; onFan: (mode: FanMode) => void;
}) {
  const { id, label } = option;
  return (
    <button type="button" className="cc-mode" data-mode={id} aria-pressed={selected} disabled={disabled} onClick={() => onFan(id)}>
      {id === "auto" && <RefreshCw size={16} aria-hidden />}
      <span>{label}{id !== "auto" && <small> {FAN_TARGET_PCT[id]}%</small>}</span>
      {selected && <Check className="cc-mode-check" size={17} aria-hidden />}
    </button>
  );
}

function LatestAlert({ be, houseId, now, onClick }: {
  be: Backend; houseId: string; now: number; onClick: (e: MouseEvent<HTMLButtonElement>) => void;
}) {
  const { rows, err } = useAlertHistory(be, houseId, 60000);
  const latest = rows?.length ? groupAlerts(rows)[0] : null;
  return (
    <div className="cc-stat">
      <dt><Bell size={16} aria-hidden />แจ้งเตือนล่าสุด</dt>
      <dd>
        <button type="button" className="cc-link cc-alert-link" aria-haspopup="dialog" onClick={onClick}>
          <span>
            {latest
              ? <><strong className="cc-alert-title" data-level={latest.level}>{latest.title}</strong>{latest.lastTs > 0 && <small>{clockLabel(latest.lastTs, now)}</small>}</>
              : <strong>{err ? "โหลดแจ้งเตือนไม่ได้" : rows ? "ยังไม่มีแจ้งเตือน" : "กำลังโหลด"}</strong>}
            {err && latest && <small>อัปเดตไม่ได้</small>}
          </span>
          <ChevronRight size={16} aria-hidden />
        </button>
      </dd>
    </div>
  );
}

export function DesktopHome({ be, house, now, online, band, panel, options, pending, writing, fanError,
  onFan, onRetryFan, onHideFanError, onDetails, onMembers }: {
  be: Backend; house: House; now: number; online: boolean; band: BandStyle; panel: Panel | null;
  options: FanOption[]; pending: FanMode | null; writing: boolean; fanError: "failed" | "silent" | null;
  onFan: (mode: FanMode) => void; onRetryFan: () => void; onHideFanError: () => void;
  onDetails: (trigger: HTMLButtonElement, tab: DetailsTab) => void; onMembers: (trigger: HTMLButtonElement) => void;
}) {
  const d = house.device;
  const { pm25, tempC, rh, ts } = house.reading;
  const members = topMembers(house);
  const people = Object.values(house.people);
  const speed = online ? d.fanPct : null;
  const selected = online ? pending ?? d.fanMode : null;
  const disabled = !online || writing || pending != null;
  const reason = !online ? "ปรับพัดลมไม่ได้ขณะเครื่องออฟไลน์"
    : writing ? "กำลังส่งคำสั่ง"
    : pending ? (pending === "auto" ? "รอข้อมูลจากเครื่อง" : "รอเครื่องยืนยัน")
    : fanReason[d.fanMode];
  const filter = d.filterClogging ? "ไส้กรองเริ่มตัน" : d.filterPct == null ? "ยังไม่มีข้อมูล"
    : d.filterPct > 30 ? "ปกติ" : d.filterPct > 10 ? "ใกล้เปลี่ยน" : "ควรเปลี่ยน";
  const modeButton = (option: FanOption) => (
    <ModeButton key={option.id} option={option} selected={selected === option.id} disabled={disabled} onFan={onFan} />
  );

  return (
    <section className="control-centre" aria-label="หน้าหลัก">
      <div className="cc-topbar">
        <div className="cc-frame cc-topbar-inner">
          <p className="cc-brand"><Mark size={32} />AirRaiKorDee</p>
          <button type="button" className="cc-members" aria-expanded={panel === "members"} aria-haspopup="dialog"
            aria-label={`สมาชิกในบ้าน ${house.members.length} คน`} onClick={(e) => onMembers(e.currentTarget)}>
            <span className="cc-avatars">{members.shown.map((member) => <Avatar key={member.personId}
              p={house.people[member.personId]} size={26} ring all={people} />)}</span>
            {members.more > 0 && <span aria-hidden>+{members.more}</span>}
            <Users size={17} aria-hidden />
            <span>สมาชิก</span>
          </button>
        </div>
      </div>

      <div className="cc-frame cc-main">
        <header className="cc-room">
          <div>
            <p><HouseIcon size={16} aria-hidden />{house.name}</p>
            <h1>{d.room}</h1>
          </div>
          <div className="cc-connection">
            <span className="cc-status" data-online={online} role="status">{online ? "เครื่องออนไลน์" : "เครื่องออฟไลน์"}</span>
            <span>{ts > 0 ? <>อัปเดต <time dateTime={new Date(ts * 1000).toISOString()}>{clockLabel(ts, now)}</time></> : "ยังไม่มีข้อมูลจากเครื่อง"}</span>
          </div>
        </header>

        <div className="cc-grid">
          <section className="cc-card cc-fan" aria-labelledby="cc-fan-title">
            <h2 id="cc-fan-title">พัดลมฟอกอากาศ</h2>
            <div className="cc-fan-readout">
              <FanGauge speed={speed} />
              <div>
                <p className="cc-muted">ความแรงตอนนี้</p>
                {speed == null ? <p className="cc-speed-missing">ไม่ทราบความแรง</p>
                  : <p className="cc-speed">{Math.round(speed)}<small>%</small></p>}
                <p className="cc-reason" role="status">{reason}</p>
              </div>
            </div>
            <div className="cc-fan-controls" role="group" aria-labelledby="cc-mode-title">
              <h3 id="cc-mode-title">โหมดพัดลม</h3>
              {options.filter(({ id }) => id === "auto").map(modeButton)}
              <div className="cc-manual" role="group" aria-labelledby="cc-manual-title">
                <span id="cc-manual-title">กำหนดเอง</span>
                {options.filter(({ id }) => id !== "auto").map(modeButton)}
              </div>
              {fanError && <ActionToast className="cc-fan-error" text={fanError === "silent" ? "เครื่องยังไม่ตอบ" : "ส่งคำสั่งไม่สำเร็จ"}
                onRetry={onRetryFan} onHide={onHideFanError} hideAfterMs={10000} />}
            </div>
          </section>

          <section className="cc-card cc-air" aria-labelledby="cc-air-title" style={online ? { "--cc-band": band.color, "--cc-glow": band.glow } as CSSProperties : undefined}>
            <h2 id="cc-air-title">อากาศในห้อง</h2>
            <p className="cc-muted cc-pm-label">{online ? "PM2.5 ตอนนี้" : "PM2.5 ค่าล่าสุด"}</p>
            <div className="cc-pm-reading">
              {pm25 == null ? <p className="cc-speed-missing">ยังไม่มีข้อมูล</p> : <>
                <p className="cc-pm">{Math.round(pm25)} <small>µg/m³</small></p>
                {online && <p className="cc-band" data-band={band.key}>{band.word}</p>}
              </>}
            </div>
            <figure className="cc-chart" aria-labelledby="cc-trend-caption">
              <figcaption id="cc-trend-caption">
                <strong>PM2.5 ย้อนหลัง 24 ชม. <small>(µg/m³)</small></strong>
                <span className="cc-threshold">เกณฑ์เตือน {d.pmAlert}</span>
              </figcaption>
              <Suspense fallback={<p role="status" className="cc-chart-state">กำลังโหลดประวัติ</p>}>
                <DesktopHistory be={be} house={house} now={now} />
              </Suspense>
            </figure>
            <button type="button" data-details-trigger className="cc-link cc-history-link" aria-haspopup="dialog" onClick={(e) => onDetails(e.currentTarget, "history")}>
              ดูประวัติฝุ่น <ChevronRight size={16} aria-hidden />
            </button>
          </section>

          <section className="cc-card cc-summary" aria-labelledby="cc-climate-title">
            <div className="cc-summary-heading"><h2 id="cc-climate-title">สภาพแวดล้อม</h2></div>
            <dl className="cc-climate">
              <div className="cc-stat">
                <dt><Thermometer size={16} aria-hidden />อุณหภูมิ</dt>
                <dd>{tempC == null ? "ยังไม่มีข้อมูล" : <strong className="cc-stat-number">{Math.round(tempC)} <small>°C</small></strong>}</dd>
              </div>
              <div className="cc-stat">
                <dt><Droplet size={16} aria-hidden />ความชื้น</dt>
                <dd>{rh == null ? "ยังไม่มีข้อมูล" : <strong className="cc-stat-number">{Math.round(rh)} <small>%</small></strong>}</dd>
              </div>
            </dl>
          </section>

          <section className="cc-card cc-summary" aria-labelledby="cc-device-title">
            <div className="cc-summary-heading">
              <h2 id="cc-device-title">สถานะเครื่อง</h2>
              <button type="button" className="cc-link" aria-haspopup="dialog" onClick={(e) => onDetails(e.currentTarget, "device")}>
                ดูสถานะ <ChevronRight size={16} aria-hidden />
              </button>
            </div>
            <dl className="cc-device-stats">
              <div className="cc-stat">
                <dt><Filter size={16} aria-hidden />ไส้กรอง</dt>
                <dd><strong>{filter}</strong>{d.filterPct != null && <small>เหลือประมาณ {Math.round(d.filterPct)}%</small>}</dd>
              </div>
              <LatestAlert be={be} houseId={house.id} now={now} onClick={(e) => onDetails(e.currentTarget, "alerts")} />
            </dl>
          </section>
        </div>
      </div>
    </section>
  );
}
