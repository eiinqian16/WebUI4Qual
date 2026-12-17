let otaPollTimer = null;

function otaSessionID() {
    return sessionStorage.getItem("sessionID") || "";
}

// Parse ota.cgi output, turning an empty / non-JSON body into a readable
// error instead of "SyntaxError: Unexpected end of JSON input".
function otaParseResponse(res) {
    return res.text().then(text => {
        if (!text.trim()) {
            throw new Error(`empty response from ota.cgi (HTTP ${res.status})`);
        }
        try {
            return JSON.parse(text);
        } catch (e) {
            throw new Error(`invalid response from ota.cgi (HTTP ${res.status}): ${text.trim().slice(0, 120)}`);
        }
    });
}

function otaCgiGet(action) {
    return fetch('/cgi-bin/ota.cgi?action=' + action + '&session_id=' + encodeURIComponent(otaSessionID()), { cache: 'no-store' })
        .then(otaParseResponse);
}

function otaCgiPost(action) {
    return fetch('/cgi-bin/ota.cgi', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'action=' + action + '&session_id=' + encodeURIComponent(otaSessionID())
    }).then(otaParseResponse);
}

// Status line next to "Check for Updates"; state picks the colour
// (info | success | available | error) via #otaStatusMessage[data-state].
function setOtaStatus(text, state) {
    const el = document.getElementById("otaStatusMessage");
    el.textContent = text || "";
    if (text && state) el.setAttribute("data-state", state);
    else el.removeAttribute("data-state");
}

function setOtaProgress(label, percent) {
    document.getElementById("otaProgressLabel").textContent = label;
    document.getElementById("otaProgressPercent").textContent = (percent == null) ? "" : percent + "%";
    document.getElementById("otaProgressBar").style.width = (percent || 0) + "%";
}

function setOtaChecking(busy) {
    const btn = document.getElementById("otaCheckButton");
    if (btn) btn.disabled = busy;
}

// Called every time the Firmware Upgrade section loads - shows the current
// version and resets the page to its idle state. Does NOT itself trigger a
// manifest fetch; that only happens when the user clicks "Check for Updates".
function initFirmwareUpdatePage() {
    document.getElementById("otaAvailableBox").classList.add("hidden");
    document.getElementById("otaProgressBox").classList.add("hidden");
    setOtaStatus("");

    otaCgiGet('status').then(data => {
        if (data && data.current) {
            document.getElementById("otaCurrentVersion").textContent = data.current;
        }
        // An update already found (e.g. by the background check after login,
        // see index.js) is shown straight away - no need to click Check again.
        if (data && data.phase === 'available') {
            showAvailableUpdate(data);
        }
    }).catch(() => {});
}

function showAvailableUpdate(data) {
    setOtaStatus(t('firmware.ota_available', { version: data.latest }), "available");
    document.getElementById("otaLatestVersion").textContent = data.latest || "";
    document.getElementById("otaChangelog").textContent = data.changelog || "";
    document.getElementById("otaSize").textContent = data.size ? formatBytes(data.size) : "-";
    document.getElementById("otaAvailableBox").classList.remove("hidden");
}

function checkForUpdates() {
    setOtaStatus(t('firmware.ota_checking'), "info");
    setOtaChecking(true);
    document.getElementById("otaAvailableBox").classList.add("hidden");

    otaCgiGet('check').then(data => {
        if (!data || data.phase === 'error') {
            setOtaStatus(t('common.error_prefix', { message: (data && data.error) || t('common.unknown') }), "error");
            return;
        }

        if (data.current) document.getElementById("otaCurrentVersion").textContent = data.current;

        if (data.phase === 'up_to_date') {
            setOtaStatus(t('firmware.ota_up_to_date'), "success");
            return;
        }

        if (data.phase === 'available') {
            showAvailableUpdate(data);
        }
    }).catch(err => {
        setOtaStatus(t('common.error_prefix', { message: err.message || err }), "error");
    }).finally(() => setOtaChecking(false));
}

function formatBytes(bytes) {
    if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
    if (bytes >= 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return bytes + ' B';
}

// Starts the background download+validate (clourney-ota download), then
// polls status every 1.5s for progress until it reaches "ready" (shows the
// install confirm dialog) or "error".
function downloadAndInstall() {
    document.getElementById("otaAvailableBox").classList.add("hidden");
    document.getElementById("otaProgressBox").classList.remove("hidden");
    setOtaStatus("");
    setOtaChecking(true);
    setOtaProgress(t('firmware.ota_downloading'), 0);

    otaCgiPost('download').then(() => {
        otaPollTimer = setInterval(pollOtaStatus, 1500);
    }).catch(err => {
        document.getElementById("otaProgressBox").classList.add("hidden");
        setOtaChecking(false);
        setOtaStatus(t('common.error_prefix', { message: err.message || err }), "error");
    });
}

function pollOtaStatus() {
    otaCgiGet('status').then(data => {
        if (!data) return;

        if (data.phase === 'downloading') {
            setOtaProgress(t('firmware.ota_downloading'), data.percent || 0);
        } else if (data.phase === 'verifying') {
            setOtaProgress(t('firmware.ota_verifying'), 100);
        } else if (data.phase === 'ready') {
            clearInterval(otaPollTimer);
            document.getElementById("otaProgressBox").classList.add("hidden");
            setOtaChecking(false);
            document.getElementById("otaConfirmPopup").classList.remove("hidden");
        } else if (data.phase === 'error') {
            clearInterval(otaPollTimer);
            document.getElementById("otaProgressBox").classList.add("hidden");
            setOtaChecking(false);
            setOtaStatus(t('common.error_prefix', { message: data.error }), "error");
        }
    }).catch(() => {});
}

function closeOtaConfirmPopup() {
    document.getElementById("otaConfirmPopup").classList.add("hidden");
}

// Mirrors confirmUpgrade()'s handling: sysupgrade tears down networking as
// part of flashing, so the fetch failing is the expected outcome, not an
// error - same reboot-in-progress messaging as the manual-upload flow.
function confirmOtaInstall() {
    closeOtaConfirmPopup();
    showLoading(t('firmware.flashing'));

    otaCgiPost('install')
        .then(data => {
            hideLoading();
            // Refused before flashing (no validated image, sysupgrade --test
            // failed, ...) - say so instead of "upgrade in progress"
            if (data && data.phase === "error") {
                alert(t('common.error_generic') + (data.error ? "\n" + data.error : ""));
                return;
            }
            alert(t('firmware.upgrade_in_progress'));
            location.reload();
        })
        .catch(err => {
            console.warn("Fetch failed after triggering OTA install (expected if the device is now rebooting):", err);
            hideLoading();
            alert(t('firmware.upgrade_in_progress'));
            location.reload();
        });
}

function uploadFirmware() {
    const fileInput = document.getElementById("fwFile");
    // Check before showing the overlay - it was left up forever when no file was chosen
    if (!fileInput.files.length) {
        alert(t('restore.no_file_selected'));
        return;
    }
    showLoading();

    const file = fileInput.files[0];

    fetch("/cgi-bin/upload_fw.sh", {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: file
    })
    .then(res => res.json())
    .then(data => {
        hideLoading();
        document.getElementById("status").textContent = data.status;
        document.getElementById("md5sum").textContent = data.md5;
        document.getElementById("sha256sum").textContent = data.sha256;
        document.getElementById("popup").classList.remove("hidden");
    })
    .catch(err => {
        alert(t('restore.upload_failed', { error: err }))
        hideLoading();
    });
}

function confirmUpgrade() {
    showLoading();
    fetch("/cgi-bin/upgrade_fw.sh", { method: "POST" })
    .then(res => res.text())
    .then(txt => {
        alert(txt);
        location.reload();
    })
    .catch(err => {
        // sysupgrade tears down networking as part of flashing the image, so the
        // browser sees this request fail even when the upgrade succeeds - that's
        // expected, not an error. The device is rebooting; the user has to
        // manually reconnect once it's back (this page can't reliably detect
        // that on its own across a full firmware reboot - IP/route state on the
        // client side can't be counted on to settle in time for a background poll).
        console.warn("Fetch failed after triggering firmware upgrade (expected if the device is now rebooting):", err);
        hideLoading();
        alert(t('firmware.upgrade_in_progress'));
        location.reload();
    });
    closePopup();
}

// Shows the chosen image name in the manual-upload drop area.
function showFirmwareFileName(input) {
    const nameEl = document.getElementById("fwFileName");
    const box = input && input.closest(".br-file");
    if (!nameEl) return;
    if (input.files && input.files.length) {
        nameEl.textContent = input.files[0].name;
        nameEl.removeAttribute("data-i18n");
        if (box) box.classList.add("has-file");
    } else {
        nameEl.setAttribute("data-i18n", "firmware.file_hint");
        nameEl.textContent = t("firmware.file_hint");
        if (box) box.classList.remove("has-file");
    }
}

function closePopup() {
    document.getElementById("popup").classList.add("hidden");
}

function uploadBle() {
    showLoading();
    const fileInput = document.getElementById("bleFile");
    if (!fileInput.files.length) {
        alert(t('restore.no_file_selected'));
        hideLoading();
        return;
    }

    const file = fileInput.files[0];

    fetch("/cgi-bin/upload_ble.sh", {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: file
    })
    .then(res => res.json())
    .then(data => {
        hideLoading();
        if (data.error) {
            alert(t('restore.upload_failed', { error: data.error }));
            return;
        }
        document.getElementById("bleStatus").textContent = data.status;
        document.getElementById("bleMd5sum").textContent = data.md5;
        document.getElementById("bleSha256sum").textContent = data.sha256;
        document.getElementById("blePopup").classList.remove("hidden");
    })
    .catch(err => {
        alert(t('restore.upload_failed', { error: err }))
        hideLoading();
    });
}

function confirmBleUpgrade() {
    closeBlePopup();
    showLoading(t('firmware.ble_flashing'));
    fetch("/cgi-bin/flash_ble.sh", { method: "POST" })
    .then(res => res.json())
    .then(data => {
        hideLoading();
        if (data.status === "success") {
            alert(t('firmware.ble_upgrade_success'));
        } else {
            alert(t('firmware.ble_upgrade_failed', { error: data.message || t('common.unknown') }));
        }
        location.reload();
    })
    .catch(err => {
        hideLoading();
        alert(t('firmware.ble_upgrade_failed', { error: err }));
        location.reload();
    });
}

function closeBlePopup() {
    document.getElementById("blePopup").classList.add("hidden");
}

function showLoading(message) {
    if (message === undefined) message = t('firmware.flashing');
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