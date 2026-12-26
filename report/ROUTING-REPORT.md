# Routing report

Measured 2026-12-26T17:34:58.426Z on win32, Node v24.22.3. Every number below comes from this run.

| Check | Result |
| --- | --- |
| All application flows used the mixnet | PASS |
| Source IP differs with the mixnet | PASS |
| Traffic left through the chosen exit node | PASS |
| Bypass attempts blocked | PASS |
| Operating system saw no stray connection | PASS |
| Latency compared for at least three flows | PASS (4) |

## 1. Outbound flows

Recorded in the wallet process during this run: 32 requests over the mixnet, 9 clearnet connections, all of them needed to join the mixnet.

| Flow | Route | Host | Content | Count | Failed |
| --- | --- | --- | --- | ---: | ---: |
| nym-directory | **clearnet** | validator.nymtech.net | /api/v2/nym-nodes/described | 2 | 0 |
| nym-directory | **clearnet** | validator.nymtech.net | /api/v2/unstable/nym-nodes/skimmed/entry-gateways | 2 | 0 |
| nym-entry-gateway | **clearnet** | pulse13.nymgateway.com | Sphinx packets over wss:// | 2 | 0 |
| nym-directory | **clearnet** | validator.nymtech.net | /api/v1/epoch/key-rotation-info | 1 | 0 |
| nym-directory | **clearnet** | validator.nymtech.net | /api/v1/nym-nodes/rewarded-set | 1 | 0 |
| nym-directory | **clearnet** | validator.nymtech.net | /api/v2/unstable/nym-nodes/skimmed/mixnodes/active | 1 | 0 |
| rpc:bsc-testnet | **mixnet** | bsc-testnet-dataseed.bnbchain.org | eth_getBalance | 6 | 0 |
| rpc:opbnb-testnet | **mixnet** | opbnb-testnet-rpc.bnbchain.org | eth_blockNumber | 6 | 0 |
| megafuel:bsc-testnet | **mixnet** | bsc-megafuel-testnet.nodereal.io | pm_isSponsorable | 6 | 0 |
| api:price | **mixnet** | data-api.binance.vision | GET | 6 | 0 |
| api:ip-echo | **mixnet** | api.ipify.org | GET | 1 | 0 |
| api:ip-echo | **mixnet** | icanhazip.com | GET | 1 | 0 |
| rpc:bsc-testnet | **mixnet** | bsc-testnet-dataseed.bnbchain.org | eth_getTransactionReceipt | 4 | 0 |
| rpc:bsc-testnet | **mixnet** | bsc-testnet-dataseed.bnbchain.org | eth_call | 1 | 0 |
| rpc:opbnb-testnet | **mixnet** | opbnb-testnet-rpc.bnbchain.org | eth_getTransactionReceipt | 1 | 0 |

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
| api.ipify.org | 83.142.x.x | 62.169.17.208 |
| icanhazip.com | 83.142.x.x | 62.169.17.208 |

The direct address is shortened because this file is meant to be published. The comparison used the full addresses.

Chosen exit node: `7QxGjb9aV8BcSfQd9WjTx3v2T2NEH7vT3RFoGt4x8Pf7`, announced address 62.169.17.208. Every echo service saw this address.

## 3. Bypass prevention and detection

**Prevention.** `src/guard.js` denies all outbound traffic except the first two exceptions. To test it, the same connection attempts are made against a counting listener on this computer. Without the guard (the control), the listener was reached 14 times in 14 attempts. With the guard: **0**.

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
| internal TCP binding | native code | ECLEARNETBLOCKED |
| internal process binding | native code | ECLEARNETBLOCKED |
| module hook thread | worker thread | ECLEARNETBLOCKED |
| dns.lookup | DNS | ECLEARNETBLOCKED |
| dns.resolve4 | DNS | ECLEARNETBLOCKED |
| dns.promises.lookup | DNS | ECLEARNETBLOCKED |
| native addon | native code | ECLEARNETBLOCKED |
| process.execve | child process | ECLEARNETBLOCKED |
| inspector.open | debugger | ECLEARNETBLOCKED |

**Detection.** A separate process asked the operating system 205 times which remote endpoints the wallet process was connected to. It found 2, of which 0 had not been approved by the guard. This is sampling, so a connection shorter than the interval of about 0.4 s can be missed. It covers TCP only.

**If the tunnel drops,** requests fail. The code has no clearnet fallback.

## 4. Latency

Medians of 5 requests after one warm-up request, run one at a time. Tunnel setup took 6.34 s.

| Flow | Without mixnet | With mixnet | Ratio | With mixnet, min to max | First request over mixnet | Errors (without / with) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| BSC testnet RPC: eth_getBalance | 131 ms | 547 ms | 4.2× | 459 ms to 761 ms | 8.66 s | 0 / 0 |
| opBNB testnet RPC: eth_blockNumber | 379 ms | 752 ms | 2.0× | 659 ms to 868 ms | 7.49 s | 0 / 0 |
| MegaFuel: pm_isSponsorable | 302 ms | 880 ms | 2.9× | 695 ms to 1.20 s | 11.79 s | 0 / 0 |
| Price API: BNBUSDT | 264 ms | 688 ms | 2.6× | 567 ms to 2.27 s | 9.65 s | 0 / 0 |

## 5. BNB Chain transactions

Receipts read over the mixnet during this run.

| Transaction | Network | Type | Status | Block | Gas used | Fee | Sent by this wallet |
| --- | --- | --- | --- | ---: | ---: | --- | --- |
| `0xef5fc6a5cd96ec4cc930f1a6c5da7563a2a968c530a2c638d5c6d352c2db41b6` | bsc-testnet | BNB transfer | success | 150000943 | 21000 | paid by the sender | yes |
| `0x0dfbadffa99623685934e1bbb6f97d9a651702d92992d1fc3fd1fa3694abc6e9` | bsc-testnet | BEP-20 transfer, 1 USDT | success | 150194267 | 26891 | gas price 0, sponsored through MegaFuel | yes |
| `0xf025912e6f2b5e76d2fb971b80d7c0097f1c366f68e14a4683686f9faf1d7a30` | bsc-testnet | BNB moved to opbnb-testnet through the opBNB bridge | success | 150353362 | 282930 | paid by the sender | yes |
| `0x845a2bbae9b998949a32384dafaff165db5dd4808e86296116ed832e52752a38` | opbnb-testnet | BNB transfer | success | 237242658 | 21000 | paid by the sender | yes |
| `0xdc812929dda3c56c2f0b0fc1bbf6ce3b0091ec43c5b434ba037efbb8bba7213c` | bsc-testnet | BNB transfer | success | 150373503 | 21000 | paid by the sender | yes |

## Limits

- The guard runs inside the wallet process. It stops mistakes and careless dependencies, but it is not a sandbox against hostile code. The operating-system check is there to reveal a connection that the guard missed.
- The exit node sees which hosts are contacted, not the content, because TLS ends at the destination.
- The RPC provider still sees the addresses you query. The mixnet hides who is asking, not what is asked.
- **This run pinned specific nodes** to make the route verifiable. For daily use leave them unpinned: a fixed exit makes your sessions linkable, and running both your entry and your exit puts both ends of the route in one operator’s hands.
