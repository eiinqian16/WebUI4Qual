// Reboot helper utilities
window.waitForReboot = function() {
    if (typeof showLoading === 'function') {
        showLoading("System is restarting. Please wait...");
    }
    setTimeout(function() {
        window.location.reload();
    }, 6000);
};

window.checkDeviceReboot = function() {
    setTimeout(function() {
        window.location.reload();
    }, 5000);
};
