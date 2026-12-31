/**
 * localStorage-backed browser API engine for PravasiVPN on GitHub Pages.
 * Mirrors the Node/SQLite REST API contract with real local X25519 keys and DoH DNS lookup.
 */
import { generateKeyPair, generatePresharedKey } from './x25519.js';
import { allocateHostFromSubnet, getSubnetInfo, isValidIpv4Cidr } from './cidr.js';
import { getPresets, buildRoutingPlan, parseCustomCidrs } from './indiaPresets.js';
import {
  generateClientConfig,
  generateServerConfig,
  generateLiveSyncScript,
  generateNodeDeployScript,
  isPlaceholderEndpoint,
  sanitizeFilename,
} from './configGenerator.js';
import { renderQrSvg, QrCapacityError } from './qrcode.js';

const STORAGE_KEY = 'pravasi_vpn_state_v1';

function randomId(prefix) {
  const bytes = new Uint8Array(4);
  globalThis.crypto.getRandomValues(bytes);
  return `${prefix}-${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

function createSeedState() {
  const now = new Date().toISOString();
  const k1 = generateKeyPair();
  const k2 = generateKeyPair();
  const k3 = generateKeyPair();
  const pk1 = generateKeyPair();

  return {
    nodes: [
      {
        id: 'node-oci-mumbai',
        name: 'Mumbai Free Tier (OCI)',
        region: 'ap-mumbai-1',
        city: 'Mumbai',
        provider: 'oci',
        endpoint_host: 'YOUR_INDIA_VPS_IP',
        listen_port: 51820,
        subnet_cidr: '10.91.0.0/24',
        dns_servers: '1.1.1.1, 8.8.8.8',
        mtu: 1380,
        private_key: k1.privateKey,
        public_key: k1.publicKey,
        is_virtual_india: false,
        last_probe_status: 'unknown',
        last_probe_message: '',
        last_probe_at: null,
        created_at: now,
      },
      {
        id: 'node-home-pi-blr',
        name: 'Home India Exit (Raspberry Pi)',
        region: 'residential-in',
        city: 'Bengaluru (Residential)',
        provider: 'residential-pi',
        endpoint_host: 'home-india.example.ddns.net',
        listen_port: 51820,
        subnet_cidr: '10.92.0.0/24',
        dns_servers: '1.1.1.1, 8.8.8.8',
        mtu: 1380,
        private_key: k2.privateKey,
        public_key: k2.publicKey,
        is_virtual_india: false,
        last_probe_status: 'unknown',
        last_probe_message: '',
        last_probe_at: null,
        created_at: now,
      },
      {
        id: 'node-virtual-sg',
        name: 'Virtual India (Singapore No-Log)',
        region: 'virtual-sg',
        city: 'Singapore (Virtual IN)',
        provider: 'custom',
        endpoint_host: 'sg-in.example.com',
        listen_port: 51820,
        subnet_cidr: '10.93.0.0/24',
        dns_servers: '1.1.1.1, 8.8.8.8',
        mtu: 1380,
        private_key: k3.privateKey,
        public_key: k3.publicKey,
        is_virtual_india: true,
        last_probe_status: 'unknown',
        last_probe_message: '',
        last_probe_at: null,
        created_at: now,
      },
    ],
    peers: [
      {
        id: 'peer-demo-iphone',
        node_id: 'node-oci-mumbai',
        name: 'My iPhone (Demo)',
        owner_label: 'Personal',
        device_type: 'phone',
        ipv4_address: '10.91.0.2',
        private_key: pk1.privateKey,
        public_key: pk1.publicKey,
        preshared_key: generatePresharedKey(),
        routing_mode: 'split',
        platform_mode: 'universal',
        preset_ids: ['ott-streaming', 'banking-upi', 'govt-nri'],
        custom_cidrs: [],
        enabled: true,
        created_at: now,
        updated_at: now,
      },
    ],
  };
}

function loadStore() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed.nodes) && parsed.nodes.length > 0 && Array.isArray(parsed.peers)) {
        return parsed;
      }
    }
  } catch {
    // ignore corrupt storage
  }
  const seed = createSeedState();
  saveStore(seed);
  return seed;
}

function saveStore(store) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
}

function toPublicNode(node, peers) {
  const subnet = getSubnetInfo(node.subnet_cidr);
  const attached = peers.filter((p) => p.node_id === node.id);
  const { private_key: _omit, ...rest } = node;
  return {
    ...rest,
    gateway_ip: subnet.gateway,
    is_placeholder: isPlaceholderEndpoint(node.endpoint_host),
    peer_count: attached.length,
    enabled_peer_count: attached.filter((p) => p.enabled).length,
  };
}

function toPublicPeer(peer) {
  const { private_key: _priv, preshared_key: _psk, ...rest } = peer;
  return rest;
}

async function resolveIpv4ViaDoH(domain) {
  const clean = String(domain || '').trim().toLowerCase().replace(/^https?:\/\//, '').split('/')[0];
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(clean)) {
    return { domain: clean, ips: [], cidrs: [], error: 'Invalid domain format' };
  }
  try {
    const res = await fetch(
      `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(clean)}&type=A`,
      { headers: { Accept: 'application/dns-json' } }
    );
    if (!res.ok) throw new Error(`DoH HTTP ${res.status}`);
    const data = await res.json();
    const ips = (data.Answer || []).filter((a) => a.type === 1).map((a) => a.data);
    if (ips.length === 0) return { domain: clean, ips: [], cidrs: [], error: 'No A records found' };
    return { domain: clean, ips, cidrs: ips.map((ip) => `${ip}/32`), error: null };
  } catch (err) {
    return { domain: clean, ips: [], cidrs: [], error: err.message || 'DNS lookup failed' };
  }
}

export async function localApi(path, options = {}) {
  const method = (options.method || 'GET').toUpperCase();
  const body = options.body ? JSON.parse(options.body) : {};
  const store = loadStore();

  if (path === '/api/presets' && method === 'GET') {
    return { presets: getPresets() };
  }

  if (path === '/api/presets/preview' && method === 'POST') {
    const node = store.nodes.find((n) => n.id === body.node_id) || store.nodes[0];
    const plan = buildRoutingPlan({
      routingMode: body.routing_mode || 'split',
      platformMode: body.platform_mode || 'universal',
      presetIds: body.preset_ids || [],
      customCidrs: body.custom_cidrs || [],
      nodeSubnetCidr: node?.subnet_cidr || '10.91.0.0/24',
    });
    const estimatedBytes =
      220 +
      plan.allowedIps.join(', ').length +
      (plan.includedApplications.length > 0 ? 26 + plan.includedApplications.join(', ').length : 0);
    return {
      ...plan,
      allowedIpsCount: plan.allowedIps.length,
      estimatedConfigBytes: estimatedBytes,
      qrScannable: estimatedBytes <= 2300,
    };
  }

  if (path === '/api/dns/resolve' && method === 'POST') {
    const rawDomains = Array.isArray(body.domains)
      ? body.domains
      : String(body.domains || '').split(/[\s,;]+/);
    const unique = Array.from(new Set(rawDomains.map((d) => d.trim()).filter(Boolean))).slice(0, 15);
    const results = await Promise.all(unique.map(resolveIpv4ViaDoH));
    const cidrs = Array.from(new Set(results.flatMap((r) => r.cidrs))).sort();
    return { results, cidrs };
  }

  if (path === '/api/nodes' && method === 'GET') {
    return { nodes: store.nodes.map((n) => toPublicNode(n, store.peers)) };
  }

  if (path === '/api/nodes' && method === 'POST') {
    const subnetCidr = String(body.subnet_cidr || '10.94.0.0/24').trim();
    if (!isValidIpv4Cidr(subnetCidr)) throw new Error(`Invalid subnet CIDR: "${subnetCidr}"`);
    const subnet = getSubnetInfo(subnetCidr);
    const keys = generateKeyPair();
    const node = {
      id: randomId('node'),
      name: String(body.name || '').trim(),
      region: String(body.region || '').trim(),
      city: String(body.city || '').trim(),
      provider: body.provider || 'custom',
      endpoint_host: String(body.endpoint_host || '').trim(),
      listen_port: Number(body.listen_port || 51820),
      subnet_cidr: subnet.cidr,
      dns_servers: String(body.dns_servers || '1.1.1.1, 8.8.8.8').trim(),
      mtu: Number(body.mtu || 1380),
      private_key: keys.privateKey,
      public_key: keys.publicKey,
      is_virtual_india: Boolean(body.is_virtual_india),
      last_probe_status: 'unknown',
      last_probe_message: '',
      last_probe_at: null,
      created_at: new Date().toISOString(),
    };
    if (!node.name || !node.endpoint_host) throw new Error('Node name and endpoint are required.');
    store.nodes.push(node);
    saveStore(store);
    return { node: toPublicNode(node, store.peers) };
  }

  const nodeMatch = path.match(/^\/api\/nodes\/([^/]+)(?:\/([a-z-]+))?$/);
  if (nodeMatch) {
    const id = decodeURIComponent(nodeMatch[1]);
    const sub = nodeMatch[2] || '';
    const idx = store.nodes.findIndex((n) => n.id === id);
    if (idx === -1) throw new Error('Node not found.');
    const node = store.nodes[idx];
    const nodePeers = store.peers.filter((p) => p.node_id === id);

    if (!sub && method === 'PATCH') {
      Object.assign(node, {
        name: body.name !== undefined ? String(body.name).trim() : node.name,
        city: body.city !== undefined ? String(body.city).trim() : node.city,
        region: body.region !== undefined ? String(body.region).trim() : node.region,
        provider: body.provider !== undefined ? body.provider : node.provider,
        endpoint_host: body.endpoint_host !== undefined ? String(body.endpoint_host).trim() : node.endpoint_host,
        listen_port: body.listen_port !== undefined ? Number(body.listen_port) : node.listen_port,
        dns_servers: body.dns_servers !== undefined ? String(body.dns_servers).trim() : node.dns_servers,
        mtu: body.mtu !== undefined ? Number(body.mtu) : node.mtu,
        is_virtual_india: body.is_virtual_india !== undefined ? Boolean(body.is_virtual_india) : node.is_virtual_india,
      });
      saveStore(store);
      return { node: toPublicNode(node, store.peers) };
    }
    if (!sub && method === 'DELETE') {
      store.nodes.splice(idx, 1);
      store.peers = store.peers.filter((p) => p.node_id !== id);
      saveStore(store);
      return { deleted: true, id };
    }
    if (sub === 'server-config') {
      return { nodeId: id, filename: 'wg0.conf', content: generateServerConfig(node, nodePeers) };
    }
    if (sub === 'deploy-script') {
      return { nodeId: id, filename: `deploy-${sanitizeFilename(node.name)}.sh`, content: generateNodeDeployScript(node, nodePeers) };
    }
    if (sub === 'sync-script') {
      return { nodeId: id, filename: `sync-${sanitizeFilename(node.name)}.sh`, content: generateLiveSyncScript(node, nodePeers) };
    }
    if (sub === 'probe' && method === 'POST') {
      const checkedAt = new Date().toISOString();
      let probe;
      if (isPlaceholderEndpoint(node.endpoint_host)) {
        probe = {
          status: 'unconfigured',
          message: 'Placeholder endpoint detected. Replace with your real India server IP or DDNS hostname.',
          checkedAt,
        };
      } else if (/^\d{1,3}(\.\d{1,3}){3}$/.test(node.endpoint_host)) {
        probe = {
          status: 'resolved_udp_unknown',
          message: `IPv4 ${node.endpoint_host} configured. WireGuard UDP/${node.listen_port} is silent without a matching handshake.`,
          checkedAt,
        };
      } else {
        const dnsRes = await resolveIpv4ViaDoH(node.endpoint_host);
        probe = dnsRes.error
          ? { status: 'dns_failed', message: `DoH lookup failed: ${dnsRes.error}`, checkedAt }
          : { status: 'resolved_udp_unknown', message: `Resolved to ${dnsRes.ips[0]} via DoH. WireGuard UDP/${node.listen_port} is silent without a handshake.`, checkedAt };
      }
      node.last_probe_status = probe.status;
      node.last_probe_message = probe.message;
      node.last_probe_at = probe.checkedAt;
      saveStore(store);
      return { probe, node: toPublicNode(node, store.peers) };
    }
  }

  if (path === '/api/peers' && method === 'GET') {
    return { peers: store.peers.map(toPublicPeer) };
  }

  if (path === '/api/peers' && method === 'POST') {
    const node = store.nodes.find((n) => n.id === body.node_id);
    if (!node) throw new Error('Target India node not found.');
    const plan = buildRoutingPlan({
      routingMode: body.routing_mode === 'full' ? 'full' : 'split',
      platformMode: body.platform_mode === 'android-app-split' ? 'android-app-split' : 'universal',
      presetIds: Array.isArray(body.preset_ids) ? body.preset_ids : [],
      customCidrs: parseCustomCidrs(body.custom_cidrs || []),
      nodeSubnetCidr: node.subnet_cidr,
    });
    const usedIps = store.peers.filter((p) => p.node_id === node.id).map((p) => p.ipv4_address);
    const ipv4 = allocateHostFromSubnet(node.subnet_cidr, usedIps);
    const keys = generateKeyPair();
    const now = new Date().toISOString();
    const peer = {
      id: randomId('peer'),
      node_id: node.id,
      name: String(body.name || '').trim(),
      owner_label: String(body.owner_label || 'Personal').trim(),
      device_type: body.device_type || 'phone',
      ipv4_address: ipv4,
      private_key: keys.privateKey,
      public_key: keys.publicKey,
      preshared_key: generatePresharedKey(),
      routing_mode: plan.routingMode,
      platform_mode: plan.platformMode,
      preset_ids: plan.presetIds,
      custom_cidrs: plan.customCidrs,
      enabled: true,
      created_at: now,
      updated_at: now,
    };
    if (!peer.name) throw new Error('Device name is required.');
    store.peers.push(peer);
    saveStore(store);
    return { peer: toPublicPeer(peer) };
  }

  const peerMatch = path.match(/^\/api\/peers\/([^/]+)(?:\/([a-z-]+))?$/);
  if (peerMatch) {
    const id = decodeURIComponent(peerMatch[1]);
    const sub = peerMatch[2] || '';
    const idx = store.peers.findIndex((p) => p.id === id);
    if (idx === -1) throw new Error('Device not found.');
    const peer = store.peers[idx];
    const node = store.nodes.find((n) => n.id === peer.node_id);

    if (!sub && method === 'PATCH') {
      const plan = buildRoutingPlan({
        routingMode: body.routing_mode !== undefined ? body.routing_mode : peer.routing_mode,
        platformMode: body.platform_mode !== undefined ? body.platform_mode : peer.platform_mode,
        presetIds: body.preset_ids !== undefined ? body.preset_ids : peer.preset_ids,
        customCidrs: body.custom_cidrs !== undefined ? parseCustomCidrs(body.custom_cidrs) : peer.custom_cidrs,
        nodeSubnetCidr: node.subnet_cidr,
      });
      Object.assign(peer, {
        name: body.name !== undefined ? String(body.name).trim() : peer.name,
        owner_label: body.owner_label !== undefined ? String(body.owner_label).trim() : peer.owner_label,
        device_type: body.device_type !== undefined ? body.device_type : peer.device_type,
        routing_mode: plan.routingMode,
        platform_mode: plan.platformMode,
        preset_ids: plan.presetIds,
        custom_cidrs: plan.customCidrs,
        enabled: body.enabled !== undefined ? Boolean(body.enabled) : peer.enabled,
        updated_at: new Date().toISOString(),
      });
      saveStore(store);
      return { peer: toPublicPeer(peer) };
    }
    if (!sub && method === 'DELETE') {
      store.peers.splice(idx, 1);
      saveStore(store);
      return { deleted: true, id };
    }
    if (sub === 'config' || sub === 'qr') {
      const plan = buildRoutingPlan({
        routingMode: peer.routing_mode,
        platformMode: peer.platform_mode,
        presetIds: peer.preset_ids,
        customCidrs: peer.custom_cidrs,
        nodeSubnetCidr: node.subnet_cidr,
      });
      const config = generateClientConfig(peer, node, plan);
      const filename = `pravasi-${sanitizeFilename(peer.name)}.conf`;
      if (sub === 'config') {
        return { peerId: id, filename, content: config, routingPlan: plan };
      }
      try {
        const qr = renderQrSvg(config, { ecc: 'L' });
        const warning = isPlaceholderEndpoint(node.endpoint_host)
          ? `Node endpoint "${node.endpoint_host}" is still a placeholder. Update it with your real India server IP before scanning.`
          : qr.version > 25
            ? `Config is dense (QR v${qr.version}, ${qr.byteLength} bytes). Download the .conf file if your camera struggles to focus.`
            : null;
        return { ...qr, scannable: qr.version <= 32, warning, filename, config, routingPlan: plan };
      } catch (err) {
        if (err instanceof QrCapacityError) {
          return { svg: null, scannable: false, byteLength: err.byteLength, warning: err.message, filename, config, routingPlan: plan };
        }
        throw err;
      }
    }
  }

  throw new Error(`Unsupported route: ${method} ${path}`);
}
