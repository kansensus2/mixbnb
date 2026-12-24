const $ = (id) => document.getElementById(id);
const token = location.hash.slice(1);
history.replaceState(null, '', '/#' + token);
const api = async (method, path, body) => {
  const r = await fetch('/api/' + path, { method, headers: { 'x-token': token, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error);
  return j;
};
const show = (id, on) => { $(id).hidden = !on; };
const run = (fn) => async (ev) => {
  ev?.preventDefault?.();
  const b = ev?.submitter ?? (ev?.currentTarget?.tagName === 'BUTTON' ? ev.currentTarget : null);
  $('error').textContent = '';
  if (b) b.disabled = true;
  try { await fn(ev); } catch (e) { $('error').textContent = e.message; } finally { if (b) b.disabled = false; }
};
let state, quoteId, ready = false, loaded = false, sending = 0;

function render() {
  const t = state.tunnel;
  $('tunnel').textContent = { off: 'Starting', connecting: 'Joining the mixnet', ready: 'Mixnet connected', failed: 'Mixnet failed: nothing is sent', stalled: 'Exit not answering: restart the wallet' }[t.state] ?? `Mixnet ${t.state}: nothing is sent`;
  $('tunnel').className = 'pill ' + (t.state === 'ready' ? 'ready' : /off|connecting/.test(t.state) ? '' : 'failed');
  $('tunnel').title = t.error ?? '';
  ready = t.state === 'ready';
  $('exit').disabled = !ready;
  const phrase = !$('phrase').hidden;
  show('gate', !state.unlocked && !phrase); show('wallet', state.unlocked && !phrase); show('lock', state.unlocked);
  const fresh = !state.address;
  $('gate-title').textContent = fresh ? 'Create a wallet' : 'Unlock your wallet';
  $('gate-text').textContent = fresh ? 'Choose a password of at least 10 characters. It encrypts the key on this computer.' : state.address;
  $('gate-go').textContent = fresh ? 'Create wallet' : 'Unlock';
  show('secret-row', fresh);
  if ($('review').hidden) showBridge();
  $('address').textContent = state.address ?? '';
  if (!$('network').options.length) for (const n of state.networks) $('network').add(new Option(n.label + (n.testnet ? '' : ' (real funds)'), n.id));
  if (state.unlocked && ready && !loaded && !phrase) { loaded = true; run(balances)(); }
}
async function refreshState() { state = await api('GET', 'state'); render(); }

async function balances() {
  const network = $('network').value;
  $('native').textContent = 'Loading…'; $('usd').textContent = ''; $('tokens').replaceChildren();
  let b;
  try { b = await api('POST', 'balances', { network }); } catch (e) { $('native').textContent = 'Not loaded'; throw e; }
  if (network !== $('network').value) return;
  $('native').textContent = `${b.native.amount} ${b.native.symbol}`;
  $('asset').replaceChildren(new Option(b.native.symbol, ''));
  for (const t of b.tokens) {
    const li = document.createElement('li');
    li.textContent = t.error ? `${t.address}: ${t.error}` : `${t.amount} ${t.symbol}`;
    $('tokens').append(li);
    if (!t.error) $('asset').add(new Option(t.symbol, t.address));
  }
  if (!state.networks.find((n) => n.id === network).testnet) api('GET', 'price').then((p) => { if (network === $('network').value) $('usd').textContent = `about $${(p.usd * Number(b.native.amount)).toFixed(2)}`; }, () => { $('usd').textContent = 'Price not available'; });
}

$('gate-form').onsubmit = run(async () => {
  const password = $('pw').value;
  if (state.address) await api('POST', 'unlock', { password });
  else {
    const r = await api('POST', 'create', { password, secret: $('secret').value });
    if (r.mnemonic) { $('words').replaceChildren(...r.mnemonic.split(' ').map((w) => Object.assign(document.createElement('li'), { textContent: w }))); show('phrase', true); }
  }
  $('pw').value = $('secret').value = '';
  await refreshState();
});
$('phrase-ok').onclick = () => { $('words').replaceChildren(); show('phrase', false); render(); };
$('lock').onclick = run(async () => { await api('POST', 'lock', {}); loaded = false; closeReview(); show('sent', false); await refreshState(); });
$('copy').onclick = run(() => navigator.clipboard.writeText(state.address));
$('refresh').onclick = run(balances);
$('network').onchange = () => { closeReview(); run(balances)(); };
$('exit').onclick = run(async () => { $('exit').textContent = 'Asking…'; try { $('exit').textContent = `Exit IP ${(await api('GET', 'exit-ip')).ip}`; } catch (e) { $('exit').textContent = 'Show exit IP'; throw e; } });

const bridgeOf = () => state.networks.find((n) => n.id === $('network').value)?.bridge;
function showBridge() { const b = bridgeOf(); show('bridge', !!b); if (b) $('bridge-title').textContent = `Move tBNB to ${b}`; }
function closeReview() { quoteId = null; show('review', false); show('send', true); showBridge(); }
$('cancel').onclick = closeReview;
$('send').onsubmit = run(async () => {
  show('sent', false);
  const q = await api('POST', 'quote', { network: $('network').value, to: $('to').value.trim(), amount: $('amount').value.trim(), tokenAddress: $('custom').value.trim() || $('asset').value || undefined, gasless: $('gasless').checked });
  review(q, $('gasless').checked);
});
$('bridge').onsubmit = run(async () => {
  show('sent', false);
  review(await api('POST', 'quote', { network: $('network').value, amount: $('bridge-amount').value.trim(), bridge: true }), false);
});
function review(q, wantedGasless) {
  quoteId = q.id;
  const rows = [['Network', q.network + (q.testnet ? '' : ', real funds')], ...(q.bridgeTo ? [['Arrives on', `${q.bridgeTo}, at your own address, usually within minutes`], ['Bridge contract', q.to]] : [['To', q.to]]), ['Amount', `${q.amount} ${q.asset}`],
    ['Network fee', q.sponsored ? `0, paid by ${q.sponsor ?? 'a MegaFuel sponsor'}` : `about ${q.fee} ${q.feeSymbol}`],
    ...(!q.sponsored && wantedGasless ? [['MegaFuel', q.sponsorNote ? 'Not available, you pay the fee' : 'Does not cover this transfer, you pay the fee']] : [])];
  $('facts').replaceChildren(...rows.flatMap(([k, v]) => [Object.assign(document.createElement('dt'), { textContent: k }), Object.assign(document.createElement('dd'), { textContent: v })]));
  show('send', false); show('bridge', false); show('review', true);
}
$('confirm').onclick = run(async () => {
  const id = quoteId, network = $('network').value, job = ++sending;
  let r;
  try { r = await api('POST', 'send', { id }); } finally { closeReview(); }
  $('amount').value = $('bridge-amount').value = '';
  const line = (t) => Object.assign(document.createElement('p'), { textContent: t });
  const status = line(r.uncertain ?? 'Sent. Waiting for a block…');
  $('sent').replaceChildren(status, Object.assign(document.createElement('code'), { textContent: r.hash }));
  show('sent', true);
  for (let i = 0; i < 20 && job === sending; i++) {
    await new Promise((k) => setTimeout(k, 4000));
    const x = await api('POST', 'receipt', { network, hash: r.hash }).catch(() => null);
    if (x?.receipt) { status.textContent = `${x.receipt.status === 'success' ? 'Confirmed' : 'Failed on chain'} in block ${x.receipt.block}`; return balances(); }
  }
  if (job === sending) status.textContent = 'Not in a block yet. Keep this hash and check again later.';
});

async function traffic() {
  const f = await api('GET', 'flows');
  $('n-mix').textContent = f.totals.mixnet; $('n-clear').textContent = f.totals.clearnet; $('n-block').textContent = f.totals.blocked;
  const rows = [...f.flows, ...f.blocked.map((b) => ({ ...b, route: 'blocked', host: b.target, detail: b.layer }))].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 100);
  $('flows').replaceChildren(...rows.map((x) => {
    const tr = document.createElement('tr');
    [new Date(x.at).toLocaleTimeString(), x.route === 'clearnet' ? 'direct' : x.route, x.host, x.detail, x.error ? `failed: ${x.error}` : x.ms == null ? '' : `${x.ms} ms`].forEach((v, i) => { const td = tr.insertCell(); td.textContent = v; if (i === 1) td.className = x.route; });
    return tr;
  }));
}
const loop = async () => { try { await refreshState(); await traffic(); } catch (e) { $('tunnel').textContent = 'Wallet process not reachable'; $('tunnel').className = 'pill failed'; if (!state) $('error').textContent = e.message; } setTimeout(loop, 2000); };
loop();
