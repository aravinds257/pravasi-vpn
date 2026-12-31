#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# PravasiVPN — Residential Raspberry Pi India Exit-Node Installer
# Place this Pi on home broadband in India (Airtel Fiber / JioFiber / ACT / BSNL)
# for genuine residential Indian IPs (best for JioHotstar, SonyLIV, UPI & Banks).
# ==============================================================================

WG_PORT="${WG_PORT:-51820}"
WG_SUBNET="${WG_SUBNET:-10.92.0.0/24}"
WG_SERVER_IP="${WG_SERVER_IP:-10.92.0.1/24}"
WG_MTU="${WG_MTU:-1380}"
DUCKDNS_DOMAIN="${DUCKDNS_DOMAIN:-}"
DUCKDNS_TOKEN="${DUCKDNS_TOKEN:-}"

if [[ "${EUID}" -ne 0 ]]; then
  echo "Please run as root: sudo bash install-home-pi-node.sh" >&2
  exit 1
fi

echo "==> [1/5] Installing WireGuard & helpers on Raspberry Pi OS / Debian..."
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y wireguard wireguard-tools iptables iptables-persistent iproute2 curl cron ca-certificates

echo "==> [2/5] Enabling IP forwarding & TCP BBR..."
cat <<'EOF_SYSCTL' > /etc/sysctl.d/99-pravasi-pi.conf
net.ipv4.ip_forward = 1
net.ipv6.conf.all.forwarding = 1
net.core.default_qdisc = fq
net.ipv4.tcp_congestion_control = bbr
EOF_SYSCTL
sysctl --system >/dev/null 2>&1 || sysctl -p /etc/sysctl.d/99-pravasi-pi.conf

echo "==> [3/5] Configuring WireGuard wg0..."
DEFAULT_IFACE="$(ip -4 route show default | awk '{print $5; exit}')"
EGRESS_IFACE="${EGRESS_IFACE:-${DEFAULT_IFACE:-eth0}}"
LAN_IP="$(ip -4 addr show "${EGRESS_IFACE}" | awk '/inet /{print $2; exit}' | cut -d/ -f1 || echo 'UNKNOWN')"

mkdir -p /etc/wireguard
chmod 700 /etc/wireguard
umask 077
if [[ ! -f /etc/wireguard/server_private.key ]]; then
  wg genkey | tee /etc/wireguard/server_private.key | wg pubkey > /etc/wireguard/server_public.key
fi
SERVER_PRIV="$(cat /etc/wireguard/server_private.key)"
SERVER_PUB="$(cat /etc/wireguard/server_public.key)"

if [[ ! -f /etc/wireguard/wg0.conf ]]; then
  cat <<EOF_CONF > /etc/wireguard/wg0.conf
# PravasiVPN Residential Raspberry Pi Exit Node
[Interface]
Address = ${WG_SERVER_IP}
ListenPort = ${WG_PORT}
PrivateKey = ${SERVER_PRIV}
MTU = ${WG_MTU}
SaveConfig = false
PostUp = iptables -I INPUT 1 -p udp --dport ${WG_PORT} -j ACCEPT; iptables -I FORWARD 1 -i %i -j ACCEPT; iptables -I FORWARD 1 -o %i -m conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT; iptables -t nat -A POSTROUTING -s ${WG_SUBNET} -o ${EGRESS_IFACE} -j MASQUERADE; iptables -t mangle -A FORWARD -i %i -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu; iptables -t mangle -A FORWARD -o %i -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu
PostDown = iptables -D INPUT -p udp --dport ${WG_PORT} -j ACCEPT || true; iptables -D FORWARD -i %i -j ACCEPT || true; iptables -D FORWARD -o %i -m conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT || true; iptables -t nat -D POSTROUTING -s ${WG_SUBNET} -o ${EGRESS_IFACE} -j MASQUERADE || true; iptables -t mangle -D FORWARD -i %i -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu || true; iptables -t mangle -D FORWARD -o %i -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu || true
EOF_CONF
  chmod 600 /etc/wireguard/wg0.conf
fi

systemctl enable --now wg-quick@wg0

echo "==> [4/5] Optional DuckDNS dynamic DNS updater..."
if [[ -n "${DUCKDNS_DOMAIN}" && -n "${DUCKDNS_TOKEN}" ]]; then
  cat <<EOF_DDNS > /usr/local/bin/pravasi-duckdns.sh
#!/usr/bin/env bash
set -euo pipefail
curl -fsS --max-time 10 "https://www.duckdns.org/update?domains=${DUCKDNS_DOMAIN}&token=${DUCKDNS_TOKEN}&ip=" >/dev/null
EOF_DDNS
  chmod 700 /usr/local/bin/pravasi-duckdns.sh
  /usr/local/bin/pravasi-duckdns.sh || true
  echo "*/5 * * * * root /usr/local/bin/pravasi-duckdns.sh" > /etc/cron.d/pravasi-duckdns
  chmod 644 /etc/cron.d/pravasi-duckdns
  echo "Configured DuckDNS updates for ${DUCKDNS_DOMAIN}.duckdns.org every 5 minutes."
else
  echo "Skipped DDNS (set DUCKDNS_DOMAIN and DUCKDNS_TOKEN env vars to enable automatically)."
fi

echo "==> [5/5] Running home NAT / CGNAT check..."
PUBLIC_IP="$(curl -4 -fsS --max-time 5 https://ifconfig.me || echo 'UNKNOWN')"

echo ""
echo "=================================================================="
echo " Residential Raspberry Pi Exit Node Ready!"
echo " Pi LAN IP    : ${LAN_IP} (${EGRESS_IFACE})"
echo " Public IPv4  : ${PUBLIC_IP}"
echo " WG Port      : ${WG_PORT}/udp"
echo " Public Key   : ${SERVER_PUB}"
echo "=================================================================="
echo "Required Router Step:"
echo "  1. Set a DHCP reservation for ${LAN_IP} on your home router."
echo "  2. Forward UDP port ${WG_PORT} -> ${LAN_IP}:${WG_PORT}."
echo "  3. CGNAT Check: Compare your router's WAN IP with ${PUBLIC_IP}."
echo "     If they differ (common on JioFiber/Airtel), request a static IPv4"
echo "     from your ISP or use an IPv6 endpoint / relay VPS in Mumbai."
