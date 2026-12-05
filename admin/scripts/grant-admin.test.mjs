import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const script = process.env.GRANT_SCRIPT || new URL('./grant-admin.sh', import.meta.url).pathname
const account = { email: 'key@example.com', localId: 'sample-key', emailVerified: true, passwordHash: 'do-not-display',
  providerUserInfo: [{ providerId: 'google.com' }] }

async function fixture(t, records) {
  const directory = await mkdtemp(join(tmpdir(), 'grant-test-'))
  t.after(() => rm(directory, { force: true, recursive: true }))
  const log = join(directory, 'writes')
  await writeFile(join(directory, 'firebase'), `#!/usr/bin/env node
const { appendFileSync, writeFileSync } = require('node:fs');
const [op, path, ...rest] = process.argv.slice(2);
if (op === 'auth:export') {
  writeFileSync(path, JSON.stringify({ users: ${JSON.stringify(records)} }));
  console.log('do-not-display');
} else if (op === 'database:set') {
  appendFileSync(process.env.GRANT_TEST_LOG, JSON.stringify([path, ...rest]));
} else if (op === 'database:get') {
  process.stdout.write('true');
} else process.exitCode = 1;
`, { mode: 0o700 })
  return {
    run: (email, input = 'GRANT\n') => spawnSync(script, email ? [email] : [], { encoding: 'utf8', input,
      env: { ...process.env, GRANT_TEST_LOG: log, PATH: directory + ':' + process.env.PATH } }),
    log,
  }
}

const untouched = (log) => assert.rejects(readFile(log), { code: 'ENOENT' })

test('shows the UID and providers, then writes only the allowlist entry after confirmation', async (t) => {
  const run = await fixture(t, [account])
  const result = run.run('KEY@example.com')
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /UID: +sample-key\nProviders: google\.com, password/)
  assert.match(result.stdout, /OK: admin access granted/)
  assert.ok(!(result.stdout + result.stderr).includes('do-not-display'))
  const write = JSON.parse(await readFile(run.log, 'utf8'))
  assert.deepEqual(write.slice(0, 5), ['/admin_users/sample-key', '--data', 'true', '--instance', 'airraikordee-default-rtdb'])
})

test('asks for the email when none is given', async (t) => {
  const run = await fixture(t, [account])
  assert.equal(run.run(null, 'key@example.com\nGRANT\n').status, 0)
})

test('changes nothing without the typed confirmation', async (t) => {
  const run = await fixture(t, [account])
  for (const input of ['yes\n', '']) {
    const result = run.run('key@example.com', input)
    assert.equal(result.status, 1)
    assert.match(result.stderr, /FAILED/)
  }
  await untouched(run.log)
})

test('refuses an unverified, disabled, missing or device account', async (t) => {
  const device = 'device-one@devices.airraikordee.example'
  for (const [records, email] of [
    [[{ ...account, emailVerified: undefined }], account.email],
    [[{ ...account, disabled: true }], account.email],
    [[], account.email],
    [[{ ...account, email: device }], device],
  ]) {
    const run = await fixture(t, records)
    const result = run.run(email)
    assert.equal(result.status, 1)
    assert.match(result.stderr, /FAILED/)
    await untouched(run.log)
  }
})
