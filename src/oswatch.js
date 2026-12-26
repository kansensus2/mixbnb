// Independent detector. Asks the operating system, from outside the wallet process, which
// remote endpoints that process is connected to. It shares no code with the guard, so it
// would also reveal traffic that got around the guard.
import { execFile } from 'node:child_process';
import { readFile, readdir, readlink } from 'node:fs/promises';

const run = (cmd, args) => new Promise((res) => execFile(cmd, args, { maxBuffer: 1 << 25, windowsHide: true }, (e, out) => res(e && !out ? null : out)));

export const parseNetstat = (text, pid) => text.split(/\r?\n/).map((l) => l.trim().split(/\s+/))
  .filter((c) => c[0] === 'TCP' && c.at(-1) === String(pid)).map((c) => clean(c[2])).filter(remote);

export const parseLsof = (text) => text.split('\n').map((l) => l.match(/->(\S+)/)?.[1]).filter(Boolean).map(clean).filter(remote);

export const parseProc = (text, inodes) => text.trim().split('\n').slice(1).map((l) => l.trim().split(/\s+/))
  .filter((c) => inodes.has(c[9])).map((c) => clean(hexAddr(c[2]))).filter(remote);

function hexAddr(s) {
  const [h, p] = s.split(':');
  const words = h.match(/.{8}/g).map((w) => w.match(/../g).reverse());
  const ip = words.length === 1 ? words[0].map((b) => parseInt(b, 16)).join('.')
    : h.startsWith('0000000000000000FFFF0000') ? words[3].map((b) => parseInt(b, 16)).join('.')
      : new URL(`http://[${words.flat().join('').match(/.{4}/g).join(':')}]`).hostname;
  return `${ip}:${parseInt(p, 16)}`;
}
const clean = (a) => a.replace(/^\[(.*)\]:(\d+)$/, '$1:$2').replace(/^::ffff:/i, '').replace(/%\w+(?=:\d+$)/, '');
const remote = (a) => !/^(0\.0\.0\.0|127\.\d+\.\d+\.\d+|::1?|\*):/.test(a) && !/:0$/.test(a);

async function remotes(pid) {
  if (process.platform === 'win32') { const t = await run('netstat', ['-ano']); return t && parseNetstat(t, pid); }
  if (process.platform === 'darwin') {
    // lsof exits with 1 and prints nothing when the process has no TCP connection. That is an answer.
    const t = await new Promise((res) => execFile('lsof', ['-nP', '-iTCP', '-a', '-p', String(pid)], { maxBuffer: 1 << 25 }, (e, out, err) => res(e && !out && (e.code !== 1 || err) ? null : out)));
    return t === null ? null : parseLsof(t);
  }
  try {
    const dir = `/proc/${pid}/fd`;
    const links = await Promise.all((await readdir(dir)).map((f) => readlink(`${dir}/${f}`).catch(() => '')));
    const inodes = new Set(links.map((l) => l.match(/^socket:\[(\d+)\]$/)?.[1]).filter(Boolean));
    const files = await Promise.all(['tcp', 'tcp6'].map((f) => readFile(`/proc/${pid}/net/${f}`, 'utf8').catch(() => '\n')));
    return files.flatMap((t) => parseProc(t, inodes));
  } catch { return null; }
}

export function watch(pid, everyMs = 400) {
  const seen = new Set(); let polls = 0, stop = false;
  const done = (async () => {
    while (!stop) {
      const r = await remotes(pid);
      if (r) { polls++; r.forEach((a) => seen.add(a)); }
      await new Promise((k) => setTimeout(k, everyMs));
    }
  })();
  return async () => { stop = true; await done; return { polls, remotes: [...seen] }; };
}
