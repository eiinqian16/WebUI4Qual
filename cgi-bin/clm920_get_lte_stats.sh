#!/bin/sh

echo "Content-Type: application/json"
echo ""

if [ -n "$1" ]; then
    MODEM_IDX=""
    [ "$2" = "_1" ] && MODEM_IDX="1"
else
    MODEM_IDX=$(echo "$QUERY_STRING" | tr '&' '\n' | sed -n 's/^modem=//p' | head -n1)
fi

if [ "$MODEM_IDX" = "1" ]; then
    STATUS_FILE="/tmp/lte_stats_1"
    STATS_LINK="/www/webUI/modem_stats_1"
    MODEM_DEV="${1:-/dev/ttyUSB4}"
    LOG_FILE="/tmp/lte_stats_1.log"
else
    STATUS_FILE="/tmp/lte_stats"
    STATS_LINK="/www/webUI/modem_stats"
    MODEM_DEV="${1:-/dev/ttyUSB2}"
    LOG_FILE="/tmp/lte_stats.log"
fi

. /usr/lib/modem-common.sh

log() {
    local level="$1"
    shift
    echo "[$(date '+%Y-%m-%d %H:%M:%S')] [$level] $*" >> "$LOG_FILE"
}

at_cmd() {
    local cmd="$1"
    local timeout="${2:-3}"
    send_at_locked "$MODEM_DEV" "$cmd" $((timeout * 1000))
}

check_internet() {
    local target_iface=$(uci -q get "network.${WAN_SECTION}.device")
    [ -z "$target_iface" ] && target_iface="$DEFAULT_IFACE"

    ping -I "$target_iface" -c 1 -W 2 8.8.8.8 >/dev/null 2>&1 || ping -c 1 -W 2 8.8.8.8 >/dev/null 2>&1
}

if [ "$MODEM_IDX" = "1" ]; then
    WAN_SECTION="wanb"
    DEFAULT_IFACE="usb1"
else
    WAN_SECTION="wan"
    DEFAULT_IFACE="usb0"
fi

# Set status to configuring before data is updated to prevent stale data usage
model=$(cat /tmp/modem_model 2>/dev/null)
[ -z "$model" ] && model="CLM920"
echo "{\"status\":\"configuring\",\"model\":\"$model\"}" > "$STATUS_FILE"

# 1. Operator / MCC / MNC / RAT via AT+COPS (numeric format)
at_cmd 'AT+COPS=3,2' 2 >/dev/null
cops=$(at_cmd 'AT+COPS?' 3)
cops_line=$(echo "$cops" | grep '^+COPS:' | sed 's/^+COPS: //' | head -n1)

operator=$(echo "$cops_line" | awk -F',' '{gsub(/"/,"",$3); print $3}')
rat=$(echo "$cops_line" | awk -F',' '{print $4}' | tr -dc '0-9')

mcc=""
mnc=""
if [ -n "$operator" ]; then
    mcc=$(echo "$operator" | cut -c1-3)
    mnc=$(echo "$operator" | cut -c4-)
else
    operator="No operator detected"
fi
[ -z "$rat" ] && rat="No band found"

# 2. Signal metrics (LTE only - CLM920 has no NR5G)
band=""
rsrp=""
rsrq=""
snr=""

if [ "$rat" = "7" ]; then
    # Primary band/SNR source: engineering-mode serving cell info
    eem=$(at_cmd 'AT+EEMGINFO=0' 3)
    svc_line=$(echo "$eem" | grep '^+EEMLTESVC:' | sed 's/^+EEMLTESVC: //' | head -n1)
    if [ -n "$svc_line" ]; then
        band=$(echo "$svc_line" | awk -F',' '{gsub(/ /,"",$8); print $8}' | tr -dc '0-9')
        snr=$(echo "$svc_line" | awk -F',' '{gsub(/ /,"",$12); print $12}' | tr -dc '0-9-')
    fi

    # Fallback band source if engineering-mode parsing failed.
    # Confirmed on real hardware: AT*BANDIND? replies
    # "*BANDIND: <mode>,<band>,<AcT>" (3 fields, e.g. "0, 20, 7") - the
    # serving band is field2, not field1 (which is the URC-enable echo).
    if [ -z "$band" ]; then
        at_cmd 'AT*BANDIND=1' 2 >/dev/null
        bandind=$(at_cmd 'AT*BANDIND?' 3)
        band=$(echo "$bandind" | grep '\*BANDIND:' | awk -F',' '{gsub(/[^0-9]/,"",$2); print $2}')
    fi

    # Primary rsrp/rsrq source: documented conversion table
    cesq=$(at_cmd 'AT+CESQ' 3)
    cesq_line=$(echo "$cesq" | grep '^+CESQ:' | sed 's/^+CESQ: //' | head -n1)
    val_rsrq=$(echo "$cesq_line" | awk -F',' '{print $5}' | tr -dc '0-9')
    val_rsrp=$(echo "$cesq_line" | awk -F',' '{print $6}' | tr -dc '0-9')

    # 255 means "unknown or not detectable" per the AT manual's CESQ table -
    # skip it rather than reporting a nonsense dBm/dB value on the UI.
    [ -n "$val_rsrp" ] && [ "$val_rsrp" -ne 255 ] && rsrp=$((val_rsrp - 140))
    [ -n "$val_rsrq" ] && [ "$val_rsrq" -ne 255 ] && rsrq=$(awk "BEGIN {printf \"%.1f\", ($val_rsrq * 0.5) - 19.5}")
fi

# 3. ICCID (single-SIM v1)
iccid_resp=$(at_cmd 'AT+ICCID' 3)
sim1_iccid=$(echo "$iccid_resp" | grep '+ICCID:' | awk '{print $2}' | tr -d '\r\n ')
[ -z "$sim1_iccid" ] && sim1_iccid="No SIM detected"
cur_slot="1"

iface=$(uci -q get "network.${WAN_SECTION}.device")
if [ "$MODEM_IDX" != "1" ] && { [ -z "$iface" ] || [ "$iface" = "br-lan" ]; }; then
    for netdev in /sys/class/net/*; do
        drv=$(readlink -f "$netdev/device/driver" 2>/dev/null | xargs -r basename 2>/dev/null)
        if [ "$drv" = "cdc_ether" ]; then
            iface=$(basename "$netdev")
            break
        fi
    done
fi

[ -z "$iface" ] && [ -d "/sys/class/net/$DEFAULT_IFACE" ] && iface="$DEFAULT_IFACE"
[ -z "$iface" ] && [ "$MODEM_IDX" != "1" ] && [ -d /sys/class/net/wwan0 ] && iface="wwan0"

if [ -n "$iface" ]; then
    if [ "$(uci -q get "network.${WAN_SECTION}.device")" = "$iface" ]; then
        proto=$(uci -q get "network.${WAN_SECTION}.proto")
    fi

    ip=$(ifconfig "$iface" 2>/dev/null | grep -i "inet addr" | awk -F ':' '{print $2}' | awk '{print $1}' | head -n 1)
    subnet=$(ifconfig "$iface" 2>/dev/null | grep -i "mask" | awk -F ':' '{print $4}' | head -n 1)
    bcast=$(ifconfig "$iface" 2>/dev/null | grep -i "bcast" | awk -F ':' '{print $3}' | awk '{print $1}' | head -n 1)
    hwaddr=$(ifconfig "$iface" 2>/dev/null | grep -i "hwaddr" | awk '{print $5}' | head -n 1)

    gateway=$(ip route show table all 2>/dev/null | awk -v want="$iface" '
        $1 == "default" {
            gw = ""; dev = "";
            for (i = 1; i <= NF; i++) {
                if ($i == "via") gw = $(i + 1);
                if ($i == "dev") dev = $(i + 1);
            }
            if (dev == want && gw != "") { print gw; exit }
        }
    ')
fi

# Determine ready status only after all data has been updated and verified
if check_internet; then
    status="ready"
else
    status="configuring"
fi

modem_role="primary"
[ "$MODEM_IDX" = "1" ] && modem_role="secondary"

band_note=""
if [ "$modem_role" = "secondary" ] && [ -f /tmp/modem_band_watchdog_state ]; then
    band_note=$(sed -n 's/.*"note":"\([^"]*\)".*/\1/p' /tmp/modem_band_watchdog_state)
fi

json_output=""
[ -n "$modem_role" ]  && json_output="${json_output},\"modem_role\":\"${modem_role}\""
[ -n "$band_note" ]   && json_output="${json_output},\"band_note\":\"${band_note}\""
[ -n "$model" ]      && json_output="${json_output},\"model\":\"${model}\""
[ -n "$status" ]     && json_output="${json_output},\"status\":\"${status}\""
[ -n "$operator" ]   && json_output="${json_output},\"operator\":\"${operator}\""
[ -n "$rat" ]        && json_output="${json_output},\"rat\":\"${rat}\""
[ -n "$iface" ]      && json_output="${json_output},\"iface\":\"${iface}\""
[ -n "$ip" ]         && json_output="${json_output},\"ip\":\"${ip}\""
[ -n "$proto" ]      && json_output="${json_output},\"proto\":\"${proto}\""
[ -n "$subnet" ]     && json_output="${json_output},\"subnet\":\"${subnet}\""
[ -n "$bcast" ]      && json_output="${json_output},\"bcast\":\"${bcast}\""
[ -n "$hwaddr" ]     && json_output="${json_output},\"hwaddr\":\"${hwaddr}\""
[ -n "$gateway" ]    && json_output="${json_output},\"gateway\":\"${gateway}\""
[ -n "$mcc" ]        && json_output="${json_output},\"mcc\":\"${mcc}\""
[ -n "$mnc" ]        && json_output="${json_output},\"mnc\":\"${mnc}\""
[ -n "$band" ]       && json_output="${json_output},\"band\":\"${band}\""
[ -n "$rsrp" ]       && json_output="${json_output},\"rsrp\":\"${rsrp}\""
[ -n "$rsrq" ]       && json_output="${json_output},\"rsrq\":\"${rsrq}\""
[ -n "$snr" ]        && json_output="${json_output},\"snr\":\"${snr}\""
[ -n "$sim1_iccid" ] && json_output="${json_output},\"sim1iccid\":\"${sim1_iccid}\""
[ -n "$cur_slot" ]   && json_output="${json_output},\"curSlot\":\"${cur_slot}\""

json_output="{$(echo "$json_output" | sed 's/^[[:space:],]*//')}"

echo "$json_output" > "$STATUS_FILE"
echo "$json_output"

if [ ! -L "$STATS_LINK" ]; then
    ln -s "$STATUS_FILE" "$STATS_LINK"
fi
