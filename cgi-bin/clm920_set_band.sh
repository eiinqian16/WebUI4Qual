#!/bin/sh

# Set the correct content type for WebUI
echo "Content-Type: application/json"
echo ""

# Read the POST data
read INPUT

# Parse parameters
bands=$(echo "$INPUT" | grep -o 'bands=[^&]*' | cut -d= -f2 | sed 's/%3A/:/g' | tr -d '\r\n ')
modem_idx=$(echo "$INPUT" | grep -o 'modem=[^&]*' | cut -d= -f2 | tr -d '\r\n ')

. /usr/lib/modem-common.sh

if [ "$modem_idx" = "1" ]; then
    MODEM_DEV="/dev/ttyUSB4"
    STATS_FILE="/tmp/lte_stats_1"
else
    MODEM_DEV="/dev/ttyUSB2"
    STATS_FILE="/tmp/lte_stats"
fi

# Routes through send_at_locked() so this participates in the same
# per-port lock as cdc-ether-defer and modem-band-watchdog.sh, instead of
# the old per-script /tmp/modem_<dev>.lock.
at_cmd() {
    local cmd="$1"
    local timeout="${2:-3}"
    send_at_locked "$MODEM_DEV" "$cmd" $((timeout * 1000))
}

# modem2 (secondary) is always auto-restricted by modem-band-watchdog.sh
# to the hardware's full LTE capability minus whatever band modem1 is
# camped on. Letting the UI push its own AT*BAND on top of that would
# just get overwritten the next time modem1's band changes (or race with
# the watchdog mid-write), so manual band locking is only offered for
# modem1 here - modem2's band selection is diagnostic/read-only.
if [ "$modem_idx" = "1" ]; then
    echo "{\"status\":\"error\", \"message\":\"Manual band control is disabled on modem2: it is automatically kept off modem1's current band to avoid RF desense. See the band diagnostics panel.\"}"
    exit 1
fi

if [ -z "$bands" ]; then
    echo "{\"status\":\"error\", \"message\":\"No bands selected\"}"
    exit 1
fi

masks=$(echo "$bands" | awk -F':' '
BEGIN {
    fdd[1] = 1; fdd[3] = 4; fdd[4] = 8; fdd[7] = 64; fdd[17] = 65536; fdd[20] = 524288; fdd[28] = 134217728;
    tdd[34] = 2; tdd[38] = 32; tdd[39] = 64; tdd[40] = 128; tdd[41] = 256;
    fdd_mask = 0; tdd_mask = 0; matched = 0;
}
{
    for (i = 1; i <= NF; i++) {
        b = $i; gsub(/[^0-9]/, "", b);
        if (b in fdd) { fdd_mask += fdd[b]; matched++; }
        else if (b in tdd) { tdd_mask += tdd[b]; matched++; }
    }
    printf "%d %d %d", fdd_mask, tdd_mask, matched
}')

fdd_mask=$(echo "$masks" | awk '{print $1}')
tdd_mask=$(echo "$masks" | awk '{print $2}')
matched=$(echo "$masks" | awk '{print $3}')

if [ -z "$matched" ] || [ "$matched" -eq 0 ]; then
    echo "{\"status\":\"error\", \"message\":\"No supported CLM920 bands in selection: $bands\"}"
    exit 1
fi

COMMAND="AT*BAND=5,0,0,$tdd_mask,$fdd_mask,2,4,0"
resp=$(at_cmd "$COMMAND" 3)

if echo "$resp" | grep -q "OK"; then
    if [ -f "$STATS_FILE" ]; then
        model=$(cat /tmp/modem_model 2>/dev/null)
        [ -z "$model" ] && model="CLM920"
        echo "{\"status\":\"configuring\",\"model\":\"$model\"}" > "$STATS_FILE"
    fi

    echo "{\"status\":\"success\", \"active\":\"$bands\", \"message\":\"Band lock applied. Module is resetting to apply the new band restriction.\"}"
else
    err_detail=$(echo "$resp" | tr -d '\r\n' | sed 's/"/\\"/g')
    echo "{\"status\":\"error\", \"message\":\"Modem Rejected: $err_detail\"}"
fi
