import { useState, type ReactNode } from 'react'
import {
  Activity, ArrowRight, Boxes, Check, ChevronRight, CircleOff, Fan, KeyRound, LockKeyhole,
  Plus, Radio, Search, Shield, Users, X,
} from 'lucide-react'
import { age, date, claimStatus, filterAccounts, filterDevices, status, statusLabels, type Filter } from './logic'
import type { Account, Claim, Device, Snapshot } from './types'

type Page = 'devices' | 'accounts'
type DetailTab = 'members' | 'claims'
const headings = { devices: 'เครื่องทั้งหมด', accounts: 'บัญชีผู้ใช้' }
const filters: { id: Filter; label: string; icon: typeof Boxes }[] = [
  { id: 'all', label: 'เครื่องทั้งหมด', icon: Boxes },
  { id: 'online', label: 'ออนไลน์', icon: Radio },
  { id: 'offline', label: 'ไม่ออนไลน์', icon: CircleOff },
  { id: 'unclaimed', label: 'ยังไม่ผูก', icon: KeyRound },
]

type Props = {
  snapshot: Snapshot
  demo?: boolean
}

export function App({ snapshot, demo }: Props) {
  const [page, setPage] = useState<Page>('devices')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [selection, setSelection] = useState<string | null>(null)
  const [tab, setTab] = useState<DetailTab>('members')
  const now = Date.now()
  const devices = filterDevices(snapshot.devices, query, filter, now)
  const accounts = filterAccounts(snapshot.accounts, query)
  const activeDevice = devices.find((device) => device.id === selection) ?? (selection === null ? devices[0] : undefined)
  const activeAccount = accounts.find((account) => account.uid === selection)
  const [phoneDetail, setPhoneDetail] = useState(false)

  function navigate(next: Page) {
    setPage(next)
    setSelection(null)
    setQuery('')
    setPhoneDetail(false)
  }

  function select(id: string) {
    setSelection(id)
    setTab('members')
    setPhoneDetail(true)
  }

  function closeDetail() {
    setSelection('')
    setPhoneDetail(false)
  }

  function openDevice(id: string) {
    navigate('devices')
    setFilter('all')
    select(id)
  }

  return (
    <div className="app">
      <aside className="rail">
        <div className="brand"><span className="brand-mark"><Fan size={22} /></span><div><strong>AirRaiKorDee</strong><small>พัดลมฟอกอากาศ</small></div></div>
        <nav aria-label="เมนูหลัก">
          <button type="button" aria-current={page === 'devices' ? 'page' : undefined} onClick={() => navigate('devices')}><Boxes size={18} /> เครื่อง <ChevronRight size={15} /></button>
          <button type="button" aria-current={page === 'accounts' ? 'page' : undefined} onClick={() => navigate('accounts')}><Users size={18} /> ผู้ใช้ <ChevronRight size={15} /></button>
        </nav>
        <div className="rail-status"><span className="dot" />{demo ? 'โหมดสาธิต' : 'ระบบจัดการเครื่อง'}</div>
      </aside>

      <main className="main">
        <header className="banner"> <span><Shield size={15} /> จัดการระบบ</span><span className="environment"><span className="dot" /> {demo ? 'โหมดสาธิต' : 'ระบบจริง'}</span></header>
        <div className="content">
          <div className="page-heading">
            <div><h1>{headings[page]}</h1><p>{page === 'devices' ? 'ติดตามสถานะ จัดการรหัสและผู้ใช้ของแต่ละเครื่อง' : 'ค้นหาบัญชีและดูเครื่องที่ผูกไว้'}</p></div>
            {page === 'devices' && <button type="button" className="primary"><Plus size={18} /> ออกเครื่องใหม่</button>}
          </div>
          {page === 'devices' && <section className="metrics" aria-label="กรองเครื่อง">
            {filters.map(({ id, label, icon: Icon }) => <button type="button" key={id} aria-pressed={filter === id} onClick={() => { setFilter(id); setSelection(null) }}>
              <span className="metric-name"><Icon size={16} />{label}</span>
              <strong>{filterDevices(snapshot.devices, '', id, now).length}</strong>
            </button>)}
          </section>}
          <div className="workspace">
            <section className="inventory surface" aria-label={page === 'devices' ? 'รายการเครื่อง' : 'รายการผู้ใช้'}>
              <div className="inventory-head">
                <div><h2>{page === 'devices' ? 'รายการเครื่อง' : 'รายการผู้ใช้'}</h2><small>{page === 'devices' ? devices.length + ' เครื่อง' : accounts.length + ' บัญชี'}</small></div>
                <label className="search"><Search size={17} /><input value={query} onChange={(event) => { setQuery(event.target.value); setSelection(null) }} placeholder={page === 'devices' ? 'ค้นหา ID เครื่อง' : 'ค้นหาชื่อ อีเมล LINE หรือ ID เครื่อง'} aria-label={page === 'devices' ? 'ค้นหา ID เครื่อง' : 'ค้นหาชื่อ อีเมล LINE หรือ ID เครื่อง'} /></label>
              </div>
              {page === 'devices'
                ? <DeviceTable devices={devices} selected={activeDevice?.id} select={select} now={now} />
                : <AccountTable accounts={accounts} selected={activeAccount?.uid} select={select} />}
            </section>
            {page === 'devices' && activeDevice && <aside className={`detail surface ${phoneDetail ? 'detail-open' : ''}`} aria-label="รายละเอียดเครื่อง">
              <DetailHeading title={activeDevice.id} close={closeDetail}>
                <Status device={activeDevice} now={now} />
                {activeDevice.protected && <span className="pill"><LockKeyhole size={12} /> เครื่องสำคัญ</span>}
              </DetailHeading>
              <dl className="facts">
                <div><dt>สัญญาณล่าสุด</dt><dd title={date(activeDevice.lastSeen)}>{age(activeDevice.lastSeen, now)}</dd></div>
                <div><dt>การผูกเครื่อง</dt><dd>{activeDevice.memberUids.length ? 'ผูกแล้ว' : 'ยังไม่ผูก'}</dd></div>
              </dl>
              <div className="detail-tabs" role="group" aria-label="ข้อมูลเครื่อง">
                <button type="button" aria-pressed={tab === 'members'} onClick={() => setTab('members')}><Users size={16} /> ผู้ใช้ <span>{activeDevice.memberUids.length}</span></button>
                <button type="button" aria-pressed={tab === 'claims'} onClick={() => setTab('claims')}><KeyRound size={16} /> รหัสลงทะเบียน</button>
              </div>
              {tab === 'members'
                ? <DeviceMembers device={activeDevice} accounts={snapshot.accounts} />
                : <ClaimList claims={snapshot.claims.filter((claim) => claim.deviceId === activeDevice.id)} />}
            </aside>}
            {page === 'accounts' && activeAccount && <aside className={`detail surface ${phoneDetail ? 'detail-open' : ''}`} aria-label="รายละเอียดบัญชี">
              <DetailHeading title={activeAccount.name || activeAccount.email || activeAccount.uid} close={closeDetail}>
                <span className="pill">{activeAccount.disabled ? 'ระงับแล้ว' : 'เปิดใช้งาน'}</span>
              </DetailHeading>
              <dl className="facts">
                <div><dt>อีเมล</dt><dd>{activeAccount.email ?? '—'}</dd></div>
                <div><dt>LINE</dt><dd>{activeAccount.lineId ?? 'ยังไม่เชื่อม'}</dd></div>
              </dl>
              <div className="detail-body">
                <h3>เครื่องที่ผูก</h3>
                {activeAccount.links.length === 0 && <p className="muted">ยังไม่มีเครื่องที่ผูก</p>}
                {activeAccount.links.map((link) => <div className="entry" key={link.deviceId}>
                  <div><strong className="mono">{link.deviceId}</strong><small>{link.code ?? '—'} · {date(link.claimedAt)}</small></div>
                  <button type="button" className="icon-button" onClick={() => openDevice(link.deviceId)} aria-label={`เปิด ${link.deviceId}`}><ArrowRight size={18} /></button>
                </div>)}
              </div>
            </aside>}
          </div>
        </div>
      </main>
    </div>
  )
}

export function Status({ device, now }: { device: Device; now: number }) {
  const state = status(device, now)
  return <span className={`pill status-${state}`}><span className="dot" />{statusLabels[state]}</span>
}

function DeviceTable({ devices, selected, select, now }: { devices: Device[]; selected?: string; select: (id: string) => void; now: number }) {
  if (!devices.length) return <div className="empty"><Boxes size={24} /><p>ไม่พบเครื่อง</p></div>
  return <div className="table-scroll"><table className="device-table">
    <thead><tr><th scope="col">ID เครื่อง</th><th scope="col">สถานะ</th><th scope="col">สัญญาณล่าสุด</th><th scope="col">การผูก</th><th scope="col" className="end">ผู้ใช้</th></tr></thead>
    <tbody>{devices.map((device) => <tr key={device.id} className={selected === device.id ? 'selected' : ''}>
      <td><button type="button" className="row-button" onClick={() => select(device.id)} aria-expanded={selected === device.id}><span className="unit-icon"><Fan size={17} /></span><strong className="mono">{device.id}</strong></button><small className="mobile-seen">{age(device.lastSeen, now)}</small></td>
      <td><Status device={device} now={now} /></td>
      <td className="muted">{age(device.lastSeen, now)}</td>
      <td>{device.memberUids.length ? 'ผูกแล้ว' : <span className="muted">ยังไม่ผูก</span>}</td>
      <td className="end">{device.memberUids.length}/{device.cap}</td>
    </tr>)}</tbody>
  </table></div>
}

function AccountTable({ accounts, selected, select }: { accounts: Account[]; selected?: string; select: (id: string) => void }) {
  if (!accounts.length) return <div className="empty"><Users size={24} /><p>ไม่พบบัญชี</p></div>
  return <div className="table-scroll"><table className="account-table">
    <thead><tr><th scope="col">บัญชี</th><th scope="col">LINE</th><th scope="col">สถานะ</th><th scope="col" className="end">เครื่อง</th></tr></thead>
    <tbody>{accounts.map((account) => <tr key={account.uid} className={selected === account.uid ? 'selected' : ''}>
      <td><button type="button" className="row-button account-row" onClick={() => select(account.uid)} aria-expanded={selected === account.uid}><strong>{account.name || account.email || account.uid}</strong><small>{account.email}</small></button></td>
      <td>{account.lineId ? 'เชื่อมแล้ว' : '—'}</td><td>{account.disabled ? 'ระงับแล้ว' : 'เปิดใช้งาน'}</td><td className="end">{account.links.length}</td>
    </tr>)}</tbody>
  </table></div>
}

function DetailHeading({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  return <header className="detail-heading">
    <div className="detail-kicker"><span><Activity size={15} /> รายละเอียด</span><button type="button" className="icon-button" onClick={close} aria-label="ปิดรายละเอียด"><X size={18} /></button></div>
    <h2>{title}</h2>
    <div className="pill-line">{children}</div>
  </header>
}

function DeviceMembers({ device, accounts }: { device: Device; accounts: Account[] }) {
  return <div className="detail-body">
    <div className="subhead"><h3>ผู้ใช้ที่ผูกไว้</h3><span className="muted">{device.memberUids.length} / {device.cap} บัญชี</span></div>
    {!device.memberUids.length && <p className="muted">ยังไม่มีผู้ใช้ที่ผูกกับเครื่องนี้</p>}
    {device.memberUids.map((uid) => {
      const account = accounts.find((item) => item.uid === uid)
      const title = account?.name || account?.email || uid
      return <div className="entry member" key={uid}>
        <span className="avatar" aria-hidden="true">{title.slice(0, 1)}</span>
        <div><strong>{title}</strong><small>{account?.email ?? uid}</small></div>
        {account?.lineId && <span className="line-tag" aria-label="เชื่อม LINE แล้ว"><Check size={12} /> LINE</span>}
      </div>
    })}
    <button type="button" className="secondary wide"><Plus size={16} /> เพิ่มผู้ใช้ด้วยรหัส</button>
  </div>
}

function ClaimList({ claims }: { claims: Claim[] }) {
  return <div className="detail-body">
    <div className="subhead"><h3>รหัสลงทะเบียน</h3><span className="muted">{claims.length} รหัส</span></div>
    {!claims.length && <p className="muted">ยังไม่มีรหัสลงทะเบียน</p>}
    {claims.map((claim) => <div className="entry" key={claim.code}>
      <div><strong className="mono">{claim.code}</strong><small>{age(claim.createdAt)}{claim.note ? ' · ' + claim.note : ''}</small></div>
      <span className="pill">{claimStatus(claim)}</span>
    </div>)}
    <button type="button" className="secondary wide"><Plus size={16} /> สร้างรหัส</button>
  </div>
}
