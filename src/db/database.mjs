import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { generateKeyPair, generatePresharedKey } from '../crypto/wireguard.mjs';
import { allocateHostFromSubnet, getSubnetInfo, isValidIpv4Cidr } from '../presets/cidr.mjs';
import { buildRoutingPlan, parseCustomCidrs } from '../presets/indiaPresets.mjs';
import { isPlaceholderEndpoint } from '../wireguard/configGenerator.mjs';

const VALID_PROVIDERS = new Set(['oci', 'aws', 'residential-pi', 'custom']);
const VALID_DEVICE_TYPES = new Set(['phone', 'laptop', 'desktop', 'tablet', 'tv', 'router']);

function safeJsonParse(value, fallback) {
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function serializeNodePublic(row) {
  if (!row) return null;
  const subnetInfo = getSubnetInfo(row.subnet_cidr);
  return {
    id: row.id,
    name: row.name,
    region: row.region,
    city: row.city,
    provider: row.provider,
    endpoint_host: row.endpoint_host,
    listen_port: row.listen_port,
    subnet_cidr: row.subnet_cidr,
    gateway_ip: subnetInfo.gateway,
    dns_servers: row.dns_servers,
    mtu: row.mtu,
    public_key: row.public_key,
    is_virtual_india: Boolean(row.is_virtual_india),
    is_placeholder: isPlaceholderEndpoint(row.endpoint_host),
    last_probe_status: row.last_probe_status || 'unknown',
    last_probe_message: row.last_probe_message || '',
    last_probe_at: row.last_probe_at || null,
    peer_count: Number(row.peer_count ?? 0),
    enabled_peer_count: Number(row.enabled_peer_count ?? 0),
    created_at: row.created_at,
  };
}

function serializePeerPublic(row) {
  if (!row) return null;
  const presetIds = safeJsonParse(row.preset_ids, []);
  const customCidrs = safeJsonParse(row.custom_cidrs, []);
  return {
    id: row.id,
    node_id: row.node_id,
    name: row.name,
    owner_label: row.owner_label,
    device_type: row.device_type,
    ipv4_address: row.ipv4_address,
    public_key: row.public_key,
    routing_mode: row.routing_mode,
    platform_mode: row.platform_mode,
    preset_ids: Array.isArray(presetIds) ? presetIds : [],
    custom_cidrs: Array.isArray(customCidrs) ? customCidrs : [],
    enabled: Boolean(row.enabled),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export class PravasiDatabase {
  constructor(dbPath = path.resolve('data/pravasi-vpn.db')) {
    this.dbPath = dbPath;
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.#initSchema();
    this.#seedDefaultsIfEmpty();
  }

  #initSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS nodes (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        region TEXT NOT NULL,
        city TEXT NOT NULL,
        provider TEXT NOT NULL CHECK(provider IN ('oci', 'aws', 'residential-pi', 'custom')),
        endpoint_host TEXT NOT NULL,
        listen_port INTEGER NOT NULL DEFAULT 51820 CHECK(listen_port >= 1 AND listen_port <= 65535),
        subnet_cidr TEXT NOT NULL,
        dns_servers TEXT NOT NULL DEFAULT '1.1.1.1, 8.8.8.8',
        mtu INTEGER NOT NULL DEFAULT 1380 CHECK(mtu >= 1280 AND mtu <= 1500),
        private_key TEXT NOT NULL,
        public_key TEXT NOT NULL,
        is_virtual_india INTEGER NOT NULL DEFAULT 0,
        last_probe_status TEXT,
        last_probe_message TEXT,
        last_probe_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS peers (
        id TEXT PRIMARY KEY,
        node_id TEXT NOT NULL,
        name TEXT NOT NULL,
        owner_label TEXT NOT NULL DEFAULT 'Personal',
        device_type TEXT NOT NULL DEFAULT 'phone',
        ipv4_address TEXT NOT NULL,
        private_key TEXT NOT NULL,
        public_key TEXT NOT NULL,
        preshared_key TEXT NOT NULL,
        routing_mode TEXT NOT NULL CHECK(routing_mode IN ('split', 'full')),
        platform_mode TEXT NOT NULL CHECK(platform_mode IN ('universal', 'android-app-split')),
        preset_ids TEXT NOT NULL DEFAULT '[]',
        custom_cidrs TEXT NOT NULL DEFAULT '[]',
        enabled INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(node_id, ipv4_address),
        FOREIGN KEY (node_id) REFERENCES nodes(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_peers_node_id ON peers(node_id);
    `);
  }

  #seedDefaultsIfEmpty() {
    const row = this.db.prepare('SELECT COUNT(*) AS count FROM nodes').get();
    if (row.count > 0) return;

    const ociNode = this.createNode({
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
      is_virtual_india: false,
    });

    this.createNode({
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
      is_virtual_india: false,
    });

    this.createNode({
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
      is_virtual_india: true,
    });

    this.createPeer({
      node_id: ociNode.id,
      name: 'My iPhone (Demo)',
      owner_label: 'Personal',
      device_type: 'phone',
      routing_mode: 'split',
      platform_mode: 'universal',
      preset_ids: ['ott-streaming', 'banking-upi', 'govt-nri'],
      custom_cidrs: [],
      enabled: true,
    });
  }

  // ---------- Nodes ----------

  listNodes() {
    const rows = this.db
      .prepare(
        `SELECT n.*,
          COUNT(p.id) AS peer_count,
          COALESCE(SUM(CASE WHEN p.enabled = 1 THEN 1 ELSE 0 END), 0) AS enabled_peer_count
         FROM nodes n
         LEFT JOIN peers p ON p.node_id = n.id
         GROUP BY n.id
         ORDER BY n.created_at ASC`
      )
      .all();
    return rows.map(serializeNodePublic);
  }

  getNodeInternal(id) {
    return this.db.prepare('SELECT * FROM nodes WHERE id = ?').get(id) || null;
  }

  getNodePublic(id) {
    const row = this.db
      .prepare(
        `SELECT n.*,
          COUNT(p.id) AS peer_count,
          COALESCE(SUM(CASE WHEN p.enabled = 1 THEN 1 ELSE 0 END), 0) AS enabled_peer_count
         FROM nodes n
         LEFT JOIN peers p ON p.node_id = n.id
         WHERE n.id = ?
         GROUP BY n.id`
      )
      .get(id);
    return serializeNodePublic(row);
  }

  createNode(input) {
    const name = String(input?.name || '').trim();
    const region = String(input?.region || '').trim();
    const city = String(input?.city || '').trim();
    const provider = String(input?.provider || 'custom').trim();
    const endpointHost = String(input?.endpoint_host || '').trim();
    const listenPort = Number(input?.listen_port ?? 51820);
    const subnetCidr = String(input?.subnet_cidr || '10.94.0.0/24').trim();
    const dnsServers = String(input?.dns_servers || '1.1.1.1, 8.8.8.8').trim();
    const mtu = Number(input?.mtu ?? 1380);
    const isVirtualIndia = input?.is_virtual_india ? 1 : 0;

    if (!name || name.length > 80) throw new Error('Node name is required (1–80 chars).');
    if (!region || region.length > 40) throw new Error('Node region is required.');
    if (!city || city.length > 60) throw new Error('Node city is required.');
    if (!VALID_PROVIDERS.has(provider)) {
      throw new Error(`Invalid provider "${provider}".`);
    }
    if (!endpointHost || /\s/.test(endpointHost) || endpointHost.length > 253) {
      throw new Error('Endpoint host/IP must be a valid hostname or IPv4 address.');
    }
    if (!Number.isInteger(listenPort) || listenPort < 1 || listenPort > 65535) {
      throw new Error('Listen port must be an integer between 1 and 65535.');
    }
    if (!isValidIpv4Cidr(subnetCidr)) {
      throw new Error(`Invalid subnet CIDR: "${subnetCidr}".`);
    }
    const subnetInfo = getSubnetInfo(subnetCidr);
    if (!Number.isInteger(mtu) || mtu < 1280 || mtu > 1500) {
      throw new Error('MTU must be an integer between 1280 and 1500.');
    }

    const keys = generateKeyPair();
    const id = input?.id || `node-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();

    this.db
      .prepare(
        `INSERT INTO nodes (
          id, name, region, city, provider, endpoint_host, listen_port,
          subnet_cidr, dns_servers, mtu, private_key, public_key,
          is_virtual_india, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        name,
        region,
        city,
        provider,
        endpointHost,
        listenPort,
        subnetInfo.cidr,
        dnsServers,
        mtu,
        keys.privateKey,
        keys.publicKey,
        isVirtualIndia,
        now
      );

    return this.getNodePublic(id);
  }

  updateNode(id, patch) {
    const existing = this.getNodeInternal(id);
    if (!existing) return null;

    const name = patch.name !== undefined ? String(patch.name).trim() : existing.name;
    const region = patch.region !== undefined ? String(patch.region).trim() : existing.region;
    const city = patch.city !== undefined ? String(patch.city).trim() : existing.city;
    const provider = patch.provider !== undefined ? String(patch.provider).trim() : existing.provider;
    const endpointHost =
      patch.endpoint_host !== undefined ? String(patch.endpoint_host).trim() : existing.endpoint_host;
    const listenPort =
      patch.listen_port !== undefined ? Number(patch.listen_port) : existing.listen_port;
    const dnsServers =
      patch.dns_servers !== undefined ? String(patch.dns_servers).trim() : existing.dns_servers;
    const mtu = patch.mtu !== undefined ? Number(patch.mtu) : existing.mtu;
    const isVirtualIndia =
      patch.is_virtual_india !== undefined ? (patch.is_virtual_india ? 1 : 0) : existing.is_virtual_india;

    if (!name || name.length > 80) throw new Error('Node name is required (1–80 chars).');
    if (!region || region.length > 40) throw new Error('Node region is required.');
    if (!city || city.length > 60) throw new Error('Node city is required.');
    if (!VALID_PROVIDERS.has(provider)) throw new Error(`Invalid provider "${provider}".`);
    if (!endpointHost || /\s/.test(endpointHost) || endpointHost.length > 253) {
      throw new Error('Endpoint host/IP must be a valid hostname or IPv4 address.');
    }
    if (!Number.isInteger(listenPort) || listenPort < 1 || listenPort > 65535) {
      throw new Error('Listen port must be an integer between 1 and 65535.');
    }
    if (!Number.isInteger(mtu) || mtu < 1280 || mtu > 1500) {
      throw new Error('MTU must be an integer between 1280 and 1500.');
    }

    this.db
      .prepare(
        `UPDATE nodes
         SET name = ?, region = ?, city = ?, provider = ?, endpoint_host = ?,
             listen_port = ?, dns_servers = ?, mtu = ?, is_virtual_india = ?
         WHERE id = ?`
      )
      .run(name, region, city, provider, endpointHost, listenPort, dnsServers, mtu, isVirtualIndia, id);

    return this.getNodePublic(id);
  }

  recordNodeProbe(id, probeResult) {
    const existing = this.getNodeInternal(id);
    if (!existing) return null;
    this.db
      .prepare(
        `UPDATE nodes
         SET last_probe_status = ?, last_probe_message = ?, last_probe_at = ?
         WHERE id = ?`
      )
      .run(probeResult.status, probeResult.message, probeResult.checkedAt, id);
    return this.getNodePublic(id);
  }

  deleteNode(id) {
    const result = this.db.prepare('DELETE FROM nodes WHERE id = ?').run(id);
    return result.changes > 0;
  }

  // ---------- Peers ----------

  allocatePeerIp(nodeId) {
    const node = this.getNodeInternal(nodeId);
    if (!node) throw new Error(`Node "${nodeId}" not found.`);
    const rows = this.db
      .prepare('SELECT ipv4_address FROM peers WHERE node_id = ?')
      .all(nodeId);
    return allocateHostFromSubnet(
      node.subnet_cidr,
      rows.map((r) => r.ipv4_address)
    );
  }

  listPeers({ nodeId = null } = {}) {
    const rows = nodeId
      ? this.db
          .prepare('SELECT * FROM peers WHERE node_id = ? ORDER BY created_at ASC')
          .all(nodeId)
      : this.db.prepare('SELECT * FROM peers ORDER BY created_at ASC').all();
    return rows.map(serializePeerPublic);
  }

  listPeersInternal(nodeId) {
    return this.db
      .prepare('SELECT * FROM peers WHERE node_id = ? ORDER BY created_at ASC')
      .all(nodeId)
      .map((row) => ({
        ...row,
        preset_ids: safeJsonParse(row.preset_ids, []),
        custom_cidrs: safeJsonParse(row.custom_cidrs, []),
        enabled: Boolean(row.enabled),
      }));
  }

  getPeerInternal(id) {
    const row = this.db.prepare('SELECT * FROM peers WHERE id = ?').get(id);
    if (!row) return null;
    return {
      ...row,
      preset_ids: safeJsonParse(row.preset_ids, []),
      custom_cidrs: safeJsonParse(row.custom_cidrs, []),
      enabled: Boolean(row.enabled),
    };
  }

  getPeerPublic(id) {
    const row = this.db.prepare('SELECT * FROM peers WHERE id = ?').get(id);
    return serializePeerPublic(row);
  }

  createPeer(input) {
    const nodeId = String(input?.node_id || '').trim();
    const node = this.getNodeInternal(nodeId);
    if (!node) throw new Error(`Target India node "${nodeId}" not found.`);

    const name = String(input?.name || '').trim();
    if (!name || name.length > 64) {
      throw new Error('Device name is required (1–64 chars).');
    }
    const ownerLabel = String(input?.owner_label || 'Personal').trim().slice(0, 48) || 'Personal';
    const rawDeviceType = String(input?.device_type || 'phone').trim().toLowerCase();
    const deviceType = VALID_DEVICE_TYPES.has(rawDeviceType) ? rawDeviceType : 'phone';

    const routingMode = input?.routing_mode === 'full' ? 'full' : 'split';
    const platformMode =
      input?.platform_mode === 'android-app-split' ? 'android-app-split' : 'universal';
    const presetIds = Array.isArray(input?.preset_ids) ? input.preset_ids : [];
    const customCidrs = parseCustomCidrs(input?.custom_cidrs || []);

    // Validate routing plan before persisting
    const plan = buildRoutingPlan({
      routingMode,
      platformMode,
      presetIds,
      customCidrs,
      nodeSubnetCidr: node.subnet_cidr,
    });

    const ipv4 = this.allocatePeerIp(nodeId);
    const keys = generateKeyPair();
    const psk = generatePresharedKey();
    const id = `peer-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const enabled = input?.enabled === false || input?.enabled === 0 ? 0 : 1;

    this.db
      .prepare(
        `INSERT INTO peers (
          id, node_id, name, owner_label, device_type, ipv4_address,
          private_key, public_key, preshared_key, routing_mode, platform_mode,
          preset_ids, custom_cidrs, enabled, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        nodeId,
        name,
        ownerLabel,
        deviceType,
        ipv4,
        keys.privateKey,
        keys.publicKey,
        psk,
        plan.routingMode,
        plan.platformMode,
        JSON.stringify(plan.presetIds),
        JSON.stringify(plan.customCidrs),
        enabled,
        now,
        now
      );

    return this.getPeerPublic(id);
  }

  updatePeer(id, patch) {
    const existing = this.getPeerInternal(id);
    if (!existing) return null;
    const node = this.getNodeInternal(existing.node_id);

    const name = patch.name !== undefined ? String(patch.name).trim() : existing.name;
    if (!name || name.length > 64) {
      throw new Error('Device name is required (1–64 chars).');
    }
    const ownerLabel =
      patch.owner_label !== undefined
        ? String(patch.owner_label).trim().slice(0, 48) || 'Personal'
        : existing.owner_label;
    const rawDeviceType =
      patch.device_type !== undefined
        ? String(patch.device_type).trim().toLowerCase()
        : existing.device_type;
    const deviceType = VALID_DEVICE_TYPES.has(rawDeviceType) ? rawDeviceType : existing.device_type;

    const routingMode = patch.routing_mode !== undefined ? patch.routing_mode : existing.routing_mode;
    const platformMode =
      patch.platform_mode !== undefined ? patch.platform_mode : existing.platform_mode;
    const presetIds = patch.preset_ids !== undefined ? patch.preset_ids : existing.preset_ids;
    const customCidrs =
      patch.custom_cidrs !== undefined ? parseCustomCidrs(patch.custom_cidrs) : existing.custom_cidrs;
    const enabled =
      patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : existing.enabled ? 1 : 0;

    const plan = buildRoutingPlan({
      routingMode,
      platformMode,
      presetIds,
      customCidrs,
      nodeSubnetCidr: node.subnet_cidr,
    });

    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE peers
         SET name = ?, owner_label = ?, device_type = ?, routing_mode = ?,
             platform_mode = ?, preset_ids = ?, custom_cidrs = ?, enabled = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        name,
        ownerLabel,
        deviceType,
        plan.routingMode,
        plan.platformMode,
        JSON.stringify(plan.presetIds),
        JSON.stringify(plan.customCidrs),
        enabled,
        now,
        id
      );

    return this.getPeerPublic(id);
  }

  deletePeer(id) {
    const result = this.db.prepare('DELETE FROM peers WHERE id = ?').run(id);
    return result.changes > 0;
  }

  close() {
    this.db.close();
  }
}
