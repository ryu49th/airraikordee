import type { Account, Snapshot } from './types'

const now = Date.now()
const minute = 60_000
const day = 1440 * minute

const rows = [
  ['01', 2 * minute, 3], ['02', minute, 2], ['03', 7 * minute, 2],
  ['04', 4 * minute, 1], ['05', 90 * minute, 1], ['06', 3 * minute, 0],
  ['07', null, 0], ['08', 2 * day, 1], ['09', minute, 1], ['10', null, 0],
] as const
const names = ['ณัฐชา วัฒนกุล', 'ปุณณ์ ศิริวัฒน์', 'เมธาวี ชัยภักดี', 'ภัทร ธนกิจ', 'วริศรา แสงจันทร์']
const emails = ['natcha', 'punn', 'methavee', 'phat', 'warisara']

export function demoSnapshot(): Snapshot {
  const accounts: Account[] = []
  const devices = rows.map(([number, age, count]) => {
    const id = 'airraikordee-' + number
    const memberUids = Array.from({ length: count }, (_, index) => {
      const uid = `demo-${number}-${index + 1}`
      accounts.push({
        uid, name: names[index], email: `${emails[index]}.${number}@example.com`,
        lineId: index === 1 ? null : `Udemo${number}${index}`, disabled: false,
        links: [{ deviceId: id, code: index === 0 && number === '01' ? '6XKP-9H2W' : null, claimedAt: now - (index + 1) * day }],
      })
      return uid
    })
    return { id, lastSeen: age === null ? null : now - age, protected: number === '01', ownerUid: memberUids[0] ?? null, memberUids, cap: 8, disabled: false }
  })
  return {
    devices, accounts,
    claims: [
      { deviceId: 'airraikordee-01', code: '7BRX-2QMW', used: false, note: 'ติดพร้อมเครื่อง', createdAt: now - day, expiresAt: now + 6 * day },
      { deviceId: 'airraikordee-01', code: '6XKP-9H2W', used: true, note: null, createdAt: now - 4 * day, expiresAt: null },
      { deviceId: 'airraikordee-03', code: 'BJ2V-R5XH', used: false, note: null, createdAt: now - 2 * day, expiresAt: null },
    ],
  }
}
