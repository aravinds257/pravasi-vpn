import { localApi as api } from './lib/localApi.js';
function triggerDownload(filename, content, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const state = {
  nodes: [],
  peers: [],
  presets: [],
  activeNodeId: null,
  showAllPeers: false,
  activeTab: 'devices',
  activeGuide: 'ios',
  activeDeployTab: 'deploy-script',
  deployNodeId: null,
  deployCache: {},
  lastResolvedCidrs: [],
};

const GUIDES = {
  ios: {
    title: 'iPhone & iPad (Official WireGuard App)',
    steps: [
      'Install <strong>WireGuard</strong> from the Apple App Store (free, open-source).',
      'In PravasiVPN, ensure your device uses <strong>Universal CIDR</strong> platform mode (do not use Android App-Split on iOS).',
      'Click <strong>Show QR Code</strong> on your device card.',
      'In WireGuard iOS, tap <strong>+</strong> → <strong>Create from QR code</strong> and scan the white QR card.',
      'Name the tunnel (e.g., <code>Pravasi-Mumbai</code>), allow VPN configuration, and toggle it ON.',
      'Verify your IP on <code>ifconfig.me</code> (Full Tunnel) or open <code>incometax.gov.in</code> / Hotstar (Split-Tunnel).',
    ],
    tip: 'Tip: For JioHotstar or SonyLIV on iOS, if a live match still geo-blocks due to CDN edges, duplicate your device with Full India Tunnel for match time.',
  },
  android: {
    title: 'Android (Native Per-App Split-Tunnel)',
    steps: [
      'Install <strong>WireGuard</strong> from Google Play Store or F-Droid.',
      'When adding/editing your Android device here, choose <strong>India Split-Tunnel</strong> + <strong>Android App-Level Split-Tunnel</strong>.',
      'Select your preset packs (OTT &amp; Sports, Banking &amp; UPI, Govt &amp; NRI). PravasiVPN emits <code>IncludedApplications</code> with <code>AllowedIPs = 0.0.0.0/0, ::/0</code>.',
      'Scan the QR code in WireGuard Android (<strong>+</strong> → <strong>Scan from QR code</strong>).',
      'Toggle ON — only your chosen Indian apps route via India, including every dynamic Akamai/CloudFront CDN IP.',
    ],
    tip: 'Note: Android App-Level Split-Tunnel is the gold standard for streaming Hotstar, SonyLIV, Zee5, and UPI while keeping local foreign apps at native speed.',
  },
  macos: {
    title: 'macOS (Apple Silicon & Intel)',
    steps: [
      'Install <strong>WireGuard</strong> from the Mac App Store.',
      'Create a device with <strong>Universal CIDR</strong> mode and click <strong>Download .conf</strong>.',
      'Open WireGuard macOS → <strong>Import Tunnel(s) from File…</strong> and pick the downloaded <code>.conf</code>.',
      'Click <strong>Allow</strong> when macOS asks to add VPN configurations.',
      'Enable <strong>Activate</strong> — toggle on Demand if you want it active whenever leaving home Wi-Fi.',
    ],
    tip: 'Tip: macOS Safari and Chrome automatically honor your split routes. Check <code>route -n get 164.100.0.1</code> in Terminal to verify NIC gov.in routes enter <code>utun</code>.',
  },
  windows: {
    title: 'Windows 10 / 11',
    steps: [
      'Download and install the official client from <code>wireguard.com/install</code>.',
      'Create a device with <strong>Universal CIDR</strong> mode and download the <code>.conf</code> file.',
      'Open WireGuard Windows → click <strong>Add Tunnel</strong> and select your downloaded <code>.conf</code>.',
      'Click <strong>Activate</strong>. Only traffic matching your India presets routes through the tunnel.',
    ],
    tip: 'Tip: Run <code>tracert incometax.gov.in</code> in PowerShell to confirm traffic hops through your India gateway IP (e.g., <code>10.91.0.1</code>).',
  },
  router: {
    title: 'Home Router / Apple TV / Fire TV',
    steps: [
      'For <strong>Apple TV</strong> (tvOS 17+), install the WireGuard app or use a travel router (GL.iNet, OpenWrt).',
      'For <strong>Fire TV</strong>, sideload the official WireGuard APK and import an Android App-Split profile for Hotstar/SonyLIV.',
      'For <strong>GL.iNet / OpenWrt routers</strong>, paste the downloaded <code>.conf</code> into VPN → WireGuard Client and enable Domain/Device Policy Routing.',
    ],
    tip: 'Tip: For smooth 4K cricket streaming on smart TVs, pair a Residential India Raspberry Pi exit node with <code>MTU = 1380</code>.',
  },
};

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(message) {
  const el = document.getElementById('toast');
  el.textContent = message;
  el.hidden = false;
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => {
    el.hidden = true;
  }, 2600);
}


function getActiveNode() {
  return state.nodes.find((n) => n.id === state.activeNodeId) || state.nodes[0] || null;
}

function presetShortName(id) {
  return state.presets.find((p) => p.id === id)?.shortName || id;
}

function providerLabel(provider) {
  switch (provider) {
    case 'oci': return 'Oracle Cloud';
    case 'aws': return 'AWS Graviton';
    case 'residential-pi': return 'Home Raspberry Pi';
    default: return 'Custom VPS';
  }
}

async function refreshAll() {
  const [nodesRes, peersRes, presetsRes] = await Promise.all([
    api('/api/nodes'),
    api('/api/peers'),
    api('/api/presets'),
  ]);
  state.nodes = nodesRes.nodes;
  state.peers = peersRes.peers;
  state.presets = presetsRes.presets;
  if (!state.activeNodeId || !state.nodes.some((n) => n.id === state.activeNodeId)) {
    state.activeNodeId = state.nodes[0]?.id || null;
  }
  renderAll();
}

function renderAll() {
  renderTopbar();
  renderStatsAndDevices();
  renderPresetsLab();
  renderNodes();
  renderGuide();
}

function renderTopbar() {
  const select = document.getElementById('active-node-select');
  select.innerHTML = state.nodes
    .map(
      (n) =>
        `<option value="${escapeHtml(n.id)}" ${n.id === state.activeNodeId ? 'selected' : ''}>${escapeHtml(n.name)} (${escapeHtml(n.city)})</option>`
    )
    .join('');

  const node = getActiveNode();
  const pill = document.getElementById('node-status-pill');
  const banner = document.getElementById('placeholder-banner');
  const bannerMsg = document.getElementById('placeholder-banner-msg');

  if (!node) {
    pill.textContent = 'No Nodes';
    pill.className = 'status-pill status-neutral';
    banner.hidden = true;
    return;
  }

  if (node.is_placeholder) {
    pill.textContent = 'Setup Needed (Placeholder IP)';
    pill.className = 'status-pill status-warn';
    banner.hidden = false;
    bannerMsg.textContent = `"${node.name}" still uses placeholder "${node.endpoint_host}". Paste your real India server IP or DDNS hostname so generated QR codes connect immediately.`;
  } else if (node.last_probe_status === 'reachable') {
    pill.textContent = 'Host Reachable';
    pill.className = 'status-pill status-ok';
    banner.hidden = true;
  } else if (node.last_probe_status === 'dns_failed') {
    pill.textContent = 'DNS Unreachable';
    pill.className = 'status-pill status-danger';
    banner.hidden = true;
  } else {
    pill.textContent = 'Configured';
    pill.className = 'status-pill status-ok';
    banner.hidden = true;
  }
}

function renderStatsAndDevices() {
  const node = getActiveNode();
  const nodePeers = node ? state.peers.filter((p) => p.node_id === node.id) : [];
  const activeOnNode = nodePeers.filter((p) => p.enabled).length;

  document.getElementById('stat-active-devices').textContent = String(activeOnNode);
  document.getElementById('stat-total-devices').textContent = `${nodePeers.length} total on node`;
  document.getElementById('stat-node-city').textContent = node ? node.city : '—';
  document.getElementById('stat-node-region').textContent = node ? `${node.region} • ${providerLabel(node.provider)}` : '—';
  document.getElementById('stat-node-subnet').textContent = node ? node.subnet_cidr : '—';
  document.getElementById('stat-node-port').textContent = node ? `UDP ${node.listen_port} • MTU ${node.mtu}` : '—';
  document.getElementById('devices-node-name').textContent = state.showAllPeers
    ? 'All India Nodes'
    : (node?.name || 'India Node');

  const visiblePeers = state.showAllPeers ? state.peers : nodePeers;
  const container = document.getElementById('devices-container');
  const empty = document.getElementById('devices-empty');
  document.getElementById('btn-show-all-peers').textContent = state.showAllPeers
    ? 'Filter: All Nodes'
    : 'Filter: This Node';

  if (visiblePeers.length === 0) {
    container.innerHTML = '';
    empty.hidden = false;
    return;
  }
  empty.hidden = true;

  container.innerHTML = visiblePeers
    .map((peer) => {
      const peerNode = state.nodes.find((n) => n.id === peer.node_id);
      const modeBadge =
        peer.routing_mode === 'full'
          ? '<span class="badge badge-saffron">Full India Tunnel</span>'
          : peer.platform_mode === 'android-app-split'
            ? '<span class="badge badge-emerald">Android App-Split</span>'
            : '<span class="badge">Universal Split-Tunnel</span>';

      const presetBadges =
        peer.routing_mode === 'split'
          ? peer.preset_ids
              .map((pid) => `<span class="service-chip">${escapeHtml(presetShortName(pid))}</span>`)
              .join('')
          : '<span class="service-chip">All traffic (0.0.0.0/0)</span>';

      return `
        <article class="device-card ${peer.enabled ? '' : 'is-disabled'}">
          <div class="card-top">
            <div>
              <h3 class="card-title">${escapeHtml(peer.name)}</h3>
              <p class="card-meta">${escapeHtml(peer.owner_label)} • ${escapeHtml(peer.device_type)} • ${escapeHtml(peerNode?.city || peer.node_id)}</p>
            </div>
            <span class="status-pill ${peer.enabled ? 'status-ok' : 'status-neutral'}">
              ${peer.enabled ? 'Active' : 'Disabled'}
            </span>
          </div>
          <div class="badge-row">${modeBadge}</div>
          <div class="service-list">${presetBadges}</div>
          <dl class="card-kv">
            <dt>Tunnel IP</dt>
            <dd class="mono">${escapeHtml(peer.ipv4_address)}/32</dd>
            <dt>Public Key</dt>
            <dd class="mono" title="${escapeHtml(peer.public_key)}">${escapeHtml(peer.public_key.slice(0, 18))}…</dd>
          </dl>
          <div class="card-actions">
            <button class="btn btn-primary btn-sm" data-action="qr" data-id="${escapeHtml(peer.id)}" type="button">Show QR</button>
            <button class="btn btn-secondary btn-sm" data-action="download-peer" data-id="${escapeHtml(peer.id)}" type="button">Download .conf</button>
            <button class="btn btn-secondary btn-sm" data-action="edit-peer" data-id="${escapeHtml(peer.id)}" type="button">Edit</button>
            <button class="btn btn-secondary btn-sm" data-action="toggle-peer" data-id="${escapeHtml(peer.id)}" data-enabled="${peer.enabled ? '1' : '0'}" type="button">${peer.enabled ? 'Disable' : 'Enable'}</button>
            <button class="btn btn-danger btn-sm" data-action="delete-peer" data-id="${escapeHtml(peer.id)}" type="button">Delete</button>
          </div>
        </article>
      `;
    })
    .join('');
}

function renderPresetsLab() {
  const catalog = document.getElementById('presets-catalog');
  catalog.innerHTML = state.presets
    .map(
      (preset) => `
      <article class="preset-card">
        <div class="card-top">
          <div>
            <h3 class="card-title">${escapeHtml(preset.name)}</h3>
            <p class="card-meta">${escapeHtml(preset.category)} • ${preset.cidrs.length} CIDRs • ${preset.androidPackages.length} Android apps</p>
          </div>
          <span class="badge badge-saffron">${escapeHtml(preset.shortName)}</span>
        </div>
        <p class="muted-text" style="margin:0">${escapeHtml(preset.description)}</p>
        <div class="service-list">
          ${preset.services.map((s) => `<span class="service-chip">${escapeHtml(s.name)}</span>`).join('')}
        </div>
        <p class="preset-note">${escapeHtml(preset.note)}</p>
      </article>
    `
    )
    .join('');

  const simToggles = document.getElementById('sim-preset-toggles');
  if (!simToggles.hasChildNodes()) {
    simToggles.innerHTML = state.presets
      .map(
        (preset, idx) => `
        <label class="checkbox-pill">
          <input type="checkbox" class="sim-preset-check" value="${escapeHtml(preset.id)}" ${idx < 3 ? 'checked' : ''} />
          <span>${escapeHtml(preset.shortName)}</span>
        </label>
      `
      )
      .join('');
  }
}

function renderNodes() {
  const container = document.getElementById('nodes-container');
  container.innerHTML = state.nodes
    .map((node) => {
      const selected = node.id === state.activeNodeId;
      const badgeClass = node.is_placeholder
        ? 'status-warn'
        : node.last_probe_status === 'reachable'
          ? 'status-ok'
          : node.last_probe_status === 'dns_failed'
            ? 'status-danger'
            : 'status-neutral';
      const badgeText = node.is_placeholder
        ? 'Placeholder IP'
        : node.last_probe_status === 'reachable'
          ? 'Reachable'
          : node.last_probe_status === 'dns_failed'
            ? 'DNS Failed'
            : node.last_probe_status === 'resolved_udp_unknown'
              ? 'Resolved (UDP silent)'
              : 'Not probed';

      return `
        <article class="node-card ${selected ? 'is-selected' : ''}">
          <div class="card-top">
            <div>
              <h3 class="card-title">${escapeHtml(node.name)}</h3>
              <p class="card-meta">${escapeHtml(node.city)} • ${escapeHtml(node.region)} • ${escapeHtml(providerLabel(node.provider))}</p>
            </div>
            <span class="status-pill ${badgeClass}">${badgeText}</span>
          </div>
          <div class="badge-row">
            ${node.is_virtual_india ? '<span class="badge">Virtual India</span>' : '<span class="badge badge-emerald">Physical India Exit</span>'}
            ${selected ? '<span class="badge badge-saffron">Active</span>' : ''}
          </div>
          <dl class="card-kv">
            <dt>Endpoint</dt>
            <dd class="mono">${escapeHtml(node.endpoint_host)}:${node.listen_port}</dd>
            <dt>Tunnel Subnet</dt>
            <dd class="mono">${escapeHtml(node.subnet_cidr)}</dd>
            <dt>Devices</dt>
            <dd>${node.enabled_peer_count} active / ${node.peer_count} total</dd>
            <dt>Public Key</dt>
            <dd class="mono" title="${escapeHtml(node.public_key)}">${escapeHtml(node.public_key.slice(0, 18))}…</dd>
          </dl>
          ${node.last_probe_message ? `<p class="muted-text" style="margin:0;font-size:0.78rem">${escapeHtml(node.last_probe_message)}</p>` : ''}
          <div class="card-actions">
            <button class="btn btn-primary btn-sm" data-action="deploy-node" data-id="${escapeHtml(node.id)}" type="button">Deploy / Config</button>
            <button class="btn btn-secondary btn-sm" data-action="probe-node" data-id="${escapeHtml(node.id)}" type="button">Probe</button>
            <button class="btn btn-secondary btn-sm" data-action="edit-node" data-id="${escapeHtml(node.id)}" type="button">Edit</button>
            ${selected ? '' : `<button class="btn btn-secondary btn-sm" data-action="select-node" data-id="${escapeHtml(node.id)}" type="button">Use</button>`}
            ${state.nodes.length > 1 ? `<button class="btn btn-danger btn-sm" data-action="delete-node" data-id="${escapeHtml(node.id)}" type="button">Delete</button>` : ''}
          </div>
        </article>
      `;
    })
    .join('');
}

function renderGuide() {
  const guide = GUIDES[state.activeGuide] || GUIDES.ios;
  document.getElementById('guide-content').innerHTML = `
    <h3>${guide.title}</h3>
    <ol>${guide.steps.map((s) => `<li>${s}</li>`).join('')}</ol>
    <p class="preset-note mt-sm">${guide.tip}</p>
  `;
}

// ---------- Modals ----------

function openDialog(id) {
  const dlg = document.getElementById(id);
  if (typeof dlg.showModal === 'function') {
    dlg.showModal();
  } else {
    dlg.setAttribute('open', '');
  }
}

function closeDialog(id) {
  const dlg = document.getElementById(id);
  if (typeof dlg.close === 'function') {
    dlg.close();
  } else {
    dlg.removeAttribute('open');
  }
}

function syncDeviceModalSections() {
  const routing = document.getElementById('device-routing-mode').value;
  const platform = document.getElementById('device-platform-mode').value;
  const splitSection = document.getElementById('device-split-section');
  const androidWarn = document.getElementById('device-android-warning');
  splitSection.hidden = routing === 'full';
  androidWarn.hidden = !(routing === 'split' && platform === 'android-app-split');
}

function openDeviceModal(peer = null) {
  document.getElementById('device-error').hidden = true;
  document.getElementById('device-edit-id').value = peer ? peer.id : '';
  document.getElementById('modal-device-title').textContent = peer ? `Edit Device — ${peer.name}` : 'Add Device';
  document.getElementById('device-submit-btn').textContent = peer ? 'Save Changes' : 'Create Device & Keys';

  const nodeSelect = document.getElementById('device-node-id');
  nodeSelect.innerHTML = state.nodes
    .map(
      (n) =>
        `<option value="${escapeHtml(n.id)}" ${n.id === (peer?.node_id || state.activeNodeId) ? 'selected' : ''}>${escapeHtml(n.name)}</option>`
    )
    .join('');
  nodeSelect.disabled = Boolean(peer);

  document.getElementById('device-name').value = peer?.name || '';
  document.getElementById('device-owner').value = peer?.owner_label || 'Personal';
  document.getElementById('device-type').value = peer?.device_type || 'phone';
  document.getElementById('device-routing-mode').value = peer?.routing_mode || 'split';
  document.getElementById('device-platform-mode').value = peer?.platform_mode || 'universal';
  document.getElementById('device-custom-cidrs').value = (peer?.custom_cidrs || []).join(', ');

  const selectedPresets = new Set(peer ? peer.preset_ids : ['ott-streaming', 'banking-upi', 'govt-nri']);
  document.getElementById('device-preset-boxes').innerHTML = state.presets
    .map(
      (preset) => `
      <label class="preset-check-card">
        <input type="checkbox" class="device-preset-check" value="${escapeHtml(preset.id)}" ${selectedPresets.has(preset.id) ? 'checked' : ''} />
        <span>
          <strong>${escapeHtml(preset.shortName)}</strong><br />
          <span class="muted-text" style="font-size:0.74rem">${preset.cidrs.length} CIDRs • ${preset.androidPackages.length} apps</span>
        </span>
      </label>
    `
    )
    .join('');

  syncDeviceModalSections();
  openDialog('modal-device');
}

async function openQrModal(peerId) {
  const peer = state.peers.find((p) => p.id === peerId);
  document.getElementById('modal-qr-title').textContent = peer ? `${peer.name} — WireGuard QR` : 'WireGuard QR';
  document.getElementById('modal-qr-sub').textContent = peer
    ? `${peer.ipv4_address}/32 • ${peer.routing_mode === 'full' ? 'Full India Tunnel' : peer.platform_mode}`
    : '';
  document.getElementById('qr-svg-frame').innerHTML = '<span class="muted-text">Generating QR…</span>';
  document.getElementById('qr-warning').hidden = true;
  document.getElementById('qr-meta').textContent = '';
  document.getElementById('qr-config-text').textContent = 'Loading config…';
  const dlBtn = document.getElementById('btn-download-config'); dlBtn.href = '#'; dlBtn.onclick = (ev) => { ev.preventDefault(); triggerDownload(document.getElementById('qr-filename').textContent, document.getElementById('qr-config-text').textContent); };
  openDialog('modal-qr');

  try {
    const data = await api(`/api/peers/${encodeURIComponent(peerId)}/qr`);
    document.getElementById('qr-filename').textContent = data.filename || 'pravasi.conf';
    document.getElementById('qr-config-text').textContent = data.config || '';
    if (data.svg) {
      document.getElementById('qr-svg-frame').innerHTML = data.svg;
      document.getElementById('qr-meta').textContent = `QR v${data.version} • ECC-${data.ecc} • ${data.byteLength} bytes • ${data.size}×${data.size}`;
    } else {
      document.getElementById('qr-svg-frame').innerHTML =
        '<span class="muted-text" style="padding:1rem;color:#0f172a">Config too large for QR code. Download the .conf file instead.</span>';
      document.getElementById('qr-meta').textContent = `${data.byteLength} bytes`;
    }
    if (data.warning) {
      const warn = document.getElementById('qr-warning');
      warn.textContent = data.warning;
      warn.hidden = false;
    }
  } catch (err) {
    document.getElementById('qr-svg-frame').innerHTML = `<span style="color:#be123c;padding:1rem">${escapeHtml(err.message)}</span>`;
  }
}

function openNodeModal(node = null) {
  document.getElementById('node-error').hidden = true;
  document.getElementById('node-edit-id').value = node ? node.id : '';
  document.getElementById('modal-node-title').textContent = node ? `Edit Node — ${node.name}` : 'Add India Exit Node';
  document.getElementById('node-name').value = node?.name || '';
  document.getElementById('node-provider').value = node?.provider || 'oci';
  document.getElementById('node-city').value = node?.city || '';
  document.getElementById('node-region').value = node?.region || '';
  document.getElementById('node-endpoint').value = node?.endpoint_host || '';
  document.getElementById('node-port').value = node?.listen_port || 51820;
  document.getElementById('node-subnet').value = node?.subnet_cidr || `10.${94 + state.nodes.length}.0.0/24`;
  document.getElementById('node-subnet').disabled = Boolean(node);
  document.getElementById('node-mtu').value = node?.mtu || 1380;
  document.getElementById('node-dns').value = node?.dns_servers || '1.1.1.1, 8.8.8.8';
  document.getElementById('node-virtual').checked = Boolean(node?.is_virtual_india);
  openDialog('modal-node');
}

async function loadDeployTab(tab) {
  state.activeDeployTab = tab;
  document.querySelectorAll('[data-deploy-tab]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.deployTab === tab);
  });
  const nodeId = state.deployNodeId;
  if (!nodeId) return;
  const endpoint = `/api/nodes/${encodeURIComponent(nodeId)}/${tab}`;
  const dlDep = document.getElementById('btn-download-deploy'); dlDep.href = '#'; dlDep.onclick = (ev) => { ev.preventDefault(); triggerDownload(document.getElementById('deploy-filename').textContent, document.getElementById('deploy-code-text').textContent, 'text/x-shellscript;charset=utf-8'); };
  document.getElementById('deploy-code-text').textContent = 'Loading…';

  try {
    const data = await api(endpoint);
    document.getElementById('deploy-filename').textContent = data.filename;
    document.getElementById('deploy-code-text').textContent = data.content;
  } catch (err) {
    document.getElementById('deploy-code-text').textContent = `Error: ${err.message}`;
  }
}

async function openDeployModal(nodeId) {
  const node = state.nodes.find((n) => n.id === nodeId);
  if (!node) return;
  state.deployNodeId = nodeId;
  document.getElementById('modal-deploy-title').textContent = `Deploy — ${node.name}`;
  document.getElementById('modal-deploy-sub').textContent = `${node.city} (${node.region}) • ${node.endpoint_host}:${node.listen_port}`;
  openDialog('modal-deploy');
  await loadDeployTab('deploy-script');
}

// ---------- Event Listeners ----------

document.getElementById('active-node-select').addEventListener('change', (e) => {
  state.activeNodeId = e.target.value;
  renderAll();
});

document.getElementById('btn-theme-toggle').addEventListener('click', () => {
  const root = document.documentElement;
  const next = root.dataset.theme === 'light' ? 'dark' : 'light';
  root.dataset.theme = next;
  document.getElementById('theme-icon').textContent = next === 'light' ? '☾' : '☀';
  localStorage.setItem('pravasi-theme', next);
});

document.getElementById('btn-add-device').addEventListener('click', () => openDeviceModal(null));
document.getElementById('btn-empty-add-device').addEventListener('click', () => openDeviceModal(null));
document.getElementById('btn-add-node').addEventListener('click', () => openNodeModal(null));
document.getElementById('btn-deploy-node').addEventListener('click', () => {
  const node = getActiveNode();
  if (node) openDeployModal(node.id);
});
document.getElementById('btn-banner-deploy').addEventListener('click', () => {
  const node = getActiveNode();
  if (node) openDeployModal(node.id);
});

document.getElementById('btn-show-all-peers').addEventListener('click', () => {
  state.showAllPeers = !state.showAllPeers;
  renderStatsAndDevices();
});

document.getElementById('quick-endpoint-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const node = getActiveNode();
  const host = document.getElementById('quick-endpoint-input').value.trim();
  if (!node || !host) return;
  try {
    await api(`/api/nodes/${encodeURIComponent(node.id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ endpoint_host: host }),
    });
    document.getElementById('quick-endpoint-input').value = '';
    showToast(`Updated ${node.name} endpoint to ${host}`);
    await refreshAll();
  } catch (err) {
    showToast(err.message);
  }
});

// Main tab switching
document.querySelectorAll('.tab[data-tab]').forEach((tabBtn) => {
  tabBtn.addEventListener('click', () => {
    const target = tabBtn.dataset.tab;
    state.activeTab = target;
    document.querySelectorAll('.tab[data-tab]').forEach((btn) => {
      const active = btn.dataset.tab === target;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    document.querySelectorAll('.tab-panel').forEach((panel) => {
      const active = panel.id === `tab-${target}`;
      panel.classList.toggle('is-active', active);
      panel.hidden = !active;
    });
  });
});

// Guide tab switching
document.querySelectorAll('[data-guide]').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.activeGuide = btn.dataset.guide;
    document.querySelectorAll('[data-guide]').forEach((b) =>
      b.classList.toggle('is-active', b.dataset.guide === state.activeGuide)
    );
    renderGuide();
  });
});

// Deploy tab switching
document.querySelectorAll('[data-deploy-tab]').forEach((btn) => {
  btn.addEventListener('click', () => loadDeployTab(btn.dataset.deployTab));
});

// Close modal buttons
document.querySelectorAll('[data-close-modal]').forEach((btn) => {
  btn.addEventListener('click', () => closeDialog(btn.dataset.closeModal));
});

document.getElementById('device-routing-mode').addEventListener('change', syncDeviceModalSections);
document.getElementById('device-platform-mode').addEventListener('change', syncDeviceModalSections);

// Device form submit
document.getElementById('device-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const errorBox = document.getElementById('device-error');
  errorBox.hidden = true;
  const editId = document.getElementById('device-edit-id').value;
  const presetIds = Array.from(document.querySelectorAll('.device-preset-check:checked')).map(
    (el) => el.value
  );
  const payload = {
    name: document.getElementById('device-name').value.trim(),
    owner_label: document.getElementById('device-owner').value.trim() || 'Personal',
    device_type: document.getElementById('device-type').value,
    routing_mode: document.getElementById('device-routing-mode').value,
    platform_mode: document.getElementById('device-platform-mode').value,
    preset_ids: presetIds,
    custom_cidrs: document.getElementById('device-custom-cidrs').value.trim(),
  };

  try {
    if (editId) {
      await api(`/api/peers/${encodeURIComponent(editId)}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      closeDialog('modal-device');
      showToast('Device routing updated');
      await refreshAll();
    } else {
      payload.node_id = document.getElementById('device-node-id').value;
      const res = await api('/api/peers', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      closeDialog('modal-device');
      showToast(`Created ${res.peer.name} (${res.peer.ipv4_address})`);
      await refreshAll();
      await openQrModal(res.peer.id);
    }
  } catch (err) {
    errorBox.textContent = err.message;
    errorBox.hidden = false;
  }
});

// Node form submit
document.getElementById('node-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const errorBox = document.getElementById('node-error');
  errorBox.hidden = true;
  const editId = document.getElementById('node-edit-id').value;
  const payload = {
    name: document.getElementById('node-name').value.trim(),
    provider: document.getElementById('node-provider').value,
    city: document.getElementById('node-city').value.trim(),
    region: document.getElementById('node-region').value.trim(),
    endpoint_host: document.getElementById('node-endpoint').value.trim(),
    listen_port: Number(document.getElementById('node-port').value),
    subnet_cidr: document.getElementById('node-subnet').value.trim(),
    mtu: Number(document.getElementById('node-mtu').value),
    dns_servers: document.getElementById('node-dns').value.trim(),
    is_virtual_india: document.getElementById('node-virtual').checked,
  };

  try {
    if (editId) {
      await api(`/api/nodes/${encodeURIComponent(editId)}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      showToast('Node updated');
    } else {
      const res = await api('/api/nodes', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      state.activeNodeId = res.node.id;
      showToast(`Added node ${res.node.name}`);
    }
    closeDialog('modal-node');
    await refreshAll();
  } catch (err) {
    errorBox.textContent = err.message;
    errorBox.hidden = false;
  }
});

// Delegated card actions for devices & nodes
document.body.addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-action]');
  if (!btn) return;
  const action = btn.dataset.action;
  const id = btn.dataset.id;

  try {
    if (action === 'download-peer') { const d = await api('/api/peers/' + encodeURIComponent(id) + '/config'); triggerDownload(d.filename, d.content); showToast('Downloaded ' + d.filename); } else if (action === 'qr') {
      await openQrModal(id);
    } else if (action === 'edit-peer') {
      const peer = state.peers.find((p) => p.id === id);
      if (peer) openDeviceModal(peer);
    } else if (action === 'toggle-peer') {
      const next = btn.dataset.enabled !== '1';
      await api(`/api/peers/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled: next }),
      });
      showToast(next ? 'Device enabled' : 'Device disabled');
      await refreshAll();
    } else if (action === 'delete-peer') {
      if (!confirm('Delete this device and revoke its WireGuard peer?')) return;
      await api(`/api/peers/${encodeURIComponent(id)}`, { method: 'DELETE' });
      showToast('Device deleted');
      await refreshAll();
    } else if (action === 'deploy-node') {
      await openDeployModal(id);
    } else if (action === 'select-node') {
      state.activeNodeId = id;
      renderAll();
      showToast('Active node switched');
    } else if (action === 'edit-node') {
      const node = state.nodes.find((n) => n.id === id);
      if (node) openNodeModal(node);
    } else if (action === 'probe-node') {
      btn.disabled = true;
      btn.textContent = 'Probing…';
      const res = await api(`/api/nodes/${encodeURIComponent(id)}/probe`, { method: 'POST' });
      showToast(res.probe.status === 'reachable' ? 'Node host reachable!' : `Probe: ${res.probe.status}`);
      await refreshAll();
    } else if (action === 'delete-node') {
      if (!confirm('Delete this node and all devices attached to it?')) return;
      await api(`/api/nodes/${encodeURIComponent(id)}`, { method: 'DELETE' });
      showToast('Node deleted');
      await refreshAll();
    }
  } catch (err) {
    showToast(err.message);
  }
});

// Copy buttons
document.getElementById('btn-copy-config').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(document.getElementById('qr-config-text').textContent);
    showToast('WireGuard config copied');
  } catch {
    showToast('Copy failed — select text manually');
  }
});

document.getElementById('btn-copy-deploy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(document.getElementById('deploy-code-text').textContent);
    showToast('Script copied to clipboard');
  } catch {
    showToast('Copy failed — select text manually');
  }
});

// DNS Resolver Lab
document.getElementById('dns-resolve-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const status = document.getElementById('dns-resolve-status');
  const resultsEl = document.getElementById('dns-resolve-results');
  status.textContent = 'Resolving…';
  resultsEl.innerHTML = '';
  try {
    const res = await api('/api/dns/resolve', {
      method: 'POST',
      body: JSON.stringify({ domains: document.getElementById('dns-domains-input').value }),
    });
    state.lastResolvedCidrs = res.cidrs || [];
    status.textContent = `Resolved ${res.cidrs.length} unique /32 IPv4s`;
    resultsEl.innerHTML = res.results
      .map(
        (r) => `
        <div class="resolve-item">
          <strong class="mono">${escapeHtml(r.domain)}</strong>
          <span class="mono muted-text">${r.error ? escapeHtml(r.error) : escapeHtml(r.cidrs.join(', '))}</span>
        </div>
      `
      )
      .join('');
    if (res.cidrs.length > 0) {
      const existing = document.getElementById('sim-custom-cidrs').value.trim();
      const merged = Array.from(new Set([...(existing ? existing.split(/[\s,;]+/) : []), ...res.cidrs]));
      document.getElementById('sim-custom-cidrs').value = merged.join(', ');
    }
  } catch (err) {
    status.textContent = err.message;
  }
});

// Simulator Lab
document.getElementById('btn-sim-preview').addEventListener('click', async () => {
  const presetIds = Array.from(document.querySelectorAll('.sim-preset-check:checked')).map((el) => el.value);
  const platformMode = document.getElementById('sim-platform-mode').value;
  const customCidrs = document.getElementById('sim-custom-cidrs').value.trim();
  const badge = document.getElementById('sim-qr-badge');
  const out = document.getElementById('sim-output');

  try {
    const plan = await api('/api/presets/preview', {
      method: 'POST',
      body: JSON.stringify({
        node_id: state.activeNodeId,
        routing_mode: 'split',
        platform_mode: platformMode,
        preset_ids: presetIds,
        custom_cidrs: customCidrs,
      }),
    });
    badge.textContent = plan.qrScannable
      ? `QR Ready (~${plan.estimatedConfigBytes} B)`
      : `Dense (~${plan.estimatedConfigBytes} B)`;
    badge.className = `status-pill ${plan.qrScannable ? 'status-ok' : 'status-warn'}`;

    const lines = [
      `Summary: ${plan.summary}`,
      `AllowedIPs (${plan.allowedIps.length}):`,
      plan.allowedIps.join(', '),
    ];
    if (plan.includedApplications.length > 0) {
      lines.push('', `IncludedApplications (${plan.includedApplications.length}):`, plan.includedApplications.join(', '));
    }
    if (plan.warnings.length > 0) {
      lines.push('', ...plan.warnings.map((w) => `Note: ${w}`));
    }
    out.textContent = lines.join('\n');
  } catch (err) {
    badge.textContent = 'Invalid';
    badge.className = 'status-pill status-danger';
    out.textContent = `Error: ${err.message}`;
  }
});

// Restore saved theme & boot
const savedTheme = localStorage.getItem('pravasi-theme');
if (savedTheme === 'light' || savedTheme === 'dark') {
  document.documentElement.dataset.theme = savedTheme;
  document.getElementById('theme-icon').textContent = savedTheme === 'light' ? '☾' : '☀';
}

refreshAll().catch((err) => {
  showToast(`Failed to load dashboard: ${err.message}`);
});
