#!/bin/sh

# Boot-time gate for CLM920. Confirmed on real hardware: the module's USB
# composite mode is controlled by AT+USBCFG (not documented in the AT
# manual we were given), and switching it requires a full board reboot -
# AT+CFUN=1,1 (modem-only reset) is NOT sufficient to apply a USBCFG change.
#
# This must run before any other CLM920 script (sim_det, auto_config,
# get_lte_stats), since those all assume an ECM (cdc_ether) network
# interface. If the module isn't already in ECM mode, this script sets it
# and reboots the whole board - exit code 99 signals bootup_ini_v2.sh to
# stop this boot pass rather than racing the rest of the sequence against
# the imminent restart. A persistent flag guards against a reboot loop if
# the fix doesn't stick.

MODEM_DEV="${1:-/dev/ttyUSB2}"
SUFFIX="$2"
TARGET_USBCFG="4E3CE"
LOG_FILE="/tmp/clm920_usbcfg_check${SUFFIX}.log"
REBOOT_GUARD="/etc/clm920_usbcfg_reboot_attempted${SUFFIX}"

log() {
    echo "[$(date '+%Y-%m-%d %H:%M:%S')] $1" | tee -a "$LOG_FILE"
}

at_cmd() {
    local cmd="$1"
    local timeout="${2:-3}"
    local response=""

    [ -c "$MODEM_DEV" ] || return 1

    exec 3<> "$MODEM_DEV" 2>/dev/null || return 1
    printf "%s\r\n" "$cmd" >&3
    response=$(timeout "$timeout" cat <&3 2>/dev/null | tr -d '\r')
    exec 3>&-

    echo "$response"
    return 0
}

log "Checking CLM920 USB composite mode (AT+USBCFG?)..."
resp=$(at_cmd "AT+USBCFG?" 3)
current=$(echo "$resp" | grep '+USBCFG:' | awk -F':' '{print $2}' | tr -d '\r\n ')

if [ -z "$current" ]; then
    log "WARNING: No response to AT+USBCFG? (modem not ready or command unsupported). Skipping check for this boot."
    exit 0
fi

if [ "$current" = "$TARGET_USBCFG" ]; then
    log "USB mode is already $TARGET_USBCFG (ECM). Continuing boot."
    rm -f "$REBOOT_GUARD"
    exit 0
fi

log "USB mode is '$current', expected '$TARGET_USBCFG' (ECM)."

if [ -f "$REBOOT_GUARD" ]; then
    log "ERROR: Already rebooted once to fix USB mode and it is still '$current'. Not rebooting again - the module needs manual investigation."
    exit 1
fi

log "Setting AT+USBCFG=$TARGET_USBCFG..."
at_cmd "AT+USBCFG=$TARGET_USBCFG" 3

touch "$REBOOT_GUARD"
sync
log "USB mode set. A full board reboot is required to apply it (AT+CFUN=1,1 is not sufficient). Rebooting now..."
reboot
exit 99
