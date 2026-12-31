#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# PravasiVPN — India Cloud Node Installer (Ubuntu / Debian / Oracle Linux)
# Supports: Oracle Cloud Always Free (ap-mumbai-1 / ap-hyderabad-1),
#           AWS Graviton (ap-south-1 / ap-south-2), DigitalOcean BLR1, etc.
# ==============================================================================

WG_PORT="${WG_PORT:-51820}"
WG_SUBNET="${WG_SUBNET:-10.91.0.0/24}"
WG_SERVER_IP="${WG_SERVER_IP:-10.91.0.1/24}"
WG_MTU="${WG_MTU:-1380}"
WG_IFACE="${WG_IFACE:-wg0}"

if [[ "${EUID}" -ne 0 ]]; then
  echo "Please run as root: sudo bash install-india-node.sh" >&2
  exit 1
fi

echo "==> [1/6] Installing WireGuard and networking packages..."
if command -v apt-get >/dev/null 2>&1; then
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -y
  apt-get install -y wireguard wireguard-tools iptables iptables-persistent iproute2 curl ca-certificates qrencode
elif command -v dnf >/dev/null 2>&1; then
  dnf install -y epel-release || true
  dnf install -y wireguard-tools iptables iproute curl ca-certificates
else
  echo "Error: Unsupported package manager (expected apt-get or dnf)." >&2
  exit 1
fi

echo "==> [2/6] Enabling IP forwarding and TCP BBR congestion control..."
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
EGRESS_IFACE="${EGRESS_IFACE:-${DEFAULT_IFACE:-eth0}}"
echo "Egress interface: ${EGRESS_IFACE}"

echo "==> [4/6] Generating or reusing WireGuard server keys..."
mkdir -p /etc/wireguard
chmod 700 /etc/wireguard
umask 077

if [[ ! -f /etc/wireguard/server_private.key ]]; then
  wg genkey | tee /etc/wireguard/server_private.key | wg pubkey > /etc/wireguard/server_public.key
fi
SERVER_PRIV="$(cat /etc/wireguard/server_private.key)"
SERVER_PUB="$(cat /etc/wireguard/server_public.key)"

if [[ ! -f "/etc/wireguard/${WG_IFACE}.conf" ]]; then
  cat <<EOF_CONF > "/etc/wireguard/${WG_IFACE}.conf"
# PravasiVPN India Exit Node (${WG_IFACE})
[Interface]
Address = ${WG_SERVER_IP}
ListenPort = ${WG_PORT}
PrivateKey = ${SERVER_PRIV}
MTU = ${WG_MTU}
SaveConfig = false
PostUp = iptables -I INPUT 1 -p udp --dport ${WG_PORT} -j ACCEPT; iptables -I FORWARD 1 -i %i -j ACCEPT; iptables -I FORWARD 1 -o %i -m conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT; iptables -t nat -A POSTROUTING -s ${WG_SUBNET} -o ${EGRESS_IFACE} -j MASQUERADE; iptables -t mangle -A FORWARD -i %i -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu; iptables -t mangle -A FORWARD -o %i -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu
PostDown = iptables -D INPUT -p udp --dport ${WG_PORT} -j ACCEPT || true; iptables -D FORWARD -i %i -j ACCEPT || true; iptables -D FORWARD -o %i -m conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT || true; iptables -t nat -D POSTROUTING -s ${WG_SUBNET} -o ${EGRESS_IFACE} -j MASQUERADE || true; iptables -t mangle -D FORWARD -i %i -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu || true; iptables -t mangle -D FORWARD -o %i -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu || true
EOF_CONF
  chmod 600 "/etc/wireguard/${WG_IFACE}.conf"
fi

echo "==> [5/6] Configuring firewall (with OCI default REJECT rule fix)..."
if command -v ufw >/dev/null 2>&1 && ufw status | grep -q "Status: active"; then
  ufw allow "${WG_PORT}/udp" comment "PravasiVPN WireGuard"
fi
if command -v firewall-cmd >/dev/null 2>&1 && systemctl is-active --quiet firewalld; then
  firewall-cmd --permanent --add-port="${WG_PORT}/udp"
  firewall-cmd --permanent --add-masquerade
  firewall-cmd --reload
fi
# Insert rule at position 1 so Oracle Cloud's default REJECT rule never blocks UDP 51820
if iptables -C INPUT -p udp --dport "${WG_PORT}" -j ACCEPT >/dev/null 2>&1; then
  true
else
  iptables -I INPUT 1 -p udp --dport "${WG_PORT}" -j ACCEPT || true
fi
if command -v netfilter-persistent >/dev/null 2>&1; then
  netfilter-persistent save >/dev/null 2>&1 || true
fi

echo "==> [6/6] Starting WireGuard (${WG_IFACE})..."
systemctl enable --now "wg-quick@${WG_IFACE}"

PUBLIC_IP="$(curl -4 -fsS --max-time 5 https://ifconfig.me || curl -4 -fsS --max-time 5 https://api.ipify.org || echo 'UNKNOWN')"

echo ""
echo "=================================================================="
echo " PravasiVPN India Node is LIVE"
echo " Public IPv4  : ${PUBLIC_IP}"
echo " Listen Port  : ${WG_PORT}/udp"
echo " Public Key   : ${SERVER_PUB}"
echo " Tunnel CIDR  : ${WG_SUBNET}"
echo " Privacy Note : No client traffic or DNS query logs enabled."
echo "=================================================================="
echo "Next: In the PravasiVPN dashboard, update this node's endpoint"
echo "to ${PUBLIC_IP}, or paste the node's tailored Deploy Script."
wg show "${WG_IFACE}"
