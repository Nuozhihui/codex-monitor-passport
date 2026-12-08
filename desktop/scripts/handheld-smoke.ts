import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
const base = process.env.MONITOR_URL || 'http://127.0.0.1:3210';
const boot = await (await fetch(base + '/api/v1/bootstrap', { headers: { 'x-monitor-client': '1' } })).json() as any;
assert.equal(boot.ok, true);
const headers = { authorization: 'Bearer ' + boot.data.accessKey, 'Content-Type': 'application/json' };
async function call(route: string, method = 'GET') {
  const response = await fetch(base + '/api/v1/handhelds' + route, { method, headers, ...(method === 'POST' ? { body: '{}' } : {}) });
  assert.equal(response.status, 200, route);
  const envelope = await response.json() as any; assert.equal(envelope.ok, true); return envelope.data;
}
await call('/scan', 'POST');
let state = await call(''); const deadline = Date.now() + 7000;
while (state.scanning && Date.now() < deadline) { await new Promise(r => setTimeout(r, 200)); state = await call(''); }
assert.equal(state.scanning, false);
const preview = await call('/preview'), protocol = await call('/protocol');
assert.ok(protocol.text.includes('requestNonce')); assert.equal(preview.privacy.includePaths, false);
const report = { timestamp: Date.now(), base, scanCompleted: true, interfaces: state.interfaces,
  scanError: state.scanError, discovered: state.discovered, pairedCount: state.paired.length,
  storageError: state.storageError, preview: { taskCount: preview.tasks.length, counts: preview.counts,
    bytes: Buffer.byteLength(JSON.stringify(preview)), privacy: preview.privacy },
  hardwareVerified: false, note: '仅验证电脑本机真实 API 与 UDP 扫描；未将模拟设备或未发现设备视为实机配对成功。' };
writeFileSync('data/lan-validation.json', JSON.stringify(report, null, 2)); console.log(JSON.stringify(report, null, 2));
