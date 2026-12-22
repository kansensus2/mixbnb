// The "with mixnet" half of the report, in a guarded process.
import { snapshot } from './guard.js';
import { startTunnel, via } from './tunnel.js';
import { TARGETS, measure } from './targets.js';
import { NETWORKS } from './chains.js';
import { receipt } from './wallet.js';
import { readKeystore } from './keystore.js';

const o = JSON.parse(process.argv[2]);
const out = (x) => process.stdout.write(JSON.stringify(x) + '\n', () => process.exit());
try {
  const tunnel = await startTunnel(o);
  // Each request carries the name of the flow it stands for, so the ledger lists it like the wallet does.
  const byUrl = new Map(TARGETS.map((t) => [t.req[0], t.flow]));
  const measured = await measure((url, init) => via(byUrl.get(url) ?? 'api:ip-echo')(url, init), o.rounds);
  let tx;
  if (o.tx) {
    if (!Object.hasOwn(NETWORKS, o.network)) throw new Error('unknown network');
    tx = { hash: o.tx, network: o.network, ...(await receipt(o.network, o.tx).then((r) => r ?? { status: 'not found' }).catch((e) => ({ status: 'lookup failed', error: e.message }))) };
  }
  if (tx?.from) { tx.own = tx.from.toLowerCase() === (await readKeystore())?.address.toLowerCase(); delete tx.from; }
  out({ tunnel, ...measured, tx, guard: snapshot() });
} catch (e) { out({ error: e.message, guard: snapshot() }); }
