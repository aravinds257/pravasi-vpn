import { dedupeAndSortCidrs, getSubnetInfo, isValidCidr } from './cidr.mjs';

export const INDIA_PRESETS = [
  {
    id: 'ott-streaming',
    name: 'Indian OTT & Sports',
    shortName: 'OTT & Sports',
    category: 'Streaming',
    icon: 'tv',
    description:
      'Route JioHotstar, SonyLIV, Zee5, JioCinema, SunNXT, Aha, and FanCode through your India exit node for IPL, cricket, and regional catalogs.',
    services: [
      { name: 'JioHotstar', domain: 'hotstar.com' },
      { name: 'SonyLIV', domain: 'sonyliv.com' },
      { name: 'Zee5', domain: 'zee5.com' },
      { name: 'JioCinema', domain: 'jiocinema.com' },
      { name: 'SunNXT', domain: 'sunnxt.com' },
      { name: 'Aha', domain: 'aha.video' },
      { name: 'FanCode', domain: 'fancode.com' },
    ],
    cidrs: [
      // Representative Reliance Jio / Indian OTT / regional broadcaster prefixes
      '49.32.0.0/13',
      '49.40.0.0/14',
      '115.240.0.0/13',
      '103.249.120.0/22',
      '103.235.44.0/22',
      '103.4.96.0/22',
      '114.143.0.0/16',
    ],
    androidPackages: [
      'in.startv.hotstar',
      'com.sonyliv',
      'com.graymatrix.did',
      'com.jio.media.ondemand',
      'com.suntv.sunnxt',
      'ahaflix.tv',
      'com.fancode.app',
    ],
    note:
      'Major OTT platforms serve video segments through geo-distributed CDNs (Akamai, CloudFront, Fastly). For 100% reliable live sports & 4K playback on mobile, use Android App-Level Split-Tunnel or Full India Tunnel on a Residential India node.',
  },
  {
    id: 'banking-upi',
    name: 'Indian Banking, UPI & Investing',
    shortName: 'Banking & UPI',
    category: 'Finance',
    icon: 'landmark',
    description:
      'Keep NRI net banking, UPI apps, and Indian brokerages working smoothly without geo-block warnings while leaving local foreign traffic untouched.',
    services: [
      { name: 'SBI NetBanking', domain: 'onlinesbi.sbi' },
      { name: 'HDFC Bank', domain: 'hdfcbank.com' },
      { name: 'ICICI Bank', domain: 'icicibank.com' },
      { name: 'Axis Bank', domain: 'axisbank.com' },
      { name: 'Kotak Mahindra', domain: 'kotak.com' },
      { name: 'NPCI / UPI', domain: 'npci.org.in' },
      { name: 'Zerodha Kite', domain: 'zerodha.com' },
      { name: 'Groww', domain: 'groww.in' },
    ],
    cidrs: [
      // Representative Indian banking, exchange & fintech gateway prefixes
      '103.68.184.0/22',
      '115.114.0.0/16',
      '121.240.0.0/14',
      '14.140.0.0/14',
      '182.71.0.0/16',
      '202.138.96.0/19',
    ],
    androidPackages: [
      'com.sbi.lotusintouch',
      'com.snapwork.hdfc',
      'com.csam.icici.bank.imobile',
      'com.axis.mobile',
      'com.msf.kbank.mobile',
      'in.org.npci.upiapp',
      'com.zerodha.kite3',
      'com.nextbillion.groww',
    ],
    note:
      'Banks may still send OTPs to your registered Indian SIM. Using a consistent static India VPS or home IP reduces repeated fraud-check lockouts.',
  },
  {
    id: 'govt-nri',
    name: 'Indian Govt & NRI Portals',
    shortName: 'Govt & NRI',
    category: 'Government',
    icon: 'shield',
    description:
      'Unblock NIC/gov.in portals that drop overseas IPs — Income Tax e-Filing, UIDAI/Aadhaar, EPFO, DigiLocker, IRCTC, Passport Seva, and Parivahan.',
    services: [
      { name: 'Income Tax e-Filing', domain: 'incometax.gov.in' },
      { name: 'UIDAI / Aadhaar', domain: 'uidai.gov.in' },
      { name: 'EPFO Member Portal', domain: 'epfindia.gov.in' },
      { name: 'DigiLocker', domain: 'digilocker.gov.in' },
      { name: 'IRCTC Rail Connect', domain: 'irctc.co.in' },
      { name: 'Passport Seva', domain: 'passportindia.gov.in' },
      { name: 'Parivahan Sewa', domain: 'parivahan.gov.in' },
    ],
    cidrs: [
      // National Informatics Centre (NIC), gov.in, and RailTel ranges
      '164.100.0.0/16',
      '117.239.0.0/16',
      '103.21.244.0/22',
      '103.229.104.0/22',
      '180.179.0.0/16',
    ],
    androidPackages: [
      'com.digilocker.android',
      'in.gov.uidai.mAadhaarPlus',
      'cris.org.in.prs.ima',
      'in.gov.umang.negd.g2c',
    ],
    note:
      'Government portals rarely rely on foreign CDNs, making CIDR split-tunneling extremely effective across iOS, macOS, Windows, and routers.',
  },
  {
    id: 'ecommerce-daily',
    name: 'Indian E-Commerce & Daily',
    shortName: 'E-Commerce',
    category: 'Everyday',
    icon: 'shopping-bag',
    description:
      'Order gifts home, book domestic travel, or check local Indian prices on Flipkart, Myntra, Swiggy, Zomato, BookMyShow, MakeMyTrip, Jio, and Airtel.',
    services: [
      { name: 'Flipkart', domain: 'flipkart.com' },
      { name: 'Myntra', domain: 'myntra.com' },
      { name: 'Swiggy', domain: 'swiggy.com' },
      { name: 'Zomato', domain: 'zomato.com' },
      { name: 'BookMyShow', domain: 'bookmyshow.com' },
      { name: 'MakeMyTrip', domain: 'makemytrip.com' },
      { name: 'MyJio', domain: 'jio.com' },
      { name: 'Airtel Thanks', domain: 'airtel.in' },
    ],
    cidrs: [
      '163.53.76.0/22',
      '103.243.168.0/22',
      '103.208.160.0/22',
      '103.245.140.0/22',
      '122.160.0.0/12',
    ],
    androidPackages: [
      'com.flipkart.android',
      'com.myntra.android',
      'in.swiggy.android',
      'com.application.zomato',
      'com.bt.bms',
      'com.makemytrip',
      'com.jio.myjio',
      'com.myairtelapp',
    ],
    note:
      'Ideal when sending deliveries or booking tickets in India without triggering overseas bot/WAF blocks on Swiggy, BookMyShow, or Myntra.',
  },
];

const PRESET_MAP = new Map(INDIA_PRESETS.map((p) => [p.id, p]));

export function getPresets() {
  return INDIA_PRESETS;
}

export function getPresetById(id) {
  return PRESET_MAP.get(id) || null;
}

export function parseCustomCidrs(input) {
  if (Array.isArray(input)) {
    return input.map((s) => String(s).trim()).filter(Boolean);
  }
  if (typeof input !== 'string') return [];
  return input
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Build the effective WireGuard routing plan for a peer.
 *
 * Rules:
 * - `full`: AllowedIPs = 0.0.0.0/0, ::/0; IncludedApplications = []
 * - `split` + `android-app-split`: Android VpnService scopes traffic strictly to the
 *   listed apps, so AllowedIPs MUST be 0.0.0.0/0, ::/0 so CDN edge IPs inside those apps
 *   never leak or stall.
 * - `split` + `universal`: Merge preset CIDRs + customCidrs + resolvedCidrs and ALWAYS
 *   include the VPN node's gateway /32 so tunnel management & pings work.
 */
export function buildRoutingPlan({
  routingMode = 'split',
  platformMode = 'universal',
  presetIds = [],
  customCidrs = [],
  resolvedCidrs = [],
  nodeSubnetCidr = '10.91.0.0/24',
} = {}) {
  if (routingMode !== 'full' && routingMode !== 'split') {
    throw new Error(`Invalid routing_mode "${routingMode}". Expected "full" or "split".`);
  }
  if (platformMode !== 'universal' && platformMode !== 'android-app-split') {
    throw new Error(
      `Invalid platform_mode "${platformMode}". Expected "universal" or "android-app-split".`
    );
  }

  const normalizedPresetIds = [];
  const seenPresetIds = new Set();
  for (const id of Array.isArray(presetIds) ? presetIds : []) {
    if (!PRESET_MAP.has(id)) {
      throw new Error(`Unknown preset ID: "${id}"`);
    }
    if (!seenPresetIds.has(id)) {
      seenPresetIds.add(id);
      normalizedPresetIds.push(id);
    }
  }

  const parsedCustom = parseCustomCidrs(customCidrs);
  for (const entry of parsedCustom) {
    if (!isValidCidr(entry)) {
      throw new Error(`Invalid custom CIDR: "${entry}" (use format like 103.21.244.0/22)`);
    }
  }

  const parsedResolved = parseCustomCidrs(resolvedCidrs);
  for (const entry of parsedResolved) {
    if (!isValidCidr(entry)) {
      throw new Error(`Invalid resolved CIDR: "${entry}"`);
    }
  }

  if (routingMode === 'full') {
    return {
      routingMode: 'full',
      platformMode,
      presetIds: normalizedPresetIds,
      customCidrs: parsedCustom,
      allowedIps: ['0.0.0.0/0', '::/0'],
      includedApplications: [],
      summary: 'Full India Tunnel — all device traffic routes via India',
      warnings: [],
    };
  }

  // Split-tunnel modes require at least one preset or custom/resolved CIDR (or preset for Android)
  if (platformMode === 'android-app-split') {
    const pkgSet = new Set();
    for (const id of normalizedPresetIds) {
      for (const pkg of PRESET_MAP.get(id).androidPackages) {
        pkgSet.add(pkg);
      }
    }
    if (pkgSet.size === 0) {
      throw new Error(
        'Android App-Level Split-Tunnel requires at least one India preset with Android packages.'
      );
    }
    return {
      routingMode: 'split',
      platformMode: 'android-app-split',
      presetIds: normalizedPresetIds,
      customCidrs: parsedCustom,
      allowedIps: ['0.0.0.0/0', '::/0'],
      includedApplications: Array.from(pkgSet),
      summary: `Android App-Split — ${pkgSet.size} Indian apps routed via India`,
      warnings: [
        'IncludedApplications is an Android WireGuard extension. Do not import this file on iOS/macOS/Windows.',
      ],
    };
  }

  const combined = [];
  for (const id of normalizedPresetIds) {
    combined.push(...PRESET_MAP.get(id).cidrs);
  }
  combined.push(...parsedCustom, ...parsedResolved);

  if (combined.length === 0) {
    throw new Error(
      'Split-tunneling requires at least one India preset or custom CIDR entry.'
    );
  }

  const subnetInfo = getSubnetInfo(nodeSubnetCidr);
  combined.push(`${subnetInfo.gateway}/32`);

  const allowedIps = dedupeAndSortCidrs(combined);
  const warnings = [];
  if (normalizedPresetIds.includes('ott-streaming')) {
    warnings.push(
      'OTT platforms use dynamic geo-CDNs. If a live stream still shows a region error, switch to Android App-Split or Full India Tunnel.'
    );
  }

  return {
    routingMode: 'split',
    platformMode: 'universal',
    presetIds: normalizedPresetIds,
    customCidrs: parsedCustom,
    allowedIps,
    includedApplications: [],
    summary: `Universal Split-Tunnel — ${allowedIps.length} merged CIDRs routed via India`,
    warnings,
  };
}
