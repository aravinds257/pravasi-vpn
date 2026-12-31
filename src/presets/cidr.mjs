/**
 * IPv4 / IPv6 CIDR parsing, validation, normalization, interval merging, and IPAM allocation.
 */

const MAX_IPV4 = 0xffffffff;

export function parseIpv4(ip) {
  if (typeof ip !== 'string') return null;
  const parts = ip.trim().split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    if (part.length > 1 && part.startsWith('0')) return null;
    const num = Number(part);
    if (num < 0 || num > 255) return null;
    value = (value * 256) + num;
  }
  return value >>> 0;
}

export function intToIpv4(num) {
  const n = num >>> 0;
  return [
    (n >>> 24) & 0xff,
    (n >>> 16) & 0xff,
    (n >>> 8) & 0xff,
    n & 0xff,
  ].join('.');
}

export function isValidIpv4Cidr(cidr) {
  if (typeof cidr !== 'string') return false;
  const trimmed = cidr.trim();
  const slash = trimmed.indexOf('/');
  if (slash === -1 || trimmed.indexOf('/', slash + 1) !== -1) return false;
  const ipStr = trimmed.slice(0, slash);
  const prefixStr = trimmed.slice(slash + 1);
  if (!/^\d{1,2}$/.test(prefixStr)) return false;
  if (prefixStr.length > 1 && prefixStr.startsWith('0')) return false;
  const prefix = Number(prefixStr);
  if (prefix < 0 || prefix > 32) return false;
  return parseIpv4(ipStr) !== null;
}

function parseIpv6Groups(ip) {
  if (typeof ip !== 'string') return null;
  const trimmed = ip.trim().toLowerCase();
  if (!trimmed || /[^0-9a-f:]/.test(trimmed)) return null;
  const doubleColons = trimmed.split('::');
  if (doubleColons.length > 2) return null;
  if (doubleColons.length === 1) {
    const groups = trimmed.split(':');
    if (groups.length !== 8) return null;
    if (groups.some((g) => g.length < 1 || g.length > 4)) return null;
    return groups.map((g) => parseInt(g, 16));
  }
  const left = doubleColons[0] ? doubleColons[0].split(':') : [];
  const right = doubleColons[1] ? doubleColons[1].split(':') : [];
  if (left.some((g) => g.length < 1 || g.length > 4)) return null;
  if (right.some((g) => g.length < 1 || g.length > 4)) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [
    ...left.map((g) => parseInt(g, 16)),
    ...Array(missing).fill(0),
    ...right.map((g) => parseInt(g, 16)),
  ];
}

export function isValidIpv6Cidr(cidr) {
  if (typeof cidr !== 'string') return false;
  const trimmed = cidr.trim();
  const slash = trimmed.indexOf('/');
  if (slash === -1 || trimmed.indexOf('/', slash + 1) !== -1) return false;
  const ipStr = trimmed.slice(0, slash);
  const prefixStr = trimmed.slice(slash + 1);
  if (!/^\d{1,3}$/.test(prefixStr)) return false;
  if (prefixStr.length > 1 && prefixStr.startsWith('0')) return false;
  const prefix = Number(prefixStr);
  if (prefix < 0 || prefix > 128) return false;
  return parseIpv6Groups(ipStr) !== null;
}

export function isValidCidr(cidr) {
  return isValidIpv4Cidr(cidr) || isValidIpv6Cidr(cidr);
}

function prefixToMask(prefix) {
  if (prefix === 0) return 0;
  return (MAX_IPV4 << (32 - prefix)) >>> 0;
}

export function normalizeIpv4Cidr(cidr) {
  if (!isValidIpv4Cidr(cidr)) {
    throw new Error(`Invalid IPv4 CIDR: "${cidr}"`);
  }
  const [ipStr, prefixStr] = cidr.trim().split('/');
  const prefix = Number(prefixStr);
  const ip = parseIpv4(ipStr);
  const mask = prefixToMask(prefix);
  const network = (ip & mask) >>> 0;
  return `${intToIpv4(network)}/${prefix}`;
}

export function cidrToIpv4Range(cidr) {
  if (!isValidIpv4Cidr(cidr)) {
    throw new Error(`Invalid IPv4 CIDR: "${cidr}"`);
  }
  const [ipStr, prefixStr] = cidr.trim().split('/');
  const prefix = Number(prefixStr);
  const ip = parseIpv4(ipStr);
  const mask = prefixToMask(prefix);
  const start = (ip & mask) >>> 0;
  const size = prefix === 0 ? 0x100000000 : 2 ** (32 - prefix);
  const end = start + size - 1;
  return [start, end];
}

function rangeToIpv4Cidrs(start, end) {
  const result = [];
  let current = start;
  while (current <= end) {
    // Largest aligned block size at `current`
    let maxSizeBits = 0;
    if (current === 0) {
      maxSizeBits = 32;
    } else {
      let low = current >>> 0;
      while ((low & 1) === 0 && maxSizeBits < 32) {
        low >>>= 1;
        maxSizeBits++;
      }
    }
    const remaining = end - current + 1;
    while (maxSizeBits > 0 && 2 ** maxSizeBits > remaining) {
      maxSizeBits--;
    }
    const prefix = 32 - maxSizeBits;
    result.push(`${intToIpv4(current)}/${prefix}`);
    current += 2 ** maxSizeBits;
  }
  return result;
}

/**
 * Normalize, sort, merge overlapping/adjacent IPv4 CIDRs, and decompose into minimal prefixes.
 */
export function mergeIpv4Cidrs(cidrs) {
  if (!Array.isArray(cidrs) || cidrs.length === 0) return [];
  const ranges = cidrs.map(cidrToIpv4Range).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged = [ranges[0].slice()];

  for (let i = 1; i < ranges.length; i++) {
    const [start, end] = ranges[i];
    const last = merged[merged.length - 1];
    if (start <= last[1] + 1) {
      if (end > last[1]) last[1] = end;
    } else {
      merged.push([start, end]);
    }
  }

  const out = [];
  for (const [start, end] of merged) {
    out.push(...rangeToIpv4Cidrs(start, end));
  }
  return out;
}

/**
 * Deduplicate and sort mixed IPv4/IPv6 CIDR lists (merging IPv4 intervals cleanly).
 */
export function dedupeAndSortCidrs(cidrs) {
  const ipv4 = [];
  const ipv6 = new Set();

  for (const raw of cidrs) {
    const value = String(raw || '').trim();
    if (!value) continue;
    if (isValidIpv4Cidr(value)) {
      ipv4.push(normalizeIpv4Cidr(value));
    } else if (isValidIpv6Cidr(value)) {
      ipv6.add(value.toLowerCase());
    } else {
      throw new Error(`Invalid CIDR entry: "${value}"`);
    }
  }

  return [...mergeIpv4Cidrs(ipv4), ...Array.from(ipv6).sort()];
}

/**
 * Parse a subnet CIDR and return gateway (`.1`), prefix, and usable host range.
 */
export function getSubnetInfo(subnetCidr) {
  if (!isValidIpv4Cidr(subnetCidr)) {
    throw new Error(`Invalid subnet CIDR: "${subnetCidr}"`);
  }
  const normalized = normalizeIpv4Cidr(subnetCidr);
  const [, prefixStr] = normalized.split('/');
  const prefix = Number(prefixStr);
  if (prefix < 16 || prefix > 30) {
    throw new Error(`Subnet prefix /${prefix} is unsupported; use /16 through /30.`);
  }
  const [start, end] = cidrToIpv4Range(normalized);
  const gateway = intToIpv4(start + 1);
  return {
    cidr: normalized,
    prefix,
    network: intToIpv4(start),
    gateway,
    broadcast: intToIpv4(end),
    firstHost: start + 2,
    lastHost: end - 1,
    totalHosts: Math.max(0, end - start - 2),
  };
}

/**
 * Allocate the lowest unused IPv4 host address inside `subnetCidr`,
 * skipping network, `.1` gateway, and broadcast.
 */
export function allocateHostFromSubnet(subnetCidr, usedIps = []) {
  const info = getSubnetInfo(subnetCidr);
  const usedSet = new Set(usedIps.map((ip) => String(ip).split('/')[0].trim()));
  usedSet.add(info.gateway);

  for (let addr = info.firstHost; addr <= info.lastHost; addr++) {
    const candidate = intToIpv4(addr);
    if (!usedSet.has(candidate)) {
      return candidate;
    }
  }
  throw new Error(`Subnet ${info.cidr} is exhausted (no free peer IP addresses).`);
}
