// The browser demo behind docs/try. It uses no server of ours and asks for no wallet.
// Every request goes through ask(), which sends it over the Nym mixnet or fails.
import { mixFetch, setupMixTunnel, getTunnelState } from '@nymproject/mix-fetch';
import { encodeFunctionData, erc20Abi, formatUnits, isAddress, keccak256, toHex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

const DIRECTORY = 'https://validator.nymtech.net/api/';
const ECHO = 'https://api.ipify.org';
const MEGAFUEL = 'https://bsc-megafuel-testnet.nodereal.io';
const USDT = '0x337610d27c682E347C9cD60BD4b3b107C9d34dDd';
const NETS = [
  { name: 'BSC testnet', url: 'https://bsc-testnet-dataseed.bnbchain.org' },
  { name: 'opBNB testnet', url: 'https://opbnb-testnet-rpc.bnbchain.org' },
];
const TRIES = 3;
const $ = (id) => document.getElementById(id);
const counts = { mixnet: 0, clearnet: 0, blocked: 0 };
let nodes = [];

// ---- what the page shows -----------------------------------------------------------------
function log(route, host, content) {
  const row = $('flows').insertRow(0), mark = document.createElement('i');
  const cells = [new Date().toLocaleTimeString([], { hour12: false }), { clearnet: 'direct' }[route] ?? route, host, content, '…'].map((t) => { const c = row.insertCell(); c.textContent = t; return c; });
  cells[1].className = mark.className = route;
  if (route !== 'blocked') mark.classList.add('pending');
  $('signal').append(mark);
  $(`n-${route}`).textContent = ++counts[route];
  return (text, failed) => { cells[4].textContent = text; mark.classList.remove('pending'); if (failed) { mark.classList.add('failed'); cells[4].className = 'failed'; } };
}
async function timed(done, work) {
  const t = performance.now();
  try { const r = await work(); done(`${Math.round(performance.now() - t)} ms`); return r; }
  catch (e) { done('failed', true); throw e; }
}
const status = (text, state = '') => { $('status').textContent = text; $('status').className = `status ${state}`; };
const say = (id, text, bad) => { $(id).textContent = text; $(id).classList.toggle('bad', !!bad); };
const why = (e) => String(e?.message ?? e).slice(0, 200);

// ---- requests ------------------------------------------------------------------------------
async function ask(url, body) {
  const { state } = await getTunnelState();
  if (state !== 'ready') { status('Mixnet connection lost. Reload the page.', 'failed'); throw new Error(`the mixnet tunnel is ${state}, so nothing was sent`); }
  return timed(log('mixnet', new URL(url).hostname, body ? [...new Set([body].flat().map((b) => b.method))].join(', ') : 'GET'), async () => {
    const res = await mixFetch(url, {
      signal: AbortSignal.timeout(60_000),
      ...(body && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`${new URL(url).hostname} answered HTTP ${res.status}`);
    return text;
  });
}
async function rpc(url, method, params) {
  const r = JSON.parse(await ask(url, { jsonrpc: '2.0', id: 1, method, params }));
  if (r.error) throw new Error(r.error.message);
  return r.result;
}

// ---- joining the mixnet ----------------------------------------------------------------------
async function readDirectory() {
  const all = [];
  for (let page = 0; page < 50; page++) {
    const { data = [], pagination } = await timed(log('clearnet', new URL(DIRECTORY).hostname, `Nym node list, part ${page + 1}`), async () => {
      const res = await fetch(`${DIRECTORY}v2/nym-nodes/described?page=${page}`);
      if (!res.ok) throw new Error(`the Nym directory answered HTTP ${res.status}`);
      return res.json();
    });
    all.push(...data);
    if (!data.length || all.length >= (pagination?.total ?? 0)) break;
  }
  return all;
}
// A second policy can only take rights away. From here on the browser itself refuses every
// connection except the Nym directory and this one gateway, whatever the page's code tries.
function lock(host, port) {
  const m = document.createElement('meta');
  m.httpEquiv = 'Content-Security-Policy';
  m.content = `connect-src ${DIRECTORY} wss://${host}:${port}`;
  document.head.append(m);
}
const attempt = () => { try { return Number(sessionStorage.getItem('try')) || 0; } catch { return TRIES; } };
const setAttempt = (n) => { try { n ? sessionStorage.setItem('try', n) : sessionStorage.removeItem('try'); } catch { /* private mode: no automatic retry */ } };

async function connect() {
  $('connect').disabled = true;
  status('Reading the Nym node list');
  try {
    nodes = await readDirectory();
    const gateways = nodes.map((n) => n.description).filter((d) => d?.declared_role?.entry && d.mixnet_websockets?.wss_port && /^[a-z0-9.-]+\.[a-z]+$/i.test(d.host_information?.hostname ?? '') && d.host_information?.keys?.ed25519);
    if (!gateways.length) throw new Error('the list has no gateway that a browser can use');
    const g = gateways[crypto.getRandomValues(new Uint32Array(1))[0] % gateways.length];
    const host = g.host_information.hostname, port = g.mixnet_websockets.wss_port;
    lock(host, port);
    $('escape').disabled = false;
    status('Connecting to the mixnet');
    say('joined', `Entry gateway: ${host}. This can take up to a minute.`);
    await timed(log('clearnet', host, 'Encrypted mixnet packets'), () => Promise.race([
      setupMixTunnel({ forceTls: true, clientId: crypto.randomUUID(), preferredGateway: g.host_information.keys.ed25519 }),
      new Promise((_, no) => setTimeout(() => no(new Error('no answer in time')), 75_000)),
    ]));
    setAttempt(0);
    status('Mixnet connected', 'ready');
    say('joined', `Your browser can now contact only two hosts: the Nym directory and your entry gateway, ${host}.`);
    for (const b of document.querySelectorAll('[data-needs-mixnet]')) b.disabled = false;
    $('connect').hidden = true;
    setInterval(() => rpc(NETS[0].url, 'eth_chainId', []).catch(() => {}), 45_000);   // an exit drops quiet clients
  } catch (e) {
    const n = attempt() + 1;
    if (n < TRIES) { setAttempt(n); location.reload(); return; }   // a page can open one tunnel only
    setAttempt(0);
    status('Not connected', 'failed');
    say('joined', `The mixnet did not answer after ${TRIES} gateways (${why(e)}). Nothing was sent another way. Networks that block port 9001 stop this demo.`, true);
    $('connect').hidden = true; $('again').hidden = false;
  }
}

// ---- the checks ----------------------------------------------------------------------------------
async function exitAddress() {
  const ip = (await ask(ECHO)).trim();
  const node = nodes.find((n) => n.description?.host_information?.ip_address?.includes(ip));
  $('ip').textContent = ip;
  say('ip-note', node ? `This is Nym node ${node.node_id}, according to the Nym directory. It is not your address.` : 'This address left the mixnet. The directory does not list it, because some nodes send traffic from another address than the one they announce.');
}
async function balances() {
  const address = $('address').value.trim();
  if (!isAddress(address, { strict: false })) throw new Error('that is not a BNB Chain address');
  const found = await Promise.all(NETS.map(async (n) => `${formatUnits(BigInt(await rpc(n.url, 'eth_getBalance', [address, 'latest'])), 18)} tBNB on ${n.name}`));
  say('balance', found.join('\n'));
}
async function transaction() {
  const key = privateKeyToAccount(generatePrivateKey());          // lives in this tab only, owns nothing
  const call = { to: USDT, data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [key.address, 0n] }) };
  say('tx', 'Asking MegaFuel to pay the fee.');
  const gas = (BigInt(await rpc(NETS[0].url, 'eth_estimateGas', [{ from: key.address, ...call }])) * 12n) / 10n;
  const offer = await rpc(MEGAFUEL, 'pm_isSponsorable', [{ from: key.address, ...call, value: '0x0', gas: toHex(gas) }]);
  if (!offer?.sponsorable) throw new Error('MegaFuel declined to pay the fee just now, so nothing was sent');
  const raw = await key.signTransaction({ type: 'legacy', chainId: 97, nonce: 0, gas, gasPrice: 0n, value: 0n, ...call });
  const hash = keccak256(raw);
  await rpc(MEGAFUEL, 'eth_sendRawTransaction', [raw]);
  say('tx', 'Sent. Waiting for a block.');
  $('hash').textContent = hash; $('explorer').href = `https://testnet.bscscan.com/tx/${hash}`; $('sent').hidden = false;
  for (let i = 0; i < 20; i++) {
    const r = await rpc(NETS[0].url, 'eth_getTransactionReceipt', [hash]).catch(() => null);
    if (r) { say('tx', r.status === '0x1' ? `Confirmed in block ${parseInt(r.blockNumber, 16)}. MegaFuel paid the fee.` : 'The transaction failed on the chain.', r.status !== '0x1'); return; }
    await new Promise((k) => setTimeout(k, 3000));
  }
  say('tx', 'Sent, but no block yet. Look up the hash in a minute.');
}

// Real attempts to reach a BNB Chain node directly. The browser reports each one it refuses.
const TARGET = 'https://bsc-testnet-dataseed.bnbchain.org/';
const inWorker = () => new Promise((res) => {
  const w = new Worker(URL.createObjectURL(new Blob([`addEventListener('securitypolicyviolation',()=>postMessage(true));fetch('${TARGET}?worker').then(()=>postMessage(false),()=>setTimeout(()=>postMessage(false),800))`])));
  w.onmessage = (e) => { w.terminate(); res(e.data); };
  w.onerror = () => { w.terminate(); res(false); };
});
const WAYS = {
  'fetch()': (u) => fetch(u, { mode: 'no-cors' }).catch(() => {}),
  XMLHttpRequest: (u) => { const x = new XMLHttpRequest(); x.open('POST', u); x.send('{}'); },
  WebSocket: (u) => new WebSocket(u.replace('https', 'wss')),
  EventSource: (u) => { const s = new EventSource(u); setTimeout(() => s.close(), 500); },
  sendBeacon: (u) => navigator.sendBeacon(u, '{}'),
  'image address': (u) => { new Image().src = u; },
  'script address': (u) => { const s = document.createElement('script'); s.src = u; document.head.append(s); },
  'frame': (u) => { const f = document.createElement('iframe'); f.hidden = true; f.src = u; document.body.append(f); setTimeout(() => f.remove(), 900); },
  'fetch() in a worker': inWorker,
};
async function escape() {
  $('ways').replaceChildren();
  let stopped = 0;
  for (const [name, go] of Object.entries(WAYS)) {
    const refused = go === inWorker ? await inWorker() : await new Promise((res) => {
      const seen = () => finish(true), finish = (v) => { removeEventListener('securitypolicyviolation', seen); clearTimeout(t); res(v); };
      const t = setTimeout(() => finish(false), 1500);
      addEventListener('securitypolicyviolation', seen);
      try { go(`${TARGET}?${Object.keys(WAYS).indexOf(name)}`); } catch { /* some calls throw as well as report */ }
    });
    if (refused) { stopped++; log('blocked', new URL(TARGET).hostname, name)('refused'); }
    const li = document.createElement('li'); li.className = refused ? 'ok' : 'bad'; li.textContent = `${name}: ${refused ? 'refused by the browser' : 'NOT refused'}`;
    $('ways').append(li);
  }
  say('escape-note', `${stopped} of ${Object.keys(WAYS).length} attempts were refused.`, stopped < Object.keys(WAYS).length);
}

const press = (button, note, work) => $(button).addEventListener('click', async () => {
  $(button).disabled = true;
  if (button !== 'escape') say(note, 'Asking over the mixnet.');
  try { await work(); } catch (e) { say(note, `${why(e)[0].toUpperCase()}${why(e).slice(1)}.`.replace(/\.\.$/, '.'), true); }
  $(button).disabled = false;
});
press('show-ip', 'ip-note', exitAddress);
press('read', 'balance', balances);
press('escape', 'escape-note', escape);
press('send', 'tx', transaction);
$('connect').addEventListener('click', connect);
$('again').addEventListener('click', () => location.reload());
if (attempt()) { say('joined', `That gateway did not answer. Trying another one (${attempt() + 1} of ${TRIES}).`); connect(); }
