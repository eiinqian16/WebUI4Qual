#!/bin/sh
# Lists every access-point wifi-iface with its AP isolation setting
# (wireless.<section>.isolate, 1 = clients on that SSID cannot reach each other).
echo "Content-Type: application/json"
echo ""

json_str() {
    printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'
}

first=1
printf '['
for s in $(uci -q show wireless | sed -n 's/^wireless\.\([^.=]*\)=wifi-iface$/\1/p'); do
    [ "$(uci -q get wireless.$s.mode)" = "ap" ] || continue

    ssid=$(uci -q get wireless.$s.ssid)
    dev=$(uci -q get wireless.$s.device)
    band=$(uci -q get wireless.$dev.band)
    iso=$(uci -q get wireless.$s.isolate)
    [ "$iso" = "1" ] || iso=0
    dis=$(uci -q get wireless.$s.disabled)
    [ "$dis" = "1" ] || dis=0

    [ $first -eq 1 ] || printf ','
    first=0
    printf '{"section":"%s","ssid":"%s","device":"%s","band":"%s","isolate":%s,"disabled":%s}' \
        "$s" "$(json_str "$ssid")" "$(json_str "$dev")" "$(json_str "$band")" "$iso" "$dis"
done
echo ']'
