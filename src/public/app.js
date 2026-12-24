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
let state, quoteId, ready = false, loaded = false, sending = 0, mode = 'send';
const el = (tag, textContent, className) => Object.assign(document.createElement(tag), { textContent, ...(className && { className }) });
/** Shown to six decimals, rounded down. The exact amount is in the tooltip. */
const short = (amount) => { const [i, f = ''] = amount.split('.'); const d = f.slice(0, 6).replace(/0+$/, ''); return i === '0' && !d && /[1-9]/.test(f) ? 'under 0.000001' : i.replace(/\B(?=(\d{3})+$)/g, ',') + (d && `.${d}`); };

function render() {
  const t = state.tunnel;
  $('tunnel').textContent = { off: 'Starting', connecting: 'Joining the mixnet', ready: 'Mixnet connected', failed: 'Mixnet failed: nothing is sent', stalled: 'Exit not answering: restart the wallet' }[t.state] ?? `Mixnet ${t.state}: nothing is sent`;
  $('tunnel').className = 'status ' + (t.state === 'ready' ? 'ready' : /off|connecting/.test(t.state) ? '' : 'failed');
  $('tunnel').title = t.error ?? '';
  ready = t.state === 'ready';
  $('exit').disabled = !ready;
  const phrase = !$('phrase').hidden;
  show('gate', !state.unlocked && !phrase); show('wallet', state.unlocked && !phrase); show('lock', state.unlocked);
  if (!state.unlocked) renderGate();
  $('wallet-name').textContent = state.wallets.find((w) => w.address === state.address)?.name ?? 'Your address';
  if ($('review').hidden) showMode();
  $('address').textContent = state.address ?? '';
  if (!$('network').options.length) for (const n of state.networks) {
    const name = n.label + (n.testnet ? '' : ' (real funds)');
    $('network').add(new Option(name, n.id));
    const b = el('button', name, 'tab');
    b.onclick = () => { if ($('network').value === n.id) return; $('network').value = n.id; mode = 'send'; closeReview(); show('sent', false); markNetwork(); run(balances)(); };
    $('networks').append(b);
  }
  markNetwork();
  if (state.unlocked && ready && !loaded && !phrase) { loaded = true; run(balances)(); }
}
const markNetwork = () => [...$('networks').children].forEach((b, i) => b.setAttribute('aria-pressed', i === $('network').selectedIndex));
let gate = 'open', chosen = null, restarting = false;
function renderGate() {
  if (!state.wallets.length && gate === 'open') gate = 'create';
  $('gate-title').textContent = { open: state.wallets.length > 1 ? 'Choose a wallet' : 'Unlock your wallet', create: 'Create a wallet', import: 'Import a wallet' }[gate];
  $('gate-text').textContent = { open: '', create: 'The password encrypts the key on this computer. You will get 12 words to write down.', import: 'Enter 12 or 24 words, or a private key. From words, mixbnb uses the first address. It has not been audited, so do not import a wallet that holds much.' }[gate];
  show('gate-text', gate !== 'open'); show('open-form', gate === 'open'); show('new-form', gate !== 'open'); show('secret-row', gate === 'import');
  $('secret').required = gate === 'import';
  $('new-go').textContent = gate === 'import' ? 'Import wallet' : 'Create wallet';
  $('name').placeholder = `Wallet ${state.wallets.length + 1}`;
  show('to-create', gate !== 'create'); show('to-import', gate !== 'import'); show('to-open', gate !== 'open' && state.wallets.length > 0);
  if (!state.wallets.some((w) => w.address === chosen)) chosen = (state.wallets.find((w) => w.address === (state.last ?? remembered())) ?? state.wallets[0])?.address ?? null;
  const key = JSON.stringify([state.wallets, chosen]);
  if ($('wallets').dataset.key === key) return;      // unchanged: keep focus where it is
  const focused = $('wallets').contains(document.activeElement);
  $('wallets').dataset.key = key;
  $('wallets').replaceChildren(...state.wallets.map((w) => {
    const row = el('label', ''), input = Object.assign(document.createElement('input'), { type: 'radio', name: 'wallet', checked: w.address === chosen });
    input.onchange = () => { chosen = w.address; renderGate(); };
    row.append(input, el('b', w.name), el('code', `${w.address.slice(0, 8)}…${w.address.slice(-6)}`));
    row.title = w.address;
    return row;
  }));
  if (focused) $('wallets').querySelector(':checked')?.focus();
}
const remembered = () => { try { return localStorage.getItem('wallet'); } catch { return null; } };
const setGate = (g) => () => { gate = g; $('error').textContent = ''; $('pw').value = $('new-pw').value = $('secret').value = $('name').value = ''; renderGate(); };
$('to-create').onclick = setGate('create'); $('to-import').onclick = setGate('import'); $('to-open').onclick = setGate('open');
async function refreshState() { state = await api('GET', 'state'); restarting = false; render(); }

async function balances() {
  const network = $('network').value;
  $('native').textContent = 'Loading…'; $('symbol').textContent = $('usd').textContent = ''; $('tokens').replaceChildren();
  let b;
  try { b = await api('POST', 'balances', { network }); } catch (e) { $('native').textContent = 'Not loaded'; throw e; }
  if (network !== $('network').value) return;
  $('native').textContent = short(b.native.amount); $('native').title = b.native.amount; $('symbol').textContent = b.native.symbol;
  $('asset').replaceChildren(new Option(b.native.symbol, ''));
  for (const t of b.tokens) {
    const li = document.createElement('li');
    li.append(el('b', t.error ? t.address : t.symbol), Object.assign(el('span', t.error ?? short(t.amount)), { title: t.amount ?? '' }));
    $('tokens').append(li);
    if (!t.error) $('asset').add(new Option(t.symbol, t.address));
  }
  if (!state.networks.find((n) => n.id === network).testnet) api('GET', 'price').then((p) => { if (network === $('network').value) $('usd').textContent = `about $${(p.usd * Number(b.native.amount)).toFixed(2)}`; }, () => { $('usd').textContent = 'Price not available'; });
}

const entered = async (address) => { try { localStorage.setItem('wallet', address); } catch { /* only a convenience */ } setGate('open')(); await refreshState(); };
$('open-form').onsubmit = run(async () => entered((await api('POST', 'unlock', { address: chosen, password: $('pw').value })).address));
$('new-form').onsubmit = run(async () => {
  const r = await api('POST', 'create', { password: $('new-pw').value, name: $('name').value, secret: gate === 'import' ? $('secret').value : undefined });
  if (r.mnemonic) { $('words').replaceChildren(...r.mnemonic.split(' ').map((w) => el('li', w))); show('phrase', true); }
  await entered(r.address);
});
$('phrase-ok').onclick = () => { $('words').replaceChildren(); show('phrase', false); render(); };
const lock = run(async () => {
  const r = await api('POST', 'lock', {});
  sending++; loaded = false; closeReview(); show('sent', false);
  for (const id of ['to', 'amount', 'custom', 'bridge-amount']) $(id).value = '';
  $('native').textContent = '–'; $('symbol').textContent = $('usd').textContent = ''; $('tokens').replaceChildren(); $('exit').textContent = 'Show exit IP';
  if (r.restarting) { restarting = true; state = { ...state, unlocked: false, address: null, tunnel: { state: 'connecting' } }; render(); } else await refreshState();
});
$('lock').onclick = lock; $('switch').onclick = lock;
$('copy').onclick = run(() => navigator.clipboard.writeText(state.address));
$('refresh').onclick = run(balances);
$('exit').onclick = run(async () => { $('exit').textContent = 'Asking…'; try { $('exit').textContent = `Exit IP ${(await api('GET', 'exit-ip')).ip}`; } catch (e) { $('exit').textContent = 'Show exit IP'; throw e; } });

const bridgeOf = () => state.networks.find((n) => n.id === $('network').value)?.bridge;
function showMode() {
  const b = bridgeOf();
  if (!b) mode = 'send';
  show('modes', true); show('mode-bridge', !!b);
  $('mode-bridge').textContent = `Move to ${b}`;
  $('bridge-text').textContent = `Moves tBNB from this network to your own address on ${b}, through the official bridge contract.`;
  for (const m of ['send', 'bridge']) { show(m, m === mode); $(`mode-${m}`).setAttribute('aria-pressed', m === mode); }
}
for (const m of ['send', 'bridge']) $(`mode-${m}`).onclick = () => { mode = m; show('sent', false); showMode(); };
function closeReview() { quoteId = null; show('review', false); showMode(); }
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
  $('facts').replaceChildren(...rows.flatMap(([k, v]) => [el('dt', k), el('dd', v, /^0x/.test(v) ? 'address' : /^0, paid/.test(v) ? 'free' : '')]));
  show('modes', false); show('send', false); show('bridge', false); show('review', true);
}
$('confirm').onclick = run(async () => {
  const id = quoteId, network = $('network').value, job = ++sending;
  let r;
  try { r = await api('POST', 'send', { id }); } finally { closeReview(); }
  $('amount').value = $('bridge-amount').value = '';
  const status = el('p', r.uncertain ?? 'Sent. Waiting for a block…');
  $('sent').replaceChildren(status, el('code', r.hash));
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
  drawSignal(rows.slice(0, 70).reverse());
  $('flows').replaceChildren(...rows.map((x) => {
    const tr = document.createElement('tr');
    [new Date(x.at).toLocaleTimeString(), x.route === 'clearnet' ? 'direct' : x.route, x.host, x.detail, x.error ? `failed: ${x.error}` : x.ms == null ? '' : `${x.ms} ms`].forEach((v, i) => { const td = tr.insertCell(); td.textContent = v; if (i === 1) td.className = x.route; });
    return tr;
  }));
}
/** One mark for each request. A longer mark took longer. */
function drawSignal(rows) {
  $('signal').replaceChildren(...rows.map((x) => {
    const i = el('i', '', x.route === 'blocked' ? 'blocked' : x.error ? 'failed' : x.ms == null && x.route === 'mixnet' ? 'pending' : x.route);
    i.style.width = `${x.route === 'blocked' ? 4 : Math.round(Math.min(64, 5 + Math.sqrt(x.ms ?? 100) * 0.7))}px`;
    return i;
  }));
}
const loop = async () => { try { await refreshState(); await traffic(); } catch (e) { $('tunnel').textContent = restarting ? 'Starting a new mixnet session' : 'Wallet process not reachable'; $('tunnel').className = restarting ? 'status' : 'status failed'; if (!state) $('error').textContent = e.message; } setTimeout(loop, 2000); };
loop();
