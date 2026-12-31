# PravasiVPN — WireGuard VPN Control Plane for NRIs

A zero-dependency, self-hosted **WireGuard control plane**, **India split-tunneling preset engine**, and **automated India node deployment toolkit** built for folks living outside India.

- **Try it live (no backend, 100% in-browser X25519 keys):** https://aravinds257.github.io/pravasi-vpn/
- **GitHub Repository:** https://github.com/aravinds257/pravasi-vpn

Route **JioHotstar, SonyLIV, Zee5, JioCinema, SBI/HDFC/ICICI/UPI, Income Tax e-Filing, UIDAI/Aadhaar, IRCTC, and DigiLocker** through your own private India IP — while keeping your local overseas traffic (YouTube, Netflix, Slack, gaming) at full native speed.

---

## Live Screenshots

| Main Dashboard & Devices | Instant WireGuard QR Code |
| --- | --- |
| ![PravasiVPN Dashboard](docs/screenshots/dashboard.png) | ![PravasiVPN QR Modal](docs/screenshots/qr-modal.png) |

| India Split-Tunnel Lab & Simulator | India Nodes & Strategy Comparison |
| --- | --- |
| ![India Split-Tunnel Lab](docs/screenshots/split-tunnel-lab.png) | ![India Nodes and Deploy](docs/screenshots/india-nodes.png) |

---

## Live Browser Mode vs Self-Hosted Server Mode

- **GitHub Pages Live Mode (`docs/`)**: Runs 100% locally in your browser using pure-JS RFC 7748 Curve25519/X25519 (`BigInt` Montgomery ladder), pure-JS ISO/IEC 18004 QR SVG generation, `localStorage`, and Cloudflare DNS-over-HTTPS (`DoH`) domain resolution. Private keys never leave your browser.
- **Self-Hosted Node.js Mode (`src/`)**: Zero-dependency Node.js 22+ server with `node:sqlite` persistence, `node:crypto` X25519, REST API, and Docker Compose support.

---

## Features

- **Zero runtime dependencies** — pure Node.js 22+ (`node:crypto` X25519, `node:sqlite`, `node:http`, `node:dns/promises`) and pure-JS browser bundle.
- **Real WireGuard cryptography** — RFC 7748 Curve25519/X25519 key pairs + 256-bit PresharedKeys generated locally.
- **Built-in pure-JS ISO/IEC 18004 QR Code encoder** — Versions 1–40 (ECC L & M) rendered as crisp SVG for instant scanning on iOS & Android.
- **India Split-Tunneling Preset Packs**:
  - **Indian OTT & Sports** (`hotstar.com`, `sonyliv.com`, `zee5.com`, `jiocinema.com`, `sunnxt.com`, `aha.video`, `fancode.com`)
  - **Indian Banking, UPI & Investing** (`onlinesbi.sbi`, `hdfcbank.com`, `icicibank.com`, `axisbank.com`, `npci.org.in`, `zerodha.com`, `groww.in`)
  - **Indian Govt & NRI Portals** (`incometax.gov.in`, `uidai.gov.in`, `epfindia.gov.in`, `digilocker.gov.in`, `irctc.co.in`, `passportindia.gov.in`)
  - **Indian E-Commerce & Daily** (`flipkart.com`, `myntra.com`, `swiggy.com`, `zomato.com`, `bookmyshow.com`, `makemytrip.com`, `jio.com`, `airtel.in`)
- **Platform-aware split tunneling**:
  - **Universal CIDR** (`iOS / macOS / Windows / Router`): merges overlapping IPv4 CIDRs cleanly and never emits unsupported directives.
  - **Android App-Level Split-Tunnel**: emits `IncludedApplications` with `AllowedIPs = 0.0.0.0/0, ::/0` so Android routes all dynamic CDN edge IPs strictly for your selected Indian apps.
- **Live Domain-to-CIDR Resolver** — look up current IPv4 addresses for any Indian domain and fold them into your custom split-tunnel rules.
- **Automated India Node Toolkit (`infra/`)**:
  - `infra/scripts/install-india-node.sh` — Ubuntu/Debian/Oracle Linux WireGuard + TCP BBR + MSS clamping + OCI default `REJECT` rule fix.
  - `infra/scripts/install-home-pi-node.sh` — Residential Raspberry Pi exit-node installer with optional DuckDNS cron updater and CGNAT check.
  - `infra/terraform/oci-india/` — Oracle Cloud Always Free (`ap-mumbai-1` / `ap-hyderabad-1`).
  - `infra/terraform/aws-mumbai/` — AWS Graviton `t4g.nano` (`ap-south-1`).
  - `infra/docker/` — Docker Compose setup for the control plane dashboard.

---

## Quick Start (Local Control Plane)

Requires **Node.js >= 22.5.0**.

```bash
git clone https://github.com/aravinds257/pravasi-vpn.git
cd pravasi-vpn
npm start
```

Open **http://127.0.0.1:3420** in your browser.

To run tests (both Node engine and pure-JS browser engine):

```bash
npm test
```

---

## Deploying Your India Exit Node

### Option 1: Oracle Cloud Free Tier (Mumbai / Hyderabad) — ₹0/month
1. Provision an Always Free ARM instance in `ap-mumbai-1` or `ap-hyderabad-1` manually or with `infra/terraform/oci-india/`.
2. Ensure your OCI **Security List** allows **UDP 51820** ingress.
3. Open PravasiVPN → select **Mumbai Free Tier (OCI)** → click **Deploy Node** → copy/download the tailored **1-Click Bootstrap Script** and run on the VM:
   ```bash
   sudo bash deploy-mumbai-free-tier-oci.sh
   ```
4. Paste the printed Public IPv4 into the dashboard's endpoint field.
5. Click **Show QR** on any device and scan with the official WireGuard app!

### Option 2: Residential Raspberry Pi in India (Best for Hotstar / SonyLIV)
Datacenter IPs are sometimes blocked by live sports/OTT services. Running a cheap Raspberry Pi at a family home in India gives you a real residential ISP IP:
```bash
sudo DUCKDNS_DOMAIN=myhome-in DUCKDNS_TOKEN=xxxx bash infra/scripts/install-home-pi-node.sh
```
Forward **UDP 51820** on the Indian home router to the Pi's LAN IP. (If your ISP uses CGNAT, request a static IPv4 or use IPv6.)

### Live Peer Sync (Zero Downtime)
Whenever you add, edit, or disable a device in the dashboard, open **Deploy Node → Live Peer Sync** and run the script on your server. It uses `wg syncconf wg0 <(wg-quick strip wg0)` so active tunnels never drop.

---

## CERT-In 2022 & Privacy Notes

Commercial VPNs with physical servers in India face CERT-In subscriber logging rules. By running your own personal/family WireGuard node (or a Virtual India node outside India), PravasiVPN keeps all private keys local to your device/browser and writes zero traffic/connection logs on your VPN server.

---

## REST API Summary (Self-Hosted Node Server)

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Service health & engine metadata |
| `GET` | `/api/presets` | List India split-tunnel preset packs |
| `POST` | `/api/presets/preview` | Preview merged `AllowedIPs` & QR size |
| `POST` | `/api/dns/resolve` | Resolve domains to `/32` IPv4 CIDRs |
| `GET/POST` | `/api/nodes` | List or create India nodes (never leaks server private keys) |
| `PATCH/DELETE` | `/api/nodes/:id` | Update or delete a node |
| `GET` | `/api/nodes/:id/server-config` | Generated `wg0.conf` (`?download=1`) |
| `GET` | `/api/nodes/:id/deploy-script` | Tailored node bootstrap script (`?download=1`) |
| `GET` | `/api/nodes/:id/sync-script` | Live `wg syncconf` script (`?download=1`) |
| `POST` | `/api/nodes/:id/probe` | DNS + liveness probe for node endpoint |
| `GET/POST` | `/api/peers` | List or create devices (`?node_id=`) |
| `PATCH/DELETE` | `/api/peers/:id` | Edit routing, enable/disable, or delete device |
| `GET` | `/api/peers/:id/config` | WireGuard `.conf` (`?download=1`) |
| `GET` | `/api/peers/:id/qr` | QR SVG & metadata (`?format=svg` for raw SVG) |
