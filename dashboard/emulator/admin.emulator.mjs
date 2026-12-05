import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const project = 'demo-ab';
const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const databaseHost = process.env.FIREBASE_DATABASE_EMULATOR_HOST;
if (!authHost || !databaseHost) throw new Error('Run under Firebase emulators:exec --project demo-ab');

const authBase = `http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:`;
const functions = `http://127.0.0.1:5001/${project}/asia-southeast1/`;
const password = 'emulator-' + randomUUID();

async function request(url, method, body, token) {
  const response = await fetch(url, {
    method, headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  return { ok: response.ok, status: response.status, data: await response.json() };
}

const firebaseAuth = (action, data) => request(authBase + action + '?key=emulator', 'POST', data);
const register = (email) => firebaseAuth('signUp', { email, password, returnSecureToken: true });
const invoke = (name, data, token) => request(functions + name, 'POST', { data }, token);
const db = (path, method, value, token = 'owner') =>
  request(`http://${databaseHost}/${path}.json?ns=${project}` + (token === 'owner' ? '' : '&auth=' + encodeURIComponent(token)),
    method, value, token === 'owner' ? token : undefined);

test('callables enforce the allowlist and provision, redeem and transfer with the real Admin SDK', async () => {
  const rules = await readFile(new URL('../database.rules.json', import.meta.url), 'utf8');
  const installed = await fetch(`http://${databaseHost}/.settings/rules.json?ns=${project}`, {
    method: 'PUT', headers: { Authorization: 'Bearer owner' }, body: rules,
  });
  assert.equal(installed.status, 200);
  const seed = randomUUID();
  const { data: control } = await register(`control-${seed}@example.com`);
  const { data: a } = await register(`a-${seed}@example.com`);
  const { data: b } = await register(`b-${seed}@example.com`);
  assert.ok(control.idToken && a.idToken && b.idToken);
  const allow = `admin_users/${control.localId}`;
  assert.equal((await db(allow, 'PUT', true, control.idToken)).ok, false);
  assert.equal((await db(allow, 'PUT', true)).ok, true);
  assert.equal((await db(allow, 'GET', undefined, control.idToken)).ok, false);
  assert.equal((await invoke('adminSnapshot', {}, a.idToken)).data.error.status, 'PERMISSION_DENIED');
  assert.equal((await invoke('adminSnapshot', {}, control.idToken)).status, 200);

  const provisioning = { action: 'provision', requestId: randomUUID() };
  const mutate = (input) => invoke('adminMutate', input, control.idToken);
  const response = await mutate(provisioning);
  assert.equal(response.status, 200);
  const { deviceId, code, password: credential } = response.data.result;
  assert.match(deviceId, /^airraikordee-\d+$/);
  assert.match(code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.equal((await firebaseAuth('signInWithPassword', {
    email: `device-${deviceId}@devices.airraikordee.example`, password: credential, returnSecureToken: true,
  })).status, 200);
  assert.deepEqual((await mutate(provisioning)).data.result, { deviceId, code });
  assert.deepEqual((await db(`claims/${code}`, 'GET')).data, { deviceId, used: false });
  assert.equal((await invoke('claimDevice', { code }, a.idToken)).status, 200);

  const second = await mutate({ action: 'createClaim', deviceId, note: '', days: 2 });
  assert.equal(second.status, 200);
  assert.equal((await invoke('claimDevice', { code: second.data.result.code }, b.idToken)).status, 200);
  assert.equal((await mutate({ action: 'unlink', deviceId, uid: a.localId, nextUid: b.localId,
    confirmation: deviceId, acknowledged: true })).status, 200);
  assert.equal((await db(`users/${a.localId}/devices/${deviceId}`, 'GET')).data, null);
  assert.equal((await db(`devices/${deviceId}/owner_uid`, 'GET')).data, b.localId);
  assert.equal((await mutate({ action: 'unlink', deviceId, uid: b.localId })).data.error.status, 'FAILED_PRECONDITION');
  assert.equal((await mutate({ action: 'unlink', deviceId, uid: b.localId, confirmation: 'release device', acknowledged: true })).status, 200);
  const audit = (await db('admin_audit', 'GET')).data;
  assert.equal(Object.values(audit).filter((row) => row.target === deviceId).length, 4);
  assert.ok(!JSON.stringify(audit).includes(credential));
});
