const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

function pid(base, modemIndex) {
    return `${base}${modemIndex}`;
}

function withModemQuery(url, modemIndex, cacheBust = true) {
    const params = [];
    if (modemIndex) params.push(`modem=${modemIndex}`);
    if (cacheBust) params.push(`_=${Date.now()}`);
    return params.length ? `${url}?${params.join('&')}` : url;
}

function statsEndpoint(modemIndex, cacheBust = false) {
    const base = modemIndex ? `/modem_stats_${modemIndex}` : '/modem_stats';
    return cacheBust ? `${base}?_=${Date.now()}` : base;
}

let systemForcedManual = [false, false];
let autoAvailabilityInterval = [null, null];

let currentVariant = "single";

async function initCellularPage(variant = "single") {
    currentVariant = variant;
    const modemIndexes = variant === "dual" ? [0, 1] : [0];

    setupModemPanes("cellularStat", modemIndexes);
    setupModemPanes("cellularConfig", modemIndexes);
    setupModemPanes("cellularBand", modemIndexes);

    setupBandDisclosure(modemIndexes);

    for (const idx of modemIndexes) {
        getCurCell(idx);
        showConfigForm(idx);
        populateCarrierOp(idx);
        getAutoConfig(idx);
    }
}

// Band Configuration is an advanced setting: always collapsed when the page
// loads, and the band list is only fetched the first time the section is opened.
let bandLoaded = [false, false];

function bandSectionOpen() {
    const toggle = document.getElementById("bandDisclosureToggle");
    return !!toggle && toggle.checked;
}

function setupBandDisclosure(modemIndexes) {
    bandLoaded = [false, false];
    const toggle = document.getElementById("bandDisclosureToggle");
    const body = document.getElementById("bandDisclosureBody");
    if (!toggle || !body) return;

    const setOpen = (open) => {
        toggle.checked = open;
        toggle.setAttribute("aria-expanded", open ? "true" : "false");
        document.getElementById("cellularBand").classList.toggle("open", open);
        body.hidden = !open;
        if (open) {
            modemIndexes.forEach(idx => {
                if (!bandLoaded[idx]) {
                    bandLoaded[idx] = true;
                    showBandConfig(idx);
                }
            });
        }
    };

    toggle.onchange = () => setOpen(toggle.checked);

    setOpen(false);
}

const SECTION_HEADERS = {
    cellularStat: ['cellular.status_title', 'cellular.view_info_desc'],
    cellularConfig: ['cellular.config_title', 'cellular.configure_network_desc'],
    cellularBand: ['cellular.band_config_title', 'cellular.configure_band_desc'],
};

function setupModemPanes(sectionKey, modemIndexes) {
    const container = document.getElementById(sectionKey);
    if (!container) return;

    container.innerHTML = "";

    const header = SECTION_HEADERS[sectionKey];
    // The band section's header is a click-to-expand toggle; tabs and panes
    // go into a body that stays hidden until it is opened.
    const collapsible = sectionKey === "cellularBand";
    let target = container;
    if (header) {
        const [titleKey, descKey] = header;
        if (collapsible) {
            container.classList.add("band-disclosure");
            container.insertAdjacentHTML("beforeend", `
                <div class="band-disclosure-head">
                    <div class="band-disclosure-text">
                        <h1>${t(titleKey)}</h1>
                        <p class="description">${t(descKey)}</p>
                    </div>
                    <label class="autoToggle band-disclosure-switch">
                        <span class="toggle-label">${t('common.show')}</span>
                        <span class="switch">
                            <input type="checkbox" id="bandDisclosureToggle" aria-controls="bandDisclosureBody">
                            <span class="slider round"></span>
                        </span>
                    </label>
                </div>
                <div id="bandDisclosureBody" hidden><hr><div class="band-disclosure-note" role="alert"><svg class="band-disclosure-note-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg><span>${t('cellular.band_advanced_note')}</span></div></div>
            `);
            target = document.getElementById("bandDisclosureBody");
        } else {
            container.insertAdjacentHTML("beforeend", `
                <h1>${t(titleKey)}</h1>
                <p class="description">${t(descKey)}</p>
                <hr>
            `);
        }
    }

    if (modemIndexes.length > 1) {
        const tabs = document.createElement("div");
        tabs.className = "modem-tabs";

        modemIndexes.forEach((idx, i) => {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "modem-tab" + (i === 0 ? " active" : "");
            btn.textContent = t(`cellular.modem_tab_${idx + 1}`);
            btn.onclick = () => {
                tabs.querySelectorAll(".modem-tab").forEach(b => b.classList.remove("active"));
                btn.classList.add("active");
                modemIndexes.forEach(j => {
                    const pane = document.getElementById(pid(sectionKey, j));
                    if (pane) pane.style.display = (j === idx) ? "block" : "none";
                });
            };
            tabs.appendChild(btn);
        });

        target.appendChild(tabs);
    }

    modemIndexes.forEach((idx, i) => {
        const pane = document.createElement("div");
        pane.id = pid(sectionKey, idx);
        pane.className = "modem-pane";
        pane.style.display = (i === 0) ? "block" : "none";
        pane.textContent = "Loading ...";
        target.appendChild(pane);
    });
}

async function configCellular(modemIndex = 0) {
    const modelResp = await fetch('/modem_model', { cache: "no-store" });
    const model = (await modelResp.text()).trim();

    const resp = await fetch(statsEndpoint(modemIndex), {
        cache: "no-store"
    });

    if (!resp.ok) throw new Error("File not ready");
    const statsData = await resp.json();

    let auto = document.getElementById(pid("autoToggle", modemIndex)).checked;
    let carrier = document.getElementById(pid("lteApn", modemIndex)).value;
    let service = document.getElementById(pid("lteService", modemIndex)).value;
    // No slot picker in the dual variant (one physical SIM slot per modem) -
    // just report slot 1, matching what's actually detected.
    const simSlotEl = document.getElementById(pid("simSlot", modemIndex));
    let slot = simSlotEl ? simSlotEl.value : "1";
    let body = "";
    let band = "";

    if (auto === false) {
        if (!carrier) {
            alert(t('cellular.carrier_required'));
            return false;
        }

        if (service == "AUTO") {
            if (model.includes("RM500U")) {
                band = "AUTO";
            } else if (statsData.rat == 7) {
                band = "LTE";
            } else if (statsData.rat == 11) {
                band = "NR5G";
            } else {
                band = "AUTO";
            }
        }
        else if (service === "NR5G-SA" || service === "NR5G-NSA") {
            band = "NR5G";
        } else {
            band = service;
        }

        if (!band) {
            alert(t('cellular.service_required'));
            return false;
        }

        let apn;
        if (carrier === "others") {
            apn = document.getElementById(pid("adLteApn", modemIndex)).value.trim();
            if (!apn) {
                alert(t('cellular.apn_required'));
                return false;
            }
        } else {
            apn = await getApn(carrier, band);
            if (!apn) {
                alert(t('cellular.apn_not_found', { carrier: carrier, band: band }));
                return false;
            }
        }

        let serviceValue = band;
        if (model.includes("RM500U")) {
            if (service === "NR5G-SA" || service === "NR5G-NSA" || service === "AUTO") {
                serviceValue = service;
            } else if (band === "LTE") {
                serviceValue = "lte";
            }
        } else if (model.includes("RG255A")) {
            if (band === "NR5G") serviceValue = "NR5G-SA";
            else if (band === "LTE") serviceValue = "lte";
        }

        body = "apn=" + encodeURIComponent(apn) +
            "&service=" + encodeURIComponent(serviceValue) +
            "&slot=" + encodeURIComponent(slot);

        if (modemIndex) {
            body += "&modem=" + encodeURIComponent(modemIndex);
        }
    }

    let confirmation = confirm(t('cellular.confirm_save'));

    console.log(body);

    if (confirmation) {
        showLoading(t('cellular.configuring_network'));
        let url;
        if (!auto) {
            console.log("Manual configuration triggered. Detecting model for script selection...");
            console.log("Modem model detected:", model);
            if (model.includes("RG255A")) {
                url = "/cgi-bin/rg255a_config_apn_lte.sh";
            } else if (model.includes("RM500U")) {
                url = "/cgi-bin/rm500u_config_apn_lte.sh";
            } else if (model.includes("A7908E") || model.includes("A7808E")) {
                url = "/cgi-bin/a7908e_config_apn_lte.sh";
            } else if (model.includes("SRM810")) {
                url = "/cgi-bin/srm810_config_apn_lte.sh";
            } else if (model.includes("CLM920")) {
                url = "/cgi-bin/clm920_config_apn_lte.sh";
            }
        }

        console.log("Selected configuration script URL:", url);

        try {
            await fetch(url, {
                method: "POST",
                headers: { "Content-Type": "application/x-www-form-urlencoded" },
                body: auto ? "" : body
            });
            await sleep(30000);

            const finalStats = await checkAndRefresh(40, model, modemIndex);

            // Verify modem_stats is fully populated before declaring success
            let verified = false;
            const MAX_VERIFY = 10;
            for (let i = 0; i < MAX_VERIFY; i++) {
                const verifyResp = await fetch(statsEndpoint(modemIndex, true), { cache: "no-store" });
                const verifyData = await verifyResp.json();

                const hasOperator = verifyData.operator && verifyData.operator !== "No operator detected";
                const hasRat = verifyData.rat && verifyData.rat !== "UNKNOWN" && verifyData.rat !== "No band found";
                const isReady = verifyData.status === "ready";

                console.log(`Verify attempt ${i + 1}/${MAX_VERIFY}: operator=${verifyData.operator}, rat=${verifyData.rat}, status=${verifyData.status}`);

                if (hasOperator && hasRat && isReady) {
                    verified = true;
                    break;
                }

                // Nudge stats script if still stale
                await fetchLteStats(model, modemIndex);
                await sleep(3000);
            }

            hideLoading();

            if (verified) {
                alert(t('common.success'));
            } else {
                alert(t('cellular.config_applied_unverified'));
            }

            location.reload();
        }
        catch (error) {
            console.error("Config Error:", error);
            hideLoading();
            alert(error);
        }
    }
}

function hasValidCellularData(data) {
    if (!data) return false;
    const hasOperator = data.operator && data.operator !== "No operator detected";
    const hasRat = data.rat && data.rat !== "No band found" && data.rat !== "UNKNOWN";
    return hasOperator && hasRat;
}

function statsScriptUrlFor(model) {
    let statsUrl = "/cgi-bin/get_lte_stats.sh";
    if (model.includes("RG255A")) statsUrl = "/cgi-bin/rg255a_get_lte_stats.sh";
    else if (model.includes("RM500U")) statsUrl = "/cgi-bin/rm500u_get_lte_stats.sh";
    else if (model.includes("A7908E") || model.includes("A7808E")) statsUrl = "/cgi-bin/a7908e_get_lte_stats.sh";
    else if (model.includes("SRM810")) statsUrl = "/cgi-bin/srm810_get_lte_stats.sh";
    else if (model.includes("CLM920")) statsUrl = "/cgi-bin/clm920_get_lte_stats.sh";
    return statsUrl;
}

// A stats script run holds the modem lock for several seconds, so callers that
// ask at the same time (status, auto config, retries) share one run instead of
// queueing behind each other on the device.
let statsScriptInFlight = [null, null];

function runStatsScript(model, modemIndex = 0) {
    if (!statsScriptInFlight[modemIndex]) {
        const statsUrl = statsScriptUrlFor(model);
        console.log(`runStatsScript: running ${statsUrl}`);
        statsScriptInFlight[modemIndex] = fetch(withModemQuery(statsUrl, modemIndex), { cache: "no-store" })
            .then(resp => {
                if (!resp.ok) throw new Error(`Stats script returned ${resp.status}`);
                return resp.json();
            })
            .finally(() => { statsScriptInFlight[modemIndex] = null; });
    }
    return statsScriptInFlight[modemIndex];
}

async function fetchLteStats(model = "", modemIndex = 0) {
    try {
        if (!model) {
            const modelResp = await fetch('/modem_model', { cache: "no-store" });
            model = (await modelResp.text()).trim();
        }

        const result = await runStatsScript(model, modemIndex);
        console.log("fetchLteStats result:", result);
        return result;
    } catch (err) {
        console.error("fetchLteStats error:", err);
        return null;
    }
}

async function triggerLteStatsIfConfiguring(model = "", modemIndex = 0) {
    try {
        // Resolve model if not provided
        if (!model) {
            const modelResp = await fetch('/modem_model', { cache: "no-store" });
            model = (await modelResp.text()).trim();
        }

        const statsResp = await fetch(statsEndpoint(modemIndex, true), { cache: "no-store" });
        if (!statsResp.ok) throw new Error("modem_stats not ready");
        const stats = await statsResp.json();

        if (stats.status !== "configuring") {
            console.log(`triggerLteStatsIfConfiguring: status is "${stats.status}", no action needed.`);
            return null;
        }

        console.log(`triggerLteStatsIfConfiguring: status is "configuring" – triggering stats script`);

        const result = await runStatsScript(model, modemIndex);
        console.log("triggerLteStatsIfConfiguring: stats script result:", result);
        return result;

    } catch (err) {
        console.error("triggerLteStatsIfConfiguring error:", err);
        return null;
    }
}

async function checkAndRefresh(maxAttempts = 40, model = "", modemIndex = 0) {
    let attempts = 0;
    let ledReady = false;

    return new Promise((resolve, reject) => {
        const pollInterval = setInterval(async () => {
            attempts++;
            console.log(`Connection check ${attempts}/${maxAttempts}...`);

            // If halfway through attempts and still no internet, run diagnostic/recovery script
            if (attempts === 15 && (model.includes("RG255A") || model.includes("RM500U"))) {
                console.log("Internet still not established. Running APN diagnostic and recovery...");
                const checkUrl = model.includes("RM500U") ? '/cgi-bin/rm500u_check_apn_config.sh' : '/cgi-bin/rg255a_check_apn_config.sh';
                fetch(checkUrl, { cache: "no-store" })
                    .then(r => r.json()).then(d => console.log("Recovery script result:", d));
            }

            // Failover: If still not connected by attempt 30, attempt to switch SIM slots or re-detect SIMs
            if (attempts === 30) {
                console.log("Failover triggered: Attempting SIM slot recovery due to persistent connection failure...");
                let simDetUrl = "";
                if (model.includes("RG255A")) simDetUrl = "/cgi-bin/rg255a_sim_det.sh";
                else if (model.includes("RM500U")) simDetUrl = "/cgi-bin/rm500u_sim_det.sh";
                else if (model.includes("A7908E")) simDetUrl = "/cgi-bin/a7908e_sim_det.sh";
                else if (model.includes("SRM810")) simDetUrl = "/cgi-bin/srm810_sim_det.sh";
                else if (model.includes("CLM920")) simDetUrl = "/cgi-bin/clm920_sim_det.sh";

                if (simDetUrl) fetch(withModemQuery(simDetUrl, modemIndex), { cache: "no-store" }).catch(e => console.error("Failover trigger failed:", e));
            }

            try {

                // Check status to ensure we are not reading stale data from before configuration
                const statsResp = await fetch(statsEndpoint(modemIndex, true), { cache: "no-store" });
                const stats = await statsResp.json();

                console.log(`DEBUG: Current modem_stats status: ${stats.status}, LED ready: ${ledReady}`);

                if (stats.status !== "ready") {
                    console.log(`Modem status is ${stats.status}. Waiting for fresh data update...`);

                    // If LED is ready, nudge the stats script to perform a refresh pass
                    if (!ledReady) {
                        const ledResp = await fetch(`/cgi-bin/check_led.sh?_=${Date.now()}`, { cache: "no-store" });
                        const ledData = await ledResp.json();
                        if (ledData.led === "green") {
                            ledReady = true;
                            console.log("Modem LED is green. Will start nudging stats script.");
                        } else {
                            console.log("Waiting for Modem LED to turn green...");
                        }
                    } else {
                        // Nudge the stats script to re-evaluate and update /tmp/lte_stats
                        console.log("Nudging stats script");
                        runStatsScript(model, modemIndex).catch(e => console.error("Stats nudge failed:", e));
                    }
                    return;
                }

                // If stats.status is "ready" but ledReady is false, check LED again
                if (stats.status === "ready" && !ledReady) {
                    const ledResp = await fetch(`/cgi-bin/check_led.sh?_=${Date.now()}`, { cache: "no-store" });
                    const ledData = await ledResp.json();
                    if (ledData.led === "green") {
                        console.log("LED is green. Starting ping tests ...");
                        ledReady = true;
                    } else {
                        console.log("Waiting for Modem LED ...");
                    }
                    return
                }

                // Both stats.status is "ready" and ledReady is true, now check ping
                const pingResp = await fetch(`/cgi-bin/check_ping.sh?_=${Date.now()}`, { cache: "no-store" });
                const pingData = await pingResp.json();

                if (pingData.ping === "ok") {
                    console.log("Internet alive and stats are fresh!");

                    // Final check to ensure status is still ready
                    if (stats.status === "ready") {
                        // collapsed band section: it fetches fresh data when opened
                        if (bandSectionOpen()) await showBandConfig(modemIndex);
                        else bandLoaded[modemIndex] = false;
                        clearInterval(pollInterval);
                        console.log("Sync complete. System ready.")
                        resolve(stats);
                    }
                } else {
                    console.log("Ping failed, but modem status is 'ready' and LED is green. Retrying ping...");
                }
            } catch (e) {
                console.log(`Modem interface resetting or fetch error: ${e.message}`);
            }

            if (attempts >= maxAttempts) {
                clearInterval(pollInterval);
                reject("Timeout: Modem reached internet but failed to report status or ping successfully.");
            }
        }, 4000);
    });
}

// ---- Display helpers for the Status / Auto Configure readouts ----------
// Rendered as label/value rows in small grouped cards instead of loose
// "<strong>Label:</strong>value" paragraphs.
function cellEsc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, c => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[c]));
}

// Existing label keys end with ": " - strip it, the layout separates label and value.
function cellLabel(key) {
    return t(key).replace(/[\s:：]+$/, "");
}

// Summary header: carrier name, RAT pill, and a small sub line.
function cellHero(name, rat, subHtml) {
    return `<div class="cell-hero">
        <div class="cell-hero-main">
            <span class="cell-hero-name">${cellEsc(name)}</span>
            ${rat ? `<span class="cell-rat-pill">${cellEsc(rat)}</span>` : ""}
        </div>
        ${subHtml ? `<div class="cell-hero-sub">${subHtml}</div>` : ""}
    </div>`;
}

// Label-above-value tile; tiles wrap across the width so a label always
// sits right next to its value, however wide the screen is.
function cellTile(labelKey, valueHtml, extraClass) {
    return `<div class="cell-tile${extraClass ? " " + extraClass : ""}"><div class="cell-tile-label">${cellLabel(labelKey)}</div><div class="cell-tile-value">${valueHtml}</div></div>`;
}

// Signal tile: big reading, rating pill and a 4-bar meter.
const SIGNAL_LEVELS = { excellent: 4, good: 3, fair: 2, poor: 1, unknown: 0 };
function cellSignalTile(labelKey, value, unit, rating) {
    const cls = signalClass(rating);
    const bars = [1, 2, 3, 4].map(n => `<span class="${n <= SIGNAL_LEVELS[cls] ? "on" : ""}"></span>`).join("");
    return `<div class="cell-tile cell-signal ${cls}">
        <div class="cell-tile-label">${cellLabel(labelKey)}</div>
        <div class="cell-signal-row">
            <span class="cell-signal-value">${cellMeasure(value, unit)}</span>
            <span class="cell-signal-bars" aria-hidden="true">${bars}</span>
        </div>
        ${signalBadge(rating)}
    </div>`;
}
// Value plus unit, only appending the unit to plain numbers.
function cellMeasure(value, unit) {
    const v = String(value).trim();
    return cellEsc(/^-?\d+(\.\d+)?$/.test(v) ? `${v} ${unit}` : v);
}

function signalClass(text) {
    return {
        [t("cellular.excellent")]: "excellent",
        [t("cellular.good")]: "good",
        [t("cellular.fair")]: "fair",
        [t("cellular.poor")]: "poor"
    }[text] || "unknown";
}

// Coloured pill for the Excellent/Good/Fair/Poor rating from classify*().
function signalBadge(text) {
    return `<span class="signal-badge ${signalClass(text)}">${cellEsc(text)}</span>`;
}
function ratName(rat) {
    switch (String(rat).trim()) {
        case "7": return "4G";
        case "11": return "5G";
        case "13": return "5G-NSA";
        default: return "";
    }
}

async function getCurCell(modemIndex = 0) {
    try {
        let carrier = "";

        const modelResp = await fetch('/modem_model', { cache: "no-store" });
        const model = (await modelResp.text()).trim();

        // Read modem_stats first
        const resp = await fetch(statsEndpoint(modemIndex), { cache: "no-store" });
        if (!resp.ok) throw new Error("File not ready");
        let cellularInfo = await resp.json();

        // Only trigger fresh stats if operator is missing or stale
        if (!cellularInfo.operator || cellularInfo.operator === "No operator detected") {
            const fresh = await fetchLteStats(model, modemIndex);
            if (fresh) cellularInfo = fresh;
        }

        const statEl = document.getElementById(pid("cellularStat", modemIndex));
        if (!statEl) return;

        if (cellularInfo.noCellularInfo) {
            statEl.innerText = t('cellular.no_connection_detected');
            return false;
        }

        console.log(cellularInfo.operator);
        if (cellularInfo.operator !== "No operator detected") {
            carrier = await getCarrier(cellularInfo.operator);
        }

        const operatorKnown = cellularInfo.operator && cellularInfo.operator !== "No operator detected";
        const provider = carrier || (operatorKnown ? cellularInfo.operator : t('cellular.not_connected'));
        const rat = cellularInfo.rat ? ratName(cellularInfo.rat) : "";

        const hasSim1 = cellularInfo.sim1iccid && cellularInfo.sim1iccid !== "No SIM detected";
        const hasSim2 = cellularInfo.sim2iccid && cellularInfo.sim2iccid !== "No SIM detected";
        const simLines = [];
        if (hasSim1) simLines.push(`${cellLabel(hasSim2 ? 'cellular.sim1_iccid_colon' : 'cellular.sim_iccid')} <span class="mono">${cellEsc(cellularInfo.sim1iccid)}</span>`);
        if (hasSim2) simLines.push(`${cellLabel('cellular.sim2_iccid_colon')} <span class="mono">${cellEsc(cellularInfo.sim2iccid)}</span>`);

        const tiles = [];
        if (cellularInfo.iface) tiles.push(cellTile('cellular.device_colon', cellEsc(cellularInfo.iface)));
        if (cellularInfo.proto) tiles.push(cellTile('cellular.connection_type_colon',
            cellEsc(cellularInfo.proto === "dhcp" ? t('common.dhcp_client') : cellularInfo.proto)));
        if (cellularInfo.ip) tiles.push(cellTile('cellular.ip_address_colon', cellEsc(cellularInfo.ip), "mono"));
        if (cellularInfo.subnet) tiles.push(cellTile('cellular.subnet_mask_colon', cellEsc(cellularInfo.subnet), "mono"));
        if (cellularInfo.gateway) tiles.push(cellTile('cellular.gateway_colon', cellEsc(cellularInfo.gateway), "mono"));
        if (cellularInfo.bcast) tiles.push(cellTile('cellular.broadcast_address_colon', cellEsc(cellularInfo.bcast), "mono"));

        const html = `<div class="cell-panel">
            ${cellHero(provider, rat, simLines.join(" · "))}
            ${tiles.length ? `<div class="cell-tiles">${tiles.join("")}</div>` : ""}
        </div>`;
        statEl.innerHTML = html;
    }
    catch (err) {
        console.error("Failed to load cellular info:", err);
    }
}

function showConfigForm(modemIndex = 0) {
    const configForm = document.getElementById(pid("cellularConfig", modemIndex));
    if (!configForm) return;
    let html = "";

    html += `
    <div class="autoToggle">
        <label class="switch">
            <input type="checkbox" id="${pid('autoToggle', modemIndex)}">
            <span class="slider round"></span>
        </label>
        <span class="toggle-label">${t('cellular.auto_configure')}</span>
    </div>
    <div class="cellForm" id="${pid('autoConfig', modemIndex)}" style="display: block">
        <p>${t('cellular.detecting_configuration')}</p>
    </div>
    <div class="cellForm" id="${pid('manualConfig', modemIndex)}" style="display: none">
        <form id="${pid('lteConfig', modemIndex)}" class="cell-form">
            <div class="cell-field">
                <label for="${pid('lteApn', modemIndex)}">${cellLabel('cellular.telco_provider_colon')}</label>
                <select class="lteApn-select" id="${pid('lteApn', modemIndex)}" name="lteApn" onchange="toggleAdvancedConfig(${modemIndex})">
                </select>
            </div>
            <div class="cell-field" id="${pid('advanced', modemIndex)}" style="display: none;">
                <label for="${pid('adLteApn', modemIndex)}">${cellLabel('cellular.apn_colon')}</label>
                <input type="text" id="${pid('adLteApn', modemIndex)}"/>
            </div>
            <div class="cell-field">
                <label for="${pid('lteService', modemIndex)}">${cellLabel('cellular.service_colon')}</label>
                <select class="lteService-select" id="${pid('lteService', modemIndex)}" name="lteService">
                    <option value="LTE">4G</option>
                    <option value="NR5G">5G</option>
                    <option value="AUTO" selected>AUTO</option>
                </select>
            </div>
            ${currentVariant === "dual" ? "" : `
            <div class="cell-field">
                <label for="${pid('simSlot', modemIndex)}">${cellLabel('cellular.sim_slot_colon')}</label>
                <select class="simSlot-select" id="${pid('simSlot', modemIndex)}" name="simSlot">
                    <option value="1" selected>1</option>
                    <option value="2">2</option>
                </select>
            </div>
            `}
            <div class="cell-field" id="${pid('username', modemIndex)}" style="display: none">
                <label for="${pid('lteUsername', modemIndex)}">${cellLabel('cellular.username_colon')}</label>
                <input type="text" id="${pid('lteUsername', modemIndex)}"/>
            </div>
            <div class="cell-field" id="${pid('pin', modemIndex)}" style="display: none">
                <label for="${pid('ltePin', modemIndex)}">${cellLabel('cellular.pin_colon')}</label>
                <input type="password" id="${pid('ltePin', modemIndex)}"/>
            </div>
        </form>
    </div>
    `;
    html += `<button id="${pid('lteSave', modemIndex)}" class="btn-save" onclick="configCellular(${modemIndex})" style="display: none">${t('common.save')}</button>`;
    configForm.innerHTML = html;

    // Pre-select Service and SIM Slot based on current status
    (async () => {
        try {
            const modelResp = await fetch('/modem_model', { cache: "no-store" });
            const model = (await modelResp.text()).trim();
            const svc = document.getElementById(pid("lteService", modemIndex));

            // RM500U supports AT+QNWPREFCFG="mode_pref",5G-SA/5G-NSA/AUTO, so let the
            // user pick SA vs NSA explicitly instead of a single generic "5G" option.
            if (model.includes("RM500U")) {
                svc.innerHTML = `
                    <option value="LTE">4G</option>
                    <option value="NR5G-SA">${t('cellular.mode_5g_sa')}</option>
                    <option value="NR5G-NSA">${t('cellular.mode_5g_nsa')}</option>
                    <option value="AUTO" selected>AUTO</option>
                `;
            } else if (model.includes("CLM920")) {
                // CLM920 has no NR5G support, so there is no 5G option to offer.
                svc.innerHTML = `
                    <option value="LTE">4G</option>
                    <option value="AUTO" selected>AUTO</option>
                `;
            }

            const resp = await fetch(statsEndpoint(modemIndex), { cache: "no-store" });
            const stats = await resp.json();
            const simSlot = document.getElementById(pid("simSlot", modemIndex));
            if (simSlot && stats.curSlot) simSlot.value = stats.curSlot;

            if (stats.rat == "7") svc.value = "LTE";
            else if (stats.rat == "11") svc.value = model.includes("RM500U") ? "NR5G-SA" : "NR5G";
            else if (stats.rat == "13") svc.value = model.includes("RM500U") ? "NR5G-NSA" : "NR5G";
            else svc.value = "AUTO";
        } catch (e) { console.error("Error pre-selecting cellular config:", e); }
    })();

    const checkbox = document.getElementById(pid('autoToggle', modemIndex));
    checkbox.addEventListener('change', function () {
        // A manual click always reflects deliberate user intent, so stop
        // the background watcher from overriding the user's choice.
        systemForcedManual[modemIndex] = false;
        toggleAutoConfig(modemIndex);
        if (this.checked) {
            getAutoConfig(modemIndex);
        }
    });

    // Stop any watcher left over from a previous render of this form.
    stopAutoAvailabilityWatcher(modemIndex);

    // Decide the initial toggle position based on whether modem_stats is
    // actually populated yet, rather than always defaulting to "auto".
    (async () => {
        const initiallyValid = await checkModemStatsAvailable(modemIndex);

        if (initiallyValid) {
            checkbox.checked = true;
            toggleAutoConfig(modemIndex);
            getAutoConfig(modemIndex);
        } else {
            checkbox.checked = false;
            systemForcedManual[modemIndex] = true;
            toggleAutoConfig(modemIndex);
            await populateCarrierOp(modemIndex);
            startAutoAvailabilityWatcher(modemIndex);
        }
    })();
}

async function checkModemStatsAvailable(modemIndex = 0) {
    try {
        const resp = await fetch(statsEndpoint(modemIndex), { cache: "no-store" });
        if (!resp.ok) return false;
        const data = await resp.json();
        return hasValidCellularData(data);
    } catch (err) {
        console.error("checkModemStatsAvailable error:", err);
        return false;
    }
}

function startAutoAvailabilityWatcher(modemIndex = 0, intervalMs = 5000) {
    if (autoAvailabilityInterval[modemIndex]) return; // already watching

    autoAvailabilityInterval[modemIndex] = setInterval(async () => {
        if (!systemForcedManual[modemIndex]) {
            stopAutoAvailabilityWatcher(modemIndex);
            return;
        }

        const nowValid = await checkModemStatsAvailable(modemIndex);
        if (nowValid) {
            const autoCheckbox = document.getElementById(pid("autoToggle", modemIndex));
            stopAutoAvailabilityWatcher(modemIndex);

            if (autoCheckbox && !autoCheckbox.checked) {
                systemForcedManual[modemIndex] = false;
                autoCheckbox.checked = true;
                toggleAutoConfig(modemIndex);
                getAutoConfig(modemIndex);
            }
        }
    }, intervalMs);
}

function stopAutoAvailabilityWatcher(modemIndex = 0) {
    if (autoAvailabilityInterval[modemIndex]) {
        clearInterval(autoAvailabilityInterval[modemIndex]);
        autoAvailabilityInterval[modemIndex] = null;
    }
}

async function waitForCellular(maxRetries = 5, delay = 2000) {
    for (let i = 0; i < maxRetries; i++) {
        try {
            const resp = await fetch('/cgi-bin/get_lte_stats.sh');
            const data = await resp.json();

            // Check if we have valid operator data (not "No operator detected")
            if (data.operator && data.operator !== "No operator detected" && data.rat && data.rat !== "Not Connected") {
                console.log("Cellular info ready", data);
                return data;
            }
            else {
                console.log(`No valid operator detected, retrying (${i + 1}/${maxRetries})...`);
                await new Promise(r => setTimeout(r, delay));
            }
        }
        catch (error) {
            console.error(`Error fetching cellular data (attempt ${i + 1}/${maxRetries}):`, error);
            await new Promise(r => setTimeout(r, delay));
        }
    }
    return {
        noCellularInfo: true,
        error: "Cellular info not found after waiting",
        operator: null,
        rat: null
    };
}

async function showBandConfig(modemIndex = 0) {
    const bandContainer = document.getElementById(pid('cellularBand', modemIndex));
    if (!bandContainer) return;

    try {
        const modelResp = await fetch('/modem_model', { cache: "no-store" });
        let model = (await modelResp.text()).trim();
        if (model === "5G Module") model = "SRM810";
        if (model.includes("RM500U")) model = "RM500U";

        const statsResp = await fetch(statsEndpoint(modemIndex), { cache: "no-store" });
        const stats = await statsResp.json();

        const rat = String(stats.rat).trim();
        console.log(`showBandConfig: model=${model}, rat=${rat}`);

        const dbResp = await fetch('/db/band-db.json');
        const db = await dbResp.json();

        if (!db[model]) {
            bandContainer.innerHTML = `<p>${t('cellular.model_not_found', { model: model })}</p>`;
            return;
        }

        // Dual-CLM920 band-separation diagnostics: modem1 is free-roaming,
        // modem2 is always auto-restricted (by modem-band-watchdog.sh) to
        // whichever bands modem1 isn't currently using, to avoid the two
        // links desensing each other on the same LTE band. modem2's band
        // is therefore not user-editable - show why instead of a form.
        const isDualSecondary = currentVariant === "dual" && modemIndex === 1;
        // Bands currently in use, as chips. In NSA, stats.band is the NR band and
        // stats.lte_band the LTE anchor (the old label showed the NR band as "B78").
        const inUseChips = [];
        if (rat === "13") {
            if (stats.lte_band) inUseChips.push(`B${stats.lte_band}`);
            if (stats.band) inUseChips.push(`N${stats.band}`);
        } else if (rat === "11") {
            if (stats.band) inUseChips.push(`N${stats.band}`);
        } else if (stats.band) {
            inUseChips.push(`B${stats.band}`);
        }
        const bandHeader = (noteHtml) => `
            <div class="band-current">
                <div class="band-current-main">
                    <span class="band-current-label">${cellLabel('cellular.band_colon')}</span>
                    ${ratName(rat) ? `<span class="cell-rat-pill">${cellEsc(ratName(rat))}</span>` : ""}
                    ${inUseChips.length
                        ? inUseChips.map(b => `<span class="band-chip-current">${cellEsc(b)}</span>`).join("")
                        : `<span class="band-current-none">${t('cellular.not_connected')}</span>`}
                </div>
                ${noteHtml || ""}
            </div>`;

        if (isDualSecondary) {
            const reason = stats.band_note || t('cellular.band_auto_managed_generic');
            bandContainer.innerHTML = bandHeader(
                `<p class="band-restriction-note">${t('cellular.band_auto_managed', { reason: reason })}</p>`);
            return;
        }

        const modelData = db[model];
        let html = bandHeader(currentVariant === "dual"
            ? `<p class="band-restriction-note">${t('cellular.band_free_roaming')}</p>` : "");

        const renderSection = (title, bands, prefix) => {
            if (!bands || bands.length === 0) return "";

            let section = `<div class="band-section-title">${title}</div>`;
            section += `<div class="band-grid">`;
            bands.forEach(band => {
                section += `
                    <label class="band-pill">
                        <input type="checkbox" name="lock_band" value="${band}"><span class="band-pill-text">${prefix}${band}</span>
                    </label>`;
            });
            section += `</div>`;
            return `<div class="band-section">${section}</div>`;
        };

        if (rat === "7") {
            html += renderSection(t('cellular.lte_fdd'), modelData["LTE_FDD"], "B");
            html += renderSection(t('cellular.lte_tdd'), modelData["LTE_TDD"], "B");
        } else if (rat === "11") {
            html += renderSection(t('cellular.nr5g_sa_bands'), modelData["NR5G"], "N");
        } else if (rat === "13" && model === "RM500U") {
            // RM500U has no separate NSA band setting: the 5G NSA bands go through
            // "nr5g_band" and the LTE anchor through "lte_band". Only the 5G bands
            // are offered - a wrong anchor lock can drop the connection entirely,
            // so the modem keeps choosing the anchor itself.
            html += `<div class="band-info-note"><svg class="band-info-note-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg><span>${t('cellular.nsa_anchor_auto')}</span></div>`;
            html += renderSection(t('cellular.nr5g_nsa_bands'), modelData["NR5G"], "N");
        } else if (rat === "13") {
            html += renderSection(t('cellular.lte_fdd'), modelData["LTE_FDD"], "B");
            html += renderSection(t('cellular.lte_tdd'), modelData["LTE_TDD"], "B");
            html += renderSection(t('cellular.nr5g_nsa_bands'), modelData["NR5G"], "N");
        } else {
            bandContainer.innerHTML = `<p>${t('cellular.no_bands_available', { rat: rat })}</p>`;
            return;
        }

        html += `
            <div class="band-legend"><span class="band-legend-dot"></span>${t('cellular.band_in_use')}</div>
            <div class="band-action-container">
                <button type="button" class="btn-save band-primary-action" onclick="applyBandLock(${modemIndex})">${t('cellular.apply_band')}</button>
                <button type="button" class="band-secondary-action" onclick="selectAllBands(true, ${modemIndex})">${t('common.select_all')}</button>
                <button type="button" class="band-secondary-action" onclick="selectAllBands(false, ${modemIndex})">${t('common.clear_all')}</button>
            </div>
        `;

        const activeLteBands = [];
        const activeNrBands = [];

        if (rat === "13") {
            if (stats.lte_band) activeLteBands.push(String(stats.lte_band).trim());
            if (stats.band) activeNrBands.push(String(stats.band).trim());
        } else if (rat === "7") {
            if (stats.band) activeLteBands.push(String(stats.band).trim());
        } else if (rat === "11") {
            if (stats.band) activeNrBands.push(String(stats.band).trim());
        }

        console.log(`showBandConfig: activeLteBands=${JSON.stringify(activeLteBands)}, activeNrBands=${JSON.stringify(activeNrBands)}`);

        // Pre-select the bands the modem is configured to allow (AT+QNWPREFCFG,
        // Quectel only). null = unknown, fall back to selecting the in-use band.
        let configuredLteBands = null;
        let configuredNrBands = null;
        if (model.startsWith("RG255") || model === "RM500U") {
            try {
                const cfgResp = await fetch(`/cgi-bin/get_configured_bands.sh?rat=${encodeURIComponent(rat)}&model=${encodeURIComponent(model)}`, { cache: "no-store" });
                const cfg = await cfgResp.json();
                if (cfg.status === "success") {
                    const split = s => s ? String(s).split(':').map(b => b.trim()).filter(Boolean) : null;
                    configuredLteBands = split(cfg.lte);
                    // RM500U reports its NSA bands under nr5g_band (no nsa_nr5g_band)
                    configuredNrBands = split(rat === "13" ? (cfg.nsa_nr5g || cfg.nr5g) : cfg.nr5g);
                }
            } catch (e) {
                console.warn("showBandConfig: failed to read configured bands", e);
            }
        }
        console.log(`showBandConfig: configuredLteBands=${JSON.stringify(configuredLteBands)}, configuredNrBands=${JSON.stringify(configuredNrBands)}`);

        const tempDiv = document.createElement('div');
        tempDiv.innerHTML = html;

        tempDiv.querySelectorAll('.band-section-title').forEach(title => {
            const isNr = title.textContent.includes("5G");
            const activeSet = isNr ? activeNrBands : activeLteBands;
            const configuredSet = isNr ? configuredNrBands : configuredLteBands;
            const grid = title.nextElementSibling;
            if (grid) {
                grid.querySelectorAll('input[name="lock_band"]').forEach(cb => {
                    const inUse = activeSet.includes(cb.value);
                    cb.checked = configuredSet ? configuredSet.includes(cb.value) : inUse;
                    const pill = cb.closest('.band-pill');
                    if (pill && inUse) {
                        pill.classList.add('in-use');
                        pill.title = t('cellular.band_in_use');
                    }
                });
            }
        });

        bandContainer.innerHTML = "";
        while (tempDiv.firstChild) {
            bandContainer.appendChild(tempDiv.firstChild);
        }

    } catch (error) {
        console.error("UI Render Error:", error);
    }
}

function selectAllBands(checked, modemIndex = 0) {
    const bandContainer = document.getElementById(pid('cellularBand', modemIndex));
    if (!bandContainer) return;
    const checkbox = bandContainer.querySelectorAll('input[name="lock_band"]');
    checkbox.forEach(cb => cb.checked = checked);
}

async function applyBandLock(modemIndex = 0) {
    const bandContainer = document.getElementById(pid('cellularBand', modemIndex));
    const selectedBands = Array.from(bandContainer.querySelectorAll('input[name="lock_band"]:checked'))
        .map(cb => cb.value)
        .join(':');

    if (!selectedBands) {
        alert(t('cellular.select_one_band'));
        return;
    }

    const statsResp = await fetch(statsEndpoint(modemIndex), { cache: "no-store" });
    const stats = await statsResp.json();
    const rat = String(stats.rat).trim();

    const modelResp = await fetch('/modem_model', { cache: "no-store" });
    const model = (await modelResp.text()).trim();

    const is5G = bandContainer.innerText.includes('5G');
    let cmdType;
    if (!is5G) {
        cmdType = "lte_band";
    } else if (rat === "13" && !model.includes("RM500U")) {
        cmdType = "nsa_nr5g_band";
    } else {
        // RM500U sets its NSA bands with "nr5g_band" too
        cmdType = "nr5g_band";
    }

    let url = "/cgi-bin/set_band.sh";
    if (model.includes("RG255A")) {
        url = "/cgi-bin/rg255a_set_band.sh";
        console.log("RG255A detected, using rg255a_set_band.sh for band lock");
    } else if (model.includes("RM500U")) {
        url = "/cgi-bin/rm500u_set_band.sh";
        console.log("RM500U detected, using rm500u_set_band.sh for band lock");
    } else if (model.includes("A7908E") || model.includes("A7808E")) {
        url = "/cgi-bin/a7908e_set_band.sh";
        console.log("A7908E detected, using a7908e_set_band.sh for band lock");
    } else if (model.includes("SRM810")) {
        url = "/cgi-bin/srm810_set_band.sh";
        console.log("SRM810 detected, using srm810_set_band.sh for band lock");
    } else if (model.includes("CLM920")) {
        url = "/cgi-bin/clm920_set_band.sh";
        console.log("CLM920 detected, using clm920_set_band.sh for band lock");
    }

    if (confirm(t('cellular.confirm_lock_band', { type: cmdType, bands: selectedBands }))) {
        if (typeof showLoading === "function") showLoading(t('cellular.applying_band_lock'));

        try {
            const formData = new URLSearchParams();
            formData.append('type', cmdType);
            formData.append('bands', selectedBands);
            if (modemIndex) formData.append('modem', modemIndex);
            console.log(`Sending band lock request to ${url} with data:`, formData.toString());

            const response = await fetch(url, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded'
                },
                body: formData.toString()
            });

            if (!response.ok) {
                const errorBody = await response.text().catch(() => "No error details");
                throw new Error(`Server returned ${response.status} (${response.statusText}): ${errorBody}`);
            }

            const result = await response.json();

            if (result.status === "success") {
                // result.active is only the serving-cell band the modem landed on,
                // so report the full set of bands that was locked instead.
                const prefix = cmdType === "lte_band" ? "B" : "N";
                const lockedBands = selectedBands.split(':').map(b => prefix + b).join(', ');
                try {
                    // Wait for the modem to re-establish connection by polling LED and Ping
                    await checkAndRefresh(40, model, modemIndex);

                    // Update UI components (checkAndRefresh handles showBandConfig internally)
                    await getAutoConfig(modemIndex);
                    alert(t('cellular.band_lock_success', { active: lockedBands }));
                } catch (error) {
                    console.error("Post-lock refresh failed:", error);
                    alert(t('cellular.band_lock_success_unverified', { active: lockedBands }));
                } finally {
                    if (typeof hideLoading === "function") hideLoading();
                }
            } else {
                alert(t('cellular.modem_error', { message: result.message }));
                if (typeof hideLoading === "function") hideLoading();
            }
        } catch (error) {
            console.error("Band lock failed:", error);
            alert(t('common.error_prefix', { message: error.message }));
            if (typeof hideLoading === "function") hideLoading();
        }
    }
}

async function refreshCellular() {
    try {
        console.log("Forcing background JSON update...");

        const response = await fetch('/cgi-bin/get_lte_stats.sh');

        if (!response.ok) throw new Error("Failed to execute stats script");

        const data = await response.json();
        console.log("JSON file updated and retrieved:", data);

        return data;
    } catch (error) {
        console.error("Manual refresh failed:", error);
        return null;
    }
}

async function getAutoConfig(modemIndex = 0) {
    try {
        const resp = await fetch(statsEndpoint(modemIndex), {
            cache: "no-store"
        });

        if (!resp.ok) throw new Error("File not ready yet");

        let data = await resp.json();

        let html = "";
        let carrier = "";
        const auto = document.getElementById(pid("autoConfig", modemIndex));
        if (!auto) return;

        if (data.status === "configuring") {
            const fresh = await triggerLteStatsIfConfiguring("", modemIndex);
            if (fresh) data = fresh;
        }

        const MAX_RETRIES = 3;
        const RETRY_DELAY_MS = 3000;
        for (let attempt = 1; attempt <= MAX_RETRIES && !hasValidCellularData(data); attempt++) {
            console.log(`getAutoConfig: missing cellular data (operator/rat). Retry ${attempt}/${MAX_RETRIES}...`);
            await new Promise(r => setTimeout(r, RETRY_DELAY_MS));
            const fresh = await fetchLteStats("", modemIndex);
            if (fresh) data = fresh;
        }

        if (!hasValidCellularData(data)) {
            console.warn("getAutoConfig: cellular data still unavailable after retries.");

            // Fall back to manual configuration since modem_stats isn't populated
            const autoCheckbox = document.getElementById(pid("autoToggle", modemIndex));
            if (autoCheckbox && autoCheckbox.checked) {
                autoCheckbox.checked = false;
                toggleAutoConfig(modemIndex);
            }

            systemForcedManual[modemIndex] = true;
            startAutoAvailabilityWatcher(modemIndex);

            await populateCarrierOp(modemIndex);

            return;
        }

        if (data.operator && data.operator !== "No operator detected") {
            carrier = await getCarrier(data.operator);
        }

        const rat = ratName(data.rat);
        const provider = carrier || data.operator || t('cellular.not_connected');

        const sub = [];
        if (data.operator) sub.push(`${cellLabel('cellular.plmn_colon')} <span class="mono">${cellEsc(data.operator)}</span>`);
        if (data.mcc) sub.push(`${cellLabel('cellular.mcc_colon')} <span class="mono">${cellEsc(data.mcc)}</span>`);
        if (data.mnc) sub.push(`${cellLabel('cellular.mnc_colon')} <span class="mono">${cellEsc(data.mnc)}</span>`);

        const tiles = [];
        if (data.band) {
            if (rat === "4G") {
                tiles.push(cellTile('cellular.band_colon', `B${cellEsc(data.band)}`));
            } else if (rat === "5G") {
                tiles.push(cellTile('cellular.band_colon', `N${cellEsc(data.band)}`));
            } else if (rat === "5G-NSA") {
                tiles.push(cellTile('cellular.anchor_band_colon', `B${cellEsc(data.lte_band || "N/A")}`));
                tiles.push(cellTile('cellular.band_colon', `N${cellEsc(data.band)}`));
            }
        }

        const signal = [];
        if (data.rsrp) signal.push(cellSignalTile('cellular.receive_signal_colon', data.rsrp, "dBm", classifyReceivePower(data.rsrp, rat)));
        if (data.rsrq) signal.push(cellSignalTile('cellular.receive_quality_colon', data.rsrq, "dB", classifyReceiveQuality(data.rsrq, rat)));
        if (data.snr) signal.push(cellSignalTile('cellular.snr_colon', data.snr, "dB", classifySNR(data.snr)));

        html = `<div class="cell-panel">
            ${cellHero(provider, rat || t('cellular.not_connected'), sub.join(" · "))}
            ${(tiles.length || signal.length) ? `<div class="cell-tiles">${tiles.join("")}${signal.join("")}</div>` : ""}
        </div>`;
        auto.innerHTML = html;
    }
    catch (err) {
        console.error("Failed to establish connection:", err);
    }
}

function classifySNR(snr) {
    let result = "";
    snr = parseFloat(snr);

    if (snr >= 25 && snr <= 40) {
        result = t('cellular.excellent');
    }
    else if (snr >= 9 && snr <= 24) {
        result = t('cellular.good');
    }
    else if (snr >= -7 && snr <= 8) {
        result = t('cellular.fair');
    }
    else if (snr >= -40 && snr <= -9) {
        result = t('cellular.poor');
    }
    else {
        result = t('cellular.invalid_snr');
    }
    return result;
}

function classifyReceivePower(rsrp, band) {
    let result = "";
    rsrp = parseFloat(rsrp);

    if (band === "4G") {
        if (rsrp >= -68 && rsrp <= -44) {
            result = t('cellular.excellent');
        }
        else if (rsrp >= -93 && rsrp <= -69) {
            result = t('cellular.good');
        }
        else if (rsrp >= -117 && rsrp <= -94) {
            result = t('cellular.fair');
        }
        else if (rsrp >= -140 && rsrp <= -118) {
            result = t('cellular.poor');
        }
        else {
            result = t('cellular.invalid_rsrp_reading');
        }
    }
    else if (band === "5G" || band === "5G-NSA") {
        if (rsrp >= -62 && rsrp <= -31) {
            result = t('cellular.excellent');
        }
        else if (rsrp >= -94 && rsrp <= -63) {
            result = t('cellular.good');
        }
        else if (rsrp >= -126 && rsrp <= -95) {
            result = t('cellular.fair');
        }
        else if (rsrp >= -156 && rsrp <= -127) {
            result = t('cellular.poor');
        }
        else {
            result = t('cellular.invalid_rsrp_reading');
        }
    }
    else {
        result = t('cellular.invalid_rsrp');
    }
    return result;
}

function classifyReceiveQuality(rsrq, band) {
    let result = "";
    rsrq = parseFloat(rsrq);

    if (band === "4G") {
        if (rsrq >= -7 && rsrq <= -3) {
            result = t('cellular.excellent');
        }
        else if (rsrq >= -12 && rsrq <= -8) {
            result = t('cellular.good');
        }
        else if (rsrq >= -17 && rsrq <= -13) {
            result = t('cellular.fair');
        }
        else if (rsrq >= -20 && rsrq <= -18) {
            result = t('cellular.poor');
        }
        else {
            result = t('cellular.invalid_rsrq_reading');
        }
    }
    else if (band === "5G-NSA") {
        if (rsrq >= -6 && rsrq <= -3) {
            result = t('cellular.excellent');
        }
        else if (rsrq >= -10 && rsrq <= -7) {
            result = t('cellular.good');
        }
        else if (rsrq >= -14 && rsrq <= -11) {
            result = t('cellular.fair');
        }
        else if (rsrq >= -20 && rsrq <= -15) {
            result = t('cellular.poor');
        }
        else {
            result = t('cellular.invalid_rsrq_reading');
        }
    }
    else if (band === "5G") {
        if (rsrq >= 4 && rsrq <= 20) {
            result = t('cellular.excellent');
        }
        else if (rsrq >= -13 && rsrq <= 3) {
            result = t('cellular.good');
        }
        else if (rsrq >= -30 && rsrq <= -14) {
            result = t('cellular.fair');
        }
        else if (rsrq >= -43 && rsrq <= -31) {
            result = t('cellular.poor');
        }
        else {
            result = t('cellular.invalid_rsrq_reading');
        }
    }
    else {
        result = t('cellular.invalid_rsrq');
    }
    return result;
}

// PLMN (e.g. "50212") -> carrier name from db/apn-db.json. Returns "" when the
// code is not in the database instead of throwing - the old version threw on
// apnDB[mccmnc].carrier and blanked the whole Cellular Status section.
async function getCarrier(mccmnc) {
    try {
        const apnDB = await fetch('/db/apn-db.json').then(res => res.json());
        const entry = apnDB && apnDB[mccmnc];
        return (entry && entry.carrier) || "";
    } catch (e) {
        console.warn("getCarrier: lookup failed for", mccmnc, e);
        return "";
    }
}

async function getApn(carrier, band) {
    try {
        const apnDB = await fetch('/db/apn-db.json').then(res => res.json());

        const entry = Object.values(apnDB).find(
            e => e.carrier.toLowerCase() === carrier.toLowerCase()
        );

        if (!entry) {
            console.warn(`Carrier '${carrier}' not found.`);
            return null;
        }

        const apnInfo = entry.APNs[band];
        if (!apnInfo) {
            console.warn(`Band '${band}' not found for carrier '${carrier}'.`);
            return null;
        }
        console.log(apnInfo.apn);
        return apnInfo.apn;
    }
    catch (err) {
        console.error("Failed to get APN:", err);
        return null;
    }
}

async function loadCarrierByMCC(maxRetries = 5, modemIndex = 0) {
    let retries = 0;

    while (retries < maxRetries) {
        try {
            const resp = await fetch(statsEndpoint(modemIndex, true), { cache: "no-store" });
            if (!resp.ok) throw new Error("Stat file not found on server");
            const mccData = await resp.json();
            const mcc = mccData.mcc;

            if (!mcc) {
                throw new Error("MCC not found");
            }

            const apnDB = await fetch('/db/apn-db.json').then(res => res.json());

            const carriers = Object.entries(apnDB)
                .filter(([key, value]) => value.mcc === mcc)
                .map(([key, value]) => value.carrier);

            console.log(`Found carriers for MCC ${mcc}:`, carriers);
            return carriers;
        }
        catch (err) {
            retries++;
            console.warn(`loadCarrierByMCC attempt ${retries}/${maxRetries} failed:`, err.message);

            if (retries >= maxRetries) {
                console.error("Max retries reached. Failed to get carriers by MCC", err);
                return [];
            }

            console.log("loadCarrierByMCC: triggering stats refresh before retry...");
            await fetchLteStats("", modemIndex);

            const delay = Math.min(1000 * Math.pow(2, retries - 1), 5000);
            console.log(`Retrying in ${delay}ms...`);
            await new Promise(resolve => setTimeout(resolve, delay));
        }
    }
}

function showOthersOnly(select) {
    select.innerHTML = "";

    const noOpt = document.createElement("option");
    noOpt.value = "";
    noOpt.text = t('cellular.no_operators_found');
    noOpt.disabled = true;
    select.add(noOpt);

    const othersOpt = document.createElement("option");
    othersOpt.value = "others";
    othersOpt.text = t('cellular.others_manual');
    select.add(othersOpt);

    select.value = "others";
}

async function populateCarrierOp(modemIndex = 0) {
    const select = document.getElementById(pid("lteApn", modemIndex));
    if (!select) return;

    // Show something immediately instead of leaving the dropdown blank
    // while loadCarrierByMCC() retries in the background - and make sure
    // manual entry is selectable right away rather than only after
    // detection exhausts its retries (which can take several seconds).
    select.innerHTML = "";
    const loadingOpt = document.createElement("option");
    loadingOpt.value = "";
    loadingOpt.text = t('cellular.detecting_operators');
    loadingOpt.disabled = true;
    select.add(loadingOpt);

    const earlyOthersOpt = document.createElement("option");
    earlyOthersOpt.value = "others";
    earlyOthersOpt.text = t('cellular.others_manual');
    select.add(earlyOthersOpt);

    try {
        const statsResp = await fetch(statsEndpoint(modemIndex), { cache: "no-store" });
        if (!statsResp.ok) throw new Error(`modem_stats returned ${statsResp.status}`);
        const stats = await statsResp.json();

        let currentCarrier = "";
        if (stats.operator && stats.operator !== "No operator detected") {
            try {
                currentCarrier = await getCarrier(stats.operator);
            } catch (e) {
                console.warn("populateCarrierOp: could not resolve carrier for operator", stats.operator, e);
            }
        }

        const carriers = await loadCarrierByMCC(5, modemIndex);

        if (!carriers.length) {
            showOthersOnly(select);
            toggleAdvancedConfig(modemIndex);
        } else {
            select.innerHTML = "";
            let matched = false;
            carriers.forEach(carrier => {
                const opt = document.createElement("option");
                opt.value = carrier;
                opt.text = carrier;
                if (currentCarrier && carrier === currentCarrier) {
                    opt.selected = true;
                    matched = true;
                }
                select.add(opt);
            });

            const othersOpt = document.createElement("option");
            othersOpt.value = "others";
            othersOpt.text = t('cellular.others_manual');
            if (!matched) othersOpt.selected = true;
            select.add(othersOpt);

            toggleAdvancedConfig(modemIndex);
        }

        // Pre-select band
        if (stats.band) {
            const bandSelect = document.getElementById(pid("lteBand", modemIndex));
            if (bandSelect) {
                for (const opt of bandSelect.options) {
                    if (
                        opt.value === stats.band ||
                        opt.value === `B${stats.band}` ||
                        opt.value.replace(/[^0-9]/g, "") === stats.band
                    ) {
                        opt.selected = true;
                        bandSelect.dispatchEvent(new Event("change"));
                        break;
                    }
                }
            }
        }

        // Pre-select SIM slot
        if (stats.curSlot) {
            const simSelect = document.getElementById(pid("simSlot", modemIndex));
            if (simSelect) {
                for (const opt of simSelect.options) {
                    if (opt.value === String(stats.curSlot)) {
                        opt.selected = true;
                        simSelect.dispatchEvent(new Event("change"));
                        break;
                    }
                }
            }
        }
    } catch (err) {
        console.error("populateCarrierOp failed, defaulting to manual entry:", err);
        showOthersOnly(select);
        toggleAdvancedConfig(modemIndex);
    }
}

function toggleAdvancedConfig(modemIndex = 0) {
    const dropdown = document.getElementById(pid("lteApn", modemIndex));
    const textbox = document.getElementById(pid("advanced", modemIndex));
    if (!dropdown || !textbox) return;

    if (dropdown.value === "others") {
        textbox.style.display = "block";
    }
    else {
        textbox.style.display = "none";
    }
}

function toggleAutoConfig(modemIndex = 0) {
    const checkbox = document.getElementById(pid("autoToggle", modemIndex));
    const autoConfig = document.getElementById(pid("autoConfig", modemIndex));
    const manualConfig = document.getElementById(pid("manualConfig", modemIndex));
    const button = document.getElementById(pid("lteSave", modemIndex));

    if (checkbox.checked) {
        autoConfig.style.display = "block";
        manualConfig.style.display = "none";
        button.style.display = "none";
    }
    else {
        autoConfig.style.display = "none";
        manualConfig.style.display = "block";
        button.style.display = "inline-block";
    }
}

function showLoading(message) {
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
