// Egress guard. Import this FIRST, before any module that can open a connection.
//
// Policy: deny all outbound traffic, then permit only what the Nym client needs to join
// the mixnet: (1) the Nym directory API, (2) an entry gateway listed in the directory that
// this process has just downloaded. Application requests never match either rule, so a
// request that misses the tunnel fails. There is no clearnet fallback.
import net from 'node:net';
import dns from 'node:dns';
import dgram from 'node:dgram';
import cp from 'node:child_process';
import workers from 'node:worker_threads';
import inspector from 'node:inspector';
import nodeModule, { syncBuiltinESMExports } from 'node:module';

export class BypassError extends Error {
  constructor(layer, target) {
    super(`clearnet egress blocked at ${layer}: ${target}`);
    this.name = 'BypassError';
    this.code = 'ECLEARNETBLOCKED';
  }
}

// Directory hosts compiled into @nymproject/mix-tunnel 0.3.7. The first is the normal one;
// the others are its built-in fallbacks. Only /api/ paths are permitted.
const DIRECTORY_HOSTS = new Set([
  'validator.nymtech.net',
  'cdn1.media-platform.net',
  'nym-frontdoor.global.ssl.fastly.net',
  'nym-frontdoor.vercel.app',
]);
// Manual escape hatch for a gateway that the directory check does not recognise.
const EXTRA_GATEWAYS = new Set((process.env.MIXBNB_GATEWAY_HOSTS ?? '').split(',').map((s) => s.trim()).filter(Boolean));

const permits = new Map();        // host -> purpose
const directory = [];             // raw directory responses, searched for gateway names
const flows = [];                 // every outbound flow, for the UI and the report
const blocked = [];
const endpoints = new Set();      // ip:port the guard let through, compared with the OS view
let seq = 0;

export const record = (f) => {
  const e = { id: ++seq, at: new Date().toISOString(), ...f };
  flows.push(e);
  if (flows.length > 2000) flows.shift();
  return e;
};
export const snapshot = () => ({
  flows: [...flows], blocked: [...blocked], endpoints: [...endpoints], permits: Object.fromEntries(permits),
});
const deny = (layer, target) => {
  blocked.push({ at: new Date().toISOString(), layer, target });
  if (blocked.length > 500) blocked.shift();
  return new BypassError(layer, target);
};
const isLocalName = (h) => h === 'localhost' || net.isIP(h) !== 0;

// ---- fetch: Nym directory only -------------------------------------------------------
const realFetch = globalThis.fetch;
globalThis.fetch = async function fetch(input, init) {
  const url = new URL(typeof input === 'object' && 'url' in input ? input.url : String(input));
  if (url.protocol !== 'https:' || !DIRECTORY_HOSTS.has(url.hostname) || !url.pathname.startsWith('/api/')) {
    throw deny('fetch', url.origin);
  }
  permits.set(url.hostname, 'Nym directory');
  const entry = record({ route: 'clearnet', flow: 'nym-directory', host: url.hostname, detail: url.pathname });
  const t = performance.now();
  try {
    // A redirect must not leave the permitted hosts; the socket layer refuses it if it does.
    const res = await realFetch(input, init);
    directory.push(Buffer.from(await res.clone().arrayBuffer()));
    entry.status = res.status;
    return res;
  } catch (e) {
    entry.error = e?.cause?.code ?? e?.message ?? String(e);
    throw e;
  } finally { entry.ms = Math.round(performance.now() - t); }
};

// ---- WebSocket: entry gateway listed in the directory, TLS only ------------------------
const RealWebSocket = globalThis.WebSocket;
globalThis.WebSocket = class WebSocket extends RealWebSocket {
  constructor(address, protocols) {
    const url = new URL(String(address));
    const host = url.hostname;
    const listed = host.length > 3 && directory.some((b) => b.includes(host));
    if (url.protocol !== 'wss:' || !(listed || EXTRA_GATEWAYS.has(host))) throw deny('WebSocket', url.origin);
    permits.set(host, 'Nym entry gateway');
    record({ route: 'clearnet', flow: 'nym-entry-gateway', host, detail: `Sphinx packets over ${url.protocol}//` });
    super(address, protocols ?? []);
  }
};

// ---- TCP/TLS: net, tls, http, https, http2 and undici all end here -----------------------
const realConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function connect(...args) {
  let o = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (typeof o === 'string' && !/^\d+$/.test(o)) o = { path: o };
  else if (typeof o !== 'object' || o === null) o = { port: o, host: typeof args[1] === 'string' ? args[1] : undefined };
  // Check and connect with the same copy. A caller's own `lookup` could send a permitted name
  // to any address, so the guarded resolver always replaces it.
  o = { ...o, lookup: dns.lookup };
  const host = o.host || 'localhost';
  const target = o.path ? `local socket ${o.path}` : `${host}:${o.port}`;
  if (o.path || !permits.has(host)) {
    const err = deny('TCP', target);
    process.nextTick(() => this.destroy(err));   // fails like any refused connection; no packet leaves
    return this;
  }
  const note = (ip, port) => ip && endpoints.add(`${ip.replace(/^::ffff:/, '')}:${port}`);
  this.on('connectionAttempt', note);
  this.once('connect', () => note(this.remoteAddress, this.remotePort));
  const done = (Array.isArray(args[0]) ? args[0] : args).findLast((a) => typeof a === 'function');
  return done ? realConnect.call(this, o, done) : realConnect.call(this, o);
};

// ---- DNS: a lookup reveals the destination even if the connection is stopped ------------
const failDns = (host, args) => {
  const err = deny('DNS', String(host));
  const cb = args.at(-1);
  if (typeof cb === 'function') { process.nextTick(cb, err); return undefined; }
  throw err;
};
const realLookup = dns.lookup;
dns.lookup = function lookup(host, ...rest) {
  if (!host || isLocalName(host) || permits.has(host)) return realLookup.call(dns, host, ...rest);
  return failDns(host, rest);
};
const realLookupP = dns.promises.lookup;
dns.promises.lookup = async (host, ...rest) => {
  if (!host || isLocalName(host) || permits.has(host)) return realLookupP(host, ...rest);
  throw deny('DNS', String(host));
};
for (const obj of [dns, dns.Resolver.prototype]) {
  for (const k of Object.getOwnPropertyNames(obj)) {
    if (/^(resolve|reverse|lookupService)/.test(k) && typeof obj[k] === 'function') obj[k] = (h, ...rest) => failDns(h, rest);
  }
}
for (const obj of [dns.promises, dns.promises.Resolver.prototype]) {
  for (const k of Object.getOwnPropertyNames(obj)) {
    if (/^(resolve|reverse|lookupService)/.test(k) && typeof obj[k] === 'function') obj[k] = async (h) => { throw deny('DNS', String(h)); };
  }
}

// ---- UDP (QUIC, WebRTC, raw DNS) ---------------------------------------------------------
for (const k of ['send', 'connect']) {
  dgram.Socket.prototype[k] = function () { throw deny('UDP', 'datagram'); };
}

// ---- Ways to run code outside this guard ---------------------------------------------------
cp.ChildProcess.prototype.spawn = function () { throw deny('child process', 'spawn'); };
for (const k of ['spawnSync', 'execSync', 'execFileSync']) cp[k] = () => { throw deny('child process', k); };
workers.Worker = class { constructor() { throw deny('worker thread', 'Worker'); } };
nodeModule.register = () => { throw deny('worker thread', 'module.register'); };   // runs hooks in a thread of their own
process.execve = () => { throw deny('child process', 'execve'); };                 // replaces this process with another program
process.dlopen = () => { throw deny('native code', 'addon'); };
for (const k of ['binding', '_linkedBinding']) process[k] = (name) => { throw deny('native code', `process.${k}(${String(name)})`); };
inspector.open = () => { throw deny('debugger', 'inspector.open'); };              // would let another program run code in here

syncBuiltinESMExports();
