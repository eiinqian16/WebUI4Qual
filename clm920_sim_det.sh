#!/bin/sh

# Minimal single-SIM ICCID detection for CLM920. Each CLM920 unit is
# single-SIM, so on the dual-modem variant modem 0's SIM is "slot 1" and
# modem 1's SIM is "slot 2" - matching the /tmp/modem_iccid_<slot> naming
# that prodinfo.sh and the other *_get_lte_stats.sh scripts read (SUFFIX
# "" -> slot 1, "_1" -> slot 2), not the raw SUFFIX string. Caches the
# result to /tmp/modem_iccid_<slot> in the same shape other modules use.
# cgi-bin/clm920_get_lte_stats.sh currently queries ICCID live via
# AT+ICCID rather than reading this cache, so this script is
# non-critical to normal operation - it's boot-time diagnostics only.

MODEM_DEV="${1:-/dev/ttyUSB2}"
SUFFIX="$2"
SLOT=1
[ "$SUFFIX" = "_1" ] && SLOT=2
ICCID_FILE_1="/tmp/modem_iccid_${SLOT}"
LOG_FILE="/tmp/sim_det${SUFFIX}.log"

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

log "Detecting SIM $SLOT ICCID via AT+ICCID..."
resp=$(at_cmd "AT+ICCID" 3)
iccid=$(echo "$resp" | grep '+ICCID:' | awk '{print $2}' | tr -d '\r\n ')

if [ -n "$iccid" ]; then
    log "SIM $SLOT ICCID: $iccid"
    echo "{\"iccid\":\"$iccid\"}" > "$ICCID_FILE_1"
else
    log "No SIM detected in slot $SLOT"
    echo '{"iccid":""}' > "$ICCID_FILE_1"
fi
