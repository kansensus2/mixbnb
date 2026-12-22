// JSON-RPC over the mixnet. Tries one batch first (one round trip). If the server or the exit
// does not serve it, sends the calls one by one, then tries the network's second public endpoint.
// Every attempt goes through via(); there is no clearnet path here.
import { via } from './tunnel.js';

const singlesOnly = new Set();     // hosts that answered a batch with a refusal

export const rpcFetch = (name, urls) => {
  const send = via(`rpc:${name}`);
  const one = async (call, init) => {
    let last;
    for (const url of urls) {
      try {
        const res = await send(url, { ...init, body: JSON.stringify(call) });
        const text = await res.text();
        if (res.ok) { const j = JSON.parse(text); return Array.isArray(j) ? j[0] : j; }
        last = new Error(`${new URL(url).hostname} answered HTTP ${res.status}: ${text.slice(0, 120)}`);
      } catch (e) { last = new Error(`${new URL(url).hostname}: ${e?.message ?? e}`); }
      if (init.signal?.aborted) break;
    }
    throw last;
  };
  return async (_url, init) => {
    const body = JSON.parse(init.body);
    if (!Array.isArray(body)) return Response.json(await one(body, init));
    if (body.length > 1 && !singlesOnly.has(urls[0])) {
      try {
        const res = await send(urls[0], init);
        const json = res.ok ? await res.json() : null;
        if (Array.isArray(json) && json.length === body.length) return Response.json(json);
        singlesOnly.add(urls[0]);
      } catch (e) { if (init.signal?.aborted) throw e; }
    }
    return Response.json(await Promise.all(body.map((c) => one(c, init))));
  };
};
