import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const script = new URL('./grant-admin.sh', import.meta.url).pathname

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
} else process.exitCode = 1;
`, { mode: 0o700 })
  return {
    run: (email) => spawnSync(script, [email], { encoding: 'utf8', env: { ...process.env, GRANT_TEST_LOG: log, PATH: directory + ':' + process.env.PATH } }),
    log,
  }
}

test('looks up the exact email through the CLI and only writes the boolean allowlist entry', async (t) => {
  const run = await fixture(t, [{ email: 'key@example.com', localId: 'sample-key', passwordHash: 'do-not-display' }]);
  const result = run.run('KEY@example.com');
  assert.equal(result.status, 0);
  assert.equal(result.stdout.trim(), 'Access granted.');
  assert.equal(result.stderr, '');
  const write = JSON.parse(await readFile(run.log, 'utf8'));
  assert.deepEqual(write.slice(0, 7), ['/admin_users/sample-key', '--data', 'true', '--project', 'airraikordee', '--instance', 'airraikordee-default-rtdb']);
});

test('rejects a disabled login and leaves the database untouched', async (t) => {
  const run = await fixture(t, [{ email: 'key@example.com', localId: 'sample-key', disabled: true }]);
  assert.equal(run.run('key@example.com').status, 1);
  await assert.rejects(readFile(run.log), { code: 'ENOENT' });
});
