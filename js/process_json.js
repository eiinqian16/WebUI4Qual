// Router clock snapshot from extract_system_info.sh; loadTime() advances it
// locally so "Local Router Time" shows the router's clock, not the browser's.
window.routerClock = null;

function parseTzOffsetMs(tz) {
    const m = /^([+-])(\d{2})(\d{2})$/.exec(tz || '');
    if (!m) return 0;
    const mins = parseInt(m[2], 10) * 60 + parseInt(m[3], 10);
    return (m[1] === '-' ? -1 : 1) * mins * 60000;
}

function loadTime() {
    const dateElem = document.getElementById("overview-date");
    if (!dateElem) return;

    const clock = window.routerClock;
    if (!clock) return;
    if (!clock.epoch) {
        dateElem.textContent = clock.raw || 'N/A';
        return;
    }

    const routerLocalMs = clock.epoch * 1000 + (Date.now() - clock.fetchedAt) + clock.tzOffsetMs;
    const options = {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
        timeZone: 'UTC'
    };
    dateElem.textContent = new Date(routerLocalMs).toLocaleString('en-GB', options).replace(',', '');
}

function formatUptime(seconds) {
    const s = Number(seconds);
    if (!s || isNaN(s)) return 'N/A';
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    return d > 0 ? `${d}d ${h}h ${m}m` : `${h}h ${m}m`;
}

function setText(id, text) {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
}

function formatBytes(bytes) {
    if (!bytes || isNaN(bytes)) return '0 B';
    const num = Number(bytes);
    if (num >= 1024 * 1024 * 1024) return (num / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
    if (num >= 1024 * 1024) return (num / (1024 * 1024)).toFixed(2) + ' MB';
    if (num >= 1024) return (num / 1024).toFixed(2) + ' KB';
    return num + ' B';
}

function fetchSysStats() {
    fetch('/cgi-bin/extract_system_info.sh')
        .then(response => {
            if (!response.ok) {
                throw new Error(`HTTP error! Status: ${response.status}`);
            }
            return response.json();
        })
        .then(data => {
            console.log("Successfully fetched system data:", data);

            // All three in kB; derive used from total - available so the two bars always add up
            const memTotal = Number(data.memTotal) || 0;
            const memAvail = Number(data.memAvail) || 0;
            const memUsed = memTotal ? memTotal - memAvail : 0;

            const percentAvailMem = memTotal ? ((memAvail / memTotal) * 100).toFixed(1) : '0.0';
            const percentUsedMem = memTotal ? ((memUsed / memTotal) * 100).toFixed(1) : '0.0';

            window.routerClock = {
                epoch: Number(data.epoch) || 0,
                tzOffsetMs: parseTzOffsetMs(data.tz),
                fetchedAt: Date.now(),
                raw: data.date
            };
            setText('overview-uptime-text', t('overview.uptime', { value: formatUptime(data.uptime) }));
            setText('sidebar-os-val', [data.host, data.release].filter(Boolean).join(' ') || 'N/A');
            window.overviewDns = data.dns || '';
            const sysInfo = document.getElementById("sys");
            if (!sysInfo) return;

            let html = `
                <div class="status-item">
                    <span class="status-label">${t('overview.model') || 'Hardware Model'}</span>
                    <span class="status-value">${data.model || window.currentDeviceModel || 'N/A'}</span>
                </div>
                <div class="status-item">
                    <span class="status-label">${t('overview.firmware_version') || 'Firmware Version'}</span>
                    <span class="status-value">${escapeHtml(data.fw_version || 'N/A')}</span>
                </div>
                <div class="status-item">
                    <span class="status-label">${t('overview.date') || 'Local Router Time'}</span>
                    <span class="status-value" id="overview-date"></span>
                </div>
                <br>
                <h3>${t('overview.memory') || 'Memory Utilization (RAM)'}</h3>
                <div class="memory-item">
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
                        <span class="memory-label" style="margin: 0;">${t('overview.used') || 'Active Memory Used'}</span>
                        <span class="memory-value" style="margin: 0; font-weight: 600; color: var(--text-primary);">${(memUsed / 1024).toFixed(1)} MB / ${(memTotal / 1024).toFixed(1)} MB (${percentUsedMem}%)</span>
                    </div>
                    <progress class="memory-progress" value="${memUsed}" max="${memTotal}"></progress>
                </div>
                <div class="memory-item">
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
                        <span class="memory-label" style="margin: 0;">${t('overview.total_available') || 'Available Memory'}</span>
                        <span class="memory-value" style="margin: 0; font-weight: 600; color: var(--text-primary);">${(memAvail / 1024).toFixed(1)} MB / ${(memTotal / 1024).toFixed(1)} MB (${percentAvailMem}%)</span>
                    </div>
                    <progress class="memory-progress" value="${memAvail}" max="${memTotal}" style="accent-color: #16a34a;"></progress>
                </div>
            `;

            sysInfo.innerHTML = html;
            loadTime();

            // Store globally and dynamically update all model indicators in UI
            const modelName = (data.model && data.model !== 'Unknown') ? data.model : window.currentDeviceModel;
            if (modelName) {
                window.currentDeviceModel = modelName;

                const heroVal = document.getElementById('hero-model-val');
                if (heroVal) {
                    heroVal.textContent = modelName;
                } else {
                    const heroModelSpec = document.getElementById('hero-model-spec');
                    if (heroModelSpec) heroModelSpec.textContent = `${t('overview.hero_model_label')} ${modelName}`;
                }

                const routerBadge = document.getElementById('router-badge-model');
                if (routerBadge) routerBadge.textContent = modelName;

                const brandTagline = document.getElementById('sidebar-brand-model') || document.querySelector('.brand-tagline');
                if (brandTagline) brandTagline.textContent = modelName;

                const sidebarDevice = document.getElementById('sidebar-device-model') || document.querySelector('.sidebar-footer .status-val');
                if (sidebarDevice) sidebarDevice.textContent = modelName;
            }

            // Initialize the Network Topology Map
            initNetworkMap();
            loadOverviewNetwork();
            loadOverviewCellular();

            // Also call fetchStorageStats automatically
            fetchStorageStats();
        })
        .catch(error => {
            console.error("Fetch Error:", error);
            const errElem = document.getElementById("errorMessage");
            if (errElem) {
                errElem.innerHTML = `<div style="padding: 12px; background: #fef2f2; border: 1px solid #fecaca; color: #dc2626; border-radius: 8px;">${t('common.error_prefix', { message: error.message })}</div>`;
            }
        });
}

setInterval(loadTime, 1000);

function fetchStorageStats() {
    const storeInfo = document.getElementById("storage");
    const errorMessage = document.getElementById("errorMessage");
    if (!storeInfo) return;

    fetch('/cgi-bin/extract_system_info.sh')
        .then(response => {
            if (!response.ok) {
                throw new Error(`HTTP error! Status: ${response.status}`);
            }
            return response.json();
        })
        .then(data => {
            const totStorage = Number(data.totStorage) || 0;
            const usedStorage = Number(data.usedStorage) || 0;
            const perStorage = totStorage > 0 ? ((usedStorage / totStorage) * 100).toFixed(1) : 0;

            const totTmp = Number(data.totTmp) || 0;
            const usedTmp = Number(data.usedTmp) || 0;
            const perTmp = totTmp > 0 ? ((usedTmp / totTmp) * 100).toFixed(1) : 0;

            function formatSize(sizeKB) {
                if (sizeKB > 1024 * 1024) {
                    return (sizeKB / 1024 / 1024).toFixed(2) + " GB";
                } else if (sizeKB > 1024) {
                    return (sizeKB / 1024).toFixed(1) + " MB";
                } else {
                    return sizeKB + " KB";
                }
            }

            function renderStorageItem(label, used, total, percent) {
                if (!total) {
                    return `
                    <div class="storage-item">
                        <span class="storage-label" style="margin: 0;">${label}</span>
                        <span class="storage-value" style="margin: 0;">N/A</span>
                    </div>
                `;
                }
                return `
                    <div class="storage-item">
                        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
                            <span class="storage-label" style="margin: 0;">${label}</span>
                            <span class="storage-value" style="margin: 0; font-weight: 600; color: var(--text-primary);">${formatSize(used)} / ${formatSize(total)} (${percent}%)</span>
                        </div>
                        <progress class="storage-progress" value="${used}" max="${total}"></progress>
                    </div>
                `;
            }

            let html = `
                <h3>${t('overview.storage') || 'Storage & Partitions'}</h3>
                ${renderStorageItem(t('overview.disk_space') || 'Root Overlay Disk Space (/overlay)', usedStorage, totStorage, perStorage)}
                ${renderStorageItem(t('overview.temp_space') || 'Volatile Temp Memory Space (/tmp)', usedTmp, totTmp, perTmp)}
            `;

            storeInfo.innerHTML = html;
            if (errorMessage) errorMessage.innerHTML = "";
        })
        .catch(error => {
            console.error("Storage Fetch Error:", error);
        });
}

// Byte counts from extract_wired_data.sh are ifconfig text such as "8.1 MiB";
// only format real numbers, otherwise show the text as-is.
function formatByteValue(value) {
    if (value == null || value === "") return "0 B";
    return isNaN(Number(value)) ? String(value).trim() : formatBytes(value);
}

function formatLinkSpeed(mbps) {
    const n = Number(mbps);
    if (!n || n < 0) return "";
    return n >= 1000 ? `${n / 1000} Gbps` : `${n} Mbps`;
}

// Top-right of each card: physical link state from extract_wired_data.sh
// (link: up|down, speed in Mb/s when the port reports one).
function linkBadge(iface) {
    if (iface.link !== "up" && iface.link !== "down") {
        return `<span class="link-badge unknown" title="${t('network.link_not_reported')}">● ${t('common.unknown')}</span>`;
    }
    if (iface.link === "down") {
        return `<span class="link-badge down" title="${t('network.no_link')}">● ${t('network.link_down')}</span>`;
    }
    const speed = formatLinkSpeed(iface.speed);
    const title = speed ? t('network.link_up_at', { speed }) : t('network.link_up_title');
    return `<span class="link-badge up" title="${title}">● ${t('network.link_up')}${speed ? ' · ' + speed : ''}</span>`;
}

// extract_wired_data.sh: space-separated global IPv6 addresses (with prefix)
function formatIpv6(value) {
    const list = clean(value).split(/\s+/).filter(Boolean);
    return list.length ? list.join(', ') : '-';
}

function renderInterfaceCard(iface, tagClass) {
    // Every card has the same rows (gateway shows "-" when there is none) so
    // all cards on the Network Status page are the same size; each value is
    // one line with a tooltip for anything cut off.
    // wrap: value may break over lines instead of being cut off (IPv6)
    const row = (label, value, wrap) => {
        const text = escapeHtml(value);
        return `
        <div class="interface-row${wrap ? " wrap" : ""}">
            <strong>${label}:</strong>
            <span title="${text}">${text}</span>
        </div>`;
    };
    const name = escapeHtml(iface.iface || t('network.unnamed_interface'));
    const proto = iface.proto === 'dhcp' ? (t('common.dhcp_client') || 'DHCP Client') : (iface.proto || '-');
    const pkts = (count, bytes) => `${Number(count || 0).toLocaleString()} (${formatByteValue(bytes)})`;

    return `
    <div class="interface-card">
        <div class="interface-card-header">
            <div class="interface-card-title">
                <svg width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                    <rect x="2" y="2" width="20" height="8" rx="2" ry="2"></rect>
                    <rect x="2" y="14" width="20" height="8" rx="2" ry="2"></rect>
                    <line x1="6" y1="6" x2="6.01" y2="6"></line>
                    <line x1="6" y1="18" x2="6.01" y2="18"></line>
                </svg>
                <span title="${name}">${name}</span>
            </div>
            ${linkBadge(iface)}
        </div>${row(t('common.ip_address') || 'IP Address', clean(iface.IP) || 'N/A')}${row(t('common.ipv6_address'), formatIpv6(iface.IPv6), true)}${row(t('common.mac_address') || 'MAC Address', clean(iface.MAC) || 'N/A')}${row(t('common.subnet_mask') || 'Subnet Mask', clean(iface.netmask) || 'N/A')}${row(t('common.protocol') || 'Protocol', proto)}${row(t('network.default_gateway'), clean(iface.gateway) || '-')}${row(t('common.tx_packets') || 'TX Packets', pkts(iface.txpkt, iface.txbytes))}${row(t('common.rx_packets') || 'RX Packets', pkts(iface.rxpkt, iface.rxbytes))}
    </div>
    `;
}

function fetchLanStatus() {
    fetch('/cgi-bin/extract_wired_data.sh')
        .then(response => {
            if (!response.ok) throw new Error(`HTTP error! Status: ${response.status}`);
            return response.json();
        })
        .then(data => {
            console.log("Successfully fetched LAN data:", data);
            const lanstat = document.getElementById("lan");
            if (!lanstat) return;

            let html = '<div class="interface-grid">';
            let count = 0;
            data.forEach(iface => {
                if (iface.type === "LAN") {
                    html += renderInterfaceCard(iface, 'lan');
                    count++;
                }
            });
            html += '</div>';

            if (count === 0) {
                lanstat.innerHTML = `<p style="color: var(--text-muted); padding: 12px 0;">${t('network.no_lan_interfaces')}</p>`;
            } else {
                lanstat.innerHTML = html;
            }
        })
        .catch(error => {
            console.error("LAN Fetch Error:", error);
        });
}

function fetchWanStatus() {
    fetch('/cgi-bin/extract_wired_data.sh')
        .then(response => {
            if (!response.ok) throw new Error(`HTTP error! Status: ${response.status}`);
            return response.json();
        })
        .then(data => {
            console.log("Successfully fetched WAN data:", data);
            const wanstat = document.getElementById("wan");
            if (!wanstat) return;

            let html = '<div class="interface-grid">';
            let count = 0;
            data.forEach(iface => {
                if (iface.type === "WAN") {
                    html += renderInterfaceCard(iface, 'wan');
                    count++;
                }
            });
            html += '</div>';

            if (count === 0) {
                wanstat.innerHTML = `<p style="color: var(--text-muted); padding: 12px 0;">${t('network.no_wan_interface') || 'No WAN interface detected.'}</p>`;
            } else {
                wanstat.innerHTML = html;
            }
        })
        .catch(error => {
            console.error("WAN Fetch Error:", error);
        });
}

function fetchOthStatus() {
    fetch('/cgi-bin/extract_wired_data.sh')
        .then(response => {
            if (!response.ok) throw new Error(`HTTP error! Status: ${response.status}`);
            return response.json();
        })
        .then(data => {
            const othstat = document.getElementById("other");
            if (!othstat) return;

            let html = '<div class="interface-grid">';
            let count = 0;
            data.forEach(iface => {
                if (iface.type === "other" || (iface.type !== "LAN" && iface.type !== "WAN")) {
                    html += renderInterfaceCard(iface, 'other');
                    count++;
                }
            });
            html += '</div>';

            if (count === 0) {
                othstat.innerHTML = `<p style="color: var(--text-muted); padding: 12px 0;">${t('network.no_other_interfaces')}</p>`;
            } else {
                othstat.innerHTML = html;
            }
        })
        .catch(error => {
            console.error("Other Interfaces Fetch Error:", error);
        });
}

function refreshStatus() {
    fetchLanStatus();
    fetchWanStatus();
    fetchOthStatus();
}

/* -------------------------------------------------------------
   Interactive Network Topology Map Controller
   ------------------------------------------------------------- */
window.currentNetMapNode = 'router';
window.lastInternetPingData = null;
window.overviewNet = { lan: null, wan: null, dhcp: null, radios: [], clients: null };

function initNetworkMap() {
    const mapCard = document.querySelector('.network-map-card');
    if (!mapCard) return;

    // Check internet ping immediately
    checkInternetStatus(false);

    // Initial render of default inspector tab
    renderNetMapDetails(window.currentNetMapNode || 'router');

    // Setup periodic polling every 12 seconds
    if (window.netMapInterval) {
        clearInterval(window.netMapInterval);
    }
    window.netMapInterval = setInterval(() => {
        // Only run if the network map is still present in the DOM
        if (document.querySelector('.network-map-card')) {
            checkInternetStatus(false);
        } else {
            clearInterval(window.netMapInterval);
            window.netMapInterval = null;
        }
    }, 12000);
}

function checkInternetStatus(manual = false) {
    const btn = document.getElementById('btn-retest-ping');
    const refreshIcon = document.getElementById('ping-refresh-icon');

    if (manual && refreshIcon) {
        refreshIcon.style.animation = 'spin 0.8s linear infinite';
        if (btn) btn.disabled = true;
    }

    // iface=any: ping over the default route (eth1 WAN on no-modem units / mwan3 failover), not only usb0
    fetch(`/cgi-bin/check_ping.sh?iface=any&_=${Date.now()}`, { cache: 'no-store' })
        .then(response => {
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            return response.json();
        })
        .then(data => {
            console.log("Internet status ping result:", data);
            window.lastInternetPingData = data;
            const isOnline = data.ping === 'ok' || data.connected === true;
            updateInternetIndicatorUI(isOnline, data);
        })
        .catch(err => {
            console.warn("Ping check failed or router unreachable:", err);
            const failData = { ping: 'fail', connected: false, latency_ms: 0, target: '8.8.8.8', loss_percent: 100 };
            window.lastInternetPingData = failData;
            updateInternetIndicatorUI(false, failData);
        })
        .finally(() => {
            if (manual && refreshIcon) {
                setTimeout(() => {
                    refreshIcon.style.animation = '';
                    if (btn) btn.disabled = false;
                }, 400);
            }
        });
}

// Top bar status: colour the dot next to the text too (it stayed green
// while the text said "No Internet Access").
function setTopStatusState(textEl, online) {
    const badge = textEl.closest('.status-badge-inline');
    if (badge) badge.classList.toggle('offline', !online);
}

function updateInternetIndicatorUI(isOnline, data) {
    const statusPill = document.getElementById('net-map-status-pill');
    const pulseIndicator = document.getElementById('net-map-pulse');
    const statusText = document.getElementById('net-map-status-text');
    const cableLine = document.getElementById('net-cable-line');
    const cablePill = document.getElementById('net-cable-pill');
    const cableIcon = document.getElementById('net-cable-icon');
    const cableText = document.getElementById('net-cable-text');
    const internetNode = document.getElementById('node-internet');
    const internetBadge = document.getElementById('map-internet-badge');
    const internetBadgeText = document.getElementById('map-internet-badge-text');
    const topStatus = document.getElementById('top-status-text');

    // whole milliseconds: "31.474ms" was needlessly wide for the map pill
    const latencyNum = Number(data.latency_ms);
    const latency = data.latency_ms
        ? (isNaN(latencyNum) ? `${data.latency_ms}ms` : `${Math.max(1, Math.round(latencyNum))} ms`)
        : '';
    const target = data.target || '8.8.8.8';

    if (isOnline) {
        // --- GREEN INDICATOR: INTERNET ACCESS ESTABLISHED ---
        if (statusPill) {
            statusPill.className = 'net-status-pill online';
        }
        if (pulseIndicator) {
            pulseIndicator.className = 'pulse-indicator green';
        }
        if (statusText) {
            statusText.textContent = t('overview.internet_established');
        }

        // Router to Internet Cable Link (Vibrant Green)
        if (cableLine) {
            cableLine.className = 'net-link-line-wrap established';
        }
        if (cablePill) {
            cablePill.className = 'net-link-pill wan-established';
        }
        if (cableIcon) {
            cableIcon.innerHTML = `
                <svg width="12" height="12" fill="currentColor" viewBox="0 0 16 16">
                    <path d="M10.97 4.97a.75.75 0 0 1 1.07 1.05l-3.99 4.99a.75.75 0 0 1-1.08.02L4.324 8.384a.75.75 0 1 1 1.06-1.06l2.094 2.093 3.473-4.425a.267.267 0 0 1 .02-.022z"/>
                </svg>
            `;
        }
        if (cableText) {
            // Label and latency in separate spans: in a narrow map the label
            // is hidden (CSS container query) and only "✓ 31 ms" remains.
            const label = t('overview.internet_established_short');
            cableText.classList.toggle('has-meta', !!latency);
            cableText.innerHTML = `<span class="pill-main">${escapeHtml(label)}</span>`
                + (latency ? `<span class="pill-meta">${escapeHtml(latency)}</span>` : '');
            if (cablePill) cablePill.title = latency ? t('overview.internet_established_latency', { latency }) : label;
        }

        // Internet Node (Green aura & badge)
        if (internetNode) {
            internetNode.className = 'net-node node-internet online' + (window.currentNetMapNode === 'internet' ? ' active-inspect' : '');
        }
        if (internetBadge) {
            internetBadge.style.background = '#dcfce7';
            internetBadge.style.color = '#166534';
        }
        if (internetBadgeText) {
            internetBadgeText.textContent = t('overview.badge_online', { target });
        }

        if (topStatus) {
            topStatus.textContent = t('header.status_internet_ok');
            setTopStatusState(topStatus, true);
        }
    } else {
        // --- RED INDICATOR: NO INTERNET ACCESS ---
        if (statusPill) {
            statusPill.className = 'net-status-pill offline';
        }
        if (pulseIndicator) {
            pulseIndicator.className = 'pulse-indicator red';
        }
        if (statusText) {
            statusText.textContent = t('overview.no_internet');
        }

        // Router to Internet Cable Link (Vibrant Red)
        if (cableLine) {
            cableLine.className = 'net-link-line-wrap broken';
        }
        if (cablePill) {
            cablePill.className = 'net-link-pill wan-broken';
        }
        if (cableIcon) {
            cableIcon.innerHTML = `
                <svg width="12" height="12" fill="currentColor" viewBox="0 0 16 16">
                    <path d="M7.938 2.016A.13.13 0 0 1 8.002 2a.13.13 0 0 1 .063.016.146.146 0 0 1 .054.057l6.857 11.667c.036.06.035.124.002.183a.163.163 0 0 1-.054.06.116.116 0 0 1-.066.017H1.146a.115.115 0 0 1-.066-.017.163.163 0 0 1-.054-.06.176.176 0 0 1 .002-.183L7.884 2.073a.147.147 0 0 1 .054-.057zm1.044-.45a1.13 1.13 0 0 0-1.96 0L.165 13.233c-.457.778.091 1.767.98 1.767h13.713c.889 0 1.438-.99.98-1.767L8.982 1.566z"/>
                    <path d="M7.002 12a1 1 0 1 1 2 0 1 1 0 0 1-2 0zM7.1 5.995a.905.905 0 1 1 1.8 0l-.35 3.507a.552.552 0 0 1-1.1 0z"/>
                </svg>
            `;
        }
        if (cableText) {
            cableText.classList.remove('has-meta');
            cableText.innerHTML = `<span class="pill-main">${escapeHtml(t('overview.no_internet_unreachable'))}</span>`;
            if (cablePill) cablePill.title = t('overview.no_internet_unreachable');
        }

        // Internet Node (Red aura & badge)
        if (internetNode) {
            internetNode.className = 'net-node node-internet offline' + (window.currentNetMapNode === 'internet' ? ' active-inspect' : '');
        }
        if (internetBadge) {
            internetBadge.style.background = '#fee2e2';
            internetBadge.style.color = '#b91c1c';
        }
        if (internetBadgeText) {
            internetBadgeText.textContent = t('overview.badge_disconnected');
        }

        if (topStatus) {
            topStatus.textContent = t('header.status_no_internet');
            setTopStatusState(topStatus, false);
        }
    }

    // Refresh currently open tab if it is the internet tab
    if (window.currentNetMapNode === 'internet') {
        renderNetMapDetails('internet');
    }
}

function selectNetMapNode(nodeKey) {
    window.currentNetMapNode = nodeKey;

    // Remove active-inspect from all nodes
    ['clients', 'router', 'internet'].forEach(key => {
        const nodeEl = document.getElementById(`node-${key}`);
        const tabBtn = document.getElementById(`tab-btn-${key}`);
        if (nodeEl) nodeEl.classList.remove('active-inspect');
        if (tabBtn) tabBtn.classList.remove('active');
    });

    const activeNode = document.getElementById(`node-${nodeKey}`);
    const activeTab = document.getElementById(`tab-btn-${nodeKey}`);
    if (activeNode) activeNode.classList.add('active-inspect');
    if (activeTab) activeTab.classList.add('active');

    renderNetMapDetails(nodeKey);
}

function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, c => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
}

function fetchJson(url) {
    return fetch(url, { cache: 'no-store' }).then(response => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.json();
    });
}

// fetchJson with a couple of short retries - the Overview fires ~8 CGI
// requests at once, and a busy uhttpd can answer one of them with HTTP 500
// even though the script itself is fine (seen with extract_dhcp_clients.sh).
function fetchJsonRetry(url, retries = 2, delayMs = 500) {
    return fetchJson(url).catch(err => {
        if (retries <= 0) throw err;
        return new Promise(resolve => setTimeout(resolve, delayMs))
            .then(() => fetchJsonRetry(url + (url.includes("?") ? "&" : "?") + "_=" + Date.now(), retries - 1, delayMs));
    });
}

function clean(value) {
    return (value == null ? '' : String(value)).trim();
}

function maskToPrefix(mask) {
    const octets = clean(mask).split('.');
    if (octets.length !== 4) return '';
    const bits = octets.reduce((n, o) => n + ((parseInt(o, 10) >>> 0).toString(2).match(/1/g) || []).length, 0);
    return `/${bits}`;
}

function protoLabel(proto) {
    if (proto === 'dhcp') return t('common.dhcp_client') || 'DHCP Client';
    if (proto === 'static') return t('common.static');
    return proto || 'N/A';
}

const WIFI_BAND_LABELS = { '2G': '2.4 GHz', '5G': '5 GHz', '6G': '6 GHz' };

function activeRadios() {
    return (window.overviewNet.radios || []).filter(r => WIFI_BAND_LABELS[r.Network]);
}

// Wi-Fi stations (get_associated_clients.sh) are definitely connected; any other
// DHCP lease is listed as a wired/lease entry since its link state is unknown.
// MACs seen as Wi-Fi stations during this browser session. If one of them later
// shows up only as a DHCP lease, it left Wi-Fi - don't relabel it "wired".
// Backup for routers whose lease script can't read the bridge table (no "wired").
const WIFI_SEEN_KEY = "overviewWifiSeenMacs";
function wifiSeenMacs() {
    if (!window._wifiSeenMacs) {
        let list = [];
        try { list = JSON.parse(sessionStorage.getItem(WIFI_SEEN_KEY) || "[]"); } catch (e) { list = []; }
        window._wifiSeenMacs = new Set(list);
    }
    return window._wifiSeenMacs;
}
function rememberWifiMacs(macs) {
    const set = wifiSeenMacs();
    const before = set.size;
    macs.forEach(m => set.add(m));
    if (set.size !== before) {
        try { sessionStorage.setItem(WIFI_SEEN_KEY, JSON.stringify([...set].slice(-200))); } catch (e) { /* ignore */ }
    }
}

function parseBool(v) {
    if (v === true || v === "true") return true;
    if (v === false || v === "false") return false;
    return null;
}

// Wi-Fi stations (get_associated_clients.sh) are connected by definition. Other
// DHCP leases use extract_dhcp_clients.sh's verdict:
//   wired true  - last seen on a wired bridge port -> wired, active
//   wired false - last seen on a Wi-Fi port (left Wi-Fi) or not seen -> offline
//   no "wired"  - bridge table unreadable: use "active" (ARP), unless the MAC was
//                 a Wi-Fi station earlier this session (then it left Wi-Fi)
function buildClientList(stations, leases) {
    stations = (Array.isArray(stations) ? stations : []).filter(s => s && s.mac);
    leases = (Array.isArray(leases) ? leases : []).filter(l => l && l.mac);

    const leaseByMac = {};
    leases.forEach(l => { leaseByMac[l.mac.toLowerCase()] = l; });
    rememberWifiMacs(stations.map(s => s.mac.toLowerCase()));
    const wasWifi = wifiSeenMacs();

    const seen = {};
    const clients = [];
    stations.forEach(s => {
        const mac = s.mac.toLowerCase();
        if (seen[mac]) return;
        seen[mac] = true;
        const lease = leaseByMac[mac];
        const leaseName = lease && lease.hostname && lease.hostname !== '*' ? lease.hostname : '';
        clients.push({
            hostname: leaseName || s.hostname || t('common.unknown'),
            ip: s.ip && s.ip !== 'N/A' ? s.ip : (lease ? lease.ip : 'N/A'),
            mac: s.mac.toUpperCase(),
            medium: s.mode === '5g' ? 'Wi-Fi (5 GHz)' : s.mode === '2g' ? 'Wi-Fi (2.4 GHz)' : 'Wi-Fi',
            link: s.signal != null ? `${s.signal} dBm${s.tx_bitrate ? ` (${s.tx_bitrate} Mbps)` : ''}` : '-',
            wireless: true,
            active: true
        });
    });
    leases.forEach(l => {
        const mac = l.mac.toLowerCase();
        if (seen[mac]) return;
        seen[mac] = true;

        const wired = parseBool(l.wired);
        let active = parseBool(l.active);
        if (wired === false) active = false;
        else if (wired === null && wasWifi.has(mac)) active = false;

        clients.push({
            hostname: l.hostname && l.hostname !== '*' ? l.hostname : t('common.unknown'),
            ip: l.ip || 'N/A',
            mac: l.mac.toUpperCase(),
            // an offline lease could have been Wi-Fi or wired - don't guess
            medium: active === false ? '-' : (wired === true ? t('overview.wired_lan') : t('overview.wired_other')),
            link: '-',
            wireless: false,
            active
        });
    });
    // connected first, offline leases last
    return clients.sort((a, b) => (a.active === false) - (b.active === false));
}

// Wi-Fi stations are connected by definition; wired entries need the ARP check.
function isClientConnected(c) {
    return c.wireless || c.active !== false;
}

function clientStatusText(c) {
    if (c.wireless || c.active === true) return t('overview.active');
    if (c.active === false) return t('overview.status_offline');
    return t('overview.dhcp_lease');
}

function loadOverviewNetwork() {
    const net = window.overviewNet;

    const wired = fetchJson('/cgi-bin/extract_wired_data.sh').then(list => {
        list = Array.isArray(list) ? list : [];
        net.lan = list.find(i => i.type === 'LAN') || null;
        const wans = list.filter(i => i.type === 'WAN');
        net.wan = wans.find(i => i.IP) || wans[0] || null;
    }).catch(err => console.warn('Overview wired fetch failed:', err));

    const dhcp = fetchJson('/cgi-bin/extract_dhcp_config.sh')
        .then(data => { net.dhcp = data; })
        .catch(err => console.warn('Overview DHCP fetch failed:', err));

    const wifi = fetchJson('/cgi-bin/extract_wireless.sh')
        .then(list => { net.radios = Array.isArray(list) ? list : []; })
        .catch(err => console.warn('Overview wireless fetch failed:', err));

    const clients = fetchOverviewClients().then(list => {
        net.clients = list;
        window.overviewClientSig = clientListSignature(list);
    });

    return Promise.all([wired, dhcp, wifi, clients]).then(() => {
        renderOverviewQuickStats();
        renderNetMapDetails(window.currentNetMapNode || 'router');
        startClientAutoRefresh();
    });
}

function fetchOverviewClients() {
    return Promise.all([
        fetchJson('/cgi-bin/get_associated_clients.sh').catch(err => { console.warn('Overview: Wi-Fi station list failed:', err); return []; }),
        // a failure here hides every non-Wi-Fi client, so make it visible in the console
        fetchJsonRetry('/cgi-bin/extract_dhcp_clients.sh', 2).catch(err => { console.warn('Overview: DHCP lease list failed (wired clients will be missing):', err); return []; })
    ]).then(([stations, leases]) => buildClientList(stations, leases));
}

// ---- Client list auto-refresh -------------------------------------------
// Re-reads only the two client lists (Wi-Fi stations + DHCP leases, both cheap
// shell reads) every 15s while the Overview is open and the tab is visible.
// Pauses in a hidden tab, refreshes as soon as it is shown again, never
// overlaps itself, stops when the Overview is left, and only redraws when
// a client joins / leaves / changes IP or state (the clients tab, when open,
// also redraws for live signal and rates).
const CLIENT_REFRESH_MS = 15000;

function clientListSignature(list) {
    return list.map(c => [c.mac, c.ip, c.hostname, c.wireless ? 1 : 0, c.active, c.medium].join('|')).join(';');
}

function refreshOverviewClients() {
    if (window.overviewClientRefreshBusy) return;
    window.overviewClientRefreshBusy = true;

    fetchOverviewClients().then(list => {
        if (!document.getElementById('map-clients-count')) return; // left the Overview meanwhile
        const sig = clientListSignature(list);
        const changed = sig !== window.overviewClientSig;
        window.overviewNet.clients = list;
        window.overviewClientSig = sig;
        if (changed) renderOverviewQuickStats();
        if (window.currentNetMapNode === 'clients') renderNetMapDetails('clients');
    }).finally(() => { window.overviewClientRefreshBusy = false; });
}

function stopClientAutoRefresh() {
    if (window.overviewClientTimer) clearInterval(window.overviewClientTimer);
    window.overviewClientTimer = null;
    document.removeEventListener('visibilitychange', onOverviewVisibilityChange);
}

function onOverviewVisibilityChange() {
    if (!document.getElementById('map-clients-count')) { stopClientAutoRefresh(); return; }
    if (!document.hidden) refreshOverviewClients();
}

function startClientAutoRefresh() {
    stopClientAutoRefresh();
    window.overviewClientTimer = setInterval(() => {
        if (!document.getElementById('map-clients-count')) { stopClientAutoRefresh(); return; }
        if (document.hidden) return;
        refreshOverviewClients();
    }, CLIENT_REFRESH_MS);
    document.addEventListener('visibilitychange', onOverviewVisibilityChange);
}

// Link pill between Local Clients and the router: how clients are actually
// connected (it used to always say "Gigabit LAN", even with Wi-Fi clients).
// "Wired" = clients known only from a DHCP lease (not an associated station).
const LINK_ICON_WIFI = '<svg width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" viewBox="0 0 24 24"><path d="M5 12.55a11 11 0 0 1 14.08 0"/><path d="M1.42 9a16 16 0 0 1 21.16 0"/><path d="M8.53 16.11a6 6 0 0 1 6.95 0"/><line x1="12" y1="20" x2="12.01" y2="20"/></svg>';
const LINK_ICON_WIRED = '<svg width="12" height="12" fill="currentColor" viewBox="0 0 16 16"><path d="M14 4.5V11a2 2 0 0 1-2 2h-1v2H7v-2H6a2 2 0 0 1-2-2V4.5a2.5 2.5 0 0 1 5 0V11h2V4.5a2.5 2.5 0 0 1 5 0z"/></svg>';

function renderClientsLinkPill(clients) {
    const pill = document.getElementById('map-clients-link');
    if (!pill) return;
    const wifi = clients.filter(c => c.wireless).length;
    const wired = clients.filter(c => !c.wireless && isClientConnected(c)).length;

    // Clients-to-router line: green while anyone is connected, grey when nobody is
    const line = document.getElementById('net-clients-line');
    if (line) line.classList.toggle('established', wifi + wired > 0);

    const segs = [];
    if (wifi) segs.push(`<span class="link-seg" title="${t('overview.link_wifi_title')}">${LINK_ICON_WIFI}${t('overview.link_wifi', { count: wifi })}</span>`);
    if (wired) segs.push(`<span class="link-seg" title="${t('overview.link_wired_title')}">${LINK_ICON_WIRED}${t('overview.link_wired', { count: wired })}</span>`);
    pill.innerHTML = segs.length
        ? segs.join('<span class="link-sep">·</span>')
        : `<span>${t('overview.link_none')}</span>`;
}

function renderOverviewQuickStats() {
    const { lan, wan, clients } = window.overviewNet;

    if (lan) {
        setText('quick-lan-ip', clean(lan.IP) || 'N/A');
        setText('quick-lan-sub', t('overview.subnet_line', { iface: lan.iface, mask: clean(lan.netmask) || 'N/A' }));
        setText('map-router-ip', clean(lan.IP) || 'N/A');
    } else {
        setText('quick-lan-ip', 'N/A');
        setText('quick-lan-sub', t('overview.no_lan_interface'));
    }

    const wanStatus = document.getElementById('quick-wan-status');
    if (wan && clean(wan.IP)) {
        setText('quick-wan-ip', clean(wan.IP));
        setText('quick-wan-sub', `${wan.iface} · ${protoLabel(wan.proto)}${wan.gateway ? t('overview.gateway_suffix', { gateway: clean(wan.gateway) }) : ''}`);
        setText('map-wan-ip', t('overview.wan_ip', { ip: clean(wan.IP) }));
        if (wanStatus) { wanStatus.textContent = t('overview.wan_connected'); wanStatus.style.color = '#16a34a'; }
    } else {
        setText('quick-wan-ip', t('overview.no_ip'));
        setText('quick-wan-sub', wan ? `${wan.iface} · ${protoLabel(wan.proto)}` : t('network.no_wan_interface'));
        setText('map-wan-ip', t('overview.wan_ip', { ip: '-' }));
        if (wanStatus) { wanStatus.textContent = t('overview.badge_disconnected'); wanStatus.style.color = '#dc2626'; }
    }

    const radios = activeRadios();
    const bands = [...new Set(radios.map(r => WIFI_BAND_LABELS[r.Network]))];
    const ssids = [...new Set(radios.map(r => r.ESSID).filter(Boolean))];
    setText('quick-wifi-status', t('overview.radios_online', { count: radios.length }));
    setText('quick-wifi-bands', bands.length ? bands.join(' + ') : t('overview.none_active'));
    setText('quick-wifi-sub', ssids.length ? ssids.join(' & ') : '-');

    if (clients) {
        const n = clients.filter(isClientConnected).length;
        setText('map-clients-count', n === 1 ? t('overview.device_count_one') : t('overview.devices_count', { count: n }));
        setText('tab-clients-label', t('overview.local_clients_count', { count: n }));
        renderClientsLinkPill(clients);
    }
}

function displayModemName(model) {
    if (model === 'Asrmicro') return 'A7908E';
    return model;
}

function cellularRatLabel(stats) {
    const rat = String(stats.rat || '').trim();
    if (rat === '7') return 'LTE';
    if (rat === '11') return '5G SA';
    if (rat === '13') return '5G NSA';
    return stats.ratName || '';
}

// Carrier name lookup: some modems report the operator as a numeric PLMN
// (MCC+MNC, e.g. "50212") rather than a name. db/apn-db.json is keyed by
// PLMN and carries the carrier name ("50212" -> "Maxis"). Loaded once.
let carrierDbPromise = null;

function lookupCarrierName(operator) {
    const op = String(operator || '').trim();
    if (!/^\d{5,6}$/.test(op)) return Promise.resolve(op); // already a name, or empty
    const plmn = op;

    if (!carrierDbPromise) {
        carrierDbPromise = fetchJson('/db/apn-db.json').catch(() => ({}));
    }
    return carrierDbPromise.then(db => {
        const entry = db && db[plmn];
        return (entry && entry.carrier) || op || plmn;
    });
}

// Cellular card is only shown when bootup_ini_v2.sh detected a modem. On
// no-modem (mesh) units /modem_model is empty, so the card stays hidden.
function loadOverviewCellular() {
    const card = document.getElementById('quick-cellular-card');
    if (!card) return Promise.resolve();

    return Promise.all([
        fetch('/modem_model', { cache: 'no-store' }).then(r => r.ok ? r.text() : '').catch(() => ''),
        fetch('/modem_variant', { cache: 'no-store' }).then(r => r.ok ? r.text() : '').catch(() => '')
    ]).then(([modelText, variantText]) => {
        const model = modelText.trim();
        // A 404 body or HTML error page is not a modem name; "mesh" means bootup found no modem
        if (!model || /[<>]/.test(model) || variantText.trim() === 'mesh') {
            card.style.display = 'none';
            return;
        }
        card.style.display = '';
        const dual = variantText.trim() === 'dual';
        setText('quick-cellular-model', displayModemName(model) + (dual ? ' ×2' : ''));

        return fetchJson(`/modem_stats?_=${Date.now()}`).then(stats => {
            const rawOperator = stats.operator && stats.operator !== 'No operator detected' ? stats.operator : '';
            return lookupCarrierName(rawOperator).then(operator => ({ stats, operator }));
        }).then(({ stats, operator }) => {
            const rat = cellularRatLabel(stats);

            if (stats.status === 'configuring') {
                setText('quick-cellular-status', t('overview.configuring'));
            } else if (operator) {
                setText('quick-cellular-status', rat ? `${rat} · ${operator}` : operator);
            } else {
                setText('quick-cellular-status', t('overview.not_registered'));
            }

            const sub = [];
            if (stats.curSlot) sub.push(`SIM ${stats.curSlot}`);
            if (stats.band) sub.push(t('overview.band', { band: stats.band }));
            if (stats.rsrp) sub.push(`RSRP ${stats.rsrp} dBm`);
            setText('quick-cellular-sub', sub.length ? sub.join(' · ') : (operator ? '-' : t('overview.no_sim_network')));
        }).catch(() => {
            setText('quick-cellular-status', t('overview.status_unavailable'));
            setText('quick-cellular-sub', t('overview.modem_stats_not_ready'));
        });
    });
}

function netInfoCell(label, value, valueStyle = '') {
    return `
                <div class="net-info-cell">
                    <div class="label">${label}</div>
                    <div class="value"${valueStyle ? ` style="${valueStyle}"` : ''}>${value}</div>
                </div>`;
}

function renderNetMapDetails(nodeKey) {
    const container = document.getElementById('inspector-content');
    if (!container) return;

    const ping = window.lastInternetPingData;
    const isOnline = ping ? (ping.ping === 'ok' || ping.connected === true) : false;
    const target = (ping && ping.target) || '8.8.8.8';
    const { lan, wan, dhcp, clients } = window.overviewNet;

    if (nodeKey === 'internet') {
        let statusHtml;
        if (!ping) {
            statusHtml = netInfoCell(t('overview.access_status'), t('overview.checking'));
        } else {
            statusHtml = netInfoCell(t('overview.access_status'), `
                        <span class="pulse-indicator ${isOnline ? 'green' : 'red'}"></span>
                        <span>${isOnline ? t('overview.internet_established_short') : t('overview.no_internet')}</span>`,
                `color: ${isOnline ? '#15803d' : '#b91c1c'}; display: flex; align-items: center; gap: 6px;`);
        }
        let latencyText = '-';
        if (ping) {
            latencyText = !isOnline ? t('overview.packet_loss')
                : ping.latency_ms ? t('overview.latency_to', { ms: ping.latency_ms, target }) : t('overview.reachable', { target });
        }

        container.innerHTML = `
            <div class="net-pane-grid">
                ${statusHtml}
                ${netInfoCell(t('overview.ping_latency'), escapeHtml(latencyText))}
                ${netInfoCell(t('overview.wan_ip_address'), escapeHtml(clean(wan && wan.IP) || 'N/A'))}
                ${netInfoCell(t('overview.wan_ipv6_address'), escapeHtml(formatIpv6(wan && wan.IPv6)))}
                ${netInfoCell(t('overview.uplink_gateway'), escapeHtml(clean(wan && wan.gateway) || 'N/A'))}
                ${netInfoCell(t('overview.dns_servers'), escapeHtml(window.overviewDns || 'N/A'))}
                ${netInfoCell(t('overview.interface_protocol'), escapeHtml(wan ? `${wan.iface} · ${protoLabel(wan.proto)}` : 'N/A'))}
            </div>
        `;
    } else if (nodeKey === 'router') {
        const radios = activeRadios();
        const radioText = radios.length
            ? t('overview.radios_active', { list: radios.map(r => `${WIFI_BAND_LABELS[r.Network]}${r.htmode ? ` (${r.htmode})` : ''}`).join(' & ') })
            : t('overview.none_active');
        let poolText = 'N/A';
        if (dhcp) {
            poolText = dhcp.isEnabled === 'Enabled' && dhcp.endIp ? `${dhcp.startIp} - ${dhcp.endIp}` : t('common.disabled');
        }
        const mask = clean(lan && lan.netmask);

        container.innerHTML = `
            <div class="net-pane-grid">
                ${netInfoCell(t('overview.device_model'), `<span id="router-info-model">Airion ${escapeHtml(window.currentDeviceModel || '')}</span>`)}
                ${netInfoCell(t('overview.lan_ip_gateway'), escapeHtml(clean(lan && lan.IP) || 'N/A'))}
                ${netInfoCell(t('common.subnet_mask'), escapeHtml(mask ? `${mask} (${maskToPrefix(mask)})` : 'N/A'))}
                ${netInfoCell(t('overview.lan_mac'), escapeHtml(clean(lan && lan.MAC) || 'N/A'))}
                ${netInfoCell(t('overview.wifi_radios'), escapeHtml(radioText))}
                ${netInfoCell(t('overview.dhcp_pool'), escapeHtml(poolText))}
            </div>
        `;
    } else if (nodeKey === 'clients') {
        if (!clients) {
            container.innerHTML = `<p style="color: var(--text-muted); padding: 12px 0;">${t('overview.loading_clients')}</p>`;
            return;
        }
        // only devices that are actually connected - a lease that is no longer
        // seen (e.g. a phone that left Wi-Fi) drops out of the list
        const connected = clients.filter(isClientConnected);
        if (connected.length === 0) {
            container.innerHTML = `<p style="color: var(--text-muted); padding: 12px 0;">${t('wireless.no_clients_connected')}</p>`;
            return;
        }

        const wiredIcon = '<svg width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>';
        const wifiIcon = '<svg width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" viewBox="0 0 24 24"><path d="M5 12.55a11 11 0 0 1 14.08 0"/><path d="M1.42 9a16 16 0 0 1 21.16 0"/><path d="M8.53 16.11a6 6 0 0 1 6.95 0"/><line x1="12" y1="20" x2="12.01" y2="20"/></svg>';
        const statusHtml = c => (c.wireless || c.active === true)
            ? `<span style="color: #16a34a; font-weight: 600;">${clientStatusText(c)}</span>`
            : `<span style="color: var(--text-muted); font-weight: 600;" title="${c.active === false ? t('overview.status_offline_title') : ''}">${clientStatusText(c)}</span>`;

        const rows = connected.map(c => `
                        <tr style="border-bottom: 1px solid #f1f5f9;">
                            <td style="padding: 10px 12px; font-weight: 600; color: var(--text-primary);">
                                <span style="display: flex; align-items: center; gap: 6px;">
                                    ${c.wireless ? wifiIcon : wiredIcon}
                                    ${escapeHtml(c.hostname)}
                                </span>
                            </td>
                            <td style="padding: 10px 12px; font-family: var(--font-mono);">${escapeHtml(c.ip)}</td>
                            <td style="padding: 10px 12px; font-family: var(--font-mono); color: var(--text-muted);">${escapeHtml(c.mac)}</td>
                            <td style="padding: 10px 12px;">${escapeHtml(c.medium)}</td>
                            <td style="padding: 10px 12px; font-family: var(--font-mono);">${escapeHtml(c.link)}</td>
                            <td style="padding: 10px 12px;">${statusHtml(c)}</td>
                        </tr>`).join('');

        const cards = connected.map(c => `
                <div class="net-mobile-device-card">
                    <div class="net-mobile-device-head">
                        <span class="net-mobile-device-title">
                            ${c.wireless ? wifiIcon : wiredIcon}
                            <span>${escapeHtml(c.hostname)}</span>
                        </span>
                        <span class="net-mobile-device-status${(c.wireless || c.active === true) ? ' green' : ''}">${clientStatusText(c)}</span>
                    </div>
                    <div class="net-mobile-device-grid">
                        <div class="device-cell"><span class="lbl">IPv4</span><span class="val mono">${escapeHtml(c.ip)}</span></div>
                        <div class="device-cell"><span class="lbl">MAC</span><span class="val mono">${escapeHtml(c.mac)}</span></div>
                        <div class="device-cell"><span class="lbl">${t('overview.medium')}</span><span class="val">${escapeHtml(c.medium)}</span></div>
                        <div class="device-cell"><span class="lbl">${t('overview.signal')}</span><span class="val mono">${escapeHtml(c.link)}</span></div>
                    </div>
                </div>`).join('');

        container.innerHTML = `
            <!-- Desktop Table View -->
            <div class="desktop-client-table" style="overflow-x: auto;">
                <table style="width: 100%; border-collapse: collapse; font-size: 13px; text-align: left;">
                    <thead>
                        <tr style="border-bottom: 2px solid #e2e8f0; color: var(--text-muted); font-size: 11px; text-transform: uppercase;">
                            <th style="padding: 8px 12px;">${t('overview.col_host')}</th>
                            <th style="padding: 8px 12px;">${t('overview.col_ipv4')}</th>
                            <th style="padding: 8px 12px;">${t('common.mac_address')}</th>
                            <th style="padding: 8px 12px;">${t('overview.col_medium')}</th>
                            <th style="padding: 8px 12px;">${t('overview.col_signal')}</th>
                            <th style="padding: 8px 12px;">${t('overview.col_status')}</th>
                        </tr>
                    </thead>
                    <tbody>${rows}
                    </tbody>
                </table>
            </div>

            <!-- Mobile Phone Responsive Cards List -->
            <div class="mobile-client-list">${cards}
            </div>
        `;
    }
}
