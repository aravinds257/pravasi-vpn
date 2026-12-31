import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../src/server.mjs';

async function startTestServer() {
  const { server, db, close } = createServer({ dbPath: ':memory:' });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return { baseUrl, db, close };
}

test('API lifecycle: health, nodes privacy, peer IPAM reuse, .conf download, QR SVG, and path traversal block', async () => {
  const { baseUrl, close } = await startTestServer();
  try {
    // 1. Health & static index
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.status, 'ok');
    assert.equal(health.nodeCount, 3);
    assert.equal(health.peerCount, 1);

    const indexRes = await fetch(`${baseUrl}/`);
    assert.equal(indexRes.status, 200);
    const html = await indexRes.text();
    assert.match(html, /PravasiVPN/);

    // 2. Nodes must NEVER leak private_key
    const nodesRes = await fetch(`${baseUrl}/api/nodes`);
    assert.equal(nodesRes.status, 200);
    const { nodes } = await nodesRes.json();
    assert.equal(nodes.length, 3);
    for (const node of nodes) {
      assert.equal('private_key' in node, false);
      assert.ok(node.public_key.length === 44);
    }

    const ociNode = nodes.find((n) => n.id === 'node-oci-mumbai');
    assert.equal(ociNode.is_placeholder, true);

    // 3. Update node endpoint
    const patchRes = await fetch(`${baseUrl}/api/nodes/${ociNode.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint_host: '129.154.99.88' }),
    });
    assert.equal(patchRes.status, 200);
    const { node: updatedNode } = await patchRes.json();
    assert.equal(updatedNode.is_placeholder, false);

    // 4. Create peers and verify IPAM allocation & reuse after delete
    const p1Res = await fetch(`${baseUrl}/api/peers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        node_id: ociNode.id,
        name: 'Pixel Split Test',
        device_type: 'phone',
        routing_mode: 'split',
        platform_mode: 'android-app-split',
        preset_ids: ['ott-streaming', 'banking-upi'],
      }),
    });
    assert.equal(p1Res.status, 201);
    const { peer: p1 } = await p1Res.json();
    assert.equal(p1.ipv4_address, '10.91.0.3'); // .2 taken by seeded demo peer

    const p2Res = await fetch(`${baseUrl}/api/peers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        node_id: ociNode.id,
        name: 'MacBook Air',
        device_type: 'laptop',
        routing_mode: 'split',
        platform_mode: 'universal',
        preset_ids: ['govt-nri'],
      }),
    });
    assert.equal(p2Res.status, 201);
    const { peer: p2 } = await p2Res.json();
    assert.equal(p2.ipv4_address, '10.91.0.4');

    // Delete p1 and verify next peer reuses 10.91.0.3
    const delRes = await fetch(`${baseUrl}/api/peers/${p1.id}`, { method: 'DELETE' });
    assert.equal(delRes.status, 200);

    const p3Res = await fetch(`${baseUrl}/api/peers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        node_id: ociNode.id,
        name: 'iPad Reused IP',
        device_type: 'tablet',
        routing_mode: 'full',
        platform_mode: 'universal',
      }),
    });
    assert.equal(p3Res.status, 201);
    const { peer: p3 } = await p3Res.json();
    assert.equal(p3.ipv4_address, '10.91.0.3');

    // 5. Verify .conf download headers and content
    const confRes = await fetch(`${baseUrl}/api/peers/${p2.id}/config?download=1`);
    assert.equal(confRes.status, 200);
    assert.match(confRes.headers.get('content-disposition') || '', /attachment; filename="pravasi-macbook-air\.conf"/);
    const confText = await confRes.text();
    assert.match(confText, /Endpoint = 129\.154\.99\.88:51820/);
    assert.doesNotMatch(confText, /IncludedApplications/);

    // 6. Verify QR JSON and raw SVG endpoints
    const qrJsonRes = await fetch(`${baseUrl}/api/peers/${p2.id}/qr`);
    assert.equal(qrJsonRes.status, 200);
    const qrJson = await qrJsonRes.json();
    assert.equal(qrJson.scannable, true);
    assert.equal(qrJson.placeholderEndpoint, false);
    assert.match(qrJson.svg, /^<svg/);

    const qrSvgRes = await fetch(`${baseUrl}/api/peers/${p3.id}/qr?format=svg`);
    assert.equal(qrSvgRes.status, 200);
    assert.match(qrSvgRes.headers.get('content-type') || '', /image\/svg\+xml/);

    // 7. Verify presets preview endpoint
    const prevRes = await fetch(`${baseUrl}/api/presets/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        node_id: ociNode.id,
        routing_mode: 'split',
        platform_mode: 'universal',
        preset_ids: ['govt-nri', 'banking-upi'],
        custom_cidrs: '164.100.5.5/16',
      }),
    });
    assert.equal(prevRes.status, 200);
    const prev = await prevRes.json();
    assert.ok(prev.allowedIps.includes('164.100.0.0/16'));
    assert.ok(prev.allowedIps.includes('10.91.0.1/32'));

    // 8. Verify deploy-script, server-config, and sync-script endpoints
    for (const sub of ['deploy-script', 'server-config', 'sync-script']) {
      const r = await fetch(`${baseUrl}/api/nodes/${ociNode.id}/${sub}`);
      assert.equal(r.status, 200);
      const data = await r.json();
      assert.ok(data.content.length > 50);
    }

    // 9. Verify static path traversal is blocked
    const travRes = await fetch(`${baseUrl}/%2e%2e/package.json`);
    assert.ok(travRes.status === 403 || travRes.status === 404);
  } finally {
    await close();
  }
});
