#!/bin/sh

# Set content type to json
echo "Content-Type: application/json"
echo ""  # Separate header from body

# Gateway of the default route that goes out through interface $1.
# "ip route | grep default via" returned every uplink's gateway (mwan3 keeps
# one default route per WAN: usb0, usb1, eth1), so the WAN showed 3 IPs.
get_iface_gateway() {
    ip route 2>/dev/null | awk -v dev="$1" '
        $1 == "default" && $2 == "via" {
            for (i = 3; i < NF; i++) if ($i == "dev" && $(i + 1) == dev) { print $3; exit }
        }'
}

extract_ifconfig() {
    ifconfig_output=$(ifconfig "$1")
    #lanDev=$(uci get network.lan.device)
    lan_device=$(uci get network.lan.device 2>/dev/null)

    wan_device=$(uci get network.wan.device 2>/dev/null)
    if [ -z "$wan_device" ]; then
        wan_device=$(uci get network.wan.ifname 2>/dev/null)
    fi


    # extract data
    iface=$(echo "$1");
    ip=$(echo "$ifconfig_output" | grep "inet addr" | awk -F':' '{print $2}' | awk '{print $1}');
    # global IPv6 addresses (address/prefix), space separated; link-local fe80:: skipped
    ipv6=$(ip -6 addr show dev "$1" 2>/dev/null | awk '/inet6/ && /scope global/ { printf "%s%s", sep, $2; sep = " " }')
    netmask=$(echo "$ifconfig_output" | grep "Mask"| awk -F':' '{print $4}');
    hwaddr=$(echo "$ifconfig_output" | awk -F 'HWaddr' '{print $2}');
    rxpkt=$(echo "$ifconfig_output" | grep "RX packets:" | awk -F':' '{print $2}' | awk '{print $1}');
    txpkt=$(echo "$ifconfig_output" | grep "TX packets:" | awk -F':' '{print $2}' | awk '{print $1}');
    rxbytes=$(echo "$ifconfig_output" | grep "RX bytes" | awk -F'(' '{print $2}' | awk -F ")" '{print $1}');
    txbytes=$(echo "$ifconfig_output" | grep "TX bytes" | awk -F'(' '{print $2}' | awk -F ")" '{print $1}');
   if [ "$lan_device" = "$1" ]; then
        proto=$(uci get network.lan.proto 2>/dev/null)
        type="LAN"
        gateway=""
        bcast=$(ifconfig "$1" | grep "Bcast" | awk -F':' '{print $3}' | awk '{print $1}')
    elif [ "$wan_device" = "$1" ]; then
        proto=$(uci get network.wan.proto 2>/dev/null)
        type="WAN"
        gateway=$(get_iface_gateway "$1")
        bcast=$(ifconfig "$1" | grep "Bcast" | awk -F':' '{print $3}' | awk '{print $1}')
    elif [[ "$1" == 3g* ]]; then
        proto=$(uci get network.wan.proto 2>/dev/null)
        type="WAN"
        gateway=$(get_iface_gateway "$1")
        bcast=$(ifconfig "$1" | grep "Bcast" | awk -F':' '{print $3}' | awk '{print $1}')
    else
        proto=""
        type="other"
        # eth1 as wanb/wanc (modem units) still has its own default route
        gateway=$(get_iface_gateway "$1")
        bcast=""
    fi

    # Link state from sysfs: operstate "up" = link up; "unknown" (usb/bridge
    # drivers that don't report it) falls back to carrier. speed only exists
    # for physical ports with a link (bridges/usb report -1 or fail to read).
    operstate=$(cat "/sys/class/net/$1/operstate" 2>/dev/null)
    carrier=$(cat "/sys/class/net/$1/carrier" 2>/dev/null)
    if [ "$operstate" = "up" ] || { [ "$operstate" = "unknown" ] && [ "$carrier" = "1" ]; }; then
        link="up"
    else
        link="down"
    fi
    speed=$(cat "/sys/class/net/$1/speed" 2>/dev/null)
    case "$speed" in
        ''|-*|*[!0-9]*) speed="" ;;
    esac
    [ "$link" = "down" ] && speed=""

    # output as JSON
    json_output="{"
    json_output="${json_output}\"iface\":\"${iface}\""
    [ -n "$hwaddr" ] && json_output="${json_output},\"MAC\":\"${hwaddr}\""
    [ -n "$ip" ] && json_output="${json_output},\"IP\":\"${ip}\""
    [ -n "$ipv6" ] && json_output="${json_output},\"IPv6\":\"${ipv6}\""
    [ -n "$bcast" ] && json_output="${json_output},\"bcast\":\"${bcast}\""
    [ -n "$netmask" ] && json_output="${json_output},\"netmask\":\"${netmask}\""
    [ -n "$rxpkt" ] && json_output="${json_output},\"rxpkt\":\"${rxpkt}\""
    [ -n "$txpkt" ] && json_output="${json_output},\"txpkt\":\"${txpkt}\""
    [ -n "$rxbytes" ] && json_output="${json_output},\"rxbytes\":\"${rxbytes}\""
    [ -n "$txbytes" ] && json_output="${json_output},\"txbytes\":\"${txbytes}\""
    [ -n "$proto" ] && json_output="${json_output},\"proto\":\"${proto}\""
    [ -n "$type" ] && json_output="${json_output},\"type\":\"${type}\""
    [ -n "$gateway" ] && json_output="${json_output},\"gateway\":\"${gateway}\""
    [ -n "$operator" ] && json_output="${json_output},\"operator\":\"${operator}\""
    [ -n "$rat" ] && json_output="${json_output},\"rat\":\"${rat}\""
    json_output="${json_output},\"link\":\"${link}\""
    [ -n "$speed" ] && json_output="${json_output},\"speed\":\"${speed}\""
    json_output="${json_output}}"

    echo "$json_output"
}

dir="/sys/class/net"

json_objects=$(find "$dir" -maxdepth 1 \( -name "br*" -o -name "eth*" -o -name "wan*" -o -name "usb*" \) | while read -r file; do
    filename=$(basename "$file")
    extract_ifconfig "$filename"
done)

joined=$(echo "$json_objects" | tr '\n' ',' | sed 's/,$//')

json_array="[$joined]"

echo "$json_array"