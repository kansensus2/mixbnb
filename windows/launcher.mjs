// Starts the wallet, opens its page in a window of its own, and stops the wallet when that
// window is closed. This helper contacts nothing itself.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync, appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { join } from 'node:path';

const args = process.argv.slice(2);
const quiet = args[0] === '--window';               // started by mixbnb.exe: no console, so write a log
if (quiet) args.shift();
const data = join(process.env.LOCALAPPDATA ?? join(homedir(), '.cache'), 'mixbnb');
const log = join(data, 'mixbnb.log');
mkdirSync(data, { recursive: true });
if (quiet) writeFileSync(log, `${new Date().toISOString()} start\n`);
const say = (t, forLog = t) => (quiet ? appendFileSync(log, `${forLog}\n`) : console.log(`  ${t}`));

// 'ipc': the wallet reports each request from its page, so this helper knows whether one is open
const cli = fileURLToPath(new URL('./src/cli.js', import.meta.url));
let wallet, link, seen = 0, closed = 0, stopping = false;
const lines = (stream, use) => { let text = ''; stream.on('data', (c) => { text += c; const l = text.split('\n'); text = l.pop(); l.forEach((x) => use(x.trim())); }); };
function start() {
  const again = link && new URL(link);
  wallet = spawn(process.execPath, [cli, 'ui', '--port', again ? again.port : '0', ...args], {
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true,
    env: { ...process.env, MIXBNB_LAUNCHER: '1', ...(again && { MIXBNB_TOKEN: again.hash.slice(1) }) },
  });
  wallet.on('message', () => { seen = Date.now(); });
  lines(wallet.stdout, (line) => {
    const url = line.match(/http:\/\/127\.0\.0\.1:\d+\/#[0-9a-f]+/)?.[0];
    if (!url) { if (line) say(line); } else if (!link) { link = url; open(url); }
  });
  lines(wallet.stderr, (line) => line && say(line));
  // 75: the wallet was locked and asks for a fresh process, so that the next one gets a new mixnet session
  wallet.on('exit', (code) => { if (code === 75 && !stopping) { say('Locked. Starting a new mixnet session.'); start(); } else process.exit(stopping ? 0 : code ?? 1); });
}
const stop = () => { stopping = true; wallet.kill(); };
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(s, stop);

setInterval(() => {
  if (!seen) return;
  // The browser can hand the window to another process, so its exit alone does not mean "closed".
  // Without a known browser process, wait longer: a hidden tab reports rarely.
  const silence = Date.now() - seen;
  if (closed ? Date.now() - closed > 5000 && silence > 5000 : silence > 600_000) stop();
}, 1000);

function open(url) {
  const roots = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean);
  const browser = process.env.MIXBNB_BROWSER ?? [['Microsoft', 'Edge', 'Application', 'msedge.exe'], ['Google', 'Chrome', 'Application', 'chrome.exe']]
    .flatMap((p) => roots.map((r) => join(r, ...p))).find((p) => existsSync(p));
  say(`Opening the wallet window. If nothing opens, copy this link into a browser on this computer:\n  ${url}\n`, `Opening the window with ${browser ?? 'the default browser'}`);
  if (!browser) {
    if (process.platform === 'win32') spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], { stdio: 'ignore' }).on('error', (e) => say(e.message));
    return;
  }
  // A profile of its own, and a proxy that does not exist for everything but this computer:
  // the window can show the wallet page and reach nothing else.
  spawn(browser, [`--app=${url}`, `--user-data-dir=${join(data, 'window')}`, '--window-size=1100,940',
    '--proxy-server=http://127.0.0.1:9', '--proxy-bypass-list=127.0.0.1', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1',
    '--no-first-run', '--no-default-browser-check', '--disable-background-mode', '--disable-background-networking',
    '--disable-component-update', '--disable-sync', '--disable-extensions', '--disable-quic',
    ...(process.env.MIXBNB_BROWSER_ARGS?.split(' ') ?? [])], { stdio: 'ignore' })
    .on('error', (e) => say(`The window did not open: ${e.message}`))
    .on('exit', () => { closed = Date.now(); });
}

start();
