# Routing report

Measured 2026-12-22T17:37:24.690Z on win32, Node v24.22.3. Every number below comes from this run.

| Check | Result |
| --- | --- |
| All application flows used the mixnet | PASS |
| Source IP differs with the mixnet | PASS |
| Bypass attempts blocked | PASS |
| Operating system saw no stray connection | PASS |
| Latency compared for at least three flows | PASS (4) |

## 1. Outbound flows

Recorded in the wallet process during this run: 27 requests over the mixnet, 9 clearnet connections, all of them needed to join the mixnet.

| Flow | Route | Host | Content | Count | Failed |
| --- | --- | --- | --- | ---: | ---: |
| nym-directory | **clearnet** | validator.nymtech.net | /api/v2/unstable/nym-nodes/skimmed/entry-gateways | 2 | 0 |
| nym-entry-gateway | **clearnet** | rattler.jeffrichards.io | Sphinx packets over wss:// | 2 | 0 |
| nym-directory | **clearnet** | validator.nymtech.net | /api/v1/epoch/key-rotation-info | 1 | 0 |
| nym-directory | **clearnet** | validator.nymtech.net | /api/v1/nym-nodes/rewarded-set | 1 | 0 |
| nym-directory | **clearnet** | validator.nymtech.net | /api/v2/unstable/nym-nodes/skimmed/mixnodes/active | 1 | 0 |
| nym-directory | **clearnet** | validator.nymtech.net | /api/v2/nym-nodes/described | 1 | 0 |
| nym-directory | **clearnet** | validator.nymtech.net | /api/v2/unstable/nym-nodes/skimmed | 1 | 0 |
| rpc:bsc-testnet | **mixnet** | bsc-testnet-dataseed.bnbchain.org | eth_getBalance | 6 | 0 |
| rpc:opbnb-testnet | **mixnet** | opbnb-testnet-rpc.bnbchain.org | eth_blockNumber | 6 | 0 |
| megafuel:bsc-testnet | **mixnet** | bsc-megafuel-testnet.nodereal.io | pm_isSponsorable | 6 | 0 |
| api:price | **mixnet** | data-api.binance.vision | GET | 6 | 0 |
| api:ip-echo | **mixnet** | api.ipify.org | GET | 1 | 0 |
| api:ip-echo | **mixnet** | icanhazip.com | GET | 1 | 0 |
| rpc:bsc-testnet | **mixnet** | bsc-testnet-dataseed.bnbchain.org | eth_getTransactionReceipt | 1 | 0 |

The wallet also uses the mainnet versions of the RPC and MegaFuel flows. They go through the same `via()` function in `src/tunnel.js`, as does the `eth_chainId` request that the open wallet page sends every 45 seconds to keep the exit session alive.

### Clearnet exceptions

| Flow | Route | Reason and exposure |
| --- | --- | --- |
| Nym directory (`validator.nymtech.net`, or a built-in fallback) | Clearnet, at startup and on refresh | The client needs the node list before a mixnet route exists. The request holds no wallet data. An observer learns that you use Nym. |
| Entry gateway (one node from that list) | Clearnet link, WSS | The first hop into the mixnet has to be a direct connection. It carries only encrypted Sphinx packets and cover traffic. The gateway sees your IP, not your destinations. |
| DNS for the two hosts above | System resolver | Needed to reach them. Lookups of every other name are blocked in the wallet process; application names are resolved inside the tunnel. |
| Wallet page to wallet process | Loopback only | Stays on this computer. The page’s Content-Security-Policy lets it contact nothing else. |
| Block explorer links | Not opened by the wallet | Receipts are read over the mixnet inside the wallet. Pasting your hash into an explorer in a normal browser would link it to your IP. |
| Testnet faucet | Outside the wallet | The official faucet is a website used from your own browser, so it sees that browser’s IP together with the address you enter. |
| `npm install` | Clearnet, before first run | Downloads dependencies. Happens before a wallet exists. |
| Report baseline (`src/baseline.js`) | Clearnet on purpose | Supplies the “without mixnet” columns below. Separate process, no wallet access, queries only a burn address. |

## 2. Source IP

| Echo service | Without mixnet | With mixnet |
| --- | --- | --- |
| api.ipify.org | 83.142.x.x | 91.226.227.44 |
| icanhazip.com | 83.142.x.x | 91.226.227.44 |

The direct address is shortened because this file is meant to be published. The comparison used the full addresses.

## 3. Bypass prevention and detection

**Prevention.** `src/guard.js` denies all outbound traffic except the first two exceptions. To test it, the same connection attempts are made against a counting listener on this computer. Without the guard (the control), the listener was reached 11 times in 11 attempts. With the guard: **0**.

| Attempt | Stopped at | Error |
| --- | --- | --- |
| fetch() | fetch | ECLEARNETBLOCKED |
| viem default transport | fetch | HttpRequestError |
| WebSocket | WebSocket | ECLEARNETBLOCKED |
| http.get | TCP | ECLEARNETBLOCKED |
| https.get | TCP | ECLEARNETBLOCKED |
| http2.connect | TCP | ECLEARNETBLOCKED |
| net.connect | TCP | ECLEARNETBLOCKED |
| tls.connect | TCP | ECLEARNETBLOCKED |
| UDP datagram | UDP | ECLEARNETBLOCKED |
| child process | child process | ECLEARNETBLOCKED |
| worker thread | worker thread | ECLEARNETBLOCKED |
| dns.lookup | DNS | ECLEARNETBLOCKED |
| dns.resolve4 | DNS | ECLEARNETBLOCKED |
| dns.promises.lookup | DNS | ECLEARNETBLOCKED |

**Detection.** A separate process asked the operating system 150 times which remote endpoints the wallet process was connected to. It found 2, of which 0 had not been approved by the guard. This is sampling, so a connection shorter than the interval of about 0.4 s can be missed. It covers TCP only.

**If the tunnel drops,** requests fail. The code has no clearnet fallback.

## 4. Latency

Medians of 5 requests after one warm-up request, run one at a time. Tunnel setup took 4.64 s.

| Flow | Without mixnet | With mixnet | Ratio | With mixnet, min to max | First request over mixnet | Errors (without / with) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| BSC testnet RPC: eth_getBalance | 132 ms | 711 ms | 5.4× | 656 ms to 1.09 s | 5.11 s | 0 / 0 |
| opBNB testnet RPC: eth_blockNumber | 407 ms | 949 ms | 2.3× | 709 ms to 988 ms | 11.21 s | 0 / 0 |
| MegaFuel: pm_isSponsorable | 328 ms | 1.05 s | 3.2× | 804 ms to 1.19 s | 6.01 s | 0 / 0 |
| Price API: BNBUSDT | 422 ms | 852 ms | 2.0× | 681 ms to 1.15 s | 5.93 s | 0 / 0 |

## 5. BNB Chain transaction

Receipt read over the mixnet: `0xef5fc6a5cd96ec4cc930f1a6c5da7563a2a968c530a2c638d5c6d352c2db41b6` on bsc-testnet, success, block 150000943, gas used 21000. Sent by the mixbnb wallet on this computer.

## Limits

- The guard covers JavaScript in the wallet process. Native addons or `process.binding` could avoid it; the project installs no native addons, and the operating-system check is there to reveal such a case.
- The exit node sees which hosts are contacted, not the content, because TLS ends at the destination.
- The RPC provider still sees the addresses you query. The mixnet hides who is asking, not what is asked.
