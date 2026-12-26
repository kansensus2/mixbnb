import { createPublicClient, http, erc20Abi, parseEventLogs, encodeFunctionData, formatUnits, getAddress, isAddress, keccak256, parseUnits, toHex } from 'viem';
import { available, PRICE_URL, ECHO_URLS, NETWORKS } from './chains.js';
import { via } from './tunnel.js';
import { rpcFetch } from './rpc.js';

const TIMEOUT = 60_000;
const clients = new Map();
export const net = (name) => { const n = Object.hasOwn(NETWORKS, name) && NETWORKS[name]; if (!n) throw new Error('unknown network'); if (!available().some(([id]) => id === name)) throw new Error('networks with real funds are off, start with --mainnet to use them'); return n; };

export function client(name) {
  if (!clients.has(name)) {
    const n = net(name);
    clients.set(name, createPublicClient({
      chain: n.chain,
      // batch: parallel reads travel as one request, so they cost one mixnet round trip
      transport: http(n.rpc, { fetchFn: rpcFetch(name, [n.rpc, n.rpc2]), timeout: 90_000, retryCount: 0, batch: { wait: 10 } }),
    }));
  }
  return clients.get(name);
}

const token = async (c, address, owner) => {
  const r = (functionName, args) => c.readContract({ address, abi: erc20Abi, functionName, args });
  const [symbol, decimals, raw] = await Promise.all([r('symbol'), r('decimals'), r('balanceOf', [owner])]);
  return { address, symbol: symbol.slice(0, 16), decimals, raw };
};

export async function balances(name, owner, extraTokens = []) {
  const n = net(name), c = client(name);
  const list = [...new Set([...n.tokens, ...extraTokens].map((a) => getAddress(a)))];
  const [native, ...tokens] = await Promise.all([
    c.getBalance({ address: owner }),
    ...list.map((a) => token(c, a, owner).catch(() => ({ address: a, error: 'not a readable BEP-20 token' }))),
  ]);
  return {
    native: { symbol: n.symbol, amount: formatUnits(native, 18) },
    tokens: tokens.map((t) => (t.error ? t : { address: t.address, symbol: t.symbol, amount: formatUnits(t.raw, t.decimals) })),
  };
}

export async function price() {
  const res = await via('api:price')(PRICE_URL, { signal: AbortSignal.timeout(TIMEOUT) });
  if (!res.ok) throw new Error(`price service returned ${res.status}`);
  return Number((await res.json()).price);
}

export async function exitIp(url = ECHO_URLS[0]) {
  const res = await via('api:ip-echo')(url, { signal: AbortSignal.timeout(TIMEOUT) });
  const ip = (await res.text()).trim();
  if (!res.ok || !/^[0-9a-f.:]{3,45}$/i.test(ip)) throw new Error(`unexpected answer from ${new URL(url).hostname}`);
  return ip;
}

// ---- MegaFuel (BNB Chain EOA paymaster) ----
async function paymaster(name, method, params) {
  const res = await via(`megafuel:${name}`)(net(name).megafuel, {
    method: 'POST', signal: AbortSignal.timeout(TIMEOUT),
    headers: { 'content-type': 'application/json', 'user-agent': 'mixbnb/0.3.0' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const json = await res.json();
  if (json.error) throw new Error(`MegaFuel: ${json.error.message}`);
  return json.result;
}
export async function isSponsorable(name, tx) {
  const r = await paymaster(name, 'pm_isSponsorable', [{ from: tx.from, to: tx.to, value: toHex(tx.value), data: tx.data ?? '0x', gas: toHex(tx.gas) }]);
  return { ok: Boolean(r?.sponsorable ?? r?.Sponsorable), sponsor: r?.sponsorName || r?.policyName || r?.SponsorPolicy || undefined };
}

/** Build and price a transfer. Nothing is signed or broadcast here. */
export async function quote(name, from, { to, amount, tokenAddress, gasless = true, bridge = false }) {
  const n = net(name), c = client(name);
  if (bridge) {
    if (!n.bridge) throw new Error('moving to opBNB is available on BSC testnet only');
    to = n.bridge.to; tokenAddress = undefined; gasless = false;
  }
  if (!isAddress(to ?? '')) throw new Error('recipient address is not valid');
  if (!/^\d+(\.\d+)?$/.test(String(amount))) throw new Error('amount is not a number');
  to = getAddress(to);
  let call, asset;
  const reads = [c.getTransactionCount({ address: from, blockTag: 'pending' }), c.getGasPrice(), c.getBalance({ address: from })];
  let nonce, gasPrice, native;
  if (tokenAddress) {
    if (!isAddress(tokenAddress)) throw new Error('token address is not valid');
    const [a, b, d, t] = await Promise.all([...reads, token(c, getAddress(tokenAddress), from)]);
    [nonce, gasPrice, native] = [a, b, d];
    const units = exact(amount, t.decimals);
    if (units > t.raw) throw new Error(`not enough ${t.symbol}`);
    asset = t.symbol;
    call = { to: t.address, value: 0n, data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [to, units] }) };
  } else {
    [nonce, gasPrice, native] = await Promise.all(reads);
    asset = n.symbol;
    call = { to, value: exact(amount, 18), data: undefined };
    if (call.value > native) throw new Error(`not enough ${n.symbol}`);
  }
  const estimated = await c.estimateGas({ account: from, ...call });
  // A plain transfer costs exactly 21000. Contracts can need more by the time the block is made.
  const gas = estimated === 21000n ? estimated : (estimated * (bridge ? 15n : 12n)) / 10n;

  let sponsored = { ok: false };
  if (gasless) sponsored = await isSponsorable(name, { from, ...call, gas }).catch((e) => ({ ok: false, note: e.message }));
  if (sponsored.ok) gasPrice = 0n;
  const fee = gas * gasPrice;
  if (call.value + fee > native) throw new Error(`not enough ${n.symbol} for the network fee (${formatUnits(fee, 18)})`);
  return {
    network: name, sponsored: sponsored.ok,
    tx: { chainId: n.chain.id, type: 'legacy', nonce, gas, gasPrice, ...call },
    view: {
      network: n.label, testnet: n.testnet, to, bridgeTo: bridge ? net(n.bridge.target).label : undefined, amount: String(amount), asset,
      fee: sponsored.ok ? '0' : formatUnits(fee, 18), feeSymbol: n.symbol,
      sponsored: sponsored.ok, sponsor: sponsored.sponsor, sponsorNote: sponsored.note,
    },
  };
}
const exact = (amount, decimals) => {
  if ((String(amount).split('.')[1] ?? '').length > decimals) throw new Error(`at most ${decimals} decimal places`);
  const v = parseUnits(String(amount), decimals);
  if (v <= 0n) throw new Error('amount must be above zero');
  return v;
};

/** Sign locally, broadcast over the mixnet. */
export async function send(q, account) {
  const raw = await account.signTransaction(q.tx);
  const hash = keccak256(raw);          // known before broadcast, so a lost reply does not lose the transaction
  try {
    if (q.sponsored) await paymaster(q.network, 'eth_sendRawTransaction', [raw]);
    else await client(q.network).sendRawTransaction({ serializedTransaction: raw });
  } catch (e) {
    const msg = e?.shortMessage ?? e?.message ?? String(e);
    const text = `${msg} ${e?.details ?? ''}`;
    if (/already known|already exists/i.test(text)) return { hash };
    if (/timed? ?out|aborted|took too long/i.test(text)) return { hash, uncertain: 'No reply in time. The transaction may still have been sent: check this hash before you retry.' };
    throw new Error(`not accepted: ${msg}`);
  }
  return { hash };
}

export async function receipt(name, hash) {
  if (!/^0x[0-9a-f]{64}$/i.test(hash)) throw new Error('not a transaction hash');
  const r = await client(name).request({ method: 'eth_getTransactionReceipt', params: [hash] });
  return r && { status: r.status === '0x1' ? 'success' : 'reverted', block: Number(r.blockNumber), gasUsed: Number(r.gasUsed), effectiveGasPrice: r.effectiveGasPrice, from: r.from, to: r.to, logs: r.logs ?? [] };
}

/** What a transaction moved, read from its BEP-20 Transfer event. Null if it has none. */
export async function tokenMoved(name, { from, logs }) {
  const [e] = parseEventLogs({ abi: erc20Abi, eventName: 'Transfer', logs }).filter((l) => l.args.from.toLowerCase() === from.toLowerCase());
  if (!e) return null;
  const read = (functionName) => client(name).readContract({ address: e.address, abi: erc20Abi, functionName });
  const [symbol, decimals] = await Promise.all([read('symbol'), read('decimals')]);
  return { symbol: symbol.slice(0, 16), amount: formatUnits(e.args.value, decimals), token: e.address };
}
