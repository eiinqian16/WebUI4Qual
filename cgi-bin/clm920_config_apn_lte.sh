#!/bin/sh

echo "Content-type: text/plain"
echo ""

read INPUT

extract_value() {
     echo "$INPUT" | awk -v key="$1" 'BEGIN{FS="&"} {
        for (i=1; i<=NF; i++) {
            split($i, arr, "=");
            if (arr[1] == key) {
                gsub(/%2F/, "/", arr[2]);
                gsub(/%3A/, ":", arr[2]);
                print arr[2];
            }
        }
    }'
}

MODEM_IDX=$(extract_value "modem")

if [ "$MODEM_IDX" = "1" ]; then
    MODEM_DEV="/dev/ttyUSB4"
    STATUS_FILE="/tmp/lte_stats_1"
    WAN_SECTION="wanb"
    DEFAULT_IFACE="usb1"
    LOG_FILE="/tmp/clm920_config_1.log"
else
    MODEM_DEV="/dev/ttyUSB2"
    STATUS_FILE="/tmp/lte_stats"
    WAN_SECTION="wan"
    DEFAULT_IFACE="usb0"
    LOG_FILE="/tmp/clm920_config.log"
fi

if [ -z "$MODEM_DEV" ]; then
    echo '{"error":"No modem found"}'
    exit 1
fi

. /usr/lib/modem-common.sh

log() {
    echo "[$(date '+%Y-%m-%d %H:%M:%S')] $1" >> "$LOG_FILE"
}

at_cmd() {
    local cmd="$1"
    local timeout="${2:-2}"
    send_at_locked "$MODEM_DEV" "$cmd" $((timeout * 1000))
}

proto=$(extract_value "proto")
apn=$(extract_value "apn")
slot=$(extract_value "slot")
service=$(extract_value "service")

proto=${proto:-""}
apn=${apn:-""}
slot=${slot:-""}
service=${service:-""}

check_internet() {
    local target_iface=$(get_iface)
    [ -n "$target_iface" ] && ping -I "$target_iface" -c 1 -W 5 8.8.8.8 >/dev/null 2>&1 && return 0
    ping -c 1 -W 5 8.8.8.8 >/dev/null 2>&1
}

is_pdp_active() {
    local resp=$(at_cmd "AT+CGACT?" 3)
    echo "$resp" | grep -q "+CGACT: 1,1"
}

# CLM920 is single-SIM in this build; slot switching is not wired up yet.
set_sim_slot() {
    log "SIM slot switching requested (slot=$1) but not supported on this CLM920 build; ignoring."
}

set_mode_pref() {
    local pref="$1"
    [ -z "$pref" ] && return 0

    # AT^MODECONFIG: 2=Automatic, 38=LTE only (no 5G on CLM920)
    local cmd_val=2
    [ "$pref" = "lte" ] && cmd_val=38

    log "Setting mode preference to $pref (AT^MODECONFIG=$cmd_val)"
    local resp=$(at_cmd "AT^MODECONFIG=$cmd_val" 3)
    if echo "$resp" | grep -q "OK"; then
        log "Mode preference set successfully"
        return 0
    else
        log "Error: Failed to set mode preference. Response: $resp"
        return 1
    fi
}

set_data_call() {
    log "Activating PDP context 1"
    enable_pdp
}

disable_data_call() {
    log "Deactivating PDP context 1"
    at_cmd 'AT+CGACT=0,1' 3
}

set_pdp_context() {
    local apn="$1"
    log "Configuring PDP Context 1 with APN: $apn"
    local resp=$(at_cmd "AT+CGDCONT=1,\"IPV4V6\",\"${apn}\"")

    if echo "$resp" | grep -q "OK"; then
        log "PDP Context configured successfully"
        echo '{"set_pdp_context_result":"OK"}'
        return 0
    else
        log "Error: PDP Context configuration failed. Response: $resp"
        echo '{"set_pdp_context_error":"PDP config failed"}'
        echo "$resp"
        return 1
    fi
}

enable_pdp() {
    local resp=$(at_cmd 'AT+CGACT=1,1' 5)

    if echo "$resp" | grep -q "OK"; then
        return 0
    else
        echo '{"enable_pdp_error":"PDP config failed"}'
        echo "$resp"
        return 1
    fi
}

get_iface() {
    if [ "$MODEM_IDX" = "1" ]; then
        [ -d "/sys/class/net/$DEFAULT_IFACE" ] && echo "$DEFAULT_IFACE"
        return
    fi

    local iface=$(ls -d /sys/class/net/usb* 2>/dev/null | head -n 1 | xargs basename 2>/dev/null)
    [ -z "$iface" ] && iface=$(ls -d /sys/class/net/wwan* 2>/dev/null | head -n 1 | xargs basename 2>/dev/null)
    echo "$iface"
}

setup_iface() {
    local iface=$(get_iface)
    if [ -z "$iface" ]; then
        log "Error: Could not find network interface for modem"
        echo '{"error":"Network interface not found"}'
        return 1
    fi

    log "Configuring OpenWrt interface '$WAN_SECTION' on device $iface"
    if [ -z "$(uci get network.$WAN_SECTION 2>/dev/null)" ]; then
        uci set network.$WAN_SECTION=interface
    fi

    uci set network.$WAN_SECTION.device="$iface"
    uci set network.$WAN_SECTION.proto="dhcp"
    uci commit network
    /etc/init.d/network restart
    echo '{"status":"success","iface":"'$iface'"}'
}

#main
log "Starting CLM920 APN configuration ($MODEM_DEV)"

# Immediately set status to configuring before any AT commands are sent
model=$(cat /tmp/modem_model 2>/dev/null)
[ -z "$model" ] && model="CLM920"
echo "{\"status\":\"configuring\",\"model\":\"$model\"}" > "$STATUS_FILE"

disable_data_call

if [ -n "$slot" ]; then
    set_sim_slot "$slot"
fi

if [ -n "$service" ]; then
    set_mode_pref "$service"
    sleep 1
fi

if ! set_pdp_context "$apn"; then
    log "Critical Error: PDP Context setup failed. Exiting configuration."
    echo '{"error":"Failed to set PDP context"}'
    exit 1
fi

if ! set_data_call; then
    log "Warning: Data call activation returned error, attempting interface setup anyway"
fi

#setup_iface

# Post-configuration internet verification and recovery
log "Verifying internet connection..."
sleep 10

if ! check_internet; then
    log "No internet connection detected. Checking PDP status..."
    if ! is_pdp_active; then
        log "PDP Context is not active. Enabling PDP context..."
        enable_pdp
        sleep 2
    fi
    log "Recycling data call..."
    disable_data_call
    sleep 2
    set_data_call
    /etc/init.d/network restart
fi
