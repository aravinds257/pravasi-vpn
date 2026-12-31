import { getSubnetInfo } from './cidr.js';

export function isPlaceholderEndpoint(host) {
  if (!host || typeof host !== 'string') return true;
  const normalized = host.trim().toLowerCase();
  if (!normalized) return true;
  return (
    normalized === 'your_india_vps_ip' ||
    normalized.includes('your_india') ||
    normalized.includes('example.') ||
    normalized.endsWith('.example') ||
    normalized === '0.0.0.0' ||
    normalized === 'replace-me'
  );
}

export function generateClientConfig(peer, node, routingPlan) {
  const lines = [
    `# PravasiVPN Client Config`,
    `# Device: ${peer.name} (${peer.device_type || 'device'})`,
    `# Node: ${node.name} — ${node.city}, ${node.region}`,
    `# Mode: ${routingPlan.summary}`,
  ];
  if (isPlaceholderEndpoint(node.endpoint_host)) {
    lines.push(
      `# WARNING: Replace "${node.endpoint_host}" below with your real India server IP or DDNS hostname before connecting.`
    );
  }
  lines.push('', '[Interface]');
  lines.push(`PrivateKey = ${peer.private_key}`);
  lines.push(`Address = ${peer.ipv4_address}/32`);
  if (node.dns_servers) lines.push(`DNS = ${node.dns_servers}`);
  lines.push(`MTU = ${node.mtu || 1380}`);
  if (
    peer.platform_mode === 'android-app-split' &&
    Array.isArray(routingPlan.includedApplications) &&
    routingPlan.includedApplications.length > 0
  ) {
    lines.push(`IncludedApplications = ${routingPlan.includedApplications.join(', ')}`);
  }
  lines.push('', '[Peer]');
  lines.push(`PublicKey = ${node.public_key}`);
  if (peer.preshared_key) lines.push(`PresharedKey = ${peer.preshared_key}`);
  lines.push(`Endpoint = ${node.endpoint_host}:${node.listen_port}`);
  lines.push(`AllowedIPs = ${routingPlan.allowedIps.join(', ')}`);
  lines.push('PersistentKeepalive = 25', '');
  return lines.join('\n');
}

export function generateServerConfig(node, peers = [], { egressInterface = 'eth0' } = {}) {
  const subnet = getSubnetInfo(node.subnet_cidr);
  const iface = String(egressInterface || 'eth0').replace(/[^a-zA-Z0-9_.-]/g, '') || 'eth0';
  const enabledPeers = peers.filter((p) => p.enabled !== 0 && p.enabled !== false);
  const lines = [
    `# PravasiVPN Server Config — ${node.name} (${node.city}, ${node.region})`,
    `# Generated: ${new Date().toISOString()}`,
    `# Enabled peers: ${enabledPeers.length}`,
    '',
    '[Interface]',
    `Address = ${subnet.gateway}/${subnet.prefix}`,
    `ListenPort = ${node.listen_port}`,
    `PrivateKey = ${node.private_key}`,
    `MTU = ${node.mtu || 1380}`,
    `SaveConfig = false`,
    `PostUp = iptables -I INPUT 1 -p udp --dport ${node.listen_port} -j ACCEPT; iptables -I FORWARD 1 -i %i -j ACCEPT; iptables -I FORWARD 1 -o %i -m conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT; iptables -t nat -A POSTROUTING -s ${subnet.cidr} -o ${iface} -j MASQUERADE; iptables -t mangle -A FORWARD -i %i -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu; iptables -t mangle -A FORWARD -o %i -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu`,
    `PostDown = iptables -D INPUT -p udp --dport ${node.listen_port} -j ACCEPT || true; iptables -D FORWARD -i %i -j ACCEPT || true; iptables -D FORWARD -o %i -m conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT || true; iptables -t nat -D POSTROUTING -s ${subnet.cidr} -o ${iface} -j MASQUERADE || true; iptables -t mangle -D FORWARD -i %i -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu || true; iptables -t mangle -D FORWARD -o %i -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu || true`,
  ];
  for (const peer of enabledPeers) {
    lines.push('');
    lines.push(`# Peer: ${peer.name} (${peer.owner_label || 'personal'}) — ${peer.routing_mode}/${peer.platform_mode}`);
    lines.push('[Peer]');
    lines.push(`PublicKey = ${peer.public_key}`);
    if (peer.preshared_key) lines.push(`PresharedKey = ${peer.preshared_key}`);
    lines.push(`AllowedIPs = ${peer.ipv4_address}/32`);
  }
  lines.push('');
  return lines.join('\n');
}

export function generateLiveSyncScript(node, peers = []) {
  const wgConf = generateServerConfig(node, peers, { egressInterface: '__EGRESS_IFACE__' });
  return `#!/usr/bin/env bash
set -euo pipefail

# PravasiVPN Live Peer Sync — ${node.name}
if [[ "\${EUID}" -ne 0 ]]; then
  echo "Please run as root (sudo bash sync-peers.sh)" >&2
  exit 1
fi

DEFAULT_IFACE="$(ip -4 route show default | awk '{print $5; exit}')"
EGRESS_IFACE="\${EGRESS_IFACE:-\${DEFAULT_IFACE:-eth0}}"

umask 077
TMP_CONF="$(mktemp)"
trap 'rm -f "\${TMP_CONF}"' EXIT

cat <<'EOF_WG_CONF' | sed "s/__EGRESS_IFACE__/\${EGRESS_IFACE}/g" > "\${TMP_CONF}"
${wgConf.trimEnd()}
EOF_WG_CONF

install -m 600 "\${TMP_CONF}" /etc/wireguard/wg0.conf
if ip link show wg0 >/dev/null 2>&1; then
  wg syncconf wg0 <(wg-quick strip wg0)
  echo "Hot-synced wg0 peers via wg syncconf (zero downtime)."
else
  systemctl enable --now wg-quick@wg0
fi
wg show wg0
`;
}

export function generateNodeDeployScript(node, peers = []) {
  const wgConf = generateServerConfig(node, peers, { egressInterface: '__EGRESS_IFACE__' });
  const isPi = node.provider === 'residential-pi';
  return `#!/usr/bin/env bash
set -euo pipefail

# PravasiVPN Automated Node Bootstrap — ${node.name} (${node.city}, ${node.region})
if [[ "\${EUID}" -ne 0 ]]; then
  echo "Run as root: sudo bash deploy-node.sh" >&2
  exit 1
fi

if command -v apt-get >/dev/null 2>&1; then
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -y
  apt-get install -y wireguard wireguard-tools iptables iptables-persistent iproute2 curl ca-certificates
elif command -v dnf >/dev/null 2>&1; then
  dnf install -y epel-release || true
  dnf install -y wireguard-tools iptables iproute curl ca-certificates
fi

cat <<'EOF_SYSCTL' > /etc/sysctl.d/99-pravasi-vpn.conf
net.ipv4.ip_forward = 1
net.ipv6.conf.all.forwarding = 1
net.core.default_qdisc = fq
net.ipv4.tcp_congestion_control = bbr
EOF_SYSCTL
sysctl --system >/dev/null 2>&1 || true

DEFAULT_IFACE="$(ip -4 route show default | awk '{print $5; exit}')"
EGRESS_IFACE="\${EGRESS_IFACE:-\${DEFAULT_IFACE:-eth0}}"

mkdir -p /etc/wireguard && chmod 700 /etc/wireguard
umask 077
cat <<'EOF_WG_CONF' | sed "s/__EGRESS_IFACE__/\${EGRESS_IFACE}/g" > /etc/wireguard/wg0.conf
${wgConf.trimEnd()}
EOF_WG_CONF
chmod 600 /etc/wireguard/wg0.conf

if command -v netfilter-persistent >/dev/null 2>&1; then
  iptables -I INPUT 1 -p udp --dport ${node.listen_port} -j ACCEPT || true
  netfilter-persistent save >/dev/null 2>&1 || true
fi

systemctl enable --now wg-quick@wg0
PUBLIC_IP="$(curl -4 -fsS --max-time 5 https://ifconfig.me || echo 'UNKNOWN')"
echo "PravasiVPN Node Ready! Public IPv4: \${PUBLIC_IP} | Port: ${node.listen_port}/udp"
${isPi ? `echo "Home Pi: Forward UDP ${node.listen_port} on your Indian router to this Pi."` : `echo "Cloud: Allow UDP ${node.listen_port} in your Security List / Security Group."`}
wg show wg0
`;
}

export function sanitizeFilename(name) {
  return (
    String(name || 'pravasi-device')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'pravasi-device'
  );
}
