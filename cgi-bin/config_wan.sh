#!/bin/sh

# Wired WAN settings from the WAN Configuration page.
#
# Only eth1 can be the wired WAN. usb0/usb1 are the modem WANs (set up by
# bootup_ini_v2.sh, configured on the Cellular page) and are never touched
# here. eth1 sits in a different interface per modem variant:
#   no modem: wan=eth1   single: wan=usb0, wanb=eth1   dual: wan=usb0, wanb=usb1, wanc=eth1
# so this edits whichever interface holds eth1 instead of always "wan"
# (which on modem units is the modem itself).
#
#   proto=dhcp|static   eth1 is the WAN uplink
#   proto=none          eth1 WAN switched off (auto 0) and eth1 added to the
#                       LAN bridge; bootup_ini_v2.sh keeps this across reboots
#
#INPUT="dev=eth1&proto=static&IP=192.168.10.10&Netmask=255.255.255.0&gateway=192.168.10.1&dns1=8.8.8.8"
#INPUT="dev=eth1&proto=dhcp"

WAN_PORT="eth1"

read INPUT

extract_value() {
    echo "$INPUT" | awk -v key="$1" 'BEGIN{FS="&"} {
        for (i=1; i<=NF; i++) {
            split($i, arr, "=");
            if (arr[1] == key) {
                # URL-decode the value
                gsub(/%2F/, "/", arr[2]);
                gsub(/%3A/, ":", arr[2]);
                print arr[2];
            }
        }
    }'
}

# Headers are sent at the end (or by fail) so a rejected request gets a
# 400 status the page can show, instead of a 200 "Done".
fail() {
    echo "Status: 400 Bad Request"
    echo "Content-type: text/plain"
    echo ""
    echo "Error: $1"
    exit 0
}

is_ipv4() {
    echo "$1" | grep -Eq '^([0-9]{1,3}\.){3}[0-9]{1,3}$' || return 1
    local IFS=.
    for o in $1; do
        [ "$o" -le 255 ] || return 1
    done
    return 0
}

proto=$(extract_value "proto")
dev=$(extract_value "dev")
ip=$(extract_value "IP")
netmask=$(extract_value "Netmask")
gateway=$(extract_value "gateway")
bcast=$(extract_value "bcast")
dns1=$(extract_value "dns1")
dns2=$(extract_value "dns2")

# ---- Validate -------------------------------------------------------------
case "$proto" in
    dhcp|static|none) ;;
    *) fail "unsupported connection type '$proto'" ;;
esac

[ -z "$dev" ] && dev="$WAN_PORT"
[ "$dev" = "$WAN_PORT" ] || fail "only $WAN_PORT can be set as the wired WAN"
[ -e "/sys/class/net/$WAN_PORT" ] || fail "$WAN_PORT not found on this device"

if [ "$proto" = "static" ]; then
    is_ipv4 "$ip" || fail "invalid IP address"
    is_ipv4 "$netmask" || fail "invalid subnet mask"
    for v in "$gateway" "$bcast" "$dns1" "$dns2"; do
        [ -z "$v" ] || is_ipv4 "$v" || fail "invalid address '$v'"
    done
fi

# ---- Interface holding eth1 ----------------------------------------------
iface=""
for s in wan wanb wanc; do
    if [ "$(uci -q get network.$s.device)" = "$WAN_PORT" ]; then
        iface="$s"
        break
    fi
done

# None yet (e.g. removed by an older version of this script): use the slot
# bootup_ini_v2.sh gives eth1 for this modem variant.
if [ -z "$iface" ]; then
    case "$(cat /tmp/modem_variant 2>/dev/null)" in
        dual)   iface="wanc" ;;
        single) iface="wanb" ;;
        *)      iface="wan" ;;
    esac
    case "$(uci -q get network.$iface.device)" in
        usb*) fail "interface $iface is in use by a modem" ;;
    esac
    uci set network.$iface=interface
    uci set network.$iface.device="$WAN_PORT"

    # make sure the firewall treats it as WAN
    for z in $(uci -q show firewall | sed -n 's/^firewall\.\([^.=]*\)=zone$/\1/p'); do
        [ "$(uci -q get firewall.$z.name)" = "wan" ] || continue
        if ! uci -q get firewall.$z.network | grep -qw "$iface"; then
            uci add_list firewall.$z.network="$iface"
            uci commit firewall
            /etc/init.d/firewall reload >/dev/null 2>&1
        fi
        break
    done
fi

# LAN bridge section (br-lan)
br_idx=$(uci show network | grep "network.@device\[.*\].name='br-lan'" | sed -E "s/.*@device\[([0-9]+)\].*/\1/" | head -n 1)

bridge_eth1() {
    [ -n "$br_idx" ] || return 0
    local ports
    ports=$(uci -q get network.@device["$br_idx"].ports)
    if [ "$1" = "add" ]; then
        echo "$ports" | grep -qw "$WAN_PORT" || uci add_list network.@device["$br_idx"].ports="$WAN_PORT"
    else
        echo "$ports" | grep -qw "$WAN_PORT" && uci del_list network.@device["$br_idx"].ports="$WAN_PORT"
    fi
    return 0
}

# ---- Apply ----------------------------------------------------------------
clear_static() {
    uci -q del network.$iface.ipaddr
    uci -q del network.$iface.netmask
    uci -q del network.$iface.gateway
    uci -q del network.$iface.broadcast
    uci -q del network.$iface.dns
}

case "$proto" in
    static)
        clear_static
        uci set network.$iface.proto="static"
        uci set network.$iface.ipaddr="$ip"
        uci set network.$iface.netmask="$netmask"
        [ -n "$gateway" ] && uci set network.$iface.gateway="$gateway"
        [ -n "$bcast" ] && uci set network.$iface.broadcast="$bcast"
        [ -n "$dns1" ] && uci add_list network.$iface.dns="$dns1"
        [ -n "$dns2" ] && uci add_list network.$iface.dns="$dns2"
        uci -q del network.$iface.auto
        bridge_eth1 del
        ;;
    dhcp)
        clear_static
        uci set network.$iface.proto="dhcp"
        uci -q del network.$iface.auto
        bridge_eth1 del
        ;;
    none)
        # Keep the interface (device eth1) so the boot script and mwan3 still
        # find it; just keep it down and use eth1 as a LAN port.
        clear_static
        uci set network.$iface.proto="none"
        uci set network.$iface.auto="0"
        bridge_eth1 add
        ;;
esac

uci commit network
[ "$proto" = "none" ] && ifdown "$iface" >/dev/null 2>&1
/etc/init.d/network reload >/dev/null 2>&1
[ "$proto" != "none" ] && ifup "$iface" >/dev/null 2>&1

logger -t "config_wan" "wired WAN ($WAN_PORT, interface $iface) set to $proto"
echo "Content-type: text/plain"
echo ""
echo "Configuration saved successfully"
