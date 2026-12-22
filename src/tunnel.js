import { appendFile } from 'node:fs/promises';
import { record } from './guard.js';
import { resolveExit } from './node.js';
import { mixFetch, setupMixTunnel, getTunnelState } from '@nymproject/mix-fetch';

let info = { state: 'off' };
export const tunnelInfo = () => info;

export async function startTunnel({ entry, exit } = {}) {
  const t = performance.now();
  info = { state: 'connecting', entryPinned: !!entry, exitPinned: !!exit };
  try {
    const node = await resolveExit(exit);
    if (node.key) info = { ...info, exitKey: node.key, exitIps: node.ips };
    await setupMixTunnel({
      forceTls: true,                 // the gateway link itself is wss
      preferredGateway: entry,        // node identity key
      preferredIpr: node.address,             // IP packet router address
    });                               // cover traffic and Poisson delays stay at their defaults: on
    info = { ...info, state: 'ready', setupMs: Math.round(performance.now() - t) };
  } catch (e) {
    info = { ...info, state: 'failed', error: e?.message ?? String(e) };
    throw new Error(`mixnet tunnel failed: ${info.error}`);
  }
  return info;
}

/**
 * An exit drops clients that stay quiet, while the client still reports "ready". A small request
 * over the mixnet keeps the session alive and shows whether the exit really answers.
 */
let missed = 0;
export async function heartbeat(url) {
  if (info.state !== 'ready' && info.state !== 'stalled') return;
  try {
    const res = await via('keepalive')(url, {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(40_000),
      body: '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}',
    });
    await res.arrayBuffer();
    missed = 0;
    if (info.state === 'stalled') info = { ...info, state: 'ready' };
  } catch { if (++missed >= 2 && info.state === 'ready') info = { ...info, state: 'stalled' }; }
}

/** The only way the app reaches the internet. Never falls back to clearnet. */
export const via = (flow) => async (input, init) => {
  const url = new URL(typeof input === 'object' && 'url' in input ? input.url : String(input));
  if (url.protocol !== 'https:') throw new Error('refused: plain HTTP is readable at the mixnet exit');
  const state = info.state === 'failed' ? 'failed' : (await getTunnelState()).state;
  if (state !== 'ready') {
    if (info.state === 'ready') info = { ...info, state };
    throw new Error(`mixnet tunnel is ${state}; request not sent`);
  }
  const entry = record({ route: 'mixnet', flow, host: url.hostname, detail: methodsOf(init?.body) ?? init?.method ?? 'GET' });
  const t = performance.now();
  try {
    const res = await mixFetch(input, init);
    entry.status = res.status;
    if (!res.ok) { entry.error = `HTTP ${res.status}`; logFailure(entry, (await res.clone().text()).slice(0, 200)); }
    return res;
  } catch (e) {
    entry.error = e?.message ?? String(e);
    logFailure(entry);
    throw e;
  } finally { entry.ms = Math.round(performance.now() - t); }
};

function methodsOf(body) {
  if (typeof body !== 'string') return undefined;
  try { return [...new Set([JSON.parse(body)].flat().map((r) => r.method))].join(', ') || undefined; } catch { return undefined; }
}

// Local file for troubleshooting: host, method and reason. No addresses, no request bodies.
function logFailure({ at, flow, host, detail, error }, answer = '') {
  const clean = answer.replace(/0x[0-9a-fA-F]{40,}/g, '0x…');
  appendFile('wallet-errors.log', JSON.stringify({ at, flow, host, detail, error, answer: clean }) + '\n').catch(() => {});
}
