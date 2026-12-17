#!/bin/sh

echo "Content-Type: application/json"
echo ""

# Reports the bands the modem is currently configured to allow (Quectel
# AT+QNWPREFCFG), so the band configuration UI can pre-select them.
# ?rat=7 (LTE) / 11 (NR5G-SA) / 13 (NR5G-NSA) limits the queries to what
# that RAT's band form shows; with no rat all three are queried.
# Response: {"status":"success","lte":"1:3:28","nsa_nr5g":"...","nr5g":"..."}

MODEM_DEV="/dev/ttyUSB2"
LOG_FILE="/tmp/get_configured_bands.log"

log() {
    echo "[$(date '+%Y-%m-%d %H:%M:%S')] $*" >> "$LOG_FILE"
}

at_cmd() {
    local cmd="$1"
    local timeout="${2:-2}"

    touch /tmp/modem.lock
    exec 8>/tmp/modem.lock
    flock -x 8

    local resp
    resp=$(printf '%s\r\n' "$cmd" | microcom -t $((timeout * 1000)) "$MODEM_DEV" 2>/dev/null | tr -d '\r')

    flock -u 8
    exec 8>&-
    echo "$resp"
}

# +QNWPREFCFG: "lte_band",1:2:3  ->  1:2:3
# The type is matched with its quotes so "nr5g_band" does not hit "nsa_nr5g_band".
query_bands() {
    local type="$1"
    local resp
    resp=$(at_cmd "AT+QNWPREFCFG=\"${type}\"" 2)
    log "$type response: $resp"
    echo "$resp" | grep "+QNWPREFCFG: \"${type}\"" | head -n 1 | cut -d, -f2 | tr -dc '0-9:'
}

rat=$(echo "$QUERY_STRING" | grep -o 'rat=[^&]*' | cut -d= -f2 | tr -dc '0-9')
model=$(echo "$QUERY_STRING" | grep -o 'model=[^&]*' | cut -d= -f2)

case "$rat" in
    7)  types="lte_band" ;;
    11) types="nr5g_band" ;;
    13) types="lte_band nsa_nr5g_band" ;;
    *)  types="lte_band nsa_nr5g_band nr5g_band" ;;
esac

# RM500U has no "nsa_nr5g_band": its NSA bands live under "nr5g_band"
case "$model" in
    *RM500U*) types=$(echo "$types" | sed 's/nsa_nr5g_band/nr5g_band/') ;;
esac

json='{"status":"success"'
found=0
for type in $types; do
    bands=$(query_bands "$type")
    [ -z "$bands" ] && continue
    found=1
    json="${json},\"${type%_band}\":\"${bands}\""
done

if [ "$found" = "1" ]; then
    echo "${json}}"
else
    echo '{"status":"error","message":"No band configuration returned by modem"}'
fi
