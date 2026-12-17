#!/bin/bash
echo "Content-type: application/json"
echo ""

# Weak-signal debug log. The Wireless page polls with ?log_weak=1 every 5 s;
# each client below WEAK_RSSI dBm is appended to WEAK_LOG as
#   <time>  rssi=<dBm> dBm  tx=<Mbps> MBit/s  rx=<Mbps> MBit/s  name=<hostname>  mac=<mac>  iface=<if> (<band>)
# At most one round of entries per WEAK_LOG_INTERVAL seconds: the log
# file's own modification time is the "last logged" marker.
WEAK_LOG="/tmp/weak_signal.log"
WEAK_RSSI=-68
WEAK_LOG_INTERVAL=120
LOG_WEAK=0
case "&$QUERY_STRING&" in *"&log_weak=1&"*) LOG_WEAK=1 ;; esac
NOW=$(date '+%Y-%m-%d %H:%M:%S')

if [ "$LOG_WEAK" = 1 ] && [ -f "$WEAK_LOG" ]; then
    last=$(date -r "$WEAK_LOG" +%s 2>/dev/null || echo 0)
    [ $(( $(date +%s) - last )) -lt "$WEAK_LOG_INTERVAL" ] && LOG_WEAK=0
fi

get_clients() {
    local interface="$1"
    local mode="STA"
    local ssid=""

    if [ "$interface" == "wlan0" ]; then
        mode="2g"
        ssid=$(uci -q get wireless.default_radio0.ssid)
    elif [ "$interface" == "wlan1" ]; then
        mode="5g"
        ssid=$(uci -q get wireless.default_radio1.ssid)
    fi

    iw "$interface" station dump | awk -v mode="$mode" -v ssid="$ssid" \
        -v iface="$interface" -v log_weak="$LOG_WEAK" -v weak_log="$WEAK_LOG" \
        -v weak_rssi="$WEAK_RSSI" -v now="$NOW" '
    # Weak-signal entry is written once the whole station block is read
    # (tx/rx bitrate come after "signal:" in iw output).
    function flush_weak() {
        if (weak_pending) {
            printf "%s  rssi=%s dBm  tx=%s MBit/s  rx=%s MBit/s  name=%s  mac=%s  iface=%s (%s)\n", \
                now, weak_rssi_val, tx, rx, host, mac, iface, mode >> weak_log
            weak_pending = 0
        }
    }
    BEGIN { first = 1 }
    /^Station/ {
        flush_weak()
        tx = "N/A"; rx = "N/A"
        if (!first) print "  },"
        first = 0
        mac = $2

        cmd = "grep -i \"" mac "\" /tmp/dhcp.leases 2>/dev/null"
        if ((cmd | getline line) > 0) {
            split(line, a, " ")
            ip = a[3]
            host = a[4]
        } else {
            ip = "N/A"
            host = "*"
        }
        close(cmd)

        # No DHCP lease (static IP, or address handed out by another DHCP
        # server e.g. when this unit is a mesh node / AP): use the ARP table.
        if (ip == "N/A") {
            cmd = "grep -i \"" mac "\" /proc/net/arp 2>/dev/null"
            while ((cmd | getline line) > 0) {
                split(line, a, " ")
                if (a[3] != "0x0") { ip = a[1]; break }
            }
            close(cmd)
        }

        if (host == "*" || host == "") {
            clean_mac = mac
            gsub(/:/, "", clean_mac)
            host = "Device-" toupper(substr(clean_mac, length(clean_mac)-3))
        }

        print "  {"
        print "    \"mac\": \"" mac "\","
        print "    \"ip\": \"" ip "\","
        print "    \"hostname\": \"" host "\","
        print "    \"mode\": \"" mode "\","
        print "    \"ssid\": \"" ssid "\","
    }
    # Exact field: "last ack signal:" / "signal avg:" must not match
    $1 == "signal:" {
        print "    \"signal\": " $2 ","
        if (log_weak == 1 && ($2 + 0) < (weak_rssi + 0)) {
            weak_pending = 1
            weak_rssi_val = $2
        }
    }
    /tx bitrate:/ { tx = $3; print "    \"tx_bitrate\": " $3 "," }
    /rx bitrate:/ { rx = $3; print "    \"rx_bitrate\": " $3 }
    END {
        flush_weak()
        if (!first) print "  }"
    }'
}

echo "["

first_client=1
for iface in /sys/class/net/wlan*; do
    [ -e "$iface" ] || continue
    clients=$(get_clients "$(basename "$iface")")

    # Skip interfaces with no clients
    if [ -z "$clients" ]; then
        continue
    fi

    # Add comma only between JSON objects
    if [ $first_client -eq 0 ]; then
        echo ","
    fi
    first_client=0

    echo "$clients"
done

echo "]"
