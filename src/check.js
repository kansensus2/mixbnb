// Bypass check. Runs the canary twice against a counting listener: once without the guard
// (the control: the listener must see traffic) and once with it (it must see none).
import net from 'node:net';
import dgram from 'node:dgram';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export async function bypassCheck() {
  let hits = 0;
  const tcp = net.createServer((s) => { hits++; s.on('error', () => {}); s.once('data', () => s.destroy()); setTimeout(() => s.destroy(), 300); });
  await new Promise((r) => tcp.listen(0, '127.0.0.1', r));
  const { port } = tcp.address();
  const udp = dgram.createSocket('udp4');
  udp.on('message', () => hits++);
  await new Promise((r) => udp.bind(port, '127.0.0.1', r));
  const run = async (...flags) => {
    hits = 0;
    const out = await new Promise((res, rej) => execFile(process.execPath, [fileURLToPath(new URL('./canary.js', import.meta.url)), String(port), ...flags], { timeout: 90_000 }, (e, so, se) => (e ? rej(new Error(se || e.message)) : res(so))));
    await new Promise((r) => setTimeout(r, 200));
    return { attempts: JSON.parse(out.trim().split('\n').at(-1)), hits };
  };
  const control = await run();
  const guarded = await run('--guard');
  tcp.close(); udp.close();
  return {
    controlHits: control.hits, controlAttempts: control.attempts.length,
    guardedHits: guarded.hits, attempts: guarded.attempts,
    pass: control.hits >= control.attempts.length && guarded.hits === 0 && guarded.attempts.every((a) => a.blockedAt && a.result !== 'completed'),
  };
}
