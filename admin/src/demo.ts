import type { Account, Mutation, MutationResult, Provisioned, Snapshot } from './types'

const now = Date.now()
const second = 1000
const minute = 60 * second
const day = 1440 * minute

const rows = [
  ['01', 22 * second, 3], ['02', 18 * second, 2], ['03', 65 * second, 2],
  ['04', 13 * second, 1], ['05', 90 * minute, 1], ['06', 34 * second, 0],
  ['07', null, 0], ['08', 2 * day, 1], ['09', 45 * second, 1], ['10', null, 0],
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
        lineId: index === 1 ? null : `Udemo${number}${index}`, disabled: false, providers: ['google.com'], lastSignInAt: now - 3 * minute,
        limits: { ai: index === 1 ? null : { used: 15, max: 15 }, claim: { used: 0, max: 10 }, leave: { used: 0, max: 10 } },
        links: [{ deviceId: id, code: index === 0 && number === '01' ? '6XKP-9H2W' : null, claimedAt: now - (index + 1) * day }],
      })
      return uid
    })
    return { id, lastSeen: age === null ? null : now - age, protected: age !== null, ownerUid: memberUids[0] ?? null, memberUids, cap: 8, disabled: false }
  })
  return {
    at: now, devices, accounts,
    budgets: {
      ai: { period: '2026-12-05', count: 42, enabled: true, cap: 200, configured: true },
      line: { period: '2026-12', count: 87, enabled: true, cap: 250, configured: true, daily: { period: '2026-12-05', count: 12, cap: 50 } },
    },
    audit: [
      { id: 'a2', ts: now - 12 * minute, uid: 'demo-admin', who: 'team-admin@airraikordee.example', by: 'Cho', action: 'createClaim', target: 'airraikordee-01', status: 'done', shared: true },
      { id: 'a1', ts: now - 3 * day, uid: 'demo-owner', who: 'owner@example.com', by: null, action: 'provision', target: 'airraikordee-09', status: 'done', shared: false },
    ],
    me: { shared: true, expiresAt: Date.UTC(2026, 11, 8, 16, 59, 59) },
    claims: [
      { claimId: null, deviceId: 'airraikordee-01', code: '7BRX-2QMW', used: false, note: 'ติดพร้อมเครื่อง', createdAt: now - day, expiresAt: now + 6 * day },
      { claimId: null, deviceId: 'airraikordee-01', code: '6XKP-9H2W', used: true, note: null, createdAt: now - 4 * day, expiresAt: null },
      { claimId: null, deviceId: 'airraikordee-03', code: 'BJ2V-R5XH', used: false, note: null, createdAt: now - 2 * day, expiresAt: null },
    ],
  }
}


export function demoBackend() {
  const data = demoSnapshot()
  const receipts = new Map<string, Provisioned>()
  let number = 10
  let sequence = 0

  function createClaim(deviceId: string, note: string | null, days: number | null) {
    const alphabet = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
    const value = sequence++
    const tail = [3, 2, 1, 0].map((position) => alphabet[Math.floor(value / alphabet.length ** position) % alphabet.length]).join('')
    const code = 'DMQX-' + tail
    data.claims.unshift({ claimId: crypto.randomUUID(), deviceId, code, used: false, note, createdAt: Date.now(), expiresAt: days ? Date.now() + days * day : null })
    return code
  }

  return {
    snapshot: async () => structuredClone({ ...data, at: Date.now() }),
    async mutate(input: Mutation): Promise<MutationResult> {
      if (input.action === 'provision') {
        const previous = receipts.get(input.requestId)
        if (previous) return previous
        const id = 'airraikordee-' + String(++number).padStart(2, '0')
        data.devices.push({ id, lastSeen: null, protected: false, ownerUid: null, memberUids: [], cap: 8, disabled: false })
        const receipt = { deviceId: id, code: createClaim(id, null, null) }
        receipts.set(input.requestId, receipt)
        return { ...receipt, password: 'demo-' + crypto.randomUUID() }
      }
      if (input.action === 'account') {
        const account = data.accounts.find((item) => item.uid === input.uid)
        if (!account) throw new Error('ไม่พบบัญชี')
        account.disabled = input.disabled
        return { ok: true }
      }
      if (input.action === 'resetUserLimit') {
        const usage = data.accounts.find((item) => item.uid === input.uid)?.limits[input.limit]
        if (!usage) throw new Error('ไม่พบรายการนี้')
        usage.used = 0
        return { ok: true }
      }
      if (input.action === 'resetBudget') {
        data.budgets[input.budget].count = 0
        return { ok: true }
      }
      if (input.action === 'setBudget') {
        const budget = data.budgets[input.budget]
        budget.cap = input.cap
        if (budget.daily && input.dailyCap !== undefined) budget.daily.cap = input.dailyCap
        return { ok: true }
      }
      if (input.action === 'toggleBudget') {
        data.budgets[input.budget].enabled = input.enabled
        return { ok: true }
      }
      const device = data.devices.find((item) => item.id === input.deviceId)
      if (!device) throw new Error('ไม่พบเครื่อง')
      switch (input.action) {
        case 'createClaim': return { code: createClaim(device.id, input.note, input.days) }
        case 'revokeClaim': {
          const claim = data.claims.find((item) => item.code === input.code)
          if (!claim || claim.used) throw new Error('ยกเลิกรหัสนี้ไม่ได้')
          data.claims = data.claims.filter((item) => item.code !== input.code)
          break
        }
        case 'cap': {
          if (input.cap < device.memberUids.length) throw new Error('จำนวนจำกัดต่ำกว่าจำนวนที่ผูกอยู่')
          device.cap = input.cap
          break
        }
        case 'unlink':
        case 'unlinkAll': {
          const removed = input.action === 'unlink' ? [input.uid] : [...device.memberUids]
          device.memberUids = device.memberUids.filter((uid) => !removed.includes(uid))
          if (!device.memberUids.length) device.ownerUid = null
          else if (input.action === 'unlink' && removed.includes(device.ownerUid ?? '')) device.ownerUid = input.nextUid ?? null
          for (const account of data.accounts) {
            if (removed.includes(account.uid)) account.links = account.links.filter((link) => link.deviceId !== device.id)
          }
          break
        }
        case 'deviceAuth': device.disabled = input.disabled; break
        case 'deviceReset': return { deviceId: device.id, password: 'demo-' + crypto.randomUUID() }
      }
      return { ok: true }
    },
  }
}
