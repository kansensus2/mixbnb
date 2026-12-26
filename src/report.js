import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { bypassCheck } from './check.js';
import { watch } from './oswatch.js';

const child = (file, arg, onStart) => new Promise((res, rej) => {
  const p = execFile(process.execPath, [fileURLToPath(new URL(file, import.meta.url)), arg], { timeout: 30 * 60_000, maxBuffer: 1 << 26 }, (e, so, se) => {
    const line = so.trim().split('\n').at(-1);
    try { res(JSON.parse(line)); } catch { rej(new Error(se || e?.message || 'no output')); }
  });
  onStart?.(p.pid);
});
const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2); };
/** The report is meant to be published, so the home address is cut to its network part. */
export const mask = (ip) => (!ip ? ip : ip.includes(':') ? `${ip.split(':').slice(0, 2).join(':')}:…` : ip.split('.').slice(0, 2).join('.') + '.x.x');

export function verdicts({ base, mix, os, check, exitIp }) {
  const direct = base.echo.filter((e) => e.ip), routed = mix.echo.filter((e) => e.ip);
  const ip = !direct.length || !routed.length ? 'INCONCLUSIVE'
    : routed.some((r) => direct.some((d) => d.ip === r.ip)) ? 'FAIL' : 'PASS';
  const expected = exitIp ? [exitIp] : mix.tunnel?.exitIps ?? [];
  const exit = !expected.length ? null : !routed.length ? 'INCONCLUSIVE' : routed.every((r) => expected.includes(r.ip)) ? 'PASS' : 'FAIL';
  const allowed = new Set(mix.guard.endpoints);
  const stray = os.remotes.filter((r) => !allowed.has(r));
  const osv = stray.length ? 'FAIL' : os.remotes.length ? 'PASS' : 'INCONCLUSIVE';
  const comparable = mix.latency.filter((m) => m.warm.length && base.latency.find((b) => b.name === m.name)?.warm.length).length;
  const clear = mix.guard.flows.filter((f) => f.route === 'clearnet');
  const coverage = mix.guard.blocked.length ? 'FAIL' : clear.every((f) => /^nym-/.test(f.flow)) ? 'PASS' : 'FAIL';
  return { ip, exit, expected, os: osv, stray, bypass: check.pass ? 'PASS' : 'FAIL', coverage, latency: comparable >= 3 ? 'PASS' : 'FAIL', comparable };
}

const EXCEPTIONS = [
  ['Nym directory (`validator.nymtech.net`, or a built-in fallback)', 'Clearnet, at startup and on refresh', 'The client needs the node list before a mixnet route exists. The request holds no wallet data. An observer learns that you use Nym.'],
  ['Entry gateway (one node from that list)', 'Clearnet link, WSS', 'The first hop into the mixnet has to be a direct connection. It carries only encrypted Sphinx packets and cover traffic. The gateway sees your IP, not your destinations.'],
  ['DNS for the two hosts above', 'System resolver', 'Needed to reach them. Lookups of every other name are blocked in the wallet process; application names are resolved inside the tunnel.'],
  ['Wallet page to wallet process', 'Loopback only', 'Stays on this computer. The page’s Content-Security-Policy lets it contact nothing else.'],
  ['Block explorer links', 'Not opened by the wallet', 'Receipts are read over the mixnet inside the wallet. Pasting your hash into an explorer in a normal browser would link it to your IP.'],
  ['Testnet faucet', 'Outside the wallet', 'The official faucet is a website used from your own browser, so it sees that browser’s IP together with the address you enter.'],
  ['`npm install`', 'Clearnet, before first run', 'Downloads dependencies. Happens before a wallet exists.'],
  ['Report baseline (`src/baseline.js`)', 'Clearnet on purpose', 'Supplies the “without mixnet” columns below. Separate process, no wallet access, queries only a burn address.'],
];

const free = (t) => t.effectiveGasPrice !== undefined && BigInt(t.effectiveGasPrice) === 0n;
function transactions(txs, row) {
  if (!txs.length) return ['Not included. Send a transaction in the wallet, then run the report with `--tx <hash>`.'];
  return ['Receipts read over the mixnet during this run.', '',
    row('Transaction', 'Network', 'Type', 'Status', 'Block', 'Gas used', 'Fee', 'Sent by this wallet'), row('---', '---', '---', '---', '---:', '---:', '---', '---'),
    ...txs.map((t) => row(`\`${t.hash}\``, t.network, t.block ? (t.bridge ? `BNB moved to ${t.bridge} through the opBNB bridge` : t.moved ? `BEP-20 transfer, ${t.moved.amount} ${t.moved.symbol}` : (t.gasUsed === 21000 ? 'BNB transfer' : 'contract call')) : 'n/a', t.status, t.block ?? 'n/a', t.gasUsed ?? 'n/a', t.block ? (free(t) ? 'gas price 0, sponsored through MegaFuel' : 'paid by the sender') : 'n/a', t.own === undefined ? 'n/a' : t.own ? 'yes' : '**no**'))];
}

export function render(d) {
  const { base, mix, os, check, opts, at } = d;
  const v = verdicts({ base, mix, os, check, exitIp: opts.exitIp });
  const groups = new Map();
  for (const f of mix.guard.flows) {
    const k = [f.flow, f.route, f.host, f.detail].join('|');
    const g = groups.get(k) ?? { ...f, n: 0, failed: 0 };
    g.n++; if (f.error || f.status >= 400) g.failed++;
    groups.set(k, g);
  }
  const s = (ms) => (ms == null ? 'no result' : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(2)} s`);
  const row = (...c) => `| ${c.map((x) => String(x).replaceAll('|', '\\|')).join(' | ')} |`;
  const count = (r) => mix.guard.flows.filter((f) => f.route === r).length;
  const L = [
    '# Routing report', '', `Measured ${at} on ${process.platform}, Node ${process.version}. Every number below comes from this run.`, '',
    row('Check', 'Result'), row('---', '---'),
    row('All application flows used the mixnet', v.coverage), row('Source IP differs with the mixnet', v.ip),
    ...(v.exit ? [row('Traffic left through the chosen exit node', v.exit)] : []),
    row('Bypass attempts blocked', v.bypass), row('Operating system saw no stray connection', v.os),
    row('Latency compared for at least three flows', `${v.latency} (${v.comparable})`), '',
    '## 1. Outbound flows', '', `Recorded in the wallet process during this run: ${count('mixnet')} requests over the mixnet, ${count('clearnet')} clearnet connections, all of them needed to join the mixnet.`, '',
    row('Flow', 'Route', 'Host', 'Content', 'Count', 'Failed'), row('---', '---', '---', '---', '---:', '---:'),
    ...[...groups.values()].map((g) => row(g.flow, `**${g.route}**`, g.host, g.detail, g.n, g.failed)), '',
    'The wallet also uses the mainnet versions of the RPC and MegaFuel flows. They go through the same `via()` function in `src/tunnel.js`, as does the `eth_chainId` request that the open wallet page sends every 45 seconds to keep the exit session alive.', '',
    '### Clearnet exceptions', '', row('Flow', 'Route', 'Reason and exposure'), row('---', '---', '---'), ...EXCEPTIONS.map((e) => row(...e)), '',
    '## 2. Source IP', '', row('Echo service', 'Without mixnet', 'With mixnet'), row('---', '---', '---'),
    ...base.echo.map((b, i) => row(b.service, b.ip ? mask(b.ip) : `error: ${b.error}`, mix.echo[i].ip ?? `error: ${mix.echo[i].error}`)), '',
    'The direct address is shortened because this file is meant to be published. The comparison used the full addresses.',
    ...(v.exit ? ['', `Chosen exit node: ${mix.tunnel.exitKey ? `\`${mix.tunnel.exitKey}\`, ` : ''}announced address ${v.expected.join(', ')}. ${v.exit === 'PASS' ? 'Every echo service saw this address.' : '**The echo services did not confirm it.** A node with several addresses can send traffic from one it does not announce.'}`] : []), '',
    '## 3. Bypass prevention and detection', '',
    `**Prevention.** \`src/guard.js\` denies all outbound traffic except the first two exceptions. To test it, the same connection attempts are made against a counting listener on this computer. Without the guard (the control), the listener was reached ${check.controlHits} times in ${check.controlAttempts} attempts. With the guard: **${check.guardedHits}**.`, '',
    row('Attempt', 'Stopped at', 'Error'), row('---', '---', '---'), ...check.attempts.map((a) => row(a.name, a.blockedAt ?? '**NOT BLOCKED**', a.result)), '',
    `**Detection.** A separate process asked the operating system ${os.polls} times which remote endpoints the wallet process was connected to. It found ${os.remotes.length}, of which ${v.stray.length} had not been approved by the guard${v.stray.length ? `: ${v.stray.join(', ')}` : ''}. This is sampling, so a connection shorter than the interval of about 0.4 s can be missed. It covers TCP only.`, '',
    '**If the tunnel drops,** requests fail. The code has no clearnet fallback.', '',
    '## 4. Latency', '', `Medians of ${opts.rounds} requests after one warm-up request, run one at a time. Tunnel setup took ${s(mix.tunnel.setupMs)}.`, '',
    row('Flow', 'Without mixnet', 'With mixnet', 'Ratio', 'With mixnet, min to max', 'First request over mixnet', 'Errors (without / with)'), row('---', '---:', '---:', '---:', '---:', '---:', '---:'),
    ...mix.latency.map((m) => { const b = base.latency.find((x) => x.name === m.name), bm = median(b.warm), mm = median(m.warm); return row(m.name, s(bm), s(mm), bm && mm ? `${(mm / bm).toFixed(1)}×` : 'n/a', m.warm.length ? `${s(Math.min(...m.warm))} to ${s(Math.max(...m.warm))}` : 'n/a', s(m.cold), `${b.errors.length} / ${m.errors.length}`); }), '',
    '## 5. BNB Chain transactions', '',
    ...transactions(mix.txs ?? [], row), '',
    '## Limits', '',
    '- The guard runs inside the wallet process. It stops mistakes and careless dependencies, but it is not a sandbox against hostile code. The operating-system check is there to reveal a connection that the guard missed.',
    '- The exit node sees which hosts are contacted, not the content, because TLS ends at the destination.',
    '- The RPC provider still sees the addresses you query. The mixnet hides who is asking, not what is asked.',
    ...(mix.tunnel.exitPinned || mix.tunnel.entryPinned ? ['- **This run pinned specific nodes** to make the route verifiable. For daily use leave them unpinned: a fixed exit makes your sessions linkable, and running both your entry and your exit puts both ends of the route in one operator’s hands.'] : []), '',
  ];
  return { markdown: L.join('\n'), v };
}

export async function report(opts) {
  const say = (m) => console.log(m);
  say('1/3 Bypass check (local only)');
  const check = await bypassCheck();
  say('2/3 Clearnet baseline: contacts the echo, RPC and API services directly from your IP, with a burn address');
  const base = await child('./baseline.js', String(opts.rounds));
  say('3/3 Mixnet run: takes a few minutes');
  let stop;
  const mix = await child('./probe.js', JSON.stringify(opts), (pid) => { stop = watch(pid); });
  const os = await stop();
  if (mix.error) {
    await mkdir('report', { recursive: true });
    await writeFile('report/raw-failed.json', JSON.stringify({ at: new Date().toISOString(), node: process.version, platform: process.platform, error: mix.error, guard: mix.guard, os, check, baselineErrors: base.latency.map((l) => [l.name, l.errors]) }, null, 2));
    const b = mix.guard.blocked.map((x) => `  blocked at ${x.layer}: ${x.target}`).join('\n');
    throw new Error(`${mix.error}${b ? `\n${b}` : ''}\nNo report was written. Diagnostics: report/raw-failed.json`);
  }
  const at = new Date().toISOString();
  const data = { at, opts, check, base, mix, os };
  const { markdown, v } = render(data);
  await mkdir('report', { recursive: true });
  await writeFile('report/ROUTING-REPORT.md', markdown);
  await writeFile(`report/raw-${at.replace(/[:.]/g, '-')}.json`, JSON.stringify(data, null, 2));
  say(`\nCoverage ${v.coverage} · Source IP ${v.ip}${v.exit ? ` · Chosen exit ${v.exit}` : ''} · Bypass ${v.bypass} · OS check ${v.os} · Latency ${v.latency}`);
  say('Wrote report/ROUTING-REPORT.md (safe to publish) and report/raw-*.json (contains your real IP: do not publish)');
for (const t of mix.txs) say(`Transaction ${t.hash.slice(0, 10)}…: ${t.status}${t.own === undefined ? '' : t.own ? ', sent by this wallet' : ', NOT sent by this wallet'}${free(t) ? ', fee paid through MegaFuel' : ''}`);
  return ['coverage', 'ip', 'bypass', 'os', 'latency'].every((k) => v[k] === 'PASS') && (!v.exit || v.exit === 'PASS');
}
