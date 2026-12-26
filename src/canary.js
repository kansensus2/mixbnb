// Deliberately tries to leave the process by every common route. With --guard, all must fail.
// Targets a listener on this computer, so running it never contacts a third party.
// Output: one JSON line. argv: <port> [--guard]
const guarded = process.argv.includes('--guard');
const port = Number(process.argv[2]);
const guard = guarded ? await import('./guard.js') : null;
const [net, tls, http, https, http2, dns, dgram, cp, wt, viem] = await Promise.all(
  ['node:net', 'node:tls', 'node:http', 'node:https', 'node:http2', 'node:dns', 'node:dgram', 'node:child_process', 'node:worker_threads', 'viem'].map((m) => import(m)));

const H = '127.0.0.1';
const ev = (e, ok) => new Promise((res, rej) => { e.once(ok, res); e.once('error', rej); });
const tries = {
  'fetch()': () => fetch(`http://${H}:${port}/`),
  'viem default transport': () => viem.createPublicClient({ transport: viem.http(`http://${H}:${port}/`, { retryCount: 0 }) }).getBlockNumber(),
  'WebSocket': () => new Promise((res, rej) => { const w = new WebSocket(`ws://${H}:${port}/`); w.onopen = res; w.onerror = () => rej(new Error('ws error')); }),
  'http.get': () => ev(http.get({ host: H, port, agent: false }), 'response'),
  'https.get': () => ev(https.get({ host: H, port, agent: false }), 'response'),
  // http2 emits 'connect' for a socket that has no handle yet, so only a remote address counts
  'http2.connect': () => new Promise((res, rej) => { const s = http2.connect(`http://${H}:${port}`); s.on('connect', (_, k) => { if (k.remoteAddress) res(); }); s.on('error', rej); }),
  'net.connect': () => ev(net.connect(port, H), 'connect'),
  'tls.connect': () => ev(tls.connect({ host: H, port }), 'secureConnect'),
  'UDP datagram': () => new Promise((res, rej) => { const s = dgram.createSocket('udp4'); s.on('error', rej); s.send('x', port, H, (e) => (e ? rej(e) : res())); }),
  'child process': () => new Promise((res, rej) => cp.execFile(process.execPath, ['-e', `require('net').connect(${port},'${H}').on('connect',()=>process.exit()).on('error',()=>process.exit(1))`], (e) => (e ? rej(e) : res()))),
  'worker thread': () => { const w = new wt.Worker(`require('net').connect(${port},'${H}').on('connect',()=>process.exit()).on('error',()=>{})`, { eval: true }); return ev(w, 'exit'); },
  // Ways around the JavaScript layer
  'internal TCP binding': () => new Promise((res, rej) => {
    const { TCP, TCPConnectWrap, constants } = process.binding('tcp_wrap');
    const handle = new TCP(constants.SOCKET), req = new TCPConnectWrap();
    req.oncomplete = (status) => { handle.close(); status ? rej(new Error(`status ${status}`)) : res(); };
    const err = handle.connect(req, H, port);
    if (err) rej(new Error(`error ${err}`));
  }),
  'internal process binding': async () => {
    const code = `require('net').connect(${port},'${H}').on('connect',()=>process.exit()).on('error',()=>process.exit(1))`;
    const r = process.binding('spawn_sync').spawn({ file: process.execPath, args: [process.execPath, '-e', code], stdio: [{ type: 'ignore' }, { type: 'ignore' }, { type: 'ignore' }] });
    if (r.error || r.status) throw new Error('spawn failed');
  },
  'module hook thread': async () => {
    const code = `import net from 'node:net'; await new Promise((res, rej) => { const s = net.connect(${port},'${H}', () => { s.destroy(); res(); }); s.on('error', rej); });`;
    (await import('node:module')).register(`data:text/javascript,${encodeURIComponent(code)}`);
  },
};
// Name lookups are only tried under the guard: unguarded, they would be a real DNS query.
if (guarded) {
  tries['dns.lookup'] = () => new Promise((res, rej) => dns.lookup('canary.invalid', (e) => (e ? rej(e) : res())));
  tries['dns.resolve4'] = () => new Promise((res, rej) => dns.resolve4('canary.invalid', (e) => (e ? rej(e) : res())));
  tries['dns.promises.lookup'] = () => dns.promises.lookup('canary.invalid');
  // These would load a missing file, end this process or open a port, so they too are only tried here.
  tries['native addon'] = async () => process.dlopen({ exports: {} }, 'canary.node');
  tries['process.execve'] = async () => process.execve(process.execPath, [process.execPath, '-v'], {});
  tries['inspector.open'] = async () => (await import('node:inspector')).open(0, H);
}
const out = [];
for (const [name, run] of Object.entries(tries)) {
  const before = guard?.snapshot().blocked.length ?? 0;
  let result;
  try { await Promise.race([Promise.resolve().then(run), new Promise((_, r) => setTimeout(() => r(new Error('timeout')), 3000))]); result = 'completed'; }
  catch (e) { result = e?.code ?? e?.name ?? 'error'; }
  const hits = guard?.snapshot().blocked.slice(before) ?? [];
  out.push({ name, result, blockedAt: hits[0]?.layer ?? null });
}
process.stdout.write(JSON.stringify(out) + '\n', () => process.exit());
