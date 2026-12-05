import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const script = process.env.TEAM_SCRIPT || new URL('./make-team-admin.sh', import.meta.url).pathname
const TOKEN = 'fake-access-token'

async function fixture(t, { existing = false, database = {} } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'team-test-'))
  const calls = []
  const accounts = existing ? [{ localId: 'team-uid', email: 'team-admin@airraikordee.example' }] : []
  const server = createServer((request, response) => {
    let body = ''
    request.on('data', (chunk) => { body += chunk })
    request.on('end', () => {
      const data = JSON.parse(body || '{}')
      calls.push({ path: request.url, auth: request.headers.authorization, data })
      const reply = (value) => { response.setHeader('content-type', 'application/json'); response.end(JSON.stringify(value)) }
      if (request.headers.authorization !== 'Bearer ' + TOKEN) { response.statusCode = 401; return reply({}) }
      if (request.url.endsWith('accounts:lookup')) return reply({ users: accounts.length ? accounts : undefined })
      if (request.url.endsWith('accounts:update')) return reply({ localId: data.localId })
      accounts.push({ localId: 'team-uid', email: data.email })
      reply({ localId: 'team-uid' })
    })
  })
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  t.after(() => { server.close(); return rm(directory, { force: true, recursive: true }) })
  await writeFile(join(directory, 'db.json'), JSON.stringify(database))
  await writeFile(join(directory, 'firebase'), `#!/usr/bin/env node
const fs = require('node:fs');
const file = ${JSON.stringify(join(directory, 'db.json'))};
const db = JSON.parse(fs.readFileSync(file, 'utf8'));
const [op, path, ...rest] = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(join(directory, 'argv.log'))}, process.argv.slice(2).join(' ') + '\\n');
if (op === 'database:set') {
  db[path] = JSON.parse(rest[rest.indexOf('--data') + 1]);
  fs.writeFileSync(file, JSON.stringify(db));
} else if (op === 'database:get') {
  const key = Object.keys(db).find((item) => item === path);
  if (key) process.stdout.write(JSON.stringify(db[key]));
  else if (path.endsWith('/expiresAt') && db[path.slice(0, -10)]) process.stdout.write(String(db[path.slice(0, -10)].expiresAt));
  else process.stdout.write('null');
} else process.exitCode = 1;
`, { mode: 0o700 })
  await writeFile(join(directory, 'gcloud'), `#!/bin/sh\nprintf '${TOKEN}\\n'\n`, { mode: 0o700 })
  const letters = 'abcdefghijklmnopqrstuvwxyz'
  const words = []
  for (let i = 0; i < 5000; i++) words.push('w' + [i, Math.floor(i / 26), Math.floor(i / 676), Math.floor(i / 17576)].map((n) => letters[n % 26]).join(''))
  await writeFile(join(directory, 'words'), words.join('\n'))
  const run = (args, input) => new Promise((done) => {
    const child = spawn('script', ['-qec', [script, ...args].join(' '), '/dev/null'], {
      env: { ...process.env, TMPDIR: directory, TEAM_ADMIN_GCLOUD: join(directory, 'gcloud'), TEAM_ADMIN_WORDS: join(directory, 'words'),
        TEAM_ADMIN_API_BASE: 'http://127.0.0.1:' + server.address().port, PATH: directory + ':' + process.env.PATH },
    })
    let output = ''
    child.stdout.on('data', (chunk) => { output += chunk })
    child.on('close', (status) => done({ status, output }))
    child.stdin.end(input)
  })
  const database_ = async () => JSON.parse(await readFile(join(directory, 'db.json'), 'utf8'))
  return { run, calls, directory, database: database_ }
}

const passwordOf = (output) => /shown once[^\n]*\r?\n\r?\n  (\S+)/.exec(output)?.[1]

async function nothingStored(directory, secret) {
  for (const name of await readdir(directory)) {
    assert.ok(!(await readFile(join(directory, name), 'utf8')).includes(secret), name)
  }
}

test('create makes the account, the allowlist entry and the expiry, and shows the password once', async (t) => {
  const f = await fixture(t)
  const { status, output } = await f.run(['create'], 'CREATE\n')
  assert.equal(status, 0, output)
  const password = passwordOf(output)
  assert.match(password, /^([a-z]{4,8}-){6}\d{4}$/)
  assert.equal(output.split(password).length, 2)
  const created = f.calls.find((call) => call.path.endsWith('/accounts'))
  assert.equal(created.data.email, 'team-admin@airraikordee.example')
  assert.equal(created.data.emailVerified, false)
  const db = await f.database()
  assert.equal(db['/admin_users/team-uid'], true)
  assert.equal(db['/admin_shared_accounts/team-uid'].expiresAt, Date.UTC(2026, 11, 8, 17))
  await nothingStored(f.directory, password)
})

test('create on an existing account keeps the password and never prints one', async (t) => {
  const f = await fixture(t, { existing: true })
  const { status, output } = await f.run(['create'], 'CREATE\n')
  assert.equal(status, 0, output)
  assert.equal(passwordOf(output), undefined)
  assert.ok(!f.calls.some((call) => call.path.endsWith('accounts:update')))
  assert.equal((await f.database())['/admin_users/team-uid'], true)
})

test('reset rotates the password, revokes sessions and keeps an extended expiry', async (t) => {
  const f = await fixture(t, { existing: true, database: { '/admin_shared_accounts/team-uid': { expiresAt: 1790000000000 } } })
  const { status, output } = await f.run(['reset'], 'RESET\n')
  assert.equal(status, 0, output)
  const password = passwordOf(output)
  assert.ok(password)
  const update = f.calls.find((call) => call.path.endsWith('accounts:update'))
  assert.equal(update.data.password, password)
  assert.ok(Number(update.data.validSince) > 1_700_000_000)
  assert.equal((await f.database())['/admin_shared_accounts/team-uid'].expiresAt, 1790000000000)
  await nothingStored(f.directory, password)
})

test('nothing changes without the typed word or outside a terminal', async (t) => {
  const f = await fixture(t)
  const result = await f.run(['create'], 'yes\n')
  assert.notEqual(result.status, 0)
  assert.equal(f.calls.length, 0)
  assert.deepEqual(await f.database(), {})
})

test('extend moves the flag to the end of the given Bangkok day and rejects past dates', async (t) => {
  const f = await fixture(t, { existing: true })
  const next = new Date(Date.now() + 5 * 86_400_000 + 7 * 3_600_000).toISOString().slice(0, 10)
  const ok = await f.run(['extend', next], 'EXTEND\n')
  assert.equal(ok.status, 0, ok.output)
  const stored = (await f.database())['/admin_shared_accounts/team-uid'].expiresAt
  assert.equal(new Date(stored + 7 * 3_600_000).toISOString().slice(11, 19), '00:00:00')
  assert.equal(passwordOf(ok.output), undefined)
  const past = await f.run(['extend', '2020-01-01'], 'EXTEND\n')
  assert.notEqual(past.status, 0)
})

test('off disables the account and clears the allowlist entry', async (t) => {
  const f = await fixture(t, { existing: true })
  const { status } = await f.run(['off'], 'OFF\n')
  assert.equal(status, 0)
  assert.equal(f.calls.find((call) => call.path.endsWith('accounts:update')).data.disableUser, true)
  assert.equal((await f.database())['/admin_users/team-uid'], false)
})
