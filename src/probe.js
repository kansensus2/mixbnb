// The "with mixnet" half of the report, in a guarded process.
import { snapshot } from './guard.js';
import { startTunnel, via } from './tunnel.js';
import { TARGETS, measure } from './targets.js';
import { NETWORKS, enableMainnet } from './chains.js';
import { receipt, tokenMoved } from './wallet.js';
import { listWallets } from './keystore.js';

const o = JSON.parse(process.argv[2]);
const out = (x) => process.stdout.write(JSON.stringify(x) + '\n', () => process.exit());
try {
  if (o.mainnet) enableMainnet();
  const tunnel = await startTunnel(o);
  // Each request carries the name of the flow it stands for, so the ledger lists it like the wallet does.
  const byUrl = new Map(TARGETS.map((t) => [t.req[0], t.flow]));
  const measured = await measure((url, init) => via(byUrl.get(url) ?? 'api:ip-echo')(url, init), o.rounds);
  const txs = [];
  const mine = (await listWallets()).map((w) => w.address.toLowerCase());
  for (const item of o.tx ?? []) {
    const [hash, network = o.network] = item.split('@');
    const t = { hash, network };
    try {
      if (!Object.hasOwn(NETWORKS, network)) throw new Error('unknown network');
      const r = await receipt(network, hash);
      if (!r) t.status = 'not found';
      else {
        const { from, to, logs, ...rest } = r;
        Object.assign(t, rest, { own: mine.includes(from.toLowerCase()) });
        if (to?.toLowerCase() === NETWORKS[network].bridge?.to.toLowerCase()) t.bridge = NETWORKS[network].bridge.target;
        t.moved = await tokenMoved(network, { from, logs });
      }
    } catch (e) { t.status ??= 'lookup failed'; t.error = e.message; }
    txs.push(t);
  }
  out({ tunnel, ...measured, txs, guard: snapshot() });
} catch (e) { out({ error: e.message, guard: snapshot() }); }
