// Finds an exit gateway by its identity key in the public Nym directory. It downloads the whole
// list, so the directory server does not learn which node was picked.
const KEY = /^[1-9A-HJ-NP-Za-km-z]{42,44}$/;

export async function resolveExit(exit) {
  if (!exit) return {};
  if (exit.includes('@')) return { address: exit };
  if (!KEY.test(exit)) throw new Error('--exit needs a node identity key or an a.b@c address');
  for (let page = 0, seen = 0; page < 50; page++) {
    const res = await fetch(`https://validator.nymtech.net/api/v2/nym-nodes/described?page=${page}`);
    if (!res.ok) throw new Error(`Nym directory answered HTTP ${res.status}`);
    const { data = [], pagination } = await res.json();
    const node = data.find((n) => n.description?.host_information?.keys?.ed25519 === exit)?.description;
    if (node) {
      const role = node.declared_role ?? {};
      if (!role.exit_ipr || !node.ip_packet_router?.address) {
        throw new Error(`node ${exit} is not an exit gateway (its role: ${Object.keys(role).filter((k) => role[k]).join(', ') || 'none'}). Pick one that runs in exit-gateway mode`);
      }
      return { address: node.ip_packet_router.address, key: exit, ips: node.host_information.ip_address ?? [], version: node.build_information?.build_version };
    }
    seen += data.length;
    if (!data.length || seen >= (pagination?.total ?? 0)) break;
  }
  throw new Error(`node ${exit} is not in the Nym directory. Check the key, and that the node is bonded and online`);
}
