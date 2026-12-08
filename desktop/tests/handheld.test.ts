import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import dgram from 'node:dgram';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HandheldService } from '../backend/src/services/handheld';
import { deviceRequest, localAddress, sameSubnet, signature, verifySignature } from '../backend/src/services/handheld-wire';
import { protectSecret, unprotectSecret } from '../backend/src/services/handheld-storage';
import { handheldSnapshot, limitSnapshot } from '../backend/src/services/handheld-projection';
import { Monitor } from '../backend/src/core/monitor';
import { buildServer } from '../backend/src/api/server';
import { DISCOVERY_PORT, LAN_PROTOCOL, LAN_VERSION } from '../shared/types/Handheld';

const base = { protocol: LAN_PROTOCOL, version: LAN_VERSION };
const iface = { name: 'test-only', address: '127.0.0.1', netmask: '255.0.0.0', broadcast: '127.0.0.1' };
const temp = () => mkdtempSync(path.join(os.tmpdir(), 'codex-handheld-'));
async function until(check: () => boolean, ms = 5000) {
  const deadline = Date.now() + ms;
  while (!check()) { if (Date.now() > deadline) throw new Error('fixture condition timed out'); await new Promise(r => setTimeout(r, 15)); }
}

/** Protocol peer for PC integration tests only. Never binds to the real LAN. */
async function fixture() {
  const dir = temp(), deviceId = 'passport_test001';
  let secret = '', request: any, state = 'pending', nonce = '', lastPacket: any;
  let badSignature = false, replayChallenge = false, wrongAck = false, immediateApproval = false, holdChallenge = false;
  let challenges = 0, syncs = 0, deletes = 0, revocations = 0;
  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const raw = Buffer.concat(chunks), body = raw.length ? JSON.parse(raw.toString('utf8')) : undefined;
    const url = new URL(req.url!, 'http://127.0.0.1');
    const send = (value: any, status = 200) => {
      const text = JSON.stringify({ ...base, ...value });
      if (res.destroyed) return;
      res.writeHead(status, { 'Content-Type': 'application/json', 'X-Folo-Signature': badSignature ? '0'.repeat(64) : signature(secret, text) });
      res.end(text);
    };
    if (req.method === 'POST' && url.pathname === '/folo/v1/pairings') { request = body; secret = body.secret; }
    if (!secret || !verifySignature(secret, raw.length ? raw : req.method + '\n' + req.url, req.headers['x-folo-signature'])) { send({ error: 'signature' }, 401); return; }
    const pairStatus = () => ({ type: 'pair.status', deviceId, requestId: request.requestId,
      state, ...(state === 'approved' ? { pairingId: request.requestId } : {}) });
    if (req.method === 'POST' && url.pathname === '/folo/v1/pairings') {
      if (immediateApproval) state = 'approved'; send(pairStatus(), 202); return;
    }
    if (url.pathname.startsWith('/folo/v1/pairings/')) {
      if (req.method === 'DELETE') { deletes++; if (state === 'pending') state = 'expired'; }
      send(pairStatus()); return;
    }
    if (state !== 'approved' || url.searchParams.get('pcId') !== request.pcId && !body) { send({ error: 'not approved' }, 403); return; }
    if (url.pathname === '/folo/v1/challenge') {
      challenges++; nonce = randomBytes(32).toString('hex');
      if (holdChallenge) await new Promise(r => setTimeout(r, 120));
      send({ type: 'sync.challenge', deviceId, pairingId: request.requestId, nonce, validForMs: 15000,
        requestNonce: replayChallenge ? '0'.repeat(32) : url.searchParams.get('requestNonce') }); return;
    }
    if (body?.nonce !== nonce || !nonce || body.pcId !== request.pcId || body.pairingId !== request.requestId || body.deviceId !== deviceId) { send({ error: 'nonce/identity' }, 409); return; }
    nonce = ''; // single use: replay is rejected
    if (url.pathname === '/folo/v1/unpair') { revocations++; send({ type: 'pair.revoked', deviceId, pairingId: request.requestId, packetId: body.packetId }); state = 'expired'; return; }
    if (url.pathname === '/folo/v1/sync') {
      syncs++; lastPacket = body;
      send({ type: 'sync.ack', deviceId, pairingId: request.requestId, packetId: wrongAck ? randomUUID() : body.packetId, accepted: true }); return;
    }
    send({ error: 'unknown' }, 404);
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as any).port;
  const dependencies = { interfaces: () => [iface], endpointAllowed: (ip: string) => ip === iface.address,
    protect: (s: string) => 'fixture:' + s, unprotect: (s: string) => s.slice(8) };
  const projection = () => ({ generatedAt: Date.now(), counts: { total: 1, running: 1, waiting: 0 }, tasks: [{ id: 'task1', title: '测试任务', status: 'RUNNING' }] });
  let service = new HandheldService(dir, projection, dependencies);
  const advertise = (nonce = 'a'.repeat(32)) => Buffer.from(JSON.stringify({ ...base, type: 'discovery.response', nonce, deviceId,
    name: '模拟 AI Passport', model: 'ai-passport', firmware: 'fixture-v1', httpPort: port }));
  const discover = () => assert.equal(service.acceptDiscovery(advertise(), iface.address, 'a'.repeat(32), iface), true);
  const initiate = () => { discover(); return service.pair(deviceId); };
  const approve = async () => { const p = initiate(); await until(() => service.attempts.get(p.requestId)?.view.state === 'pending'); state = 'approved'; await until(() => service.peers.has(deviceId)); return p; };
  return {
    dir, deviceId, port, dependencies, projection, advertise, discover, initiate, approve,
    get service() { return service; }, get request() { return request; }, get packet() { return lastPacket; },
    get stats() { return { challenges, syncs, deletes, revocations }; },
    state: (s: string) => { state = s; }, badSignature: (v: boolean) => { badSignature = v; },
    replayChallenge: (v: boolean) => { replayChallenge = v; }, wrongAck: (v: boolean) => { wrongAck = v; },
    immediateApproval: () => { immediateApproval = true; }, holdChallenge: () => { holdChallenge = true; },
    due: () => { service.peers.get(deviceId)!.nextAttempt = 0; },
    restart: async () => { await service.close(); service = new HandheldService(dir, projection, dependencies); },
    close: async () => { await service.close(); server.closeAllConnections(); await new Promise<void>(r => server.close(() => r())); rmSync(dir, { recursive: true, force: true }); },
  };
}

test('LAN IPv4 scope, nonce/model/size checks and real UDP request/response', async () => {
  assert.equal(localAddress('192.168.1.1'), true); assert.equal(localAddress('172.31.1.1'), true);
  for (const ip of ['119.91.214.145', '127.0.0.1', '172.32.0.1', '::1', '10.999.1.1']) assert.equal(localAddress(ip), false);
  assert.equal(sameSubnet('192.168.2.3', '192.168.1.3', '255.255.255.0'), false);
  const f = await fixture(), udp = dgram.createSocket('udp4');
  try {
    assert.equal(f.service.acceptDiscovery(f.advertise(), iface.address, 'b'.repeat(32), iface), false);
    assert.equal(f.service.acceptDiscovery(Buffer.alloc(2049), iface.address, 'a'.repeat(32), iface), false);
    assert.equal(f.service.acceptDiscovery(f.advertise(), '192.168.1.1', 'a'.repeat(32), iface), false);
    const wrong = JSON.parse(f.advertise().toString()); wrong.model = 'other';
    assert.equal(f.service.acceptDiscovery(Buffer.from(JSON.stringify(wrong)), iface.address, wrong.nonce, iface), false);
    let received = 0;
    udp.on('message', (raw, info) => { const request = JSON.parse(raw.toString()); assert.equal(request.type, 'discovery.request'); received++; udp.send(f.advertise(request.nonce), info.port, info.address); });
    await new Promise<void>(r => udp.bind(DISCOVERY_PORT, iface.address, r));
    f.service.scan(); await until(() => f.service.discovered.size === 1);
    assert.equal(f.service.status().discovered[0].address, iface.address); assert.ok(received > 0);
    // Closing twice while the scan timer is active must not crash.
    f.service.configure({ ...f.service.settings, enabled: false }); await f.service.close(); await f.service.close();
  } finally { udp.close(); await f.close(); }
});

test('pairing gates task data on explicit approval; signed sync/ACK, replay rejection and restart', async () => {
  const f = await fixture();
  try {
    const p = f.initiate(); await until(() => f.service.attempts.get(p.requestId)?.view.state === 'pending');
    await f.service.syncOnce(); assert.equal(f.stats.syncs, 0); assert.equal(f.service.peers.size, 0);
    f.state('approved'); await until(() => f.service.peers.size === 1);
    await f.service.syncOnce(); assert.equal(f.stats.syncs, 1); assert.equal(f.service.status().paired[0].connected, true);
    assert.ok(Buffer.byteLength(JSON.stringify(f.packet)) <= 16384);
    assert.equal(f.packet.snapshot.tasks[0].title, '测试任务');
    assert.ok(!JSON.stringify(f.service.status()).includes(f.request.secret));
    await assert.rejects(deviceRequest({ address: iface.address, port: f.port }, 'POST', '/folo/v1/sync', f.packet, f.request.secret), /409/);
    await f.restart(); assert.equal(f.service.status().paired.length, 1); assert.equal(f.service.status().paired[0].connected, false);
    await f.service.syncOnce(); assert.equal(f.stats.syncs, 2);
    const result = await f.service.unpair(f.deviceId); assert.deepEqual(result, { localRevoked: true, remoteRevoked: true });
    assert.equal(f.stats.revocations, 1); await f.service.syncOnce(); assert.equal(f.stats.syncs, 2);
  } finally { await f.close(); }
});

test('reject, cancel, expire and immediate approval never create a pairing', async t => {
  for (const action of ['rejected', 'cancelled', 'expired', 'immediate']) await t.test(action, async () => {
    const f = await fixture();
    try {
      if (action === 'immediate') f.immediateApproval();
      const p = f.initiate();
      if (action === 'cancelled') f.service.cancel(p.requestId);
      else if (action !== 'immediate') {
        await until(() => f.service.attempts.get(p.requestId)?.view.state === 'pending');
        if (action === 'expired') f.service.attempts.get(p.requestId)!.view.expiresAt = Date.now() - 1;
        else f.state('rejected');
      }
      await until(() => ['rejected', 'cancelled', 'expired', 'failed'].includes(f.service.attempts.get(p.requestId)!.view.state));
      assert.equal(f.service.attempts.get(p.requestId)!.view.state, action === 'immediate' ? 'failed' : action);
      assert.equal(f.service.peers.size, 0); await f.service.syncOnce(); assert.equal(f.stats.syncs, 0);
    } finally { await f.close(); }
  });
});

test('bad or replayed challenge blocks payload; wrong ACK never counts success and backs off', async () => {
  const f = await fixture();
  try {
    await f.approve(); f.badSignature(true); await f.service.syncOnce(); assert.equal(f.stats.syncs, 0);
    assert.equal(f.service.status().paired[0].connected, false); assert.ok(f.service.peers.get(f.deviceId)!.nextAttempt > Date.now());
    f.badSignature(false); f.replayChallenge(true); f.due(); await f.service.syncOnce(); assert.equal(f.stats.syncs, 0);
    f.replayChallenge(false); f.wrongAck(true); f.due(); await f.service.syncOnce();
    assert.equal(f.stats.syncs, 1); assert.equal(f.service.status().paired[0].syncedPackets, 0);
    f.wrongAck(false); f.due(); await f.service.syncOnce(); assert.equal(f.service.status().paired[0].syncedPackets, 1);
  } finally { await f.close(); }
});

test('pause, disable and in-flight privacy change stop new packets; local-first offline unpair', async () => {
  const f = await fixture();
  try {
    await f.approve(); f.service.pause(f.deviceId, true); await f.service.syncOnce(); assert.equal(f.stats.challenges, 0);
    f.service.pause(f.deviceId, false); f.holdChallenge(); const job = f.service.syncOnce();
    await until(() => f.stats.challenges === 1);
    f.service.configure({ ...f.service.settings, includeText: false }); await job; assert.equal(f.stats.syncs, 0);
    f.service.configure({ ...f.service.settings, enabled: false }); f.due(); await f.service.syncOnce(); assert.equal(f.stats.challenges, 1);
    f.badSignature(true); const result = await f.service.unpair(f.deviceId);
    assert.deepEqual(result, { localRevoked: true, remoteRevoked: false }); assert.equal(f.service.status().paired.length, 0);
  } finally { await f.close(); }
});

test('real Windows DPAPI roundtrip and unreadable storage fails closed', () => {
  const secret = randomBytes(32).toString('hex'), encrypted = protectSecret(secret);
  if (process.platform === 'win32') { assert.ok(encrypted.startsWith('dpapi:')); assert.ok(!encrypted.includes(secret)); }
  assert.equal(unprotectSecret(encrypted), secret);
  const dir = temp();
  try {
    const f = new HandheldService(dir, () => ({})); f.configure({ ...f.settings, enabled: false });
    const file = path.join(dir, 'handhelds.json'), raw = readFileSync(file, 'utf8');
    assert.ok(raw.includes('pcId'));
    const invalid = JSON.stringify({ ...JSON.parse(raw), pcId: 'invalid' }); writeFileSync(file, invalid);
    const broken = new HandheldService(dir, () => ({}));
    assert.ok(broken.storageError); assert.throws(() => broken.configure(broken.settings), /配对存储/);
    assert.equal(readFileSync(file, 'utf8'), invalid);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('wire uses RFC 4231 HMAC and rejects oversized, redirecting and timed-out devices', async () => {
  assert.equal(signature('0b'.repeat(20), 'Hi There'), 'b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7');
  const server = http.createServer((req, res) => {
    if (req.url === '/big') { res.end('x'.repeat(9000)); return; }
    if (req.url === '/redirect') { res.writeHead(302, { Location: 'http://example.com' }); res.end('{}'); }
    // /slow deliberately never responds: total timeout must remain bounded.
  });
  await new Promise<void>(r => server.listen(0, iface.address, r));
  const endpoint = { address: iface.address, port: (server.address() as any).port };
  try {
    await assert.rejects(deviceRequest(endpoint, 'GET', '/big'), /8192/);
    await assert.rejects(deviceRequest(endpoint, 'GET', '/redirect'), /302/);
    const started = Date.now(); await assert.rejects(deviceRequest(endpoint, 'GET', '/slow'), /超时/);
    assert.ok(Date.now() - started < 4500);
  } finally { server.closeAllConnections(); await new Promise<void>(r => server.close(() => r())); }
});

test('projection preserves evidence, omits dedicated paths/output, supports text-off and UTF-8 budget', async () => {
  const dir = temp(), m = new Monitor(process.cwd(), dir), now = Date.now();
  try {
    m.store.saveSession({ id: 'task1', title: '中文任务', status: 'RUNNING', updatedAt: now, turnId: 'turn1', cwd: 'C:/private/project', model: 'test-model' });
    m.store.batch([
      { id: 'turn', sessionId: 'task1', turnId: 'turn1', source: 'rollout', timestamp: now, category: 'turn', eventType: 'turn.started', status: 'RUNNING', parserVersion: 1, confidence: 1, payload: {} },
      { id: 'msg', sessionId: 'task1', turnId: 'turn1', source: 'rollout', timestamp: now + 1, category: 'message', eventType: 'message.completed', parserVersion: 1, confidence: 1, payload: { role: 'assistant', text: '正在开发 password=secret123' } },
      { id: 'cmd', sessionId: 'task1', turnId: 'turn1', source: 'rollout', timestamp: now + 2, category: 'command', eventType: 'command.completed', status: 'COMPLETED', parserVersion: 1, confidence: 1, payload: { command: 'PRIVATE COMMAND', output: 'PRIVATE OUTPUT', exitCode: 0 } },
    ]);
    const snap = handheldSnapshot(m, m.handheld.settings), raw = JSON.stringify(snap);
    assert.equal(snap.tasks[0].status, 'RUNNING'); assert.equal(snap.tasks[0].tool.exitCode, 0); assert.equal(snap.tasks[0].elapsedSeconds, 0);
    for (const value of ['PRIVATE COMMAND', 'PRIVATE OUTPUT', 'C:/private/project', 'secret123']) assert.ok(!raw.includes(value));
    const hidden = handheldSnapshot(m, { ...m.handheld.settings, includeText: false });
    assert.equal(hidden.tasks[0].progress, ''); assert.equal(hidden.tasks[0].title, 'Codex task1');
    m.store.saveSession({ id: 'task1', updatedAt: now - 600000 }); // old imports cannot roll back current evidence
    const missing = handheldSnapshot(m, { ...m.handheld.settings, sessionId: 'not-present' }); assert.equal(missing.selectionMissing, true); assert.deepEqual(missing.tasks, []);
    const big = { ...snap, tasks: Array.from({ length: 8 }, (_, i) => ({ ...snap.tasks[0], id: String(i), title: '😀'.repeat(500), progress: '汉'.repeat(3000) })) };
    const limited = limitSnapshot(big); assert.equal(limited.truncated, true); assert.ok(Buffer.byteLength(JSON.stringify(limited)) <= 15360);
    assert.equal(JSON.parse(JSON.stringify(limited)).tasks[0].progress, '汉'.repeat(120));
  } finally { await m.handheld.close(); m.store.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('local handheld APIs require auth, validate input and expose protocol/preview without keys', async () => {
  const dir = temp(), m = new Monitor(process.cwd(), dir), app = await buildServer(m, 3210);
  try {
    assert.equal((await app.inject({ url: '/api/v1/handhelds', headers: { host: '127.0.0.1:3210' } })).statusCode, 401);
    const bootstrap = await app.inject({ url: '/api/v1/bootstrap', headers: { host: '127.0.0.1:3210', 'x-monitor-client': '1' } });
    const headers = { host: '127.0.0.1:3210', authorization: 'Bearer ' + bootstrap.json().data.accessKey };
    for (const route of ['/handhelds', '/handhelds/preview', '/handhelds/protocol']) {
      const r = await app.inject({ url: '/api/v1' + route, headers }); assert.equal(r.statusCode, 200); assert.equal(r.json().ok, true);
      if (route === '/handhelds') assert.ok(!r.body.includes('protectedSecret'));
    }
    const invalid = await app.inject({ method: 'PUT', url: '/api/v1/handhelds/settings', headers, payload: { ...m.handheld.settings, intervalMs: 1 } }); assert.equal(invalid.statusCode, 400);
    const traversal = await app.inject({ method: 'POST', url: '/api/v1/handhelds/pair', headers, payload: { deviceId: '../bad' } }); assert.equal(traversal.statusCode, 400);
  } finally { await app.close(); await m.handheld.close(); m.store.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('handheld status uses lifecycle evidence despite newer metadata, preserves approvals and expires activity', async () => {
  const dir = temp(), m = new Monitor(process.cwd(), dir), now = Date.now();
  const event = (id: string, category: string, status: string, eventType: string, timestamp: number) => ({
    id, sessionId: 's', turnId: 't', source: 'rollout' as const, timestamp, category, eventType, status, parserVersion: 1, confidence: 1, payload: {},
  });
  try {
    m.store.batch([event('start', 'turn', 'RUNNING', 'turn.started', now - 3000)]);
    // Reproduce the real conflicting session row: metadata activity is newer,
    // while a previous imported status still says COMPLETED.
    m.store.saveSession({ id: 's', status: 'COMPLETED', statusBasis: 'turn.started', updatedAt: now });
    let snap = handheldSnapshot(m, m.handheld.settings);
    assert.equal(snap.tasks[0].status, 'RUNNING'); assert.equal(snap.counts.running, 1);
    m.store.batch([event('approval', 'approval', 'WAITING', 'approval.requested', now + 1)]);
    snap = handheldSnapshot(m, m.handheld.settings); assert.equal(snap.tasks[0].status, 'WAITING'); assert.equal(snap.counts.waiting, 1);
    m.store.batch([event('done', 'turn', 'COMPLETED', 'turn.completed', now + 2)]);
    snap = handheldSnapshot(m, m.handheld.settings); assert.equal(snap.tasks[0].status, 'COMPLETED'); assert.equal(snap.counts.running, 0);
    m.store.batch([{ ...event('old-start', 'turn', 'RUNNING', 'turn.started', now - 600000), sessionId: 'old', turnId: 'old-t' }]);
    snap = handheldSnapshot(m, { ...m.handheld.settings, sessionId: 'old' });
    assert.equal(snap.tasks[0].status, 'UNKNOWN'); assert.equal(snap.tasks[0].rawStatus, 'RUNNING'); assert.equal(snap.counts.running, 0);
  } finally { await m.handheld.close(); m.store.close(); rmSync(dir, { recursive: true, force: true }); }
});
