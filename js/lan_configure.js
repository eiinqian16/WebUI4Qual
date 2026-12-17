function configWan() {
    let proto = document.getElementById("proto").value;
    let dev = document.getElementById("dev").value;
    let ip = document.getElementById("wanIp").value.trim();
    let mask = document.getElementById("wanNetmask").value.trim();
    let gateway = document.getElementById("gateway").value.trim();
    let bcast = document.getElementById("bcast").value.trim();
    let dns1 = document.getElementById("dns1").value.trim();
    let dns2 = document.getElementById("dns2").value.trim();

    // The device dropdown is only shown for DHCP / Static
    if (proto !== "none" && !dev) {
        alert(t('network.device_required'));
        return false;
    }

    let body = "proto=" + encodeURIComponent(proto) +
        "&dev=" + encodeURIComponent(dev);

    // config_wan.sh only applies IP / mask / gateway / broadcast / DNS for static
    if (proto === "static") {
        if (!validateIP(ip)) {
            alert(t('network.invalid_ip'));
            return false;
        }

        if (!validateSubnetMask(mask)) {
            alert(t('network.invalid_subnet_mask'));
            return false;
        }

        body += "&IP=" + encodeURIComponent(ip) +
            "&Netmask=" + encodeURIComponent(mask);

        if (gateway) {
            if (!validateIP(gateway)) {
                alert(t('network.invalid_gateway_ip'));
                return false;
            }
            body += "&gateway=" + encodeURIComponent(gateway);
        }
        if (bcast) {
            if (!validateIP(bcast)) {
                alert(t('network.invalid_broadcast'));
                return false;
            }
            body += "&bcast=" + encodeURIComponent(bcast);
        }
        if (dns1) {
            if (!validateIP(dns1)) {
                alert(t('network.invalid_ip'));
                return false;
            }
            body += "&dns1=" + encodeURIComponent(dns1);
        }
        if (dns2) {
            if (!validateIP(dns2)) {
                alert(t('network.invalid_ip'));
                return false;
            }
            body += "&dns2=" + encodeURIComponent(dns2);
        }
    }

    let confirmation = confirm(t('network.confirm_restart_interfaces'))

    if (confirmation) {
        showLoading();
        fetch("/cgi-bin/config_wan.sh", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: body
        })
            .then(async response => {
                const text = await response.text();
                if (!response.ok) {
                    // config_wan.sh rejects bad input with 400 and "Error: <reason>"
                    throw new Error(text.replace(/^\s*Error:\s*/, "").trim() || response.statusText);
                }
                return text;
            })
            .then(data => {
                alert(t('common.done'))
                getCurWanIf();
                hideLoading();
            })
            .catch(error => {
                console.error("WAN save failed:", error);
                alert(t('common.error_generic') + (error && error.message ? "\n" + error.message : ""));
                hideLoading();
            });
    }
}

// ---- Display helpers (same panel/tile look as the Cellular page) -------
function netEsc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, c => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[c]));
}

// Existing label keys end with ": " - the tile layout separates label and value.
function netLabel(key) {
    return t(key).replace(/[\s:：]+$/, "");
}

function netTile(labelKey, value, mono) {
    return `<div class="cell-tile${mono ? " mono" : ""}"><div class="cell-tile-label">${netLabel(labelKey)}</div><div class="cell-tile-value" title="${netEsc(value)}">${netEsc(value)}</div></div>`;
}

// Full-width tile holding the IPv4 address and any global IPv6 addresses:
// a 39-char IPv6 address never fits a 200px tile, so it spans the row,
// one address per line with an IPv4/IPv6 tag and the /prefix muted.
function netAddrTile(labelKey, ipv4, ipv6) {
    const row = (tag, addr, prefix) => `<div class="net-addr"><span class="net-addr-tag">${tag}</span><span class="net-addr-text">${netEsc(addr)}${prefix ? `<span class="net-addr-prefix">/${netEsc(prefix)}</span>` : ""}</span></div>`;
    let lines = row("IPv4", String(ipv4 || "").trim() || "N/A");
    String(ipv6 || "").trim().split(/\s+/).filter(Boolean).forEach(a => {
        const [addr, prefix] = a.split("/");
        lines += row("IPv6", addr, prefix);
    });
    return `<div class="cell-tile mono cell-tile-wide"><div class="cell-tile-label">${netLabel(labelKey)}</div><div class="cell-tile-value">${lines}</div></div>`;
}

function netLinkTile(iface) {
    if (iface.link !== "up" && iface.link !== "down") return "";
    const up = iface.link === "up";
    return `<div class="cell-tile"><div class="cell-tile-label">${netLabel('network.link_status')}</div><div class="cell-tile-value"><span class="link-badge ${up ? "up" : "down"}">● ${t(up ? 'network.link_up' : 'network.link_down')}</span></div></div>`;
}

function netCurrentPanel(tiles) {
    return `<div class="net-section-label">${t('network.current_settings')}</div>
        <div class="cell-panel"><div class="cell-tiles">${tiles.join("")}</div></div>`;
}

function netField(id, labelKey, control) {
    return `<div class="cfg-field"><label for="${id}">${netLabel(labelKey)}</label>${control}</div>`;
}

// Only eth1 can be the wired WAN on this board; usb0/usb1 are the modem
// WANs (Cellular page). Which interface holds eth1 (wan/wanb/wanc) depends
// on the modem variant - get_wan_eth.sh / config_wan.sh resolve that.
const WAN_PORT = "eth1";

function wanProtoLabel(proto) {
    if (proto === "dhcp") return t('common.dhcp_client');
    if (proto === "static") return t('common.static');
    return t('network.wan_not_used');
}

async function getCurWanIf() {
    try {
        const [wiredResp, cfgResp] = await Promise.all([
            fetch('/cgi-bin/extract_wired_data.sh'),
            fetch('/cgi-bin/get_wan_eth.sh', { cache: "no-store" }).catch(() => null)
        ]);
        const wiredData = await wiredResp.json();
        let cfg = null;
        try { cfg = cfgResp && cfgResp.ok ? await cfgResp.json() : null; } catch (e) { cfg = null; }

        const port = (cfg && cfg.port) || WAN_PORT;
        // live state of the port (IP, link, counters)
        const live = wiredData.find(item => item.iface === port);
        const proto = cfg && ["dhcp", "static", "none"].includes(cfg.proto)
            ? cfg.proto
            : (live && (live.proto === "dhcp" || live.proto === "static") ? live.proto : "none");

        const wanIP = document.getElementById("wanIP");
        let html = `<h1>${t('network.wan_config_title')}</h1>
            <p class="description">${t('network.wan_config_desc')}</p>
            <hr>`;

        if (live || cfg) {
            const tiles = [];
            tiles.push(netTile('network.wan_port_label', port));
            if (live) tiles.push(netLinkTile(live));
            tiles.push(netTile('cellular.connection_type_colon', wanProtoLabel(proto)));
            if (proto !== "none" && live) {
                if (live.netmask) tiles.push(netTile('cellular.subnet_mask_colon', live.netmask.trim(), true));
                const gw = (live.gateway || (cfg && cfg.gateway) || "").trim();
                if (gw) tiles.push(netTile('cellular.gateway_colon', gw, true));
                if (live.bcast) tiles.push(netTile('network.broadcast_colon', live.bcast.trim(), true));
                tiles.push(netAddrTile('cellular.ip_address_colon', live.IP, live.IPv6));
            }
            html += netCurrentPanel(tiles.filter(Boolean));
        } else {
            html += `<p class="cell-empty">${t('network.no_wan_configured')}</p>`;
        }

        // Settings form - ids are unchanged so configWan()/toggleIPConfig() keep working.
        // The port is fixed (eth1) and already shown in the WAN Port tile above,
        // so the form only carries it as a hidden value.
        html += `
            <div class="net-section-label">${t('network.change_settings')}</div>
            <div class="wanForm">
                <input type="hidden" id="dev" name="dev" value="${netEsc(port)}">
                ${netField("proto", 'network.connection_type_label', `
                <select class="proto-select" id="proto" name="proto" onchange="toggleIPConfig()">
                    <option value="dhcp">${t('network.dynamic_ip')}</option>
                    <option value="static">${t('network.static_ip')}</option>
                    <option value="none">${t('network.wan_none_option')}</option>
                </select>`)}
                <form id="noneConfig" style="display: none;">
                    <p class="wan-none-hint">${t('network.wan_none_hint', { port: netEsc(port) })}</p>
                </form>
            </div>
            <form id="wanConfig" style="display: none;">
                ${netField("wanIp", 'network.ipv4_address_colon', `<input type="text" id="wanIp" name="wanIp" required>`)}
                ${netField("wanNetmask", 'network.ipv4_netmask_colon', `<input type="text" id="wanNetmask" name="wanNetmask" required>`)}
                ${netField("gateway", 'network.ipv4_gateway_colon', `<input type="text" id="gateway" name="gateway">`)}
                ${netField("bcast", 'network.ipv4_broadcast_colon', `<input type="text" id="bcast" name="bcast">`)}
                ${netField("dns1", 'network.primary_dns_colon', `<input type="text" id="dns1" name="dns1">`)}
                ${netField("dns2", 'network.secondary_dns_colon', `<input type="text" id="dns2" name="dns2">`)}
            </form>
            <button class="btn-save" onclick="configWan()">${t('common.save')}</button>`;
        wanIP.innerHTML = html;

        // Start the form on the saved setting - saving the untouched form must
        // not change anything.
        document.getElementById("proto").value = proto;
        toggleIPConfig();
        // Static fields hold the saved values (still filled after switching to DHCP and back)
        const val = (saved, fallback) => ((saved || fallback || "") + "").trim();
        document.getElementById("wanIp").value = val(cfg && cfg.ipaddr, proto === "static" && live && live.IP);
        document.getElementById("wanNetmask").value = val(cfg && cfg.netmask, proto === "static" && live && live.netmask);
        document.getElementById("gateway").value = val(cfg && cfg.gateway);
        document.getElementById("bcast").value = val(cfg && cfg.broadcast);
        document.getElementById("dns1").value = val(cfg && cfg.dns1);
        document.getElementById("dns2").value = val(cfg && cfg.dns2);
    }
    catch (err) {
        console.error("Failed to load WAN info:", err);
    }
}

function toggleIPConfig() {
    const proto = document.getElementById('proto').value;
    document.getElementById('wanConfig').style.display = proto === 'static' ? 'block' : 'none';
    document.getElementById('noneConfig').style.display = proto === 'none' ? 'block' : 'none';
}


function getCurLanIf() {
    fetch('/cgi-bin/extract_wired_data.sh')
        .then(response => {
            if (!response.ok) {
                throw new Error(`HTTP error! Status: ${response.status}`);
            }
            return response.json();
        })
        .then(data => {
            const curIP = document.getElementById("lanIP");
            const brLan = data.find(item => item.iface === "br-lan");

            let html = `<h1>${t('network.lan_config_title')}</h1>
                <p class="description">${t('network.lan_config_desc')}</p>
                <hr>`;

            if (brLan) {
                const tiles = [];
                tiles.push(netTile('cellular.device_colon', brLan.iface));
                tiles.push(netLinkTile(brLan));
                tiles.push(netTile('network.current_ip_address_colon', (brLan.IP || "").trim() || "N/A", true));
                tiles.push(netTile('network.current_subnet_mask_colon', (brLan.netmask || "").trim() || "N/A", true));
                if (brLan.MAC) tiles.push(netTile('common.mac_address', brLan.MAC.trim(), true));
                html += netCurrentPanel(tiles.filter(Boolean));
            }

            // Pre-filled with the current values so only what changes needs typing.
            html += `
            <div class="net-section-label">${t('network.change_settings')}</div>
            <form id="ipConfig">
                ${netField("ip", 'network.ipv4_address_colon', `<input type="text" id="ip" name="ip" value="${netEsc((brLan && brLan.IP || "").trim())}" required>`)}
                ${netField("netmask", 'network.ipv4_netmask_colon', `<input type="text" id="netmask" name="netmask" value="${netEsc((brLan && brLan.netmask || "").trim())}" required>`)}
                <div class="form-actions">
                    <button type="button" class="btn-save" onclick="configIP()">${t('common.save')}</button>
                </div>
            </form>`;
            curIP.innerHTML = html;
        })
        .catch(err => console.error("Failed to load LAN info:", err));
}

function configIP() {
    let ip = document.getElementById("ip").value;
    let mask = document.getElementById("netmask").value;

    if (!ip || !mask) {
        alert(t('network.ip_mask_required'));
        return;
    }

    if (!validateIP(ip)) {
        alert(t('network.invalid_ip'));
        return false;
    }

    if (!validateSubnetMask(mask)) {
        alert(t('network.invalid_subnet_mask'));
        return false;
    }

    // The LAN form has no gateway field; #gateway belongs to the WAN form and
    // must not be sent here or it would be written to network.lan.gateway.
    let body = "IP=" + encodeURIComponent(ip) +
        "&Netmask=" + encodeURIComponent(mask);

    let confirmation = confirm(t('network.confirm_restart_interfaces'))

    if (confirmation) {
        fetch("/cgi-bin/config_lan.sh", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: body
        })
            .then(response => response.text())
            .then(data => {
                document.getElementById("result").innerText = t('network.response_prefix', { data: data });
            })
            .catch(error => {
                document.getElementById("result").innerText = t('common.error_prefix', { message: error });
            });
    }
}

function validateIP(ip) {
    // Regular expression for IPv4 address validation
    let ipPattern = /^(25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])(\.(25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])){3}$/;
    return ipPattern.test(ip);
}

function validateSubnetMask(mask) {
    // Valid subnet masks in decimal notation
    const validMasks = [
        "255.0.0.0", "255.128.0.0", "255.192.0.0", "255.224.0.0", "255.240.0.0",
        "255.248.0.0", "255.252.0.0", "255.254.0.0", "255.255.0.0", "255.255.128.0",
        "255.255.192.0", "255.255.224.0", "255.255.240.0", "255.255.248.0",
        "255.255.252.0", "255.255.254.0", "255.255.255.0", "255.255.255.128",
        "255.255.255.192", "255.255.255.224", "255.255.255.240", "255.255.255.248",
        "255.255.255.252", "255.255.255.254", "255.255.255.255"
    ];
    return validMasks.includes(mask);
}

function refreshPage() {
    location.reload();
}

function showLoading(message = "Loading...") {
    let overlay = document.getElementById("loading-overlay");
    let loadingText = document.getElementById("loading-text");

    if (!overlay) {
        console.error("showLoading: loading-overlay not found!");
        return;
    }

    if (loadingText) {
        loadingText.textContent = message;
    }

    overlay.classList.add("show");
}


function hideLoading() {
    let overlay = document.getElementById("loading-overlay");
    if (!overlay) {
        console.error("hideLoading: loading-overlay not found!");
        return;
    }
    overlay.classList.remove("show");
}
