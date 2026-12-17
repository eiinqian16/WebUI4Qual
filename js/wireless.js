if (typeof window.lockBodyScroll !== "function") {
    window._bodyScrollLockCount = 0;

    window.lockBodyScroll = function () {
        const body = document.body;
        if (!body) return;

        if (window._bodyScrollLockCount === 0) {
            const scrollY = window.scrollY || window.pageYOffset || 0;
            const scrollBarWidth = window.innerWidth - document.documentElement.clientWidth;
            body.dataset.scrollLockY = String(scrollY);
            body.classList.add("modal-open");
            body.style.position = "fixed";
            body.style.top = "-" + scrollY + "px";
            // position:fixed shrink-wraps the body; pin it to full width
            body.style.left = "0";
            body.style.right = "0";
            body.style.overflow = "hidden";
            if (scrollBarWidth > 0) {
                body.style.paddingRight = scrollBarWidth + "px";
            }
        }

        window._bodyScrollLockCount = 1;
    };

    window.unlockBodyScroll = function () {
        const body = document.body;
        if (!body || !window._bodyScrollLockCount) return;

        window._bodyScrollLockCount -= 1;
        if (window._bodyScrollLockCount > 0) return;

        const scrollY = parseInt(body.dataset.scrollLockY || "0", 10);
        body.style.position = "";
        body.style.top = "";
        body.style.left = "";
        body.style.right = "";
        body.style.overflow = "";
        body.style.paddingRight = "";
        body.classList.remove("modal-open");
        delete body.dataset.scrollLockY;
        window.scrollTo(0, scrollY);
    };
}

async function getConfig(updateOnly = false) {
    try {
        let configUrl = '/cgi-bin/get_wifi_config.sh';
        try {
            const modeResp = await fetch('/cgi-bin/get_ezmesh_mode.sh');
            const modeData = await modeResp.json();
            if (modeData.role === "controller" || modeData.role === "agent") {
                configUrl = '/cgi-bin/get_ezmesh_config.sh';
            }
        } catch (e) {
            console.warn("Failed to check EZMesh mode, defaulting to standard config:", e);
        }

        const response = await fetch(configUrl);
        console.log('HTTP Status:', response.status);

        if (!response.ok) {
            throw new Error('Network response was not ok: ' + response.statusText);
        }

        const data = await response.json();
        console.log('Fetched data:', data);

        // The periodic refresh only patches interfaces already on screen, so if
        // the first load failed (nothing rendered) do a full render instead.
        if (updateOnly && Object.keys(window.deviceConfig || {}).length === 0) {
            updateOnly = false;
        }

        if (!updateOnly) {
            deviceConfig = {};

            window.mloStatus = data.mlo_status ? parseInt(data.mlo_status, 10) : 0;
            window.mloBands = data.mlo_bands || "";

            Object.keys(data).forEach(device => {
                if (device !== "mlo_status" && device !== "mlo_bands") {
                    deviceConfig[device] = {
                        ...data[device],
                        interfaces: Array.isArray(data[device].interfaces) ? data[device].interfaces : []
                    };
                }
            });

            updateMloState(window.mloStatus, window.mloBands);
            renderWifiList();
        } else {
            console.log("Updating only bitrate, channel, BSSID...");

            Object.keys(data).forEach(device => {
                if (device === "mlo_status") {
                    window.mloStatus = parseInt(data.mlo_status, 10) || 0;
                } else if (device === "mlo_bands") {
                    window.mloBands = data.mlo_bands || "";
                } else if (deviceConfig[device]) {
                    deviceConfig[device].bitrate = data[device].bitrate || deviceConfig[device].bitrate;
                    deviceConfig[device].current_channel = data[device].current_channel || deviceConfig[device].current_channel;
                    (data[device].interfaces || []).forEach((iface, index) => {
                        if (deviceConfig[device].interfaces[index]) {
                            deviceConfig[device].interfaces[index].bssid = iface.bssid || deviceConfig[device].interfaces[index].bssid;
                        }
                    });
                }
            });

            updateWifiInfoUI();
            syncWirelessActionButtons();
        }
    } catch (err) {
        console.error('Error fetching configuration:', err);
    }
}

function syncWirelessActionButtons() {
    const actionsDisabled = window.mloStatus === 1;
    document.querySelectorAll('.add-btn, .edit-btn, .delete-btn').forEach(btn => {
        btn.disabled = actionsDisabled;
    });
}

function buildWifiInfoText(wifi) {
    const infoParts = [];

    if (wifi.current_channel) {
        infoParts.push(t('wireless.current_channel', { channel: wifi.current_channel }));
    }

    if (wifi.bitrate) {
        infoParts.push(t('wireless.bitrate', { bitrate: wifi.bitrate }));
    }

    return infoParts.join(' | ');
}

function wifiEsc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, c => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[c]));
}

// One card per radio: header (name, band pill, live channel/bitrate line,
// Scan/Add) and one row per interface (SSID, mode pill, BSSID, Edit/Delete).
// Class names and data-* attributes on the buttons, .wifi-info and .bssid are
// what the click handlers, syncWirelessActionButtons() and the periodic
// updateWifiInfoUI() refresh rely on - keep them.
function renderWifiList() {
    const wifiListContainer = document.getElementById('wifi-list');
    wifiListContainer.innerHTML = '';

    Object.values(deviceConfig).forEach(wifi => {
        const card = document.createElement('section');
        card.className = 'wdev';

        const rows = wifi.interfaces.map(iface => {
            const isAp = iface.mode === "ap";
            return `
                <div class="wdev-iface">
                    <div class="wdev-iface-main">
                        <div class="wdev-iface-title">
                            <span class="ssid">${wifiEsc(iface.ssid)}</span>
                            <span class="wdev-mode ${isAp ? "ap" : "sta"}">${isAp ? t('wireless.mode_master') : t('wireless.mode_client')}</span>
                        </div>
                        <div class="wdev-iface-meta">
                            <span class="wdev-meta-label">${t('network.mac_short')}</span>
                            <span class="bssid" data-iface="${wifiEsc(iface.iface)}">${wifiEsc(iface.bssid || t('common.unknown'))}</span>
                        </div>
                    </div>
                    <div class="wdev-iface-actions">
                        <button type="button" class="edit-btn" data-device="${wifiEsc(wifi.device)}" data-iface="${wifiEsc(iface.iface)}">${t('common.edit')}</button>
                        <button type="button" class="delete-btn" data-iface="${wifiEsc(iface.iface)}">${t('common.delete')}</button>
                    </div>
                </div>`;
        }).join("");

        card.innerHTML = `
            <div class="wdev-head">
                <div class="wdev-head-main">
                    <div class="wdev-title">
                        <span class="wdev-icon" aria-hidden="true">
                            <svg width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" viewBox="0 0 24 24"><path d="M5 12.55a11 11 0 0 1 14.08 0"/><path d="M1.42 9a16 16 0 0 1 21.16 0"/><path d="M8.53 16.11a6 6 0 0 1 6.95 0"/><line x1="12" y1="20" x2="12.01" y2="20"/></svg>
                        </span>
                        <h3>${wifiEsc(wifi.device)}</h3>
                        <span class="wdev-band">${wifiEsc(wifi.supported_bands || t('common.unknown'))}</span>
                    </div>
                    <p class="wifi-info" data-device="${wifiEsc(wifi.device)}">${buildWifiInfoText(wifi)}</p>
                </div>
                <div class="wdev-head-actions">
                    <button type="button" class="add-btn" data-device="${wifiEsc(wifi.device)}">${t('common.add')}</button>
                </div>
            </div>
            <div class="wdev-ifaces">
                ${rows || `<div class="wdev-empty">${t('common.none')}</div>`}
            </div>`;

        wifiListContainer.appendChild(card);
    });


    document.querySelectorAll('.scan-btn').forEach(btn => {
        btn.addEventListener('click', function () {
            const device = this.getAttribute('data-device');
            startScan(device);
        });
    });

    document.querySelectorAll('.edit-btn').forEach(btn => {
        btn.addEventListener('click', function () {
            const device = this.getAttribute('data-device');
            const iface = this.getAttribute('data-iface');
            openEditModal_v2(device, iface);
        });
    });

    document.querySelectorAll('.delete-btn').forEach(btn => {
        btn.addEventListener('click', function () {
            const iface = this.getAttribute('data-iface');
            deleteIface(iface);
        });
    });

    document.querySelectorAll('.add-btn').forEach(btn => {
        btn.addEventListener('click', function () {
            const device = this.getAttribute('data-device');
            openAddModal(device);
        });
    });

    syncWirelessActionButtons();
}

function updateWifiInfoUI() {
    Object.values(deviceConfig).forEach(wifi => {
        const info = document.querySelector(`.wifi-info[data-device="${wifi.device}"]`);
        if (info) {
            info.textContent = buildWifiInfoText(wifi);
        }
        wifi.interfaces.forEach(iface => {
            const bssidElement = document.querySelector(`.bssid[data-iface="${iface.iface}"]`);
            if (bssidElement) {
                bssidElement.textContent = iface.bssid || t('common.unknown');
            }
        });
    });
}

async function openEditModal_v2(device, iface) {
    const modalContent = document.getElementById('edit-modal-content');
    const modal = document.getElementById('editModal');
    const overlay = document.getElementById('modalOverlay');
    console.log(device);

    const wifi = deviceConfig[device];
    if (!wifi) {
        return;
    }

    const ifaceConfig = wifi.interfaces.find(i => i.iface === iface);
    if (!ifaceConfig) {
        return;
    }

    // Select the saved setting (uci txpower), not the live iwinfo value:
    // the live value (e.g. 22) often matches no option, and the browser then
    // showed the first one, 5 dBm. Unset or unlisted -> MAX.
    const txpowerChoices = [5, 8, 11, 14, 17, 20, 23, "MAX"];
    const txpowerValue = txpowerChoices.some(v => String(v) === String(wifi.txpower_set))
        ? String(wifi.txpower_set)
        : "MAX";

    const txpowerOptions = txpowerChoices.map(value => {
        const isSelected = String(value) === txpowerValue;
        return `<option value="${value}" ${isSelected ? "selected" : ""}>${value}</option>`
    }).join('');


    let channelOptionsHtml = "";

    if (wifi.channel_options) {
        console.log("🔹 wifi.channel_options:", wifi.channel_options);

        Object.keys(wifi.channel_options).forEach(band => {
            console.log("🔹 Processing band:", band);

            channelOptionsHtml += `<optgroup label="--- ${band} ---"></optgroup>`;

            wifi.channel_options[band].forEach(chan => {
                let chanNumber = chan.split(" ")[0];
                // wifi.channel is the bare UCI value (e.g. "6" or "auto"), but chan is
                // the formatted option string (e.g. "6 (2437 MHz)"), so compare against
                // chanNumber instead of chan. "auto" is intentionally excluded here since
                // it's handled by the current_band-gated logic below (every band has an
                // "auto" entry, so a plain string match would select all of them).
                let selected = (chanNumber !== "auto" && chanNumber === wifi.channel) ? "selected" : "";

                console.log("🔹 Processing channel:", chan, "chanNumber:", chanNumber);

                if (chanNumber === "auto") {
                    console.log("🔹 Found 'auto' channel: ", chan);


                    if (wifi.current_band === "5GHz" && band === "5GHz" && chan.includes("auto (5GHz)")) {
                        selected = "selected";
                        console.log("🔹 Selected 'auto (5GHz)' for 5GHz band.");
                    } else if (wifi.current_band === "6GHz" && band === "6GHz" && chan.includes("auto (6GHz)")) {
                        selected = "selected";
                        console.log("🔹 Selected 'auto (6GHz)' for 6GHz band.");
                    } else if (wifi.current_band === "2.4GHz" && band === "2.4GHz" && chan.includes("auto (2.4GHz)")) {
                        selected = "selected";
                        console.log("🔹 Selected 'auto (2.4GHz)' for 2.4GHz band.");
                    }
                }

                let optionValue = chan;
                if (chanNumber === "auto") {
                    if (wifi.current_band === "5GHz" && band === "5GHz") {
                        optionValue = "auto (5GHz)";
                        console.log("🔹 Setting optionValue to 'auto (5GHz)' for 5GHz band.");
                    } else if (wifi.current_band === "6GHz" && band === "6GHz") {
                        optionValue = "auto (6GHz)";
                        console.log("🔹 Setting optionValue to 'auto (6GHz)' for 6GHz band.");
                    } else if (wifi.current_band === "2.4GHz" && band === "2.4GHz") {
                        optionValue = "auto (2.4GHz)";
                        console.log("🔹 Setting optionValue to 'auto (2.4GHz)' for 2.4GHz band.");
                    }
                }

                console.log("🔹 Option value:", optionValue, "selected:", selected); // 打印选项的值和是否选中

                // 生成选项HTML
                channelOptionsHtml += `<option value="${optionValue}" ${selected}>${chan}</option>`;
            });
        });
    }

    let hwmodeValue = wifi.hwmode || "11bea";
    let htmodeValue = wifi.htmode || "EHT320";

    // get_hw_modes.sh answers {"error": ...} when it can't tell the radio's
    // band (seen with EZMesh agent's backhaul interface) - fall back to the
    // configured mode instead of failing on .map() and never opening the window.
    let hwModesData = {};
    try {
        const hwModesResponse = await fetch(`/cgi-bin/get_hw_modes.sh?device=${device}`);
        hwModesData = await hwModesResponse.json();
    } catch (e) {
        console.warn("get_hw_modes.sh failed:", e);
    }
    let hwmodeOptionsArray = Array.isArray(hwModesData.hw_modes) && hwModesData.hw_modes.length
        ? hwModesData.hw_modes
        : [hwmodeValue];
    console.log(hwmodeOptionsArray);

    //let hwmodeOptions = Object.keys(hwModesData.hw_modes)            
    let hwmodeOptions = hwmodeOptionsArray
        .map(hw => `<option value="${hw}" ${hw === hwmodeValue ? "selected" : ""}>${hw.toUpperCase()}</option>`)
        .join('');

    const modeValue = ifaceConfig.mode || "ap";

    let encryptionValue = ifaceConfig.encryption || "none";
    console.log("ifaceConfig.encryption:", ifaceConfig.encryption);
    let cipherOptions = "";

    let modalHtml = `                                                                                                                                                                                                                                    
        <h4>${t('wireless.wifi_configuration')}</h4>                                                                                     
        <table>                                                                                                               
            <tr><td>${t('common.ssid_colon')}</td><td><input type="text" id="iface-ssid-${iface}" value="${ifaceConfig.ssid || ''}"></td></tr>    
                                                                                                                
            <tr>                                                                                                                   
                <td>${t('common.encryption_colon')}</td>
                <td>
                    <select id="iface-encryption-${iface}" onchange="updateCipherOptions('${iface}', document.getElementById('iface-mode-${iface}').value,'${device}'); togglePasswordField('${iface}');">
                    </select>                                                                                               
                </td>                                                                                                              
            </tr>  
            <tr id="cipher-row-${iface}" style="display: none;">
                <td>${t('wireless.cipher_mode_colon')}</td>
                <td>
                    <select id="iface-cipher-${iface}"></select>
                </td>
            </tr>
            <tr id="password-row-${iface}" style="display: ${encryptionValue === "none" ? "none" : "table-row"};">
                <td>${t('common.password_colon')}</td>
                <td>
                    <input type="password" id="iface-key-${iface}"
                           value="${ifaceConfig.sae_password || ifaceConfig.key || ''}"
                           ${encryptionValue === "sae" ? `placeholder='${t('wireless.sae_password_placeholder')}'` : ""}>
                </td>
            </tr>
            <tr>                                                                                                                   
                <td>${t('common.disabled_colon')}</td>
                <td>
                    <select id="device-disabled-${device}">
                        <option value="0" ${wifi.disabled == "0" ? "selected" : ""}>${t('common.enabled')}</option>
                        <option value="1" ${wifi.disabled == "1" ? "selected" : ""}>${t('common.disabled')}</option>
                    </select>                                                                                                 
                </td>                                                                                                         
            </tr>                                                                                         
        </table>                                                                                                                   

        <br>
		<div class="WifiAdvToggle">
                <label class="switch">
                    <input type="checkbox" id="WifiAdvToggle">
                    <span class="slider round"></span>
                </label>
                <span class="toggle-label" id="toggle-label"><strong>${t('wireless.advanced_configurations')}</strong></span>
        </div>
		
		<div id="wifiAdv" display="none">
			<h4>${t('wireless.advanced_configuration_device', { device: device })}</h4>                                                                                   
			<table>                                                                                                               
				<tr>                                                                                                              
					<td>${t('common.channel_colon')}</td>
			<td>
				<select id="device-channel-${device}" onchange="updateChannelBand('${device}', '${iface}')">
				${channelOptionsHtml}
				</select>
			</td>
				</tr>
				<tr>
					<td>${t('wireless.tx_power_colon')}</td>
					<td>
						<select id="device-txpower-${device}">
							${txpowerOptions}
						</select>
					</td>
				</tr>
				<tr>
					<td>${t('common.country_colon')}</td>
					<td>
						<select id="device-country-${device}">
                            <option value="">${t('common.loading_countries')}</option>
                        </select>
						<span id="country-error-${device}" style="color: red; font-size: 0.9em;"></span>
					</td>
				</tr>
				<tr>
					<td>${t('wireless.hw_mode_colon')}</td>
					<td>
						<select id="device-hwmode-${device}" onchange="updateHtmode('${device}')">
							${hwmodeOptions}
						</select>
					</td>
				</tr>
				<tr id="htmode-row-${device}">
					<td>${t('wireless.ht_mode_colon')}</td>
					<td>
						<select id="device-htmode-${device}"></select>
					</td>
				</tr>
                <tr>
					<td>${t('common.mode_colon')}</td>
					<td>
						<select id="iface-mode-${iface}"
								onchange="updateCipherOptions('${iface}', this.value,'${device}'); togglePasswordField('${iface}');">
							<option value="ap" ${ifaceConfig.mode === "ap" ? "selected" : ""}>${t('wireless.mode_ap')}</option>
							${ifaceConfig.mode === "sta" ? `<option value="sta" selected>${t('wireless.mode_sta')}</option>` : ""}
						</select>
					</td>
				</tr>                                                                                                                                                                                                                                                                                                                                                                                                                
			</table>                                                                                                                
		</div>
        <div class="modal-action-row">
		    <button class="modal-save-btn btn-save" onclick="saveConfig('${device}', '${iface}')">${t('common.save')}</button>
            <button class="modal-close-btn" onclick="closeEditModal()">${t('common.close')}</button>
            <button class="modal-reset-btn" onclick="resetConfig('${device}', '${iface}')">${t('common.reset')}</button>
        </div>
    `;


    modalContent.innerHTML = modalHtml;
    // Show the saved country. Auto-detection now runs on the router at boot
    // (/usr/sbin/wifi-country-auto); doing it here as well would overwrite
    // a manual choice whenever the modal is saved.
    populateCountry(device, wifi.country_auto === "1" ? "AUTO" : (wifi.country || "US"), wifi.country);

    const wifiAdvCheckbox = document.getElementById('WifiAdvToggle');
    toggleWifiAdv();

    wifiAdvCheckbox.addEventListener('change', function () {
        toggleWifiAdv();
    });

    updateChannelBand(device, iface)
    updateHtmode(device, htmodeValue);
    document.getElementById(`iface-encryption-${iface}`).value = encryptionValue;
    updateCipherOptions(iface, modeValue, device);
    //document.getElementById(`iface-encryption-${iface}`).value=encryptionValue;                                                                     
    togglePasswordField(iface);
    modal.classList.remove('add-interface-state');
    if (typeof window.lockBodyScroll === "function") {
        window.lockBodyScroll();
    }
    overlay.classList.add('show');
    modal.classList.add('show');
}

function toggleWifiAdv() {
    const checkbox = document.getElementById("WifiAdvToggle");
    const config = document.getElementById("wifiAdv");

    if (checkbox.checked) {
        config.style.display = "block";
    }
    else {
        config.style.display = "none";
    }
}

// currentCountryCode: "AUTO" or a two-letter code to select.
// appliedCode: the code the radio uses now, shown next to the Auto option.
async function populateCountry(device, currentCountryCode, appliedCode) {
    const dropdown = document.getElementById(`device-country-${device}`);
    if (!dropdown) return;

    const activeCode = (currentCountryCode || 'US').toUpperCase();

    try {
        const resp = await fetch('./db/country-db.json');
        const countries = await resp.json();

        dropdown.innerHTML = '';

        // "AUTO": the router picks the country itself (GeoIP, wifi-country-auto)
        const autoOption = document.createElement('option');
        autoOption.value = 'AUTO';
        const appliedUpper = (appliedCode || '').toUpperCase();
        autoOption.text = appliedUpper
            ? t('wireless.country_auto_current', {
                name: countries[appliedUpper] || appliedUpper,
                code: appliedUpper
            })
            : t('wireless.country_auto');
        autoOption.selected = activeCode === 'AUTO';
        dropdown.add(autoOption);

        const sortedKeys = Object.keys(countries).sort((a, b) =>
            countries[a].localeCompare(countries[b])
        );

        sortedKeys.forEach(code => {
            let option = document.createElement('option');
            option.value = code;
            option.text = `${countries[code]} (${code})`;

            if (code === activeCode) {
                option.selected = true;
            }

            dropdown.add(option);
        });
    }
    catch (error) {
        console.error("Error loading country-db.json:", error);
    }
}

function updateCipherOptions(iface, mode, device, band = null) {
    let encryptionSelect = document.getElementById(`iface-encryption-${iface}`);
    const cipherRow = document.getElementById(`cipher-row-${iface}`);
    const cipherSelect = document.getElementById(`iface-cipher-${iface}`);

    if (!encryptionSelect || !cipherRow || !cipherSelect) {
        console.error(`❌ Missing elements for ${iface}`);
        return;
    }

    console.log(`Updating cipher options for ${iface}, mode: ${mode}, device: ${device}`);

    let selectedEnc = encryptionSelect.value || "none";

    if (!mode) {
        const modeSelect = document.getElementById(`iface-mode-${iface}`);
        mode = modeSelect ? modeSelect.value : "ap";
    }

    const selectedChannel = document.getElementById(`device-channel-${device}`).value;
    console.log("selectedChannel:", selectedChannel);
    let currentBand = "Unknown";
    let freq = null;

    if (selectedChannel.includes("MHz")) {
        const match = selectedChannel.match(/\((\d+)\s*MHz\)/);
        if (match) {
            freq = parseInt(match[1], 10);
        }
    } else if (selectedChannel.includes("auto")) {
        if (selectedChannel.includes("6GHz")) {
            currentBand = "6GHz";
        } else if (selectedChannel.includes("5GHz")) {
            currentBand = "5GHz";
        } else if (selectedChannel.includes("2.4GHz")) {
            currentBand = "2.4GHz";
        }
    }

    if (freq) {
        console.log("Frequency:", freq);
        if (freq >= 2412 && freq <= 2472) {
            currentBand = "2.4GHz";
        } else if (freq >= 5180 && freq <= 5900) {
            currentBand = "5GHz";
        } else if (freq >= 5955 && freq <= 7115) {
            currentBand = "6GHz";
        }
    }

    console.log("Current band:", currentBand);

    let encryptionOptions = "";
    if (currentBand === "6GHz") {
        encryptionOptions = `<option value="sae" selected>WPA3-SAE (Forced for 6GHz)</option>`;
        selectedEnc = "sae";
        encryptionSelect.disabled = true;
    } else {
        encryptionSelect.disabled = false;
        encryptionOptions = `
            <option value="none" ${selectedEnc === "none" ? "selected" : ""}>None</option>
            <option value="psk" ${selectedEnc === "psk" ? "selected" : ""}>WPA-PSK (WPA1)</option>
            <option value="psk2" ${selectedEnc === "psk2" ? "selected" : ""}>WPA2-PSK</option>
            <option value="psk-mixed" ${selectedEnc === "psk-mixed" ? "selected" : ""}>WPA1/WPA2 Mixed</option>
            <option value="sae-mixed" ${selectedEnc === "sae-mixed" ? "selected" : ""}>WPA2/WPA3 Mixed</option>
            <option value="sae" ${selectedEnc === "sae" ? "selected" : ""}>WPA3-SAE</option>
            <option value="owe" ${selectedEnc === "owe" ? "selected" : ""}>OWE (Enhanced Open)</option>
        `;
    }

    encryptionSelect.innerHTML = encryptionOptions;

    let cipherOptions = [];
    let selectedCipher = cipherSelect.value || "auto";

    if (selectedEnc === "sae" || currentBand === "6GHz") {
        cipherOptions = [{ value: "ccmp", text: "CCMP (Forced for SAE)" }];
        selectedCipher = "ccmp";
    } else if (mode === "ap") {
        const cipherMap = {
            "psk": ["auto", "tkip", "ccmp", "ccmp+tkip"],
            "psk2": ["auto", "ccmp", "ccmp+tkip"],
            "psk-mixed": ["auto", "tkip", "ccmp", "ccmp+tkip"],
            "owe": ["auto", "ccmp", "gcmp"]
        };

        cipherOptions = (cipherMap[selectedEnc] || ["auto"]).map(c => ({
            value: c,
            text: c.toUpperCase()
        }));
    } else if (mode === "sta") {
        cipherOptions = [{ value: "auto", text: "Auto (Default)" }];
        if (["psk", "psk2", "sae"].includes(selectedEnc)) {
            cipherOptions.push({ value: "ccmp", text: "CCMP" });
        } else if (selectedEnc === "owe") {
            cipherOptions.push({ value: "ccmp", text: "CCMP" }, { value: "gcmp", text: "GCMP" });
        }
    }

    cipherSelect.innerHTML = cipherOptions.map(opt =>
        `<option value="${opt.value}" ${opt.value === selectedCipher ? "selected" : ""}>${opt.text}</option>`
    ).join('');

    setTimeout(() => {
        if (!cipherSelect.querySelector(`option[value="${selectedCipher}"]`)) {
            console.warn(`⚠️ selectedCipher "${selectedCipher}" not found, setting to 'auto'`);
            cipherSelect.value = "auto";
        } else {
            cipherSelect.value = selectedCipher;
        }
    }, 0);

    cipherRow.style.display = cipherOptions.length > 0 ? "table-row" : "none";
}



function updateChannelBand(device, iface) {
    let channel = document.getElementById('device-channel-' + device).value;
    console.log(`🔹 Selected Channel: ${channel}`);

    let band;
    if (channel.includes("5GHz")) {
        band = "5GHz";
    } else if (channel.includes("6GHz")) {
        band = "6GHz";
    } else if (channel.includes("2.4GHz")) {
        band = "2.4GHz";
    } else {
        let match = channel.match(/\((\d+) MHz\)/);
        let freq = match ? parseInt(match[1]) : null;

        if (freq >= 2412 && freq <= 2484) {
            band = "2.4GHz";
        } else if (freq >= 5170 && freq <= 5895) {
            band = "5GHz";
        } else if (freq >= 5925) {
            band = "6GHz";
        } else {
            band = "Unknown";
        }
    }

    console.log(`🔹 Computed Band: ${band}`);

    updateCipherOptions(iface, document.getElementById('iface-mode-' + iface).value, device, band);
    togglePasswordField(iface);
}

function updateHtmode(device, htmodeValue) {
    console.log(`updateHtmode() called for device: ${device}, htmodeValue: ${htmodeValue}`);
    const hwmodeSelect = document.getElementById(`device-hwmode-${device}`);
    const htmodeSelect = document.getElementById(`device-htmode-${device}`);
    const htmodeRow = document.getElementById(`htmode-row-${device}`);

    if (!hwmodeSelect || !htmodeSelect || !htmodeRow) return;

    const selectedHwmode = hwmodeSelect.value.trim(); // e.g., "11ax"

    fetch(`/cgi-bin/get_hw_modes.sh?device=${device}`)
        .then(response => response.json())
        .then(data => {
            // 1. Get the HT modes specifically for the selected HW mode
            // We use data.ht_modes because that's where the lists (HT20, HE40, etc.) are stored
            const availableHtModes = data.ht_modes ? data.ht_modes[selectedHwmode] : [];

            console.log(`Available HT Modes for ${selectedHwmode}:`, availableHtModes);

            // 2. Determine if the row should be hidden
            // Hide if: mode is legacy (11b/g/a) OR the array is empty
            const isLegacy = ["11b", "11g", "11a"].includes(selectedHwmode);

            if (isLegacy || !availableHtModes || availableHtModes.length === 0) {
                console.log(`Hiding HT Mode row for: ${selectedHwmode}`);
                htmodeRow.style.display = "none";
                htmodeSelect.innerHTML = "";
                return;
            }

            // 3. Show row and populate the dropdown
            htmodeRow.style.display = "table-row";

            htmodeSelect.innerHTML = availableHtModes
                .map(ht => `<option value="${ht}" ${ht === htmodeValue ? "selected" : ""}>${ht}</option>`)
                .join('');

            console.log("HT Mode dropdown updated successfully.");
        })
        .catch(error => console.error("Error fetching HT mode options:", error));
}

function togglePasswordField(iface) {
    const encryptionElement = document.getElementById(iface === "new" ? "iface-encryption-new" : `iface-encryption-${iface}`);
    const passwordRow = document.getElementById(iface === "new" ? "password-row-new" : `password-row-${iface}`);

    if (!encryptionElement || !passwordRow) {
        console.error(`togglePasswordField: Elements not found for iface ${iface}`);
        return;
    }

    passwordRow.style.display = (encryptionElement.value === "none" || encryptionElement.value === "owe") ? "none" : "table-row";
}

async function validateCountryCode(device) {
    const dropdown = document.getElementById(`device-country-${device}`);
    const countryError = document.getElementById(`country-error-${device}`);

    const selectCode = dropdown.value;

    if (selectCode === "AUTO") {
        if (countryError) countryError.textContent = "";
        dropdown.classList.remove("input-error");
        return true;
    }

    try {
        const resp = await fetch('./db/country-db.json');
        const countries = await resp.json();

        if (selectCode && countries.hasOwnProperty(selectCode)) {
            countryError.textContent = "";
            dropdown.classList.remove("input-error1");
            console.log(`Validate: ${countries[selectCode]}`);
            return true;
        }
        else {
            countryError.textContent = t('wireless.select_valid_country');
            dropdown.classList.add("input-error");
            return false;
        }
    }
    catch (error) {
        return selectCode.length === 2;
    }
}

function saveConfig(device, iface) {

    const getSelectedValue = (id) => {
        const element = document.getElementById(id);
        if (!element) {
            console.error(`Error: Element with ID '${id}' not found.`);
            return "";
        }
        return element.value;
    };

    console.log(`Saving config for device: ${device}, iface: ${iface}`);
    const passwordInput = document.getElementById(`iface-key-${iface}`);
    const password = passwordInput.value.trim();
    let encryption = getSelectedValue(`iface-encryption-${iface}`);

    if (encryption !== "none" && password.length < 8) {
        alert(t('wireless.password_min_length'));
        //ssidInput.focus();
        hideLoading();
        return;
    }

    if (!validateCountryCode(device)) {
        alert(t('wireless.invalid_country_code'));
        return false;
    }

    showLoading();

    const getValue = (id) => {
        const element = document.getElementById(id);
        if (!element) {
            console.error(`Error: Element with ID '${id}' not found.`);
            return "";
        }
        return element.value.trim();
    };

    let rawChannel = getSelectedValue(`device-channel-${device}`);
    console.log("🔹 rawChannel:", rawChannel);

    let finalChannel = "auto";
    let currentChannelMHz = null;
    let bandInfo = null;
    let band = 0;

    if (!rawChannel.startsWith("auto")) {
        let match = rawChannel.match(/^(\d+)\s\((\d+)\sMHz\)$/);
        if (match) {
            finalChannel = match[1];
            currentChannelMHz = parseInt(match[2]);
        } else {
            finalChannel = rawChannel;
        }
    } else {
        let bandMatch = rawChannel.match(/\((.*?)\)/);
        if (bandMatch) {
            bandInfo = bandMatch[1];
        }
    }

    if (currentChannelMHz !== null) {
        if (currentChannelMHz >= 2412 && currentChannelMHz <= 2484) {
            band = 1;
        } else if (currentChannelMHz >= 5180 && currentChannelMHz <= 5885) {
            band = 2;
        } else if (currentChannelMHz >= 5955 && currentChannelMHz <= 7115) {
            band = 3;
        }
    } else if (bandInfo === "5GHz") {
        band = 2;
    } else if (bandInfo === "6GHz") {
        band = 3;
    } else {
        let supportedBands = deviceConfig[device]?.supported_bands || "";
        if (supportedBands.includes("6G")) {
            band = 3;
        } else if (supportedBands.includes("5G")) {
            band = 2;
        } else if (supportedBands.includes("2G")) {
            band = 1;
        }
    }

    console.log(`🔹 Final Channel: ${finalChannel}, Frequency: ${currentChannelMHz} MHz, Band: ${band}`);

    const is6GHz = (band === 3);
    console.log(`🔹 is6GHz: ${is6GHz}`);

    let txpower = getSelectedValue(`device-txpower-${device}`);
    if (txpower === "MAX") {
        txpower = null;
    }

    let hwmode = getSelectedValue(`device-hwmode-${device}`);
    let htmode = getSelectedValue(`device-htmode-${device}`);
    if (["11b", "11g", "11a"].includes(hwmode)) {
        htmode = null;
    }

    //let encryption = getSelectedValue(`iface-encryption-${iface}`);
    let cipher = getSelectedValue(`iface-cipher-${iface}`);

    if (["psk", "psk2", "sae", "sae-mixed"].includes(encryption) && cipher && cipher !== "auto") {
        encryption = `${encryption}+${cipher}`;
    }

    if (!iface || iface.trim() === "") {
        alert(t('wireless.no_iface_error'));
        hideLoading();
        return;
    }

    const updatedConfig = {
        device,
        create_new: false,
        type: getValue(`device-type-${device}`),
        channel: finalChannel,
        current_channel: currentChannelMHz,
        txpower: txpower,
        country: getValue(`device-country-${device}`),
        hwmode: hwmode,
        htmode: htmode,
        band: band,
        disabled: getValue(`device-disabled-${device}`) || "0",
        iface: {
            iface: iface,
            network: getValue(`iface-network-${iface}`),
            ssid: getValue(`iface-ssid-${iface}`),
            mode: getValue(`iface-mode-${iface}`),
            encryption: encryption
        }
    };

    if (encryption.startsWith("sae")) {
        updatedConfig.iface.sae = "1";
    } else {
        delete updatedConfig.iface.sae;
    }

    if (encryption !== "none") {
        let key = getValue(`iface-key-${iface}`);
        if (key) {
            updatedConfig.iface.key = key;
        }
    }

    console.log("Final updatedConfig JSON:", JSON.stringify(updatedConfig, null, 2));

    fetch('/cgi-bin/save_wifi_config.sh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updatedConfig)
    })
        .then(response => {
            console.log('HTTP Status:', response.status);
            if (!response.ok) {
                throw new Error('Network response was not ok: ' + response.statusText);
            }
            return response.text();
        })
        .then(data => {
            console.log('Save response:', data);
            closeEditModal();
            getConfig();
        })
        .catch(err => {
            console.error('Error saving configuration:', err);
            alert(t('wireless.save_failed'));
        })
        .finally(() => {
            hideLoading();
            location.reload();
        });
}

function closeEditModal() {
    document.getElementById('modalOverlay').classList.remove('show');
    document.getElementById('editModal').classList.remove('show');
    document.getElementById('editModal').classList.remove('add-interface-state');
    if (typeof window.unlockBodyScroll === "function") {
        window.unlockBodyScroll();
    }
}

function deleteIface(iface) {
    if (!confirm(t('wireless.confirm_delete_iface', { iface: iface }))) {
        return;
    }

    const deleteBtn = document.querySelector(`.delete-btn[data-iface="${iface}"]`);
    if (deleteBtn) {
        deleteBtn.textContent = t('common.deleting');
        deleteBtn.disabled = true;
    }

    disableButtons(true);
    showLoading();

    fetch('/cgi-bin/delete_iface.sh', {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ iface: iface })
    })
        .then(response => response.text())
        .then(data => {
            console.log("Response from server:", data);

            if (data.includes("Done")) {
                getConfig();
            } else {
                console.log("Delete completed, but 'Done' not detected, WiFi may still be restarting...");
                return new Promise(resolve => setTimeout(resolve, 1000));
            }
        })
        .catch(error => {
            console.error("Error:", error);
            alert(t('wireless.delete_failed'));
        })
        .finally(() => {
            hideLoading();
            if (deleteBtn) {
                deleteBtn.textContent = t('common.delete');
                deleteBtn.disabled = false;
            }
            disableButtons(false);
        });
}

function resetConfig(device, iface) {
    function resetSelect(id, optionIndex = 0) {
        let el = document.getElementById(id);
        if (el && el.options.length > 0) {
            if (optionIndex === -1) {
                el.selectedIndex = el.options.length - 1;
            } else if (optionIndex === -2) {
                el.selectedIndex = Math.max(0, el.options.length - 2);
            } else {
                el.selectedIndex = Math.max(0, Math.min(optionIndex, el.options.length - 1));
            }
        }
    }

    function resetInput(id, value = "") {
        let el = document.getElementById(id);
        if (el) el.value = value;
    }

    resetSelect(`device-channel-${device}`, 0);
    resetSelect(`device-txpower-${device}`, -1);
    resetSelect(`device-hwmode-${device}`, -1);
    resetSelect(`device-htmode-${device}`, -1);
    resetSelect(`device-disabled-${device}`, 0);
    resetInput(`device-country-${device}`, "AUTO");

    resetInput(`iface-network-${iface}`, "lan");
    resetInput(`iface-ssid-${iface}`, "MyAP");
    resetSelect(`iface-mode-${iface}`, 0);
    resetSelect(`iface-encryption-${iface}`, -2);
    resetSelect(`iface-cipher-${iface}`, 0);
    resetInput(`iface-key-${iface}`, "");

    let encryptionValue = document.getElementById(`iface-encryption-${iface}`).value;
    let modeValue = document.getElementById(`iface-mode-${iface}`).value;

    console.log(`Reset: Encryption=${encryptionValue}, Mode=${modeValue}, Country=AUTO`);

    updateCipherOptions(iface, modeValue, device);
    togglePasswordField(iface);
}


function disableButtons(disable) {
    document.querySelectorAll("button").forEach(button => {
        button.disabled = disable;
    });

    if (disable) {
        console.log("所有按钮已禁用...");
    } else {
        console.log("所有按钮已恢复...");
    }
}

//add
async function openAddModal(device) {
    const modalContent = document.getElementById('edit-modal-content');
    const modal = document.getElementById('editModal');
    const overlay = document.getElementById('modalOverlay');

    const wifi = deviceConfig[device];
    if (!wifi) {
        console.error(`Device ${device} not found in deviceConfig.`);
        return;
    }

    // FIX: Initialize both data structures
    let hwModesArray = wifi.hw_modes || [];  // This should be the array ["11b", "11g", "11n", "11a", "11ax"]
    let htModesObject = wifi.ht_modes || {}; // This should be the object with HT mode mappings

    // If we don't have the data, fetch it from the API
    if (hwModesArray.length === 0 || Object.keys(htModesObject).length === 0) {
        try {
            const hwModesResponse = await fetch(`/cgi-bin/get_hw_modes.sh?device=${device}`);
            const hwModesJson = await hwModesResponse.json();

            // FIX: Properly extract both data structures from the response
            hwModesArray = hwModesJson.hw_modes || [];
            htModesObject = hwModesJson.ht_modes || {};

            console.log("Fetched HW Modes Array:", hwModesArray);
            console.log("Fetched HT Modes Object:", htModesObject);
        } catch (error) {
            console.error("Error fetching HW modes:", error);
        }
    }

    // FIX: Use the array for default HW mode selection
    let defaultHwmode = wifi.hwmode || hwModesArray[0] || "11n";

    // FIX: Use the object for default HT mode selection
    let defaultHtmode = wifi.htmode;
    if (!defaultHtmode && htModesObject[defaultHwmode] && htModesObject[defaultHwmode].length > 0) {
        defaultHtmode = htModesObject[defaultHwmode][0];
    }
    defaultHtmode = defaultHtmode || "HT20";

    console.log(`Default HW Mode: ${defaultHwmode}, Default HT Mode: ${defaultHtmode}`);

    // FIX: Generate HW mode options from the ARRAY
    let hwmodeOptions = hwModesArray
        .map(hw => `<option value="${hw}" ${hw === defaultHwmode ? "selected" : ""}>${hw.toUpperCase()}</option>`)
        .join('');

    // FIX: Generate HT mode options from the OBJECT
    let htmodeOptions = htModesObject[defaultHwmode] && Array.isArray(htModesObject[defaultHwmode])
        ? htModesObject[defaultHwmode].map(ht => `<option value="${ht}" ${ht === defaultHtmode ? "selected" : ""}>${ht}</option>`).join('')
        : `<option value="">No HT Modes Available</option>`;

    let channelOptionsHtml = ``;
    if (wifi.channel_options) {
        Object.keys(wifi.channel_options).forEach(band => {
            channelOptionsHtml += `<optgroup label="--- ${band} ---"></optgroup>`;
            wifi.channel_options[band].forEach(chan => {
                channelOptionsHtml += `<option value="${chan}">${chan}</option>`;
            });
        });
    }

    let txpowerOptions = [5, 8, 11, 14, 17, 20, 23, "MAX"].map(value =>
        `<option value="${value}" ${value === "MAX" ? "selected" : ""}>${value}</option>`
    ).join('');

    let cipherOptions = "";

    let modalHtml = `
        <div class="add-interface-modal">
        <div class="add-interface-form">
        <h3>${t('wireless.add_interface_to', { device: device })}</h3>
        <table>
            <tr>
                <td>${t('common.channel_colon')}</td>
                <td>
                    <select id="device-channel-${device}" onchange="updateChannelBand('${device}', 'new')">
                        ${channelOptionsHtml}
                    </select>
                </td>
            </tr>
            <tr>
                <td>${t('wireless.tx_power_colon')}</td>
                <td>
                    <select id="device-txpower-${device}">
                        ${txpowerOptions}
                    </select>
                </td>
            </tr>
            <tr>
                <td>${t('common.country_colon')}</td>
                <td>
                    <select id="device-country-${device}" onchange="validateCountryCode('${device}')">
                        <option value="">${t('common.loading_countries')}</option>
                    </select>
                    <span id="country-error-${device}" style="color: red; font-size: 0.9em;"></span>
                </td>
            </tr>
            <tr>
                <td>${t('wireless.hw_mode_colon')}</td>
                <td>
                    <select id="device-hwmode-${device}" onchange="updateAddHtmode('${device}', '${defaultHtmode}', ${JSON.stringify(htModesObject).replace(/"/g, '&quot;')})">
                        ${hwmodeOptions}
                    </select>
                </td>
            </tr>
            <tr id="htmode-row-${device}">
                <td>${t('wireless.ht_mode_colon')}</td>
                <td>
                    <select id="device-htmode-${device}">
                        ${htmodeOptions}
                    </select>
                </td>
            </tr>
            <tr>
                <td>${t('common.disabled_colon')}</td>
                <td>
                    <select id="device-disabled-${device}">
                        <option value="0" selected>${t('common.enabled')}</option>
                        <option value="1">${t('common.disabled')}</option>
                    </select>
                </td>
            </tr>
        </table>

        <h3>${t('wireless.new_interface')}</h3>
        <table>
            <tr><td>${t('common.ssid_colon')}</td><td><input type="text" id="iface-ssid-new" value="myAP" required></td></tr>
            <tr>
                <td>${t('common.mode_colon')}</td>
                <td>
                    <select id="iface-mode-new" onchange="updateCipherOptions('new', this.value,'${device}'); togglePasswordField('new');">
                        <option value="ap" selected>${t('wireless.mode_ap')}</option>                    </select>
                </td>
            </tr>
            <tr>
                <td>${t('common.encryption_colon')}</td>
                                <td>
                    <select id="iface-encryption-new" onchange="updateCipherOptions('new', document.getElementById('iface-mode-new').value,'${device}'); togglePasswordField('new');">
                    </select>
                </td>
            </tr>
            <tr id="cipher-row-new" style="display: none;">
                <td>${t('wireless.cipher_mode_colon')}</td>
                <td>
                    <select id="iface-cipher-new"></select>
                </td>
            </tr>
            <tr id="password-row-new" style="display:none;">
                <td>${t('common.password_colon')}</td>
                <td><input type="password" id="iface-key-new"></td>
            </tr>
            </div>
        </table>

        <div class="add-interface-actions">
            <button class="btn-save" onclick="saveNewInterface('${device}')">${t('common.save')}</button>
            <button class="modal-close-btn" onclick="closeEditModal()">${t('common.close')}</button>
        </div>
        </div>
    `;

    modalContent.innerHTML = modalHtml;
    // Same country dropdown as the Edit modal, Auto option included
    populateCountry(device, wifi.country_auto === "1" ? "AUTO" : (wifi.country || "US"), wifi.country);
    updateChannelBand(device, "new");

    // FIX: Pass the htModesObject to updateAddHtmode
    updateAddHtmode(device, defaultHtmode, htModesObject);

    const modeValue = document.getElementById("iface-mode-new").value;
    updateCipherOptions("new", modeValue, device);
    togglePasswordField("new");
    modal.classList.add('add-interface-state');
    if (typeof window.lockBodyScroll === "function") {
        window.lockBodyScroll();
    }
    overlay.classList.add('show');
    modal.classList.add('show');
}

function updateAddHtmode(device, defaultHtmode, hwModesData = null) {
    const hwmodeSelect = document.getElementById(`device-hwmode-${device}`);
    const htmodeSelect = document.getElementById(`device-htmode-${device}`);
    const htmodeRow = document.getElementById(`htmode-row-${device}`);

    if (!hwmodeSelect || !htmodeSelect || !htmodeRow) {
        console.error(`Error: Missing elements for device ${device}`);
        return;
    }

    const hwmode = hwmodeSelect.value.trim();
    console.log("Selected HW Mode:", hwmode);

    if (!hwModesData) {
        console.log("Fetching HW Modes from API...");
        return fetch(`/cgi-bin/get_hw_modes.sh?device=${device}`)
            .then(response => response.json())
            .then(data => {
                console.log("Fetched HW Modes Data:", data);
                if (!data.hw_modes) {
                    console.error("Error: hw_modes data is missing.");
                    return;
                }
                hwModesData = data.hw_modes;
                updateAddHtmode(device, defaultHtmode, hwModesData);
            })
            .catch(error => console.error("Error fetching HT mode options:", error));
    }

    console.log("Available HW Modes:", hwModesData);

    if (!hwModesData || Object.keys(hwModesData).length === 0) {
        console.warn("No HW Modes found, hiding HT Mode select.");
        htmodeSelect.innerHTML = `<option value="">${t('wireless.no_ht_modes')}</option>`;
        htmodeRow.style.display = "none";
        return;
    }

    let matchedHwmode = Object.keys(hwModesData).find(
        key => key.trim().toLowerCase() === hwmode.trim().toLowerCase()
    );

    if (!matchedHwmode) {
        console.warn(`Warning: HW Mode '${hwmode}' not found in`, hwModesData);
        htmodeSelect.innerHTML = `<option value="">${t('wireless.no_ht_modes')}</option>`;
        htmodeRow.style.display = "none";
        return;
    }


    console.log(`Found HW Mode '${matchedHwmode}'`);

    const availableHtModes = hwModesData[matchedHwmode] || [];
    console.log(`HT Modes for ${matchedHwmode}:`, availableHtModes);

    if (["11b", "11g", "11a"].includes(matchedHwmode)) {


        htmodeRow.style.display = "none";
        htmodeSelect.innerHTML = "";
        return;
    }

    htmodeRow.style.display = "table-row";
    if (availableHtModes.length > 0) {
        htmodeSelect.innerHTML = availableHtModes
            .map(ht => `<option value="${ht}" ${ht === defaultHtmode ? "selected" : ""}>${ht}</option>`)
            .join('');
        console.log("Final HT Modes HTML:", htmodeSelect.innerHTML);
    } else {
        console.warn("No HT Modes Available");
        htmodeSelect.innerHTML = `<option value="">${t('wireless.no_ht_modes')}</option>`;
    }
}


function saveNewInterface(device) {
    console.log(`Saving new interface for device: ${device}`);

    const saveButton = document.querySelector(`button[onclick="saveNewInterface('${device}')"]`);
    const closeButton = document.querySelector(".modal-close-btn");

    saveButton.disabled = true;
    saveButton.textContent = t('common.saving');
    closeButton.disabled = true;

    showLoading();
    const getValue = (id) => document.getElementById(id)?.value.trim() || "";

    let rawChannel = getValue(`device-channel-${device}`);
    let finalChannel = "auto";
    let band = 1;


    let txpower = getValue(`device-txpower-${device}`);
    if (txpower === "MAX") {
        txpower = null;
    }

    let match = rawChannel.match(/^(\d+)\s\((\d+)\sMHz\)$/);
    if (match) {
        finalChannel = match[1];
        let currentChannelMHz = parseInt(match[2]);

        if (currentChannelMHz >= 2412 && currentChannelMHz <= 2484) {
            band = 1;
        } else if (currentChannelMHz >= 5180 && currentChannelMHz <= 5885) {
            band = 2;
        } else if (currentChannelMHz >= 5955 && currentChannelMHz <= 7115) {
            band = 3;
        }
    } else if (rawChannel.includes("5GHz")) {
        band = 2;
    } else if (rawChannel.includes("6GHz")) {
        band = 3;
    }

    let encryption = getValue(`iface-encryption-new`);
    let cipher = getValue(`iface-cipher-new`);

    if (["psk", "psk2", "sae", "sae-mixed"].includes(encryption) && cipher && cipher !== "auto") {
        encryption = `${encryption}+${cipher}`;
    }

    let newConfig = {
        device,
        create_new: true,
        channel: finalChannel,
        band: band,
        txpower: txpower,
        country: getValue(`device-country-${device}`),
        hwmode: getValue(`device-hwmode-${device}`),
        htmode: getValue(`device-htmode-${device}`),
        iface: {
            ssid: getValue("iface-ssid-new"),
            mode: getValue("iface-mode-new"),
            encryption: encryption,
        }
    };

    if (encryption.startsWith("sae")) {
        newConfig.iface.sae = "1";
    } else {
        delete newConfig.iface.sae;
    }

    if (encryption !== "none") {
        let key = getValue(`iface-key-new`);
        if (key) {
            newConfig.iface.key = key;
        }
    }

    console.log("Final new interface JSON:", JSON.stringify(newConfig, null, 2));

    fetch('/cgi-bin/add_iface.sh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newConfig)
    })
        .then(response => response.text())
        .then(async (data) => {
            console.log('Save response:', data);

            if (data.includes("Configuration saved successfully")) {
                console.log("WiFi reload in progress... Waiting for completion...");
                await new Promise(resolve => setTimeout(resolve, 8000));
                console.log("WiFi reload complete. Closing modal...");
                closeEditModal();
                getConfig();
            } else {
                alert(t('wireless.save_failed'));
            }
        })
        .catch(err => {
            console.error('Error saving new interface:', err);
            alert(t('wireless.save_error'));
        })
        .finally(() => {
            hideLoading();
            saveButton.disabled = false;
            saveButton.textContent = t('common.save');
            closeButton.disabled = false;
        });
}
//scan
async function startScan(device) {
    try {
        showLoading();
        const response = await fetch(`/cgi-bin/scan.sh?device=${device}`);
        console.log('HTTP Status:', response.status);

        if (!response.ok) {
            throw new Error('Network response was not ok: ' + response.statusText);
        }

        const data = await response.json();
        console.log('Scan Result:', data);

        showScanResult(data);
    } catch (err) {
        console.error('Error during scanning:', err);
        alert(t('wireless.scan_failed'));
    } finally {
        hideLoading();
    }
}

function showScanResult(scanData) {
    let modalContent = document.getElementById('scan-modal-content');
    let modal = document.getElementById('scanModal');
    let overlay = document.getElementById('scanOverlay');

    if (!modal || !overlay) {
        console.error('Modal elements not found.');
        return;
    }
    console.log("before Sorted Scan Data:", scanData.results);
    scanData.results.sort((a, b) => {
        const signalA = parseInt(a.signal, 10);
        const signalB = parseInt(b.signal, 10);
        return signalB - signalA;
    });
    console.log("Sorted Scan Data:", scanData.results);
    let resultHtml = `<h3>${t('wireless.scan_result_for', { device: scanData.device })}</h3><div class="scan-results-list">`;
    resultHtml += `
        <table class="scan-table">
            <thead>
                <tr>
                    <th>${t('common.signal_dbm')}</th>
                    <th>${t('common.ssid')}</th>
                    <th>${t('common.channel')}</th>
                    <th>${t('wireless.bssid')}</th>
                    <th>${t('common.mode')}</th>
                    <th>${t('common.encryption')}</th>
                    <th>${t('common.join')}</th>
                </tr>
            </thead>
            <tbody>
    `;

    scanData.results.forEach(result => {
        if (result.ssid) {
            let encryption = result.encryption ? (result.encryption.includes("Open") ? "none" : result.encryption) : t('common.unknown');
            resultHtml += `
                <tr>
                    <td>${result.signal} dBm</td>
                    <td>${result.ssid}</td>
                    <td>${result.channel || 'N/A'}</td>
                    <td>${result.bssid || 'N/A'}</td>
                    <td>${result.mode || t('common.unknown')}</td>
                    <td>${encryption}</td>
                    <td>
                        <button class="join-btn" onclick="joinNetwork('${scanData.device}', '${result.ssid}', '${result.bssid}', '${result.channel}', '${result.encryption}')">${t('common.join')}</button>
                    </td>
                </tr>
            `;
        }
    });

    resultHtml += `</tbody></table></div>`;
    resultHtml += `<div class="scan-modal-footer"><button class="modal-close-btn" onclick="closeScanModal()">${t('common.close')}</button></div>`;

    modalContent.innerHTML = resultHtml;
    if (typeof window.lockBodyScroll === "function") {
        window.lockBodyScroll();
    }
    overlay.classList.add('show');
    modal.classList.add('show');

}

function showPasswordModal(ssid, callback) {
    console.log("Opening password modal for SSID:", ssid);

    let existingModal = document.getElementById("password-modal");
    if (existingModal) {
        console.log("Password modal already exists, removing...");
        document.body.removeChild(existingModal);
    }

    let modal = document.createElement("div");
    modal.id = "password-modal";
    modal.classList.add("modal", "show");
    modal.innerHTML = `
        <div class="modal-content">
            <h3>${t('wireless.connect_to', { ssid: ssid })}</h3>
            <label>${t('common.password_colon')}</label>
            <div class="password-wrapper">
                <input type="password" id="wifi-password"
                       onmousedown="this.type='text'"
                       onmouseup="this.type='password'"
                       onmouseleave="this.type='password'"
                       autofocus>
            </div>
            <div class="modal-actions">
                <button id="join-btn">${t('common.join')}</button>
                <button id="cancel-btn">${t('common.cancel')}</button>
            </div>
        </div>`;

    modal.style.zIndex = "10000";  // 
    modal.style.display = "block";
    modal.style.visibility = "visible";
    modal.style.opacity = "1";

    document.body.appendChild(modal);

    document.getElementById("join-btn").addEventListener("click", function () {
        let password = document.getElementById("wifi-password").value;
        document.body.removeChild(modal);

        if (scanOverlay) {
            scanOverlay.style.display = "block";
        }

        callback(password);
    });

    document.getElementById("cancel-btn").addEventListener("click", function () {
        document.body.removeChild(modal);

        if (scanOverlay) {
            scanOverlay.style.display = "block";
        }
    });
}


async function joinNetwork(device, ssid, bssid, channel, encryption) {
    console.log("Join clicked:", { device, ssid, bssid, channel, encryption });

    if (encryption !== "Open") {
        showPasswordModal(ssid, async (password) => {
            if (!password) {
                alert(t('wireless.password_required'));
                return;
            }
            await sendJoinRequest(device, ssid, bssid, channel, encryption, password);
        });
    } else {
        await sendJoinRequest(device, ssid, bssid, channel, encryption, "");
    }
}

async function sendJoinRequest(device, ssid, bssid, channel, encryption, password) {
    try {

        showLoading();
        const response = await fetch(`/cgi-bin/join_wifi.sh`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ device, ssid, bssid, channel, encryption, password })
        });

        const text = await response.text();
        console.log("Raw response:", text);

        const match = text.match(/{.*}/s);
        if (!match) throw new Error("No valid JSON found");

        const result = JSON.parse(match[0]);

        if (result.success) {
            closeScanModal();
            getConfig();
        } else {
            alert(t('wireless.join_failed', { ssid: ssid, error: result.error || t('wireless.unknown_error') }));
        }
    } catch (err) {
        console.error("Join network error:", err);
        alert(t('wireless.join_network_error'));
    } finally {
        hideLoading();
    }
}


function closeScanModal() {
    console.log("Closing scan modal...");
    document.getElementById('scanOverlay').classList.remove('show');
    document.getElementById('scanModal').classList.remove('show');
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


function fetchAssociatedStations() {
    // log_weak=1: the script appends clients below -68 dBm to
    // /tmp/weak_signal.log (debug aid; only the Wireless page asks for it)
    fetch("/cgi-bin/get_associated_clients.sh?log_weak=1")
        .then(response => response.json())
        .then(data => updateStationsTable(data))
        .catch(error => console.error("Failed to fetch stations:", error));
}

// Wi-Fi RSSI (dBm) -> 0..4 bars + rating class for the signal meter.
function stationSignalLevel(dbm) {
    const v = parseFloat(dbm);
    if (isNaN(v)) return { bars: 0, cls: "unknown" };
    if (v >= -55) return { bars: 4, cls: "excellent" };
    if (v >= -67) return { bars: 3, cls: "good" };
    if (v >= -75) return { bars: 2, cls: "fair" };
    return { bars: 1, cls: "poor" };
}

function stationRow(station) {
    const lvl = stationSignalLevel(station.signal);
    const bars = [1, 2, 3, 4].map(n => `<span class="${n <= lvl.bars ? "on" : ""}"></span>`).join("");
    const rate = v => (v === undefined || v === null || v === "") ? "-" : `${wifiEsc(v)} Mbps`;
    const ip = station.ip && station.ip !== "N/A" ? station.ip : t('common.unknown');
    // JSON.stringify + HTML-escape keeps names with quotes from breaking the onclick
    const args = [station.mac, station.hostname, station.ssid].map(v => wifiEsc(JSON.stringify(String(v == null ? "" : v)))).join(", ");

    return `
        <div class="sta-row">
            <div class="sta-main">
                <div class="sta-name">${wifiEsc(station.hostname || t('common.unknown'))}</div>
                <div class="sta-meta">
                    <span class="sta-chip"><span class="sta-chip-label">IP</span><span class="mono">${wifiEsc(ip)}</span></span>
                    <span class="sta-chip"><span class="sta-chip-label">${t('network.mac_short')}</span><span class="mono">${wifiEsc(String(station.mac || "").toUpperCase())}</span></span>
                </div>
            </div>
            <div class="sta-stats">
                <div class="sta-signal ${lvl.cls}" title="${t('common.signal_dbm')}">
                    <span class="cell-signal-bars" aria-hidden="true">${bars}</span>
                    <span class="sta-signal-value">${station.signal !== undefined ? `${wifiEsc(station.signal)} dBm` : "-"}</span>
                </div>
                <div class="sta-rates">
                    <span title="${t('common.rx_rate')}">↓ ${rate(station.rx_bitrate)}</span>
                    <span title="${t('common.tx_rate')}">↑ ${rate(station.tx_bitrate)}</span>
                </div>
            </div>
            <div class="sta-actions">
                <button type="button" class="blockBtn sta-block" onclick="blockDevice(${args})" title="${t('wireless.block_device_title')}">
                    <img src="logo/block.png" alt="" class="blockBtnIcon">
                    <span class="blockBtnText">${t('wireless.block')}</span>
                </button>
            </div>
        </div>`;
}

// Fills the 2G / 5G client cards (ids 2gTable / 5gTable are kept so the
// periodic refresh keeps working) and the client count pills.
function updateStationsTable(stationsData) {
    const list2g = document.getElementById("2gTable");
    const list5g = document.getElementById("5gTable");

    if (!list2g || !list5g) {
        console.error("Error: station lists not found!");
        return;
    }

    const stations = Array.isArray(stationsData) ? stationsData.filter(s => s && s.mac) : [];
    const by2g = stations.filter(s => s.mode === "2g");
    const by5g = stations.filter(s => s.mode === "5g");
    const empty = `<div class="wdev-empty">${t('wireless.no_clients_connected')}</div>`;

    list2g.innerHTML = by2g.length ? by2g.map(stationRow).join("") : empty;
    list5g.innerHTML = by5g.length ? by5g.map(stationRow).join("") : empty;

    const c2 = document.getElementById("2gCount");
    const c5 = document.getElementById("5gCount");
    if (c2) c2.textContent = by2g.length;
    if (c5) c5.textContent = by5g.length;
}

function blockDevice(mac, devName, ap) {
    if (confirm(t('wireless.confirm_add_deny_list', { name: devName }))) {
        const url = `/cgi-bin/deny_list.sh?action=add&mac=${encodeURIComponent(mac)}&ssid=${encodeURIComponent(ap)}&policy=deny`;

        fetch(url)
            .then(resp => resp.text())
            .then(text => {
                try {
                    const data = JSON.parse(text);
                    if (data.status === "success") {
                        alert(t('wireless.block_success', { name: devName }));
                        closeAddDeviceModalBtn();
                        if (typeof openDenyList === 'function') openDenyList();
                    }
                } catch (e) {
                    console.error("Server returned non-JSON:", text);
                    alert(t('wireless.router_error_invalid_format'));
                }
            })
            .catch(error => {
                console.error('Fetch error:', error);
                alert(t('wireless.communicate_failed'));
            });
    }
}

function openMloModal() {
    if (typeof window.lockBodyScroll === "function") {
        window.lockBodyScroll();
    }
    document.getElementById("mloModal").classList.add("show");
    document.getElementById("mloOverlay").classList.add("show");
}

function closeMloModal() {
    document.getElementById("mloModal").classList.remove("show");
    document.getElementById("mloOverlay").classList.remove("show");
    if (typeof window.unlockBodyScroll === "function") {
        window.unlockBodyScroll();
    }
}

function toggleMloOptions() {
    const enabled = document.getElementById("mlo-enabled").checked;
    const mloSettings = document.querySelectorAll("#mlo-ssid, #mlo-password, #mlo-2G, #mlo-5G, #mlo-6G");

    mloSettings.forEach(input => {
        input.disabled = !enabled;
    });

    const mloTable = document.querySelector("#mlo-table");
    if (mloTable) {
        mloTable.style.display = enabled ? "table" : "none";
    }
}


document.getElementById("mlo-enabled").addEventListener("change", toggleMloOptions);
document.getElementById("mlo-disabled").addEventListener("change", toggleMloOptions);
toggleMloOptions();

function setupMLO() {
    showLoading();
    document.getElementById("loading-text").textContent = t('wireless.applying_mlo');

    const isEnabled = document.getElementById("mlo-enabled").checked;
    if (!isEnabled) {
        alert(t('wireless.mlo_disable_confirm'));
        document.getElementById("loading-text").textContent = t('wireless.device_rebooting');

        fetch('/cgi-bin/mlo_setup.sh', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ disable_mlo: true })
        })
            .then(() => {
                console.log("MLO Disabled, device is rebooting...");
                setTimeout(() => {
                    checkDeviceReboot();
                }, 7000);
                closeMloModal();
            })
            .catch(error => {
                console.error("Error disabling MLO:", error);
                alert(t('wireless.mlo_disable_failed'));
                hideLoading();
                closeMloModal();
            })
        return;
    }

    const ssidInput = document.getElementById("mlo-ssid");
    const passwordInput = document.getElementById("mlo-password");
    const ssid = ssidInput.value.trim();
    const password = passwordInput.value.trim();

    if (!ssid) {
        alert(t('wireless.ssid_required'));
        ssidInput.focus();
        hideLoading();
        return;
    }

    if (!password || password.length < 8) {
        alert(t('wireless.password_min_length'));
        passwordInput.focus();
        hideLoading();
        return;
    }

    const selectedBands = [];
    if (document.getElementById("mlo-2G").checked) selectedBands.push("2G");
    if (document.getElementById("mlo-5G").checked) selectedBands.push("5G");
    if (document.getElementById("mlo-6G").checked) selectedBands.push("6G");

    if (selectedBands.length < 2) {
        alert(t('wireless.select_two_bands'));
        hideLoading();
        return;
    }

    const mloConfig = {
        ssid: ssid,
        password: password,
        combo: selectedBands.join("")
    };

    fetch('/cgi-bin/mlo_setup.sh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(mloConfig)
    })
        .then(response => response.text())
        .then(data => {
            console.log("MLO Setup Response:", data);
            closeMloModal();
            getConfig();
        })
        .catch(error => {
            console.error("Error applying MLO setup:", error);
            alert(t('wireless.mlo_setup_failed'));
        })
        .finally(() => {
            hideLoading();
        });
}


function updateMloState(status, bands) {
    document.getElementById("mlo-enabled").checked = status === 1;
    document.getElementById("mlo-disabled").checked = status === 0;

    document.getElementById("mlo-2G").checked = bands.includes("2G");
    document.getElementById("mlo-5G").checked = bands.includes("5G");
    document.getElementById("mlo-6G").checked = bands.includes("6G");

    toggleMloOptions();

    syncWirelessActionButtons();
}

function checkDeviceReboot(attempts = 0) {
    fetch('/cgi-bin/get_wifi_config.sh', { method: 'GET', cache: 'no-store' })
        .then(response => {
            if (!response.ok) throw new Error("Device not ready");
            return response.json();
        })
        .then(data => {
            console.log("Device rebooted successfully!");
            hideLoading();
            getConfig();
        })
        .catch(() => {
            if (attempts < 30) {
                console.log(`Device not ready, retrying... (${attempts + 1})`);
                setTimeout(() => checkDeviceReboot(attempts + 1), 3000);
            } else {
                alert(t('wireless.reboot_timeout'));
            }
        });
}

function toggleInfoTooltip() {
    const tooltip = document.getElementById("info-tooltip");
    tooltip.classList.toggle("show");
}
