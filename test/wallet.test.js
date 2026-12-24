import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import './fake-nym.js';

process.env.MIXBNB_HOME = mkdtempSync(join(tmpdir(), 'mixbnb-'));
const { serve } = await import('../src/server.js');
const { tunnelInfo, heartbeat } = await import('../src/tunnel.js');
const { server, token } = await serve({ port: 0, log: () => {} });
const F = globalThis.__fake, port = server.address().port;
test.after(() => server.close());

// Test client: speaks HTTP over the loopback listener. The guard blocks outbound sockets in this
// process, so requests are handed to the server object directly.
const { Readable } = await import('node:stream');
const call = (method, path, body, headers = {}) => new Promise((ok) => {
  const req = Object.assign(Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []), { method, url: path, headers: { host: `127.0.0.1:${port}`, 'x-token': token, ...headers } });
  const res = { writeHead(c, h) { this.c = c; this.h = h; }, end(b) { let j; try { j = JSON.parse(b); } catch { j = String(b); } ok({ code: this.c, headers: this.h, body: j }); } };
  server.emit('request', req, res);
});
const api = async (m, p, b) => { const r = await call(m, `/api/${p}`, b); if (r.code !== 200) throw new Error(r.body.error); return r.body; };
const TO = '0x1111111111111111111111111111111111111111';
let address;

test('page is locked down: token, Host, Origin, CSP', async () => {
  assert.equal((await call('GET', '/api/state', null, { 'x-token': 'no' })).code, 401);
  assert.equal((await call('GET', '/api/state', null, { host: 'evil.example' })).code, 403);
  assert.equal((await call('GET', '/api/state', null, { origin: 'http://evil.example' })).code, 403);
  const page = await call('GET', '/');
  assert.match(page.headers['content-security-policy'], /connect-src 'self'/);
});

test('create, encrypt, lock, unlock', async () => {
  await assert.rejects(api('POST', 'create', { password: 'short' }), /10 characters/);
  const r = await api('POST', 'create', { password: 'correct horse' });
  address = r.address;
  assert.equal(r.mnemonic.split(' ').length, 12);
  const disk = readFileSync(join(process.env.MIXBNB_HOME, 'keystore.json'), 'utf8');
  assert.ok(!disk.includes(r.mnemonic.split(' ').slice(0, 2).join(' ')));
    await api('POST', 'lock', {});
  await assert.rejects(api('POST', 'balances', { network: 'bsc-testnet' }), /locked/);
  await assert.rejects(api('POST', 'unlock', { address, password: 'wrong password' }), /wrong password/);
  assert.equal((await api('POST', 'unlock', { address, password: 'correct horse' })).address, address);
});

test('several wallets: list, import, duplicates, one address per mixnet session', async () => {
  const ks = await import('../src/keystore.js');
  const KEY = '0x' + '11'.repeat(32), PHRASE = 'test test test test test test test test test test test junk';
  await assert.rejects(ks.createKeystore('another password', 'not a phrase'), /not a valid/);
  const a = await ks.createKeystore('another password', KEY, 'Second');
  const b = await ks.createKeystore('third password', PHRASE);
  assert.equal(b.account.address, '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266');
  await assert.rejects(ks.createKeystore('another password', KEY), /already here as "Second"/);
  await assert.rejects(ks.createKeystore('another password', undefined, 'Second'), /already a wallet named/);
  assert.deepEqual((await ks.listWallets()).map((w) => w.name), ['Wallet 1', 'Second', 'Wallet 3']);
  assert.equal((await ks.unlock(a.account.address, 'another password')).address, a.account.address);
  await assert.rejects(ks.unlock(a.account.address, 'correct horse'), /wrong password/);
  await api('POST', 'lock', {});
  await assert.rejects(api('POST', 'unlock', { address: a.account.address, password: 'another password' }), /Restart mixbnb/);
  await assert.rejects(api('POST', 'create', { password: 'another password' }), /Restart mixbnb/);
  assert.ok(!JSON.stringify(await api('GET', 'state')).includes('"ct"'));
  await api('POST', 'unlock', { address, password: 'correct horse' });
});

test('balances travel in one batched request', async () => {
  F.urls.length = 0;
  const b = await api('POST', 'balances', { network: 'bsc-testnet' });
  assert.deepEqual([b.native.amount, b.tokens[0].symbol, b.tokens[0].amount], ['1', 'USDT', '5']);
  assert.equal(F.urls.length, 1);
});

test('falls back to the second endpoint, then to single calls', async () => {
  F.dead = 'https://bsc-testnet-dataseed'; F.urls.length = 0;
  assert.equal((await api('POST', 'balances', { network: 'bsc-testnet' })).native.amount, '1');
  assert.ok(F.urls.some((u) => u.startsWith('https://bsc-testnet.bnbchain.org')));
  F.dead = 'https://'; 
  await assert.rejects(api('POST', 'balances', { network: 'bsc-testnet' }), /connection refused by exit/);
  F.dead = null; F.noBatch = 403;
  assert.equal((await api('POST', 'balances', { network: 'bsc-testnet' })).tokens[0].amount, '5');
  F.noBatch = 0; F.urls.length = 0;
  await api('POST', 'balances', { network: 'bsc-testnet' });
  assert.equal(F.urls.length, 4, 'remembers that this host refuses batches');
});

test('BNB transfer: signed by the wallet for the right chain, quote works once', async () => {
  const q = await api('POST', 'quote', { network: 'bsc-testnet', to: TO, amount: '0.25' });
  assert.equal(q.sponsored, false);
  const { hash } = await api('POST', 'send', { id: q.id });
  const s = F.sent.at(-1);
  assert.deepEqual([s.from, s.hash, s.tx.chainId, s.tx.value, s.tx.gasPrice, s.tx.to.toLowerCase()], [address, hash, 97, 25n * 10n ** 16n, 10n ** 9n, TO]);
  await assert.rejects(api('POST', 'send', { id: q.id }), /expired/);
  assert.equal((await api('POST', 'receipt', { network: 'bsc-testnet', hash })).receipt.status, 'success');
});

test('sponsored BEP-20 transfer: gas price 0, sent to MegaFuel', async () => {
  F.sponsor = true;
  const q = await api('POST', 'quote', { network: 'bsc-testnet', to: TO, amount: '2', tokenAddress: '0x337610d27c682E347C9cD60BD4b3b107C9d34dDd' });
  assert.deepEqual([q.sponsored, q.fee, q.asset], [true, '0', 'USDT']);
  await api('POST', 'send', { id: q.id });
  assert.equal(F.sent.at(-1).tx.gasPrice ?? 0n, 0n);
  assert.match(F.urls.at(-1), /megafuel-testnet/);
  F.sponsor = false;
});

test('move to opBNB: goes to the bridge contract, with spare gas, on testnet only', async () => {
  F.contractGas = 300000;
  const q = await api('POST', 'quote', { network: 'bsc-testnet', amount: '0.01', bridge: true, to: TO });
  assert.deepEqual([q.to, q.bridgeTo, q.sponsored], ['0x677311Fd2cCc511Bbc0f581E8d9a07B033D5E840', 'opBNB testnet', false]);
  await api('POST', 'send', { id: q.id });
  const { tx } = F.sent.at(-1);
  assert.deepEqual([tx.to.toLowerCase(), tx.value, tx.gas, tx.data ?? '0x'], ['0x677311fd2ccc511bbc0f581e8d9a07b033d5e840', 10n ** 16n, 450000n, '0x']);
  F.contractGas = 0;
  await assert.rejects(api('POST', 'quote', { network: 'opbnb-testnet', amount: '0.01', bridge: true }), /testnet only/);
});

test('networks with real funds are off until enabled', async () => {
  assert.deepEqual((await api('GET', 'state')).networks.map((n) => n.id), ['bsc-testnet', 'opbnb-testnet']);
  await assert.rejects(api('POST', 'balances', { network: 'bsc' }), /--mainnet/);
  await assert.rejects(api('POST', 'quote', { network: 'opbnb', to: TO, amount: '0.1' }), /--mainnet/);
  (await import('../src/chains.js')).enableMainnet();
  assert.equal((await api('GET', 'state')).networks.length, 4);
  await assert.rejects(api('POST', 'quote', { network: 'bsc', amount: '0.01', bridge: true }), /testnet only/);
});

test('bad input is refused', async () => {
  const q = (o) => api('POST', 'quote', { network: 'bsc-testnet', to: TO, amount: '1', ...o });
  await assert.rejects(q({ to: '0x12' }), /recipient/);
  await assert.rejects(q({ amount: '-1' }), /number/);
  await assert.rejects(q({ amount: '0' }), /above zero/);
  await assert.rejects(q({ amount: '99' }), /not enough/);
  await assert.rejects(q({ amount: '1' }), /network fee/);
  await assert.rejects(q({ network: 'constructor' }), /unknown network/);
});

test('a lost reply still returns the hash', async () => {
  const q = await api('POST', 'quote', { network: 'opbnb-testnet', to: TO, amount: '0.1' });
  F.loseReply = true;
  const r = await api('POST', 'send', { id: q.id });
  F.loseReply = false;
  assert.equal(r.hash, F.sent.at(-1).hash);
  assert.match(r.uncertain, /before you retry/);
});

test('a BEP-20 transfer is recognised from its event', async () => {
  const { tokenMoved } = await import('../src/wallet.js');
  const pad = (a) => '0x' + a.slice(2).toLowerCase().padStart(64, '0');
  const log = { address: '0x337610d27c682E347C9cD60BD4b3b107C9d34dDd', topics: ['0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef', pad(address), pad(TO)], data: '0x' + (10n ** 18n).toString(16).padStart(64, '0') };
  const m = await tokenMoved('bsc-testnet', { from: address, logs: [log] });
  assert.deepEqual([m.symbol, m.amount], ['USDT', '1']);
  assert.equal(await tokenMoved('bsc-testnet', { from: TO, logs: [log] }), null);
  assert.equal(await tokenMoved('bsc-testnet', { from: address, logs: [] }), null);
});

test('a silent exit is reported, and recovers', async () => {
  F.dead = 'https://';
  await heartbeat('https://rpc.example'); assert.equal(tunnelInfo().state, 'ready');
  await heartbeat('https://rpc.example'); assert.equal(tunnelInfo().state, 'stalled');
  F.dead = null;
  await heartbeat('https://rpc.example'); assert.equal(tunnelInfo().state, 'ready');
});

test('tunnel down: request fails and nothing is sent', async () => {
  F.state = 'failed'; F.urls.length = 0;
  await assert.rejects(api('GET', 'exit-ip'), /request not sent/);
  assert.equal(F.urls.length, 0);
  assert.equal(tunnelInfo().state, 'failed');
  F.state = 'ready';
});

test('no code path in src/ bypasses via()', async () => {
  const { readdirSync } = await import('node:fs');
  const offline = new Set(['node.js', 'guard.js', 'baseline.js', 'canary.js', 'check.js']);
  for (const f of readdirSync('src').filter((x) => x.endsWith('.js') && !offline.has(x))) {
    const s = readFileSync(join('src', f), 'utf8');
    assert.doesNotMatch(s, /(?<![\w.])fetch\(|new WebSocket|https?\.request|net\.connect/, f);
    for (const m of s.matchAll(/http\([^)]*/g)) assert.match(m[0], /fetchFn: rpcFetch/, f);
  }
});
