// Reset and reboot both end with the router dropping off the network, so a
// failed fetch after confirming is expected, not an error: treat it as
// "in progress" and wait for the device to come back.
function resetBoard() {
    const statusText = document.getElementById("reset-status") || document.getElementById("status");

    if (!confirm(t('system.confirm_factory_reset'))) return;

    showLoading(t('system.reset_in_progress') || "Resetting...");
    fetch('/cgi-bin/reset.sh', { method: "POST" })
        .then(response => {
            if (!response.ok) throw new Error('HTTP ' + response.status);
            statusText.innerText = t('system.reset_triggered');
            waitForDeviceAndReload();
        })
        .catch(error => {
            if (error instanceof TypeError) {
                // network error: the reset script took the router down mid-request
                statusText.innerText = t('system.reset_triggered');
                waitForDeviceAndReload();
            } else {
                hideLoading();
                statusText.innerText = t('system.reset_failed');
            }
        });
}

function rebootBoard() {
    const statusText = document.getElementById("reboot-status") || document.getElementById("status");

    if (!confirm(t('system.confirm_reboot'))) return;

    showLoading(t('system.reboot_in_progress') || "Rebooting...");
    fetch('/cgi-bin/reboot.sh', { method: "POST" })
        .then(response => {
            if (!response.ok) throw new Error('HTTP ' + response.status);
            statusText.innerText = t('system.reboot_triggered');
            waitForDeviceAndReload();
        })
        .catch(error => {
            if (error instanceof TypeError) {
                statusText.innerText = t('system.reboot_triggered');
                waitForDeviceAndReload();
            } else {
                hideLoading();
                statusText.innerText = t('system.reboot_failed');
            }
        });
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

// Polls until the router has gone down and come back, then reloads (the old
// session is gone after a reboot, so the reload lands on the login page).
// Named differently from wireless.js checkDeviceReboot(), which is also a
// global and overrode this one once the Wi-Fi page had been opened.
function waitForDeviceAndReload() {
    const POLL_MS = 3000;
    const MAX_WAIT_MS = 5 * 60 * 1000;
    const ASSUME_DOWN_AFTER_MS = 30000; // reboot can start before our first poll fails
    const started = Date.now();
    let seenDown = false;

    function poll() {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 2500);
        fetch('/cgi-bin/check_session.sh?_=' + Date.now(), { cache: 'no-store', signal: controller.signal })
            .then(response => {
                clearTimeout(timer);
                if (!response.ok) throw new Error("not ready");
                const elapsed = Date.now() - started;
                if (seenDown || elapsed > ASSUME_DOWN_AFTER_MS) {
                    hideLoading();
                    location.reload();
                    return;
                }
                setTimeout(poll, POLL_MS); // still up - reboot has not started yet
            })
            .catch(() => {
                clearTimeout(timer);
                seenDown = true;
                if (Date.now() - started > MAX_WAIT_MS) {
                    hideLoading();
                    alert(t('wireless.reboot_timeout'));
                    return;
                }
                setTimeout(poll, POLL_MS);
            });
    }

    setTimeout(poll, POLL_MS);
}
