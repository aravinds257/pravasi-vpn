# I Built PravasiVPN: A Free, Self-Hosted WireGuard India VPN Control Plane for NRIs

*Stream JioHotstar & SonyLIV, access Indian banking/UPI and gov.in portals, and generate scannable WireGuard QR codes with India split-tunneling—without commercial VPN subscriptions or third-party logs.*

**Try it live in your browser:** [PravasiVPN Live Control Plane](https://aravinds257.github.io/pravasi-vpn/)
**Source code & India server scripts:** [aravinds257/pravasi-vpn on GitHub](https://github.com/aravinds257/pravasi-vpn)

---

If you live outside India, you already know the frustration.

You want to file your taxes on **incometax.gov.in**, check **EPFO** or **DigiLocker**, pay a bill via **UPI / SBI / HDFC**, book a ticket on **IRCTC**, or watch a live match on **JioHotstar** or **SonyLIV**—and you immediately hit a geo-block or infinite timeout.

And after India’s **CERT-In 2022 logging directive**, many major commercial VPN providers pulled their physical Indian servers completely, replacing them with slower “virtual” locations or charging monthly subscriptions for IPs that keep getting flagged.

So I built **PravasiVPN**: an open-source, zero-dependency **WireGuard control plane**, **India split-tunneling preset engine**, and **1-click India node deployment toolkit** designed specifically for NRIs.

---

## Why PravasiVPN Is Different

### 1. India Split-Tunneling Presets (Keep Your Local Internet Fast)
You shouldn’t have to bounce your YouTube, Netflix, Slack, and Zoom calls through Mumbai just to check your bank or watch cricket.

PravasiVPN ships with **four curated Indian split-tunneling packs**:
- **Indian OTT & Sports:** JioHotstar, SonyLIV, Zee5, JioCinema, SunNXT, Aha, and FanCode
- **Indian Banking, UPI & Investing:** SBI, HDFC, ICICI, Axis, Kotak, NPCI/UPI, Zerodha Kite, and Groww
- **Indian Govt & NRI Portals:** Income Tax e-Filing, UIDAI/Aadhaar, EPFO, DigiLocker, IRCTC, Passport Seva, and Parivahan
- **Indian E-Commerce & Daily:** Flipkart, Myntra, Swiggy, Zomato, BookMyShow, MakeMyTrip, MyJio, and Airtel Thanks

Plus, it handles **platform-aware split tunneling** automatically:
- **Universal CIDR (`iOS / macOS / Windows / Router`):** Merges overlapping IPv4 CIDRs into minimal prefixes and never emits unsupported client directives.
- **Android App-Level Split-Tunnel:** Emits `IncludedApplications` alongside `AllowedIPs = 0.0.0.0/0, ::/0`, so Android routes every dynamic Akamai/CloudFront CDN edge IP strictly for your selected Indian apps.

There’s also a built-in **Live Domain-to-CIDR Resolver** and **AllowedIPs Simulator** to inspect merged routes and QR code density before creating a device.

### 2. Zero-Dependency Cryptography & Instant QR Codes
Both the **live GitHub Pages app** and the **self-hosted Node.js 22+ server** generate real **RFC 7748 Curve25519/X25519** key pairs and **256-bit PresharedKeys** locally—your private keys never leave your device or browser.

Every device card includes:
- A crisp, pure-JS **ISO/IEC 18004 QR Code (v1–v40, ECC L/M)** on a high-contrast white card so your iPhone or Android camera scans it cleanly even in dark mode
- One-click **`.conf` download** for macOS, Windows, and routers
- Easy **enable/disable** toggling paired with a zero-downtime `wg syncconf` live sync script

### 3. Deploy Your Own India Exit Node in Minutes
PravasiVPN doesn’t lock you into one provider. The `infra/` toolkit supports three smart ways to get an Indian IP:
- **Oracle Cloud Free Tier (`ap-mumbai-1` / `ap-hyderabad-1`):** ₹0/month with Terraform templates and an automatic fix for OCI’s default `iptables REJECT` rule.
- **AWS Graviton `t4g.nano` (`ap-south-1`):** Low-cost static Elastic IP via Terraform.
- **Home Raspberry Pi in India (Best for Hotstar/SonyLIV):** A turnkey bash installer for Airtel Fiber / JioFiber / ACT broadband—giving you a real residential Indian IP with optional DuckDNS updates and CGNAT diagnostics.
- **Virtual India (Singapore No-Log):** Option for folks who prefer their exit server outside India’s physical jurisdiction.

Every node in the dashboard generates a tailored **1-Click Bootstrap Script** (with TCP BBR congestion control, IP forwarding, and TCP MSS clamping) and a **Live Peer Sync** script (`wg syncconf wg0 <(wg-quick strip wg0)`).

---

## Try PravasiVPN Right Now

You don’t even need to install anything to explore the dashboard, test split-tunneling presets, resolve Indian domains, or generate real WireGuard keys and QR codes:

- **Launch the live web app:** https://aravinds257.github.io/pravasi-vpn/
- **Star or fork on GitHub:** https://github.com/aravinds257/pravasi-vpn

Want to run the full self-hosted SQLite dashboard locally? Just run `npm start` on Node.js 22+ or spin it up with `infra/docker/docker-compose.yml`.

If you’re living outside India and have a favorite Indian app or portal that should be added to the presets, drop a comment or open an issue on GitHub!

---

**Suggested Medium Tags:** `VPN` `India` `WireGuard` `Open Source` `Self Hosting`
