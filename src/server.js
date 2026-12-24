import http from 'node:http';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { appendFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isAddress } from 'viem';
import { snapshot } from './guard.js';
import { startTunnel, tunnelInfo, heartbeat } from './tunnel.js';
import { NETWORKS, available } from './chains.js';
import * as ks from './keystore.js';
import * as w from './wallet.js';

const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; font-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'";
const STATIC = { '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'], '/icon.svg': ['icon.svg', 'image/svg+xml'], '/icon.png': ['icon.png', 'image/png'], '/onest.woff2': ['onest.woff2', 'font/woff2'] };

// viem's short message hides the cause ("HTTP request failed."), so add its details.
const explain = (e) => {
  const main = e?.shortMessage ?? e?.message ?? 'error';
  return e?.details && !main.includes(e.details) ? `${main} ${String(e.details).slice(0, 200)}` : main;
};

export async function serve({ port, entry, exit, tunnel = startTunnel, log = console.log }) {
  // The Windows launcher restarts this process for a new mixnet session and keeps the page's link.
  const kept = process.env.MIXBNB_TOKEN ?? '';
  const token = /^[0-9a-f]{48}$/.test(kept) ? kept : randomBytes(24).toString('hex');
  const canRestart = Boolean(process.send && process.env.MIXBNB_LAUNCHER);
  const quotes = new Map();
  let account = null, busy = false, used = null;
  // One mixnet session serves one address. Two addresses in one session could be linked by the RPC provider.
  const open = (a) => { account = a; used = a.address; quotes.clear(); return a; };
  const refuseOther = (address) => { if (used && used.toLowerCase() !== String(address).toLowerCase()) throw new Error('Restart mixbnb before you open another wallet. A new mixnet session keeps your addresses from being linked.'); };
  const need = () => { if (!account) throw new Error('wallet is locked'); return account; };
  const historyFile = () => join(ks.home(), 'history.jsonl');

  const api = {
    'GET state': async () => ({
      tunnel: tunnelInfo(), address: account?.address ?? null, unlocked: !!account, wallets: await ks.listWallets(), last: used,
      networks: available().map(([id, n]) => ({ id, label: n.label, testnet: n.testnet, bridge: n.bridge ? NETWORKS[n.bridge.target].label : null })),
    }),
    'GET flows': async () => { const s = snapshot(); return { flows: s.flows.slice(-200).reverse(), blocked: s.blocked.slice(-50).reverse(), totals: { mixnet: s.flows.filter((f) => f.route === 'mixnet').length, clearnet: s.flows.filter((f) => f.route === 'clearnet').length, blocked: s.blocked.length } }; },
    'POST create': async (b) => { if (used) refuseOther(''); const r = await ks.createKeystore(b.password, b.secret?.trim() || undefined, b.name); open(r.account); return { address: account.address, mnemonic: r.mnemonic }; },
    'POST unlock': async (b) => { refuseOther(b.address); open(await ks.unlock(b.address, b.password)); return { address: account.address }; },
    'POST lock': async () => {
      if (busy) throw new Error('a transfer is being sent, wait until it is done');
      account = null; quotes.clear();
      if (canRestart && used) { setTimeout(() => process.exit(75), 300); return { restarting: true }; }
      return {};
    },
    'POST balances': async (b) => w.balances(b.network, need().address, (b.tokens ?? []).filter((t) => isAddress(t)).slice(0, 10)),
    'GET price': async () => ({ usd: await w.price() }),
    'GET exit-ip': async () => ({ ip: await w.exitIp() }),
    'POST quote': async (b) => {
      const q = await w.quote(b.network, need().address, b);
      const id = randomUUID();
      quotes.set(id, { ...q, expires: Date.now() + 180_000 });
      return { id, ...q.view };
    },
    'POST send': async (b) => {
      const signer = need();
      const q = quotes.get(b.id);
      quotes.delete(b.id);                       // one quote, one signature
      if (!q || q.expires < Date.now()) throw new Error('this quote has expired, review the transfer again');
      if (busy) throw new Error('another transfer is being sent');
      busy = true;
      try {
        const r = await w.send(q, signer);
        await appendFile(historyFile(), JSON.stringify({ at: new Date().toISOString(), hash: r.hash, network: q.network, ...q.view }) + '\n', { mode: 0o600 }).catch(() => {});
        return r;
      } finally { busy = false; }
    },
    'POST receipt': async (b) => ({ receipt: await w.receipt(b.network, b.hash) }),
  };

  const server = http.createServer(async (req, res) => {
    const reply = (code, body, type = 'application/json') => {
      res.writeHead(code, { 'content-type': `${type}; charset=utf-8`, 'content-security-policy': CSP, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'x-dns-prefetch-control': 'off' });
      res.end(type === 'application/json' ? JSON.stringify(body) : body);
    };
    try {
      const self = `127.0.0.1:${server.address().port}`;
      // Stops DNS rebinding and requests from other web pages
      if (req.headers.host !== self || (req.headers.origin && req.headers.origin !== `http://${self}`)) return reply(403, { error: 'forbidden' });
      const path = new URL(req.url, `http://${self}`).pathname;
      if (req.method === 'GET' && Object.hasOwn(STATIC, path)) { const [f, t] = STATIC[path]; return reply(200, await readFile(new URL(`./public/${f}`, import.meta.url)), t); }
      const given = Buffer.from(String(req.headers['x-token'] ?? '')), want = Buffer.from(token);
      if (given.length !== want.length || !timingSafeEqual(given, want)) return reply(401, { error: 'open the exact link printed in the terminal' });
      process.send?.('page');                    // tells the Windows launcher that a page is open
      const key = `${req.method} ${path.replace('/api/', '')}`;
      if (!Object.hasOwn(api, key)) return reply(404, { error: 'not found' });
      let raw = '';
      for await (const c of req) { raw += c; if (raw.length > 20_000) return reply(413, { error: 'too large' }); }
      reply(200, await api[key](raw ? JSON.parse(raw) : {}));
    } catch (e) { reply(400, { error: explain(e) }); }
  });
  await new Promise((ok, no) => { server.once('error', no); server.listen(port, '127.0.0.1', ok); });
  const url = `http://127.0.0.1:${server.address().port}/#${token}`;
  log(`Wallet page (this computer only): ${url}`);
  log('Joining the Nym mixnet. The page works once it says "Mixnet connected".');
  tunnel({ entry, exit }).then((i) => {
    log(`Mixnet connected in ${(i.setupMs / 1000).toFixed(1)} s${i.exitKey ? ` through exit ${i.exitKey}` : ''}`);
    setInterval(() => heartbeat(NETWORKS['bsc-testnet'].rpc), 45_000).unref();
  }, (e) => log(`${e.message}\nNothing is sent without the mixnet. Restart to try again.`));
  return { server, url, token };
}
