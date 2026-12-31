import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import dns from 'node:dns/promises';
import { fileURLToPath } from 'node:url';
import { PravasiDatabase } from './db/database.mjs';
import { getPresets, buildRoutingPlan } from './presets/indiaPresets.mjs';
import {
  generateClientConfig,
  generateServerConfig,
  generateLiveSyncScript,
  isPlaceholderEndpoint,
  sanitizeFilename,
} from './wireguard/configGenerator.mjs';
import { generateNodeDeployScript, probeNodeEndpoint } from './wireguard/deployGenerator.mjs';
import { renderQrSvg, QrCapacityError } from './crypto/qrcode.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '../public');
const MAX_BODY_BYTES = 1024 * 1024; // 1 MiB

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; base-uri 'self'; frame-ancestors 'none';",
};

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function sendText(res, statusCode, content, { contentType = 'text/plain; charset=utf-8', downloadName = null } = {}) {
  const headers = {
    ...SECURITY_HEADERS,
    'Content-Type': contentType,
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(content),
  };
  if (downloadName) {
    headers['Content-Disposition'] = `attachment; filename="${downloadName}"`;
  }
  res.writeHead(statusCode, headers);
  res.end(content);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        req.destroy();
        reject(Object.assign(new Error('Request body exceeds 1 MB limit.'), { statusCode: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (total === 0) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(Object.assign(new Error('JSON request body must be an object.'), { statusCode: 400 }));
          return;
        }
        resolve(parsed);
      } catch {
        reject(Object.assign(new Error('Invalid JSON payload.'), { statusCode: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function serveStaticFile(res, urlPath) {
  const decoded = decodeURIComponent(urlPath);
  const relPath = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
  const resolved = path.resolve(PUBLIC_DIR, relPath);
  if (resolved !== PUBLIC_DIR && !resolved.startsWith(PUBLIC_DIR + path.sep)) {
    sendJson(res, 403, { error: 'Forbidden path.' });
    return;
  }

  fs.stat(resolved, (err, stat) => {
    if (err || !stat.isFile()) {
      sendJson(res, 404, { error: 'Not found.' });
      return;
    }
    const ext = path.extname(resolved).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': contentType,
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300',
    });
    fs.createReadStream(resolved).pipe(res);
  });
}

function computePeerConfigAndPlan(db, peerId) {
  const peer = db.getPeerInternal(peerId);
  if (!peer) return null;
  const node = db.getNodeInternal(peer.node_id);
  if (!node) return null;
  const routingPlan = buildRoutingPlan({
    routingMode: peer.routing_mode,
    platformMode: peer.platform_mode,
    presetIds: peer.preset_ids,
    customCidrs: peer.custom_cidrs,
    nodeSubnetCidr: node.subnet_cidr,
  });
  const config = generateClientConfig(peer, node, routingPlan);
  return { peer, node, routingPlan, config };
}

function handleError(res, err) {
  const status =
    err?.statusCode ||
    (String(err?.message || '').includes('UNIQUE constraint') ? 409 : 400);
  sendJson(res, status, { error: err?.message || 'Unexpected server error.' });
}

function isValidDomain(domain) {
  if (!domain || typeof domain !== 'string') return false;
  const d = domain.trim().toLowerCase();
  if (d.length < 3 || d.length > 253) return false;
  return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(d);
}

async function resolveDomainsToCidrs(domains) {
  const unique = Array.from(
    new Set(
      domains
        .map((d) => String(d || '').trim().toLowerCase().replace(/^https?:\/\//, '').split('/')[0])
        .filter(Boolean)
    )
  ).slice(0, 20);

  const results = [];
  const cidrs = new Set();

  for (const domain of unique) {
    if (!isValidDomain(domain)) {
      results.push({ domain, ips: [], cidrs: [], error: 'Invalid domain format' });
      continue;
    }
    try {
      const lookup = dns.resolve4(domain);
      const timeout = new Promise((_, reject) =>
        setTimeout(() => reject(new Error('DNS timeout')), 2500)
      );
      const ips = await Promise.race([lookup, timeout]);
      const hostCidrs = ips.map((ip) => `${ip}/32`);
      hostCidrs.forEach((c) => cidrs.add(c));
      results.push({ domain, ips, cidrs: hostCidrs, error: null });
    } catch (err) {
      results.push({ domain, ips: [], cidrs: [], error: err.code || err.message });
    }
  }

  return {
    results,
    cidrs: Array.from(cidrs).sort(),
  };
}

export function createServer({ dbPath } = {}) {
  const db = new PravasiDatabase(dbPath);

  const server = http.createServer(async (req, res) => {
    try {
      const method = req.method || 'GET';
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      const pathname = url.pathname;

      if (pathname === '/api/health' && method === 'GET') {
        const nodes = db.listNodes();
        const peers = db.listPeers();
        sendJson(res, 200, {
          status: 'ok',
          service: 'PravasiVPN',
          nodeCount: nodes.length,
          peerCount: peers.length,
          enabledPeerCount: peers.filter((p) => p.enabled).length,
          cryptoEngine: 'Node X25519 (RFC 7748)',
          sqliteEngine: 'node:sqlite',
          qrEngine: 'Pure-JS ISO/IEC 18004 (v1–v40)',
          timestamp: new Date().toISOString(),
        });
        return;
      }

      if (pathname === '/api/presets' && method === 'GET') {
        sendJson(res, 200, { presets: getPresets() });
        return;
      }

      if (pathname === '/api/presets/preview' && method === 'POST') {
        const body = await readJsonBody(req);
        const node = body.node_id ? db.getNodeInternal(String(body.node_id)) : null;
        const plan = buildRoutingPlan({
          routingMode: body.routing_mode || 'split',
          platformMode: body.platform_mode || 'universal',
          presetIds: body.preset_ids || [],
          customCidrs: body.custom_cidrs || [],
          resolvedCidrs: body.resolved_cidrs || [],
          nodeSubnetCidr: node?.subnet_cidr || '10.91.0.0/24',
        });
        // Estimate full WireGuard config byte size for QR scannability preview
        const estimatedBytes =
          220 +
          plan.allowedIps.join(', ').length +
          (plan.includedApplications.length > 0
            ? 26 + plan.includedApplications.join(', ').length
            : 0);
        sendJson(res, 200, {
          ...plan,
          allowedIpsCount: plan.allowedIps.length,
          estimatedConfigBytes: estimatedBytes,
          qrScannable: estimatedBytes <= 2300,
        });
        return;
      }

      if (pathname === '/api/dns/resolve' && method === 'POST') {
        const body = await readJsonBody(req);
        const rawDomains = Array.isArray(body.domains)
          ? body.domains
          : String(body.domains || '').split(/[\s,;]+/);
        const resolved = await resolveDomainsToCidrs(rawDomains);
        sendJson(res, 200, resolved);
        return;
      }

      // ---- Nodes ----
      if (pathname === '/api/nodes' && method === 'GET') {
        sendJson(res, 200, { nodes: db.listNodes() });
        return;
      }

      if (pathname === '/api/nodes' && method === 'POST') {
        const body = await readJsonBody(req);
        const node = db.createNode(body);
        sendJson(res, 201, { node });
        return;
      }

      const nodeMatch = pathname.match(/^\/api\/nodes\/([^/]+)(?:\/([a-z-]+))?$/);
      if (nodeMatch) {
        const nodeId = decodeURIComponent(nodeMatch[1]);
        const sub = nodeMatch[2] || '';

        if (!sub && method === 'GET') {
          const node = db.getNodePublic(nodeId);
          if (!node) return sendJson(res, 404, { error: 'Node not found.' });
          return sendJson(res, 200, { node });
        }

        if (!sub && method === 'PATCH') {
          const body = await readJsonBody(req);
          const updated = db.updateNode(nodeId, body);
          if (!updated) return sendJson(res, 404, { error: 'Node not found.' });
          return sendJson(res, 200, { node: updated });
        }

        if (!sub && method === 'DELETE') {
          const ok = db.deleteNode(nodeId);
          if (!ok) return sendJson(res, 404, { error: 'Node not found.' });
          return sendJson(res, 200, { deleted: true, id: nodeId });
        }

        if (sub === 'server-config' && method === 'GET') {
          const node = db.getNodeInternal(nodeId);
          if (!node) return sendJson(res, 404, { error: 'Node not found.' });
          const peers = db.listPeersInternal(nodeId);
          const content = generateServerConfig(node, peers);
          if (url.searchParams.get('download') === '1') {
            return sendText(res, 200, content, { downloadName: 'wg0.conf' });
          }
          return sendJson(res, 200, {
            nodeId,
            filename: 'wg0.conf',
            content,
            enabledPeers: peers.filter((p) => p.enabled).length,
          });
        }

        if (sub === 'deploy-script' && method === 'GET') {
          const node = db.getNodeInternal(nodeId);
          if (!node) return sendJson(res, 404, { error: 'Node not found.' });
          const peers = db.listPeersInternal(nodeId);
          const content = generateNodeDeployScript(node, peers);
          const filename = `deploy-${sanitizeFilename(node.name)}.sh`;
          if (url.searchParams.get('download') === '1') {
            return sendText(res, 200, content, {
              contentType: 'text/x-shellscript; charset=utf-8',
              downloadName: filename,
            });
          }
          return sendJson(res, 200, { nodeId, filename, content });
        }

        if (sub === 'sync-script' && method === 'GET') {
          const node = db.getNodeInternal(nodeId);
          if (!node) return sendJson(res, 404, { error: 'Node not found.' });
          const peers = db.listPeersInternal(nodeId);
          const content = generateLiveSyncScript(node, peers);
          const filename = `sync-${sanitizeFilename(node.name)}.sh`;
          if (url.searchParams.get('download') === '1') {
            return sendText(res, 200, content, {
              contentType: 'text/x-shellscript; charset=utf-8',
              downloadName: filename,
            });
          }
          return sendJson(res, 200, { nodeId, filename, content });
        }

        if (sub === 'probe' && method === 'POST') {
          const node = db.getNodeInternal(nodeId);
          if (!node) return sendJson(res, 404, { error: 'Node not found.' });
          const probe = await probeNodeEndpoint(node);
          const updatedNode = db.recordNodeProbe(nodeId, probe);
          return sendJson(res, 200, { probe, node: updatedNode });
        }
      }

      // ---- Peers ----
      if (pathname === '/api/peers' && method === 'GET') {
        const nodeId = url.searchParams.get('node_id') || null;
        sendJson(res, 200, { peers: db.listPeers({ nodeId }) });
        return;
      }

      if (pathname === '/api/peers' && method === 'POST') {
        const body = await readJsonBody(req);
        const peer = db.createPeer(body);
        sendJson(res, 201, { peer });
        return;
      }

      const peerMatch = pathname.match(/^\/api\/peers\/([^/]+)(?:\/([a-z-]+))?$/);
      if (peerMatch) {
        const peerId = decodeURIComponent(peerMatch[1]);
        const sub = peerMatch[2] || '';

        if (!sub && method === 'GET') {
          const peer = db.getPeerPublic(peerId);
          if (!peer) return sendJson(res, 404, { error: 'Device not found.' });
          return sendJson(res, 200, { peer });
        }

        if (!sub && method === 'PATCH') {
          const body = await readJsonBody(req);
          const updated = db.updatePeer(peerId, body);
          if (!updated) return sendJson(res, 404, { error: 'Device not found.' });
          return sendJson(res, 200, { peer: updated });
        }

        if (!sub && method === 'DELETE') {
          const ok = db.deletePeer(peerId);
          if (!ok) return sendJson(res, 404, { error: 'Device not found.' });
          return sendJson(res, 200, { deleted: true, id: peerId });
        }

        if (sub === 'config' && method === 'GET') {
          const data = computePeerConfigAndPlan(db, peerId);
          if (!data) return sendJson(res, 404, { error: 'Device not found.' });
          const filename = `pravasi-${sanitizeFilename(data.peer.name)}.conf`;
          if (url.searchParams.get('download') === '1') {
            return sendText(res, 200, data.config, { downloadName: filename });
          }
          return sendJson(res, 200, {
            peerId,
            filename,
            content: data.config,
            routingPlan: data.routingPlan,
            placeholderEndpoint: isPlaceholderEndpoint(data.node.endpoint_host),
            nodeEndpoint: `${data.node.endpoint_host}:${data.node.listen_port}`,
          });
        }

        if (sub === 'qr' && method === 'GET') {
          const data = computePeerConfigAndPlan(db, peerId);
          if (!data) return sendJson(res, 404, { error: 'Device not found.' });
          const ecc = url.searchParams.get('ecc') === 'M' ? 'M' : 'L';
          try {
            const qr = renderQrSvg(data.config, { ecc });
            if (url.searchParams.get('format') === 'svg') {
              return sendText(res, 200, qr.svg, { contentType: 'image/svg+xml; charset=utf-8' });
            }
            const warning = isPlaceholderEndpoint(data.node.endpoint_host)
              ? `Node endpoint "${data.node.endpoint_host}" is still a placeholder. Update it with your real India server IP before scanning.`
              : qr.version > 25
                ? `Config is dense (QR v${qr.version}, ${qr.byteLength} bytes). If your phone camera struggles to focus, download the .conf file instead.`
                : null;
            return sendJson(res, 200, {
              ...qr,
              scannable: qr.version <= 32,
              placeholderEndpoint: isPlaceholderEndpoint(data.node.endpoint_host),
              warning,
              filename: `pravasi-${sanitizeFilename(data.peer.name)}.conf`,
              config: data.config,
              routingPlan: data.routingPlan,
            });
          } catch (err) {
            if (err instanceof QrCapacityError) {
              return sendJson(res, 200, {
                svg: null,
                scannable: false,
                byteLength: err.byteLength,
                ecc: err.ecc,
                warning: `${err.message} Download the .conf file directly to import this profile.`,
                config: data.config,
                routingPlan: data.routingPlan,
              });
            }
            throw err;
          }
        }
      }

      if (pathname.startsWith('/api/')) {
        sendJson(res, 404, { error: `API route not found: ${method} ${pathname}` });
        return;
      }

      if (method === 'GET' || method === 'HEAD') {
        serveStaticFile(res, pathname);
        return;
      }

      sendJson(res, 405, { error: 'Method not allowed.' });
    } catch (err) {
      handleError(res, err);
    }
  });

  return {
    server,
    db,
    close: () =>
      new Promise((resolve) => {
        server.close(() => {
          db.close();
          resolve();
        });
      }),
  };
}
