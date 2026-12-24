#!/usr/bin/env node
import { parseArgs } from 'node:util';

const HELP = `mixbnb: a BNB Chain wallet that uses the Nym mixnet, or no network at all

  node src/cli.js ui       start the wallet page on this computer
  node src/cli.js check    test that bypass attempts are blocked (no internet needed)
  node src/cli.js report   measure routing and write report/ROUTING-REPORT.md

Options
  --entry <identity key>   use this Nym entry gateway        (or NYM_ENTRY)
  --exit <identity key>    use this Nym exit gateway         (or NYM_EXIT)
  --port <n>               page port, default 8787
  --mainnet                also show networks with real funds; the wallet is not audited
  --exit-ip <ip>           report: IP that echo services should see
  --rounds <n>             report: requests per flow, default 5
  --tx <hash>              report: include this transaction; repeat for more.
                           Add @opbnb-testnet for another network
  --network <name>         report: network of --tx, default bsc-testnet`;
try {
  const { values: o, positionals: [cmd = 'help'] } = parseArgs({ allowPositionals: true, options: Object.fromEntries(['entry', 'exit', 'port', 'exit-ip', 'rounds', 'tx', 'network'].map((k) => [k, { type: 'string', multiple: k === 'tx' }]).concat([['mainnet', { type: 'boolean' }]])) });
  const nodes = { entry: o.entry ?? process.env.NYM_ENTRY, exit: o.exit ?? process.env.NYM_EXIT };
  if (cmd === 'ui') {
    await import('./guard.js');       // before anything that can open a connection
    if (o.mainnet) (await import('./chains.js')).enableMainnet();
    await (await import('./server.js')).serve({ ...nodes, port: Number(o.port ?? 8787) });
  } else if (cmd === 'check') {
    const r = await (await import('./check.js')).bypassCheck();
    console.log(`Control, no guard: listener reached ${r.controlHits} times in ${r.controlAttempts} attempts`);
    console.log(`With guard:        listener reached ${r.guardedHits} times in ${r.attempts.length} attempts\n`);
    for (const a of r.attempts) console.log(`  ${a.blockedAt ? 'blocked' : 'LEAKED '}  ${a.name.padEnd(24)} ${a.blockedAt ?? a.result}`);
    console.log(`\n${r.pass ? 'PASS' : 'FAIL'}`);
    process.exit(r.pass ? 0 : 1);
  } else if (cmd === 'report') {
    const rounds = Number(o.rounds ?? 5);
    if (!Number.isInteger(rounds) || rounds < 1 || rounds > 50) throw new Error('--rounds must be 1 to 50');
    const ok = await (await import('./report.js')).report({ ...nodes, rounds, mainnet: o.mainnet, tx: o.tx ?? [], network: o.network ?? 'bsc-testnet', exitIp: o['exit-ip'] });
    process.exit(ok ? 0 : 1);
  } else console.log(HELP);
} catch (e) { console.error(`Error: ${e.message}`); process.exit(1); }
