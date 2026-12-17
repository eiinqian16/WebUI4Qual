#!/bin/sh
# Enables / disables AP isolation on one access-point wifi-iface.
# POST body: section=<wifi-iface section>&isolate=<0|1>
echo "Content-Type: application/json"
echo ""

fail() {
    echo "{\"status\":\"error\",\"error\":\"$1\"}"
    exit 0
}

INPUT=$(cat)
section=$(echo "$INPUT" | tr '&' '\n' | sed -n 's/^section=//p' | head -n1)
isolate=$(echo "$INPUT" | tr '&' '\n' | sed -n 's/^isolate=//p' | head -n1)

# section names are uci identifiers - reject anything else before it reaches uci
case "$section" in
    ''|*[!A-Za-z0-9_]*) fail "invalid section" ;;
esac
case "$isolate" in
    0|1) ;;
    *) fail "invalid isolate value" ;;
esac

[ "$(uci -q get wireless.$section)" = "wifi-iface" ] || fail "unknown interface"
[ "$(uci -q get wireless.$section.mode)" = "ap" ] || fail "not an access point interface"

# isolate        - AP isolation: clients on this SSID can't reach each other
# bridge_isolate - bridge port isolation: clients on this SSID can't reach
#                  clients on other isolated SSIDs (e.g. 2.4 GHz <-> 5 GHz)
uci set wireless.$section.isolate="$isolate"
uci set wireless.$section.bridge_isolate="$isolate"
uci commit wireless
logger -t ap-isolation "wireless.$section isolate=$isolate bridge_isolate=$isolate"

echo '{"status":"success"}'

# Apply after the response has been sent - the admin may be connected over
# the Wi-Fi that is about to restart. ap-isolation-apply then sets the bridge
# port flag directly for netifd builds without bridge_isolate support (the
# hotplug script also runs it as interfaces come back up).
( sleep 1; wifi reload || wifi; sleep 5; [ -x /usr/sbin/ap-isolation-apply ] && /usr/sbin/ap-isolation-apply ) >/dev/null 2>&1 &
