# mixbnb

A BNB Chain wallet whose network traffic goes through the [Nym mixnet](https://nym.com), or not at all.

An RPC provider normally sees your IP address next to every address you query and every transaction you send. mixbnb hides that link. It denies all outbound traffic by default and permits only the two connections that a Nym client needs to join the mixnet. If the tunnel fails, requests fail: there is no clearnet fallback.

## What it does

- Creates or imports a wallet. The key is encrypted on your computer (scrypt, AES-256-GCM).
- Keeps several wallets, each with its own password. One mixnet session serves one address: the Windows app starts a new session when you switch, so the RPC provider does not see two of your addresses together. Without the app, you restart mixbnb yourself.
- Reads BNB and BEP-20 balances on BSC and opBNB, testnet first.
- Sends BNB and BEP-20 tokens. Signing is local, broadcasting is over the mixnet.
- Moves test BNB from BSC to opBNB through the official bridge contract.
- Asks MegaFuel, the BNB Chain paymaster, to cover the fee, and falls back to a normal fee if it declines.
- Shows every network flow live: mixnet, direct or blocked.

## Try it without installing

[Open the browser demo](https://kansensus2.github.io/mixbnb/try/). It needs no wallet. It joins the mixnet, shows the exit address, reads a balance and a transaction from BNB Chain, and tries nine ways to reach a node directly. Once it has picked an entry gateway, the page tells the browser to refuse every other connection except the Nym directory. The source is in [`demo/`](demo/app.js). Networks that block the gateway's port, usually 9001, stop the demo.

## Run

Needs Node.js 22 or later.

```
npm install
npm test            # no internet needed
npm run check       # tries 20 ways to bypass the mixnet; all must be blocked
npm start           # opens nothing by itself: copy the printed link into your browser
npm run report      # writes report/ROUTING-REPORT.md
```

Test BNB comes from the [official faucet](https://www.bnbchain.org/en/testnet-faucet). The faucet is a website outside the wallet, so it sees your browser's IP.

Networks with real funds are off. The wallet has not been audited. To use them anyway, start it with `node src/cli.js ui --mainnet`.

### Windows package

`windows/build.sh` builds a ZIP that runs without installing Node.js: extract it and double-click `mixbnb.exe`. The wallet opens in its own window and stops when you close it. That window has a browser profile of its own and can reach only this computer. The ZIP contains this code, its dependencies and `node.exe` signed by the OpenJS Foundation. mixbnb itself is not signed, so Windows may warn about an unknown publisher.

The page uses the [Onest](https://github.com/simpals/onest) typeface under the SIL Open Font License.

## Routing report

`npm run report` measures, and fills in from that run only:

1. every outbound flow, mixnet or clearnet, with the reason for each exception;
2. the source IP that two echo services see, with and without the mixnet;
3. the bypass test, plus an independent check by the operating system;
4. latency of four real flows, with and without the mixnet;
5. BNB Chain transactions, if you add `--tx <hash>` (repeat it for more than one).

The baseline contacts the same services directly from your IP, using a burn address instead of yours. `ROUTING-REPORT.md` shortens your IP. The `raw-*.json` file does not, and git ignores it.

### Verify the route with a node you run

Pin your own exit gateway, and the echo services should report that node's IP:

```
node src/cli.js report --exit <node identity key> --tx <hash>
```

The node must run in `exit-gateway` mode. The wallet looks up its address and IP in the Nym directory. Use `--exit-ip` if it sends traffic from an address it does not announce. `--entry <identity key>` pins the entry gateway, which must offer WSS.

Pin nodes only for this test. A fixed exit makes your sessions linkable, and an entry and exit run by one operator can be correlated.

## How bypass is prevented

| Layer | Rule |
|---|---|
| `fetch` | Nym directory hosts only, `/api/` paths, HTTPS |
| `WebSocket` | Only a gateway named in the directory just downloaded, WSS |
| TCP and TLS | Only hosts admitted by the two rules above |
| DNS | Same hosts only |
| UDP, child processes, worker threads | Denied |
| Native addons, Node's internal bindings, the debugger | Denied |
| Wallet page | Content-Security-Policy: this computer only |

`src/guard.js` loads before any other module. `src/oswatch.js` runs in another process, asks the operating system for the wallet's real connections, and compares them with what the guard admitted.

## BNB stack

| Part | Use |
|---|---|
| BNB Smart Chain, opBNB | Balances, transfers, receipts |
| opBNB bridge | Moves BNB from BSC testnet to opBNB testnet |
| BEP-20 | Token balances and transfers |
| MegaFuel paymaster | `pm_isSponsorable`, then a transaction with gas price 0 |

Shown live on testnet: a BNB transfer on BSC, a BEP-20 transfer whose fee MegaFuel paid, a move of BNB to opBNB through its bridge, and a BNB transfer on opBNB. See [the routing report](report/ROUTING-REPORT.md) and [the demo video](https://youtu.be/pk6SjeDZen8). The video shows an earlier design of the wallet, and the figures of [the report from 23 December](report/ROUTING-REPORT-2026-12-23.md).

## For judges

| Criterion | Where to look |
|---|---|
| Network-flow coverage (30%) | [Every outbound flow](report/ROUTING-REPORT.md#1-outbound-flows), mixnet or clearnet, with [a reason for each exception](report/ROUTING-REPORT.md#clearnet-exceptions). All application requests go through one function in [`src/tunnel.js`](src/tunnel.js), and a test fails if other code avoids it. |
| Routing report (25%) | [Source IP](report/ROUTING-REPORT.md#2-source-ip) with and without the mixnet. The exit was a node that the author runs, so its address could be checked. Then the [bypass test](report/ROUTING-REPORT.md#3-bypass-prevention-and-detection), the operating system's own list of connections, and [latency](report/ROUTING-REPORT.md#4-latency) of four flows. |
| End to end on BNB Chain (25%) | [Confirmed transactions](report/ROUTING-REPORT.md#5-bnb-chain-transactions) sent from this wallet: BNB and BEP-20 transfers on BSC, the bridge to opBNB, and a transfer on opBNB. |
| BNB stack (20%) | See the table above. MegaFuel paid the fee of the BEP-20 transfer. |

The quickest check is [the browser demo](https://kansensus2.github.io/mixbnb/try/). To check the wallet's own bypass protection, without a wallet or a mixnet connection:

```
npm ci
npm run check
```

It makes 20 attempts to leave the process. The first 14 also run without the guard, where all must succeed, so the test proves that it can see a leak. [GitHub runs it](https://github.com/kansensus2/mixbnb/actions/workflows/check.yml) on Windows, Linux and macOS after every push and once a day.

## Limits

- The mixnet hides who is asking. The RPC provider still sees which addresses are asked about, and the chain stays public.
- The guard runs inside the wallet's own process. It stops mistakes and careless dependencies, but it is not a sandbox against hostile code.
- The Nym client starts with a new identity each time, so every start rejoins the mixnet.
- One address per wallet: from a recovery phrase, the first one. Transfers between your own addresses still link them on the chain.
- Not audited: use testnet, or small amounts.

MIT licensed.
