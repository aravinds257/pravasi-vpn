import dns from 'node:dns/promises';
import net from 'node:net';
import { generateServerConfig, isPlaceholderEndpoint } from './configGenerator.mjs';

/**
 * Generate a self-contained, production-ready bash bootstrap script tailored to a node.
 * Works on Ubuntu 22.04/24.04, Debian 12, Raspberry Pi OS, and Oracle Linux 8/9.
 */
export function generateNodeDeployScript(node, peers = []) {
  const wgConf = generateServerConfig(node, peers, { egressInterface: '__EGRESS_IFACE__' });
  const isPi = node.provider === 'residential-pi';

  return `#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# PravasiVPN Automated Node Bootstrap
# Node:     ${node.name}
# Region:   ${node.city} (${node.region})
# Provider: ${node.provider}
# Port:     UDP ${node.listen_port}
# Subnet:   ${node.subnet_cidr}
# Privacy:  No traffic/connection logs written to disk by PravasiVPN
# ==============================================================================

if [[ "\${EUID}" -ne 0 ]]; then
  echo "Run as root: sudo bash deploy-node.sh" >&2
  exit 1
fi

echo "==> [1/6] Installing WireGuard & networking utilities..."
if command -v apt-get >/dev/null 2>&1; then
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -y
  apt-get install -y wireguard wireguard-tools iptables iptables-persistent iproute2 curl ca-certificates
elif command -v dnf >/dev/null 2>&1; then
  dnf install -y epel-release || true
  dnf install -y wireguard-tools iptables iproute curl ca-certificates
else
  echo "Unsupported package manager. Install wireguard-tools and iptables manually." >&2
  exit 1
fi

echo "==> [2/6] Enabling IPv4/IPv6 forwarding and TCP BBR..."
cat <<'EOF_SYSCTL' > /etc/sysctl.d/99-pravasi-vpn.conf
net.ipv4.ip_forward = 1
net.ipv6.conf.all.forwarding = 1
net.core.default_qdisc = fq
net.ipv4.tcp_congestion_control = bbr
net.core.rmem_max = 16777216
net.core.wmem_max = 16777216
EOF_SYSCTL
sysctl --system >/dev/null 2>&1 || sysctl -p /etc/sysctl.d/99-pravasi-vpn.conf

echo "==> [3/6] Detecting primary egress interface..."
DEFAULT_IFACE="$(ip -4 route show default | awk '{print $5; exit}')"
EGRESS_IFACE="\${EGRESS_IFACE:-\${DEFAULT_IFACE:-eth0}}"
echo "Using egress interface: \${EGRESS_IFACE}"

echo "==> [4/6] Writing /etc/wireguard/wg0.conf (chmod 600)..."
mkdir -p /etc/wireguard
chmod 700 /etc/wireguard
umask 077
cat <<'EOF_WG_CONF' | sed "s/__EGRESS_IFACE__/\${EGRESS_IFACE}/g" > /etc/wireguard/wg0.conf
${wgConf.trimEnd()}
EOF_WG_CONF
chmod 600 /etc/wireguard/wg0.conf

echo "==> [5/6] Configuring firewall (including OCI default REJECT rule fix)..."
if command -v ufw >/dev/null 2>&1 && ufw status | grep -q "Status: active"; then
  ufw allow ${node.listen_port}/udp comment "PravasiVPN WireGuard"
fi
if command -v firewall-cmd >/dev/null 2>&1 && systemctl is-active --quiet firewalld; then
  firewall-cmd --permanent --add-port=${node.listen_port}/udp
  firewall-cmd --permanent --add-masquerade
  firewall-cmd --reload
fi
# Persist iptables rules if iptables-persistent is present
if command -v netfilter-persistent >/dev/null 2>&1; then
  iptables -I INPUT 1 -p udp --dport ${node.listen_port} -j ACCEPT || true
  netfilter-persistent save >/dev/null 2>&1 || true
fi

echo "==> [6/6] Starting WireGuard tunnel interface wg0..."
systemctl enable --now wg-quick@wg0
systemctl restart wg-quick@wg0

PUBLIC_IP="$(curl -4 -fsS --max-time 5 https://ifconfig.me || curl -4 -fsS --max-time 5 https://api.ipify.org || echo 'UNKNOWN')"

echo ""
echo "=================================================================="
echo " PravasiVPN Node Ready!"
echo " Detected Public IPv4 : \${PUBLIC_IP}"
echo " WireGuard Listen Port: ${node.listen_port}/udp"
echo " Node Public Key      : ${node.public_key}"
echo "=================================================================="
${
  isPi
    ? `echo "Home Pi Reminder: Forward UDP port ${node.listen_port} on your Indian router to this Pi's LAN IP."
echo "Also check if your ISP uses CGNAT (compare router WAN IP with \${PUBLIC_IP})."`
    : `echo "Cloud Reminder: Ensure UDP port ${node.listen_port} is allowed in your cloud Security List / Security Group."
echo "Paste \${PUBLIC_IP} into the PravasiVPN dashboard endpoint field for this node."`
}
wg show wg0
`;
}

function checkTcpPort(host, port, timeoutMs = 2000) {
  return new Promise((resolve) => {
    const start = Date.now();
    const socket = new net.Socket();
    let settled = false;

    const finish = (ok, reason) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({ ok, latencyMs: Date.now() - start, reason });
    };

    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true, 'connected'));
    socket.once('timeout', () => finish(false, 'timeout'));
    socket.once('error', (err) => finish(false, err.code || err.message));
    socket.connect(port, host);
  });
}

/**
 * Probe a node's endpoint host (DNS resolution + optional SSH reachability check).
 * Never hangs; handles placeholder hostnames and offline environments cleanly.
 */
export async function probeNodeEndpoint(node) {
  const checkedAt = new Date().toISOString();
  const host = String(node.endpoint_host || '').trim();

  if (isPlaceholderEndpoint(host)) {
    return {
      status: 'unconfigured',
      host,
      port: node.listen_port,
      resolvedIps: [],
      latencyMs: null,
      message:
        'Placeholder endpoint detected. Deploy the bootstrap script and replace with your real India server IP or DDNS hostname.',
      checkedAt,
    };
  }

  let resolvedIps = [];
  if (net.isIP(host)) {
    resolvedIps = [host];
  } else {
    try {
      const lookupPromise = dns.resolve4(host);
      const timeoutPromise = new Promise((_, reject) =>
        setTimeout(() => reject(new Error('DNS lookup timed out')), 2500)
      );
      resolvedIps = await Promise.race([lookupPromise, timeoutPromise]);
    } catch (err) {
      return {
        status: 'dns_failed',
        host,
        port: node.listen_port,
        resolvedIps: [],
        latencyMs: null,
        message: `DNS resolution failed for "${host}": ${err.code || err.message}`,
        checkedAt,
      };
    }
  }

  // WireGuard uses UDP (stateless, silent to unauthenticated probes), so we probe TCP/22 as a host liveness hint.
  const sshCheck = await checkTcpPort(resolvedIps[0], 22, 2200);
  if (sshCheck.ok) {
    return {
      status: 'reachable',
      host,
      port: node.listen_port,
      resolvedIps,
      latencyMs: sshCheck.latencyMs,
      message: `Host resolved to ${resolvedIps[0]} and responded in ${sshCheck.latencyMs}ms (TCP/22 hint). Verify WireGuard UDP/${node.listen_port} after importing a client config.`,
      checkedAt,
    };
  }

  return {
    status: 'resolved_udp_unknown',
    host,
    port: node.listen_port,
    resolvedIps,
    latencyMs: sshCheck.latencyMs,
    message: `Host resolved to ${resolvedIps[0]}. TCP/22 was ${sshCheck.reason}; WireGuard UDP/${node.listen_port} is silent by design without a matching key handshake.`,
    checkedAt,
  };
}
