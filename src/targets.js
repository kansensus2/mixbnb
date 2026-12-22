// The same requests, run over the mixnet by probe.js and directly by baseline.js.
// They read a burn address, never yours: the direct run would otherwise tie your IP to it.
import { NETWORKS, PRICE_URL, ECHO_URLS } from './chains.js';
export const BURN = '0x000000000000000000000000000000000000dEaD';
const rpc = (url, method, params) => [url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }];
const okRpc = (t) => { const j = JSON.parse(t); if (j.error) throw new Error(`RPC error: ${j.error.message}`); return j.result; };
export const TARGETS = [
  { name: 'BSC testnet RPC: eth_getBalance', flow: 'rpc:bsc-testnet', req: rpc(NETWORKS['bsc-testnet'].rpc, 'eth_getBalance', [BURN, 'latest']), read: okRpc },
  { name: 'opBNB testnet RPC: eth_blockNumber', flow: 'rpc:opbnb-testnet', req: rpc(NETWORKS['opbnb-testnet'].rpc, 'eth_blockNumber', []), read: okRpc },
  { name: 'MegaFuel: pm_isSponsorable', flow: 'megafuel:bsc-testnet', req: rpc(NETWORKS['bsc-testnet'].megafuel, 'pm_isSponsorable', [{ from: BURN, to: BURN, value: '0x0', data: '0x', gas: '0x5208' }]), read: okRpc },
  { name: 'Price API: BNBUSDT', flow: 'api:price', req: [PRICE_URL, {}], read: (t) => { const p = Number(JSON.parse(t).price); if (!(p > 0)) throw new Error('no price'); return p; } },
];
export const ECHOES = ECHO_URLS;

export async function measure(fetcher, rounds) {
  const one = async (url, init, read) => {
    const t = performance.now();
    const res = await fetcher(url, { ...init, signal: AbortSignal.timeout(60_000) });
    const text = await res.text();
    const ms = Math.round(performance.now() - t);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    read(text);
    return ms;
  };
  const latency = [];
  for (const { name, flow, req, read } of TARGETS) {
    const r = { name, flow, cold: null, warm: [], errors: [] };
    for (let i = 0; i <= rounds; i++) {
      try { const ms = await one(...req, read); if (i === 0) r.cold = ms; else r.warm.push(ms); } catch (e) { r.errors.push(e?.cause?.code ?? e.message); }
    }
    latency.push(r);
  }
  const echo = [];
  for (const url of ECHOES) {
    try {
      const ip = (await (await fetcher(url, { signal: AbortSignal.timeout(60_000) })).text()).trim();
      if (!/^[0-9a-f.:]{3,45}$/i.test(ip)) throw new Error('unexpected answer');
      echo.push({ service: new URL(url).hostname, ip });
    } catch (e) { echo.push({ service: new URL(url).hostname, error: e?.cause?.code ?? e.message }); }
  }
  return { latency, echo };
}
