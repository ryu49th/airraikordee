import { describe, expect, it } from 'vitest'
import { demoBackend, demoSnapshot } from './demo'
import { cleanName, lockedFor, age, claimCsv, claimStatus, filterAccounts, filterDevices, onlineWindow, registrationUrl, status } from './logic'
import type { Claim, Device } from './types'

const now = Date.UTC(2026, 11, 5)
const device: Device = {
  id: 'airraikordee-01', lastSeen: now - onlineWindow, cap: 8, memberUids: ['a'],
  disabled: false, ownerUid: 'a', protected: true,
}

describe('inventory', () => {
  it('uses the signal threshold and distinguishes an offline, new or disabled unit', () => {
    expect(status(device, now)).toBe('online')
    expect(status(device, now + 1)).toBe('offline')
    expect(status({ ...device, lastSeen: null }, now)).toBe('new')
    expect(status({ ...device, disabled: true }, now)).toBe('disabled')
  })

  it('combines the ID query with the selected state', () => {
    const values = [device, { ...device, id: 'airraikordee-12', lastSeen: null, memberUids: [] }]
    expect(filterDevices(values, ' AIRRAIKORDEE ', 'online', now)).toEqual([device])
    expect(filterDevices(values, '12', 'unclaimed', now)).toEqual([values[1]])
    expect(filterDevices(values, '01', 'offline', now)).toEqual([])
  })

  it('matches email, Thai display name, LINE ID and device ID', () => {
    const { accounts } = demoSnapshot()
    for (const key of ['natcha.01', 'ณัฐชา', 'UDEMO010', 'airraikordee-01']) {
      expect(filterAccounts(accounts, key)).toContain(accounts[0])
    }
    expect(filterAccounts(accounts, 'absent')).toEqual([])
  })

  it('formats recent, missing, and day-old timestamps', () => {
    expect(age(null, now)).toBe('—')
    expect(age(now - 4000, now)).toBe('เมื่อสักครู่')
    expect(age(now - 30_000, now)).toBe('30 วินาทีที่แล้ว')
    expect(age(now - 86_400_000, now)).toBe('1 วันที่แล้ว')
  })
})

describe('registration', () => {
  const claim: Claim = { claimId: 'ref-1', code: 'BM7N-2XQE', deviceId: device.id, used: false,
    note: ' =HYPERLINK("unsafe")', createdAt: now, expiresAt: now + 1000 }

  it('formats the exact LIFF URL and escapes query data', () => {
    expect(registrationUrl(claim.code)).toBe('https://liff.line.me/2012849012-TL62vtQo/register?code=BM7N-2XQE')
    expect(registrationUrl('A&B')).toContain('A%26B')
  })

  it('distinguishes unused, expired and redeemed codes', () => {
    expect(claimStatus(claim, now)).toBe('ยังไม่ใช้')
    expect(claimStatus(claim, now + 1000)).toBe('หมดอายุ')
    expect(claimStatus({ ...claim, used: true }, now + 1000)).toBe('ใช้แล้ว')
  })

  it('exports a Thai CSV with escaped values and protects formula cells', () => {
    const csv = claimCsv([claim])
    expect(csv.startsWith('\uFEFF"รหัส","เครื่อง"')).toBe(true)
    expect(csv).toContain('"BM7N-2XQE","airraikordee-01"')
    expect(csv).toContain('"\' =HYPERLINK(""unsafe"")"')
    expect(csv).toContain(new Date(now + 1000).toISOString())
  })

  it('keeps demo provisioning idempotent and the password transient', async () => {
    const store = demoBackend()
    const input = { action: 'provision', requestId: crypto.randomUUID() } as const
    const first = await store.mutate(input)
    expect(first).toHaveProperty('password')
    const second = await store.mutate(input)
    expect(second).not.toHaveProperty('password')
    expect(second).toMatchObject({ deviceId: 'airraikordee-11' })
    expect((await store.snapshot()).devices.length).toBe(11)
    expect(JSON.stringify(await store.snapshot())).not.toContain('password')
  })

  it('applies demo claims, device caps, account state and unlink mutations to snapshots', async () => {
    const store = demoBackend()
    const id = 'airraikordee-01'
    const response = await store.mutate({ action: 'createClaim', deviceId: id, note: 'ทดสอบ', days: 7 })
    expect(response).toHaveProperty('code')
    if (!('code' in response) || !response.code) throw new Error('Expected a code')
    await store.mutate({ action: 'revokeClaim', deviceId: id, code: response.code })
    await store.mutate({ action: 'cap', deviceId: id, cap: 12 })
    await expect(store.mutate({ action: 'account', uid: 'demo-01-0', disabled: true, confirmation: '' })).rejects.toThrow('ไม่พบบัญชี')
    await store.mutate({ action: 'account', uid: 'demo-01-1', disabled: true, confirmation: '' })
    await store.mutate({ action: 'unlink', deviceId: id, uid: 'demo-01-1', nextUid: 'demo-01-2', confirmation: '', acknowledged: true })
    const state = await store.snapshot()
    expect(state.claims.some((item) => item.code === response.code)).toBe(false)
    expect(state.devices[0]).toMatchObject({ cap: 12, ownerUid: 'demo-01-2', memberUids: ['demo-01-2', 'demo-01-3'] })
    expect(state.accounts[0]).toMatchObject({ disabled: true, links: [] })
  })
})

describe('team sign-in', () => {
  it('accepts a short plain name and refuses empty or control text', () => {
    expect(cleanName('  Cho  ')).toBe('Cho')
    expect(cleanName('   ')).toBeNull()
    expect(cleanName('a\u0000b')).toBeNull()
    expect(cleanName('x'.repeat(41))).toBeNull()
  })
  it('locks the form for a minute after five failures and then frees it', () => {
    const at = 1_000_000
    expect(lockedFor([at, at, at, at], at + 1)).toBe(0)
    expect(lockedFor([at, at, at, at, at], at + 10_000)).toBe(50_000)
    expect(lockedFor([at, at, at, at, at], at + 60_000)).toBe(0)
  })
})
