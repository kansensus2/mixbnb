// TEST ONLY. Replaces the Nym package with an in-process stub, so tests need no network.
// Loaded with --import; nothing in src/ refers to it.
import { registerHooks } from 'node:module';
const src = `
import { parseTransaction, recoverTransactionAddress, keccak256, encodeFunctionResult, erc20Abi } from 'viem';
const S = globalThis.__fake = { state: 'connecting', sent: [], sponsor: false, balance: 10n ** 18n, urls: [], loseReply: false, noBatch: 0, dead: null };
export const setupMixTunnel = async () => { S.state = 'ready'; };
export const disconnectMixTunnel = async () => { S.state = 'shutdown'; };
export const getTunnelState = async () => ({ state: S.state });
const h = (n) => '0x' + BigInt(n).toString(16);
const call = async (r) => {
  const p = r.params;
  switch (r.method) {
    case 'eth_getBalance': return h(S.balance);
    case 'eth_getTransactionCount': return h(S.sent.length);
    case 'eth_gasPrice': return h(10n ** 9n);
    case 'eth_estimateGas': return h(S.contractGas || (p[0].data ? 50000 : 21000));
    case 'eth_chainId': return h(97);
    case 'eth_blockNumber': return h(100);
    case 'pm_isSponsorable': return { sponsorable: S.sponsor, sponsorName: 'Test sponsor' };
    case 'eth_call': { const f = { '0x95d89b41': ['symbol', 'USDT'], '0x313ce567': ['decimals', 18], '0x70a08231': ['balanceOf', 5n * 10n ** 18n] }[p[0].data.slice(0, 10)]; return encodeFunctionResult({ abi: erc20Abi, functionName: f[0], result: f[1] }); }
    case 'eth_sendRawTransaction': { const hash = keccak256(p[0]); S.sent.push({ tx: parseTransaction(p[0]), from: await recoverTransactionAddress({ serializedTransaction: p[0] }), hash }); if (S.loseReply) throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }); return hash; }
    case 'eth_getTransactionReceipt': return S.sent.some((x) => x.hash === p[0]) ? { status: '0x1', blockNumber: '0x65', gasUsed: '0x5208', effectiveGasPrice: '0x0', from: S.sent.find((x) => x.hash === p[0]).from } : null;
  }
  throw new Error('unexpected ' + r.method);
};
export const mixFetch = async (u, init) => {
  const url = String(u); S.urls.push(url);
  if (url.includes('ipify') || url.includes('icanhazip')) return new Response('198.51.100.7\\n');
  if (url.includes('ticker')) return new Response('{"price":"600.5"}');
  const b = JSON.parse(init.body);
  if (S.dead && url.startsWith(S.dead)) throw new Error('connection refused by exit');
  if (S.noBatch && Array.isArray(b)) return new Response('batch not allowed', { status: S.noBatch });
  const one = async (r) => ({ jsonrpc: '2.0', id: r.id, result: await call(r) });
  return Response.json(Array.isArray(b) ? await Promise.all(b.map(one)) : await one(b));
};`;
registerHooks({
  resolve: (s, c, next) => (s === '@nymproject/mix-fetch' ? { url: new URL('./fake-nym-module.js', import.meta.url).href, shortCircuit: true, format: 'module' } : next(s, c)),
  load: (u, c, next) => (u.endsWith('/fake-nym-module.js') ? { format: 'module', source: src, shortCircuit: true } : next(u, c)),
});
