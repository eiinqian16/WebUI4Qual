#!/bin/sh

# Set content type to json
echo "Content-Type: application/json"
echo ""  # Separate header from body

LEASES="/tmp/dhcp.leases"
BRIDGE="br-lan"

# ---- Bridge forwarding table: "<mac> <port ifname>" per learned MAC ---------
# The bridge records which port each MAC was last seen on and forgets it after
# ~300s without traffic. That tells a wired client (seen on an ethernet port)
# apart from a phone that just left Wi-Fi (last seen on a wlan port) - ARP and
# the DHCP lease both outlive a disconnect, so on their own they can't.
fdb=""
if command -v bridge >/dev/null 2>&1; then
    fdb=$(bridge fdb show br "$BRIDGE" 2>/dev/null | awk '!/permanent/ {
        for (i = 1; i <= NF; i++) if ($i == "dev") { print tolower($1), $(i + 1); break } }')
fi
if [ -z "$fdb" ] && command -v brctl >/dev/null 2>&1; then
    portmap=""
    for p in /sys/class/net/$BRIDGE/brif/*; do
        [ -f "$p/port_no" ] || continue
        portmap="$portmap$(($(cat "$p/port_no"))) $(basename "$p")
"
    done
    fdb=$(brctl showmacs "$BRIDGE" 2>/dev/null | awk -v map="$portmap" '
        BEGIN { n = split(map, rows, "\n"); for (i = 1; i <= n; i++) { split(rows[i], f, " "); if (f[1] != "") port[f[1]] = f[2] } }
        NR > 1 && $3 == "no" { print tolower($2), port[$1] }')
fi
fdb_ok=0
[ -n "$fdb" ] && fdb_ok=1

is_wireless_if() {
    [ -e "/sys/class/net/$1/phy80211" ] || [ -d "/sys/class/net/$1/wireless" ]
}

# dnsmasq IPv4 lease line: <expiry-epoch> <mac> <ipv4> <hostname> <client-id>
# Only keep lines that look like that. Previously the script stopped reading at
# the first line containing "duid" (the DHCPv6 section marker), so any IPv4
# lease written after it - or a hostname containing "duid" - was dropped, and
# blank lines produced invalid JSON that the UI treated as "no clients".
#
# Per lease:
#   active - device has been seen recently (bridge table when available,
#            otherwise a complete ARP entry)
#   wired  - true: last seen on a wired bridge port; false: last seen on a
#            Wi-Fi port or not seen at all; omitted when the bridge table
#            can't be read (then the UI only knows "has a lease")
printf '['
if [ -f "$LEASES" ]; then
    awk 'length($2) == 17 && $2 ~ /^[0-9A-Fa-f:]+$/ && $3 ~ /^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$/ { print $1, $2, $3, $4 }' "$LEASES" |
    {
        first=1
        while read -r timestp mac ip hostname; do
            expDate=$(date -d @"$timestp" 2>/dev/null)
            [ "$first" -eq 1 ] || printf ','
            first=0

            wired_json=""
            if [ "$fdb_ok" = "1" ]; then
                port=$(echo "$fdb" | awk -v m="$mac" 'tolower($1) == tolower(m) { print $2; exit }')
                if [ -n "$port" ] && ! is_wireless_if "$port"; then
                    active=true;  wired_json=',"wired":true'
                else
                    active=false; wired_json=',"wired":false'
                fi
            else
                active=false
                awk -v m="$mac" 'tolower($4) == tolower(m) && $3 != "0x0" { found = 1 } END { exit found ? 0 : 1 }' /proc/net/arp 2>/dev/null && active=true
            fi

            printf '{"expDate":"%s","mac":"%s","ip":"%s","hostname":"%s","active":%s%s}' \
                "$expDate" "$mac" "$ip" "$hostname" "$active" "$wired_json"
        done
    }
fi
echo ']'
