import test from 'node:test';
import assert from 'node:assert/strict';
import {
  encodeQr,
  renderQrSvg,
  buildDataCodewords,
  splitAndAddEccBlocks,
  gfVerifySyndromes,
  getMaxByteCapacity,
  QrCapacityError,
} from '../src/crypto/qrcode.mjs';
import { generateKeyPair, generatePresharedKey } from '../src/crypto/wireguard.mjs';
import { buildRoutingPlan } from '../src/presets/indiaPresets.mjs';
import { generateClientConfig } from '../src/wireguard/configGenerator.mjs';

function assertZeroSyndromes(payload, ecc = 'L') {
  const bytes = Buffer.from(payload, 'utf8');
  const qr = encodeQr(payload, { ecc });
  const data = buildDataCodewords(bytes, qr.version, ecc);
  const { blocks, eccBlocks, blockEccLen } = splitAndAddEccBlocks(data, qr.version, ecc);

  for (let i = 0; i < blocks.length; i++) {
    const codeword = new Uint8Array(blocks[i].length + eccBlocks[i].length);
    codeword.set(blocks[i], 0);
    codeword.set(eccBlocks[i], blocks[i].length);
    const syndromes = gfVerifySyndromes(codeword, blockEccLen);
    assert.ok(
      syndromes.every((s) => s === 0),
      `Non-zero RS syndrome for QR v${qr.version} ECC-${ecc} block ${i}: ${Array.from(syndromes)}`
    );
  }
  return qr;
}

test('QR capacity matches ISO/IEC 18004 byte-mode limits', () => {
  assert.equal(getMaxByteCapacity(1, 'L'), 17);
  assert.equal(getMaxByteCapacity(1, 'M'), 14);
  assert.equal(getMaxByteCapacity(40, 'L'), 2953);
  assert.equal(getMaxByteCapacity(40, 'M'), 2331);
});

test('QR encoder produces valid zero-syndrome Reed-Solomon codewords across sizes and ECC levels', () => {
  const nodeKeys = generateKeyPair();
  const peerKeys = generateKeyPair();
  const node = {
    name: 'Mumbai Free Tier',
    city: 'Mumbai',
    region: 'ap-mumbai-1',
    endpoint_host: '129.154.22.33',
    listen_port: 51820,
    subnet_cidr: '10.91.0.0/24',
    dns_servers: '1.1.1.1, 8.8.8.8',
    mtu: 1380,
    public_key: nodeKeys.publicKey,
  };
  const peer = {
    name: 'My Phone',
    device_type: 'phone',
    ipv4_address: '10.91.0.2',
    private_key: peerKeys.privateKey,
    public_key: peerKeys.publicKey,
    preshared_key: generatePresharedKey(),
    routing_mode: 'full',
    platform_mode: 'universal',
  };

  // Short text (v1)
  const v1 = assertZeroSyndromes('PravasiVPN', 'L');
  assert.equal(v1.version, 1);
  assert.equal(v1.size, 21);

  // Full-tunnel WireGuard config
  const fullConf = generateClientConfig(peer, node, buildRoutingPlan({ routingMode: 'full' }));
  const fullQr = assertZeroSyndromes(fullConf, 'L');
  assert.ok(fullQr.version >= 10 && fullQr.version <= 20);
  assertZeroSyndromes(fullConf, 'M');

  // All 4 presets merged split-tunnel WireGuard config
  const splitConf = generateClientConfig(
    peer,
    node,
    buildRoutingPlan({
      routingMode: 'split',
      platformMode: 'universal',
      presetIds: ['ott-streaming', 'banking-upi', 'govt-nri', 'ecommerce-daily'],
      nodeSubnetCidr: node.subnet_cidr,
    })
  );
  assertZeroSyndromes(splitConf, 'L');
  assertZeroSyndromes(splitConf, 'M');

  // Large payload near v30+ to exercise multi-block group 1 / group 2 interleaving
  const largePayload = 'A'.repeat(1800);
  const largeQr = assertZeroSyndromes(largePayload, 'L');
  assert.ok(largeQr.version >= 30);
});

test('renderQrSvg returns valid crisp SVG and throws QrCapacityError above v40 capacity', () => {
  const result = renderQrSvg('wg://test-pravasi-vpn', { ecc: 'L' });
  assert.match(result.svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(result.svg, /<path d="M/);
  assert.match(result.svg, /<\/svg>$/);

  assert.throws(
    () => renderQrSvg('X'.repeat(3000), { ecc: 'L' }),
    (err) => err instanceof QrCapacityError
  );
});
