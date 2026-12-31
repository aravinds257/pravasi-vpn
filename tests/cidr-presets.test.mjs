import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isValidIpv4Cidr,
  isValidIpv6Cidr,
  normalizeIpv4Cidr,
  mergeIpv4Cidrs,
  dedupeAndSortCidrs,
  allocateHostFromSubnet,
} from '../src/presets/cidr.mjs';
import { getPresets, buildRoutingPlan } from '../src/presets/indiaPresets.mjs';

test('CIDR validation accepts valid IPv4/IPv6 CIDRs and rejects invalid ones', () => {
  assert.equal(isValidIpv4Cidr('164.100.0.0/16'), true);
  assert.equal(isValidIpv4Cidr('0.0.0.0/0'), true);
  assert.equal(isValidIpv4Cidr('256.1.1.1/24'), false);
  assert.equal(isValidIpv4Cidr('10.0.0.1/33'), false);
  assert.equal(isValidIpv4Cidr('10.0.0.1'), false);

  assert.equal(isValidIpv6Cidr('::/0'), true);
  assert.equal(isValidIpv6Cidr('2405:200::/29'), true);
  assert.equal(isValidIpv6Cidr('2405:200::/129'), false);
  assert.equal(isValidIpv6Cidr('not::v6::valid/64'), false);
});

test('normalizeIpv4Cidr masks host bits accurately', () => {
  assert.equal(normalizeIpv4Cidr('164.100.12.55/16'), '164.100.0.0/16');
  assert.equal(normalizeIpv4Cidr('10.91.0.42/24'), '10.91.0.0/24');
});

test('mergeIpv4Cidrs merges overlapping and adjacent prefixes into minimal blocks', () => {
  assert.deepEqual(
    mergeIpv4Cidrs(['10.0.0.0/24', '10.0.1.0/24', '10.0.0.128/25']),
    ['10.0.0.0/23']
  );
  assert.deepEqual(
    mergeIpv4Cidrs(['192.168.1.0/24', '192.168.1.0/25', '192.168.2.0/24']),
    ['192.168.1.0/24', '192.168.2.0/24']
  );
  assert.deepEqual(
    dedupeAndSortCidrs(['164.100.5.5/16', '164.100.0.0/16', '2405:200::/29', '2405:200::/29']),
    ['164.100.0.0/16', '2405:200::/29']
  );
});

test('allocateHostFromSubnet skips network and gateway .1 and reuses freed IPs', () => {
  assert.equal(allocateHostFromSubnet('10.91.0.0/24', []), '10.91.0.2');
  assert.equal(allocateHostFromSubnet('10.91.0.0/24', ['10.91.0.2', '10.91.0.4']), '10.91.0.3');
});

test('India presets include all 4 categories and buildRoutingPlan enforces invariants', () => {
  const presets = getPresets();
  assert.equal(presets.length, 4);
  const ids = presets.map((p) => p.id);
  assert.ok(ids.includes('ott-streaming'));
  assert.ok(ids.includes('banking-upi'));
  assert.ok(ids.includes('govt-nri'));
  assert.ok(ids.includes('ecommerce-daily'));

  const fullPlan = buildRoutingPlan({ routingMode: 'full', platformMode: 'universal' });
  assert.deepEqual(fullPlan.allowedIps, ['0.0.0.0/0', '::/0']);
  assert.deepEqual(fullPlan.includedApplications, []);

  assert.throws(() =>
    buildRoutingPlan({ routingMode: 'split', platformMode: 'universal', presetIds: [], customCidrs: [] })
  );
  assert.throws(() =>
    buildRoutingPlan({ routingMode: 'split', platformMode: 'android-app-split', presetIds: [] })
  );
});
