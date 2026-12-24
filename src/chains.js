import { bsc, bscTestnet, opBNB, opBNBTestnet } from 'viem/chains';

// RPC endpoints: docs.bnbchain.org. MegaFuel endpoints: docs.nodereal.io.
export const NETWORKS = {
  'bsc-testnet': {
    chain: bscTestnet, testnet: true, symbol: 'tBNB', label: 'BSC testnet',
    rpc: 'https://bsc-testnet-dataseed.bnbchain.org', rpc2: 'https://bsc-testnet.bnbchain.org', megafuel: 'https://bsc-megafuel-testnet.nodereal.io',
    tokens: ['0x337610d27c682E347C9cD60BD4b3b107C9d34dDd'],
  },
  'opbnb-testnet': {
    chain: opBNBTestnet, testnet: true, symbol: 'tBNB', label: 'opBNB testnet',
    rpc: 'https://opbnb-testnet-rpc.bnbchain.org', rpc2: 'https://opbnb-testnet.publicnode.com', megafuel: 'https://opbnb-megafuel-testnet.nodereal.io',
    tokens: [],
  },
  bsc: {
    chain: bsc, testnet: false, symbol: 'BNB', label: 'BNB Smart Chain',
    rpc: 'https://bsc-dataseed.bnbchain.org', rpc2: 'https://bsc-dataseed-public.bnbchain.org', megafuel: 'https://bsc-megafuel.nodereal.io',
    tokens: ['0x55d398326f99059fF775485246999027B3197955', '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d'],
  },
  opbnb: {
    chain: opBNB, testnet: false, symbol: 'BNB', label: 'opBNB',
    rpc: 'https://opbnb-mainnet-rpc.bnbchain.org', rpc2: 'https://opbnb.publicnode.com', megafuel: 'https://opbnb-megafuel.nodereal.io',
    tokens: [],
  },
};
// Sending BNB to this contract from an ordinary account credits the same address on opBNB.
// Address: docs.bnbchain.org, "opBNB Protocol addresses", Proxy__OVM_L1StandardBridge. Testnet only on purpose.
NETWORKS['bsc-testnet'].bridge = { to: '0x677311Fd2cCc511Bbc0f581E8d9a07B033D5E840', target: 'opbnb-testnet' };
// The wallet has not been audited, so networks with real funds stay off until asked for.
let mainnet = false;
export const enableMainnet = () => { mainnet = true; };
export const available = () => Object.entries(NETWORKS).filter(([, n]) => n.testnet || mainnet);
export const PRICE_URL = 'https://data-api.binance.vision/api/v3/ticker/price?symbol=BNBUSDT';
export const ECHO_URLS = ['https://api.ipify.org', 'https://icanhazip.com'];
