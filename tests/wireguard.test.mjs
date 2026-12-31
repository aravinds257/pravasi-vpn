import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateKeyPair,
  derivePublicKey,
  generatePresharedKey,
  isValidWgKey,
} from '../src/crypto/wireguard.mjs';
import {
  generateClientConfig,
  generateServerConfig,
  generateLiveSyncScript,
  isPlaceholderEndpoint,
} from '../src/wireguard/configGenerator.mjs';
import { buildRoutingPlan } from '../src/presets/indiaPresets.mjs';

test('X25519 public key derivation matches RFC 7748 Section 6.1 test vector', () => {
  const privHex = '77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a';
  const expectedPubHex = '8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a';
  const privBase64 = Buffer.from(privHex, 'hex').toString('base64');
  const expectedPubBase64 = Buffer.from(expectedPubHex, 'hex').toString('base64');

  assert.equal(isValidWgKey(privBase64), true);
  assert.equal(derivePublicKey(privBase64), expectedPubBase64);
});

test('generateKeyPair produces valid canonical keys that round-trip', () => {
  const kp = generateKeyPair();
  assert.equal(isValidWgKey(kp.privateKey), true);
  assert.equal(isValidWgKey(kp.publicKey), true);
  assert.equal(derivePublicKey(kp.privateKey), kp.publicKey);
  assert.notEqual(kp.privateKey, kp.publicKey);

  const psk = generatePresharedKey();
  assert.equal(isValidWgKey(psk), true);
  assert.equal(isValidWgKey('not-a-key'), false);
});

test('Universal client config NEVER emits IncludedApplications', () => {
  const nodeKeys = generateKeyPair();
  const peerKeys = generateKeyPair();
  const node = {
    name: 'Mumbai OCI',
    city: 'Mumbai',
    region: 'ap-mumbai-1',
    endpoint_host: '129.154.10.20',
    listen_port: 51820,
    subnet_cidr: '10.91.0.0/24',
    dns_servers: '1.1.1.1, 8.8.8.8',
    mtu: 1380,
    public_key: nodeKeys.publicKey,
    private_key: nodeKeys.privateKey,
  };
  const peer = {
    name: 'iPhone 16',
    device_type: 'phone',
    ipv4_address: '10.91.0.2',
    private_key: peerKeys.privateKey,
    public_key: peerKeys.publicKey,
    preshared_key: generatePresharedKey(),
    routing_mode: 'split',
    platform_mode: 'universal',
  };
  const plan = buildRoutingPlan({
    routingMode: 'split',
    platformMode: 'universal',
    presetIds: ['govt-nri'],
    nodeSubnetCidr: node.subnet_cidr,
  });

  const conf = generateClientConfig(peer, node, plan);
  assert.doesNotMatch(conf, /IncludedApplications/);
  assert.match(conf, /164\.100\.0\.0\/16/);
  assert.match(conf, /10\.91\.0\.1\/32/);
  assert.match(conf, /Endpoint = 129\.154\.10\.20:51820/);
  assert.match(conf, /MTU = 1380/);
});

test('Android app-split emits IncludedApplications and full AllowedIPs', () => {
  const nodeKeys = generateKeyPair();
  const peerKeys = generateKeyPair();
  const node = {
    name: 'Home Pi BLR',
    city: 'Bengaluru',
    region: 'residential-in',
    endpoint_host: 'home-in.duckdns.org',
    listen_port: 51820,
    subnet_cidr: '10.92.0.0/24',
    dns_servers: '1.1.1.1',
    mtu: 1380,
    public_key: nodeKeys.publicKey,
    private_key: nodeKeys.privateKey,
  };
  const peer = {
    name: 'Pixel 9',
    device_type: 'phone',
    ipv4_address: '10.92.0.2',
    private_key: peerKeys.privateKey,
    public_key: peerKeys.publicKey,
    preshared_key: generatePresharedKey(),
    routing_mode: 'split',
    platform_mode: 'android-app-split',
  };
  const plan = buildRoutingPlan({
    routingMode: 'split',
    platformMode: 'android-app-split',
    presetIds: ['ott-streaming'],
    nodeSubnetCidr: node.subnet_cidr,
  });

  const conf = generateClientConfig(peer, node, plan);
  assert.match(conf, /IncludedApplications = .*in\.startv\.hotstar/);
  assert.match(conf, /AllowedIPs = 0\.0\.0\.0\/0, ::\/0/);
});

test('Server config and live sync script exclude disabled peers and include MSS clamping', () => {
  const nodeKeys = generateKeyPair();
  const activePeer = { ...generateKeyPair(), name: 'Active', ipv4_address: '10.91.0.2', preshared_key: generatePresharedKey(), enabled: true, routing_mode: 'split', platform_mode: 'universal' };
  const disabledPeer = { ...generateKeyPair(), name: 'Disabled', ipv4_address: '10.91.0.3', preshared_key: generatePresharedKey(), enabled: false, routing_mode: 'full', platform_mode: 'universal' };
  const node = {
    name: 'Mumbai OCI',
    city: 'Mumbai',
    region: 'ap-mumbai-1',
    listen_port: 51820,
    subnet_cidr: '10.91.0.0/24',
    mtu: 1380,
    private_key: nodeKeys.privateKey,
  };

  const serverConf = generateServerConfig(node, [activePeer, disabledPeer]);
  assert.match(serverConf, /--clamp-mss-to-pmtu/);
  assert.match(serverConf, /AllowedIPs = 10\.91\.0\.2\/32/);
  assert.doesNotMatch(serverConf, /10\.91\.0\.3\/32/);

  const syncScript = generateLiveSyncScript(node, [activePeer, disabledPeer]);
  assert.match(syncScript, /wg syncconf wg0 <\(wg-quick strip wg0\)/);
  assert.equal(isPlaceholderEndpoint('YOUR_INDIA_VPS_IP'), true);
  assert.equal(isPlaceholderEndpoint('129.154.12.34'), false);
});
