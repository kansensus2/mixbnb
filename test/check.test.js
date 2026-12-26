import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { bypassCheck } from '../src/check.js';
import { parseNetstat, parseLsof, parseProc, watch } from '../src/oswatch.js';
import { verdicts, mask } from '../src/report.js';

test('every bypass attempt is blocked, and the control proves the listener works', async () => {
  const r = await bypassCheck();
  assert.ok(r.controlHits >= r.controlAttempts, 'control');
  assert.equal(r.guardedHits, 0);
  for (const a of r.attempts) { assert.ok(a.blockedAt, a.name); assert.notEqual(a.result, 'completed', a.name); }
  assert.ok(r.pass);
});

test('guard admits only directory hosts and gateways listed in the directory', () => {
  const code = `
    globalThis.fetch = async () => new Response(new Uint8Array([1, 2, ...Buffer.from('gw1.example.org'), 3]));
    globalThis.WebSocket = class { constructor(u) { this.u = u; } };
    const { snapshot } = await import('./src/guard.js');
    const bad = async (f) => { try { await f(); return 'allowed'; } catch (e) { return e.code; } };
    const before = await bad(() => new WebSocket('wss://gw1.example.org/'));
    await fetch(new Request('https://validator.nymtech.net/api/v2/x'));
    const r = [before,
      await bad(() => new WebSocket('wss://gw1.example.org/')),
      await bad(() => new WebSocket('ws://gw1.example.org/')),
      await bad(() => new WebSocket('wss://evil.example.org/')),
      await bad(() => fetch('https://validator.nymtech.net/other')),
      await bad(() => fetch('http://validator.nymtech.net/api/')),
      await bad(() => fetch('https://bsc-dataseed.bnbchain.org/'))];
    console.log(JSON.stringify({ r, routes: snapshot().flows.map((f) => f.flow) }));`;
  const o = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' }));
  const B = 'ECLEARNETBLOCKED';
  assert.deepEqual(o.r, [B, 'allowed', B, B, B, B, B]);
  assert.deepEqual(o.routes, ['nym-directory', 'nym-entry-gateway']);
});

test('a permitted host connects, but not to an address the caller supplies', () => {
  const code = `
    import net from 'node:net';
    globalThis.WebSocket = class {};
    const { snapshot } = await import('./src/guard.js');
    const server = net.createServer((s) => s.end()).listen(0);
    await new Promise((r) => server.once('listening', r));
    const { port } = server.address();
    new WebSocket('wss://localhost/');   // permits this name, as for a real entry gateway
    let used = false;
    const go = (o) => new Promise((res) => { const s = net.connect({ port, ...o }, () => res('connected')); s.on('error', (e) => res(e.code)); });
    const r = [await go({ host: 'localhost' }),
      await go({ host: 'localhost', lookup: (h, o, cb) => { used = true; cb(new Error('own lookup')); } }),
      await go({ host: '127.0.0.1' })];
    console.log(JSON.stringify({ r, used, seen: snapshot().endpoints.length > 0 }));
    process.exit();`;
  const o = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', env: { ...process.env, MIXBNB_GATEWAY_HOSTS: 'localhost' } }));
  assert.deepEqual(o, { r: ['connected', 'connected', 'ECLEARNETBLOCKED'], used: false, seen: true });
});

test('OS watcher parsers', () => {
  assert.deepEqual(parseNetstat('  TCP    192.168.1.5:50000   203.0.113.9:443   ESTABLISHED   42\r\n  TCP  127.0.0.1:8787  0.0.0.0:0  LISTENING  42\r\n  TCP  [2001:db8::1]:5  [2001:db8::2]:443  ESTABLISHED  42\r\n  TCP 1.1.1.1:1 2.2.2.2:2 ESTABLISHED 43', 42), ['203.0.113.9:443', '2001:db8::2:443']);
  assert.deepEqual(parseLsof('node 42 u 20u IPv4 0x0 0t0 TCP 192.168.1.5:50000->203.0.113.9:443 (ESTABLISHED)\nnode 42 TCP 127.0.0.1:1->127.0.0.1:2'), ['203.0.113.9:443']);
  const line = (rem, ino) => `   0: 0100007F:1F90 ${rem} 01 0:0 0:0 0 0 0 ${ino} 1`;
  assert.deepEqual(parseProc(['head', line('097100CB:01BB', 7), line('0100007F:01BB', 7), line('097100CB:01BB', 8), line('0000000000000000FFFF0000097100CB:01BB', 7), line('B80D0120000000000000000002000000:01BB', 7)].join('\n'), new Set(['7'])), ['203.0.113.9:443', '203.0.113.9:443', '2001:db8::2:443']);
});

test('OS watcher runs on this platform', async () => {
  const stop = watch(process.pid, 50);
  await new Promise((r) => setTimeout(r, 1500));
  assert.ok((await stop()).polls > 0);
});

test('verdicts do not pass without evidence', () => {
  const lat = ['a', 'b', 'c'].map((name) => ({ name, warm: [1] }));
  const mk = (m = {}) => ({ base: { echo: [{ ip: '192.0.2.1' }], latency: lat }, mix: { echo: [{ ip: '198.51.100.7' }], latency: lat, guard: { endpoints: ['203.0.113.9:443'], flows: [{ route: 'clearnet', flow: 'nym-directory' }, { route: 'mixnet', flow: 'x' }], blocked: [] } }, os: { remotes: ['203.0.113.9:443'] }, check: { pass: true }, ...m });
  const ok = verdicts(mk());
  assert.deepEqual([ok.ip, ok.os, ok.bypass, ok.coverage, ok.latency], Array(5).fill('PASS'));
  assert.equal(verdicts(mk({ os: { remotes: ['192.0.2.50:443'] } })).os, 'FAIL');
  assert.equal(verdicts(mk({ os: { remotes: [] } })).os, 'INCONCLUSIVE');
  assert.equal(verdicts(mk({ exitIp: '198.51.100.8' })).exit, 'FAIL');
  assert.equal(verdicts(mk({ exitIp: '198.51.100.7' })).exit, 'PASS');
  assert.equal(ok.exit, null);
  assert.equal(verdicts({ ...mk(), base: { echo: [{ ip: '198.51.100.7' }], latency: lat } }).ip, 'FAIL');
  assert.equal(verdicts({ ...mk(), base: { echo: [{ error: 'x' }], latency: lat } }).ip, 'INCONCLUSIVE');
  assert.equal(mask('192.0.2.1'), '192.0.x.x');
});

test('exit node is found by key, and a node that is no exit is refused', async (t) => {
  const { resolveExit } = await import('../src/node.js');
  const A = 'A'.repeat(44), B = 'B'.repeat(44), C = 'C'.repeat(44);
  const n = (k, exit) => ({ description: { host_information: { ip_address: ['198.51.100.7'], keys: { ed25519: k } }, declared_role: { mixnode: !exit, exit_ipr: exit }, ip_packet_router: { address: `x.y@${k}` } } });
  t.mock.method(globalThis, 'fetch', async (u) => Response.json({ pagination: { total: 2 }, data: [String(u).endsWith('page=0') ? n(A, false) : n(B, true)] }));
  assert.deepEqual([(await resolveExit(B)).address, (await resolveExit(B)).ips[0]], [`x.y@${B}`, '198.51.100.7']);
  await assert.rejects(resolveExit(A), /not an exit gateway \(its role: mixnode\)/);
  await assert.rejects(resolveExit(C), /not in the Nym directory/);
  await assert.rejects(resolveExit('nope'), /identity key/);
  assert.deepEqual(await resolveExit('a.b@c'), { address: 'a.b@c' });
});
