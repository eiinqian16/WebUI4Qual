#!/bin/sh

# Saved settings of the wired (Ethernet) WAN for the WAN Configuration page.
# Only eth1 can be the wired WAN; which interface holds it depends on the
# modem variant set up by bootup_ini_v2.sh (no modem: wan, single: wanb,
# dual: wanc). usb0/usb1 are the modem WANs and are managed on the Cellular page.

echo "Content-Type: application/json"
echo ""

WAN_PORT="eth1"

iface=""
for s in wan wanb wanc; do
    if [ "$(uci -q get network.$s.device)" = "$WAN_PORT" ]; then
        iface="$s"
        break
    fi
done

proto=""; ipaddr=""; netmask=""; gateway=""; broadcast=""; dns1=""; dns2=""
if [ -n "$iface" ]; then
    proto=$(uci -q get network.$iface.proto)
    # "None" is saved as proto none + auto 0 (eth1 then used as a LAN port)
    [ "$(uci -q get network.$iface.auto)" = "0" ] && proto="none"
    ipaddr=$(uci -q get network.$iface.ipaddr)
    netmask=$(uci -q get network.$iface.netmask)
    gateway=$(uci -q get network.$iface.gateway)
    broadcast=$(uci -q get network.$iface.broadcast)
    dns=$(uci -q get network.$iface.dns)
    dns1=$(echo "$dns" | awk '{print $1}')
    dns2=$(echo "$dns" | awk '{print $2}')
fi
case "$proto" in
    dhcp|static|none) ;;
    *) proto="none" ;;
esac

printf '{"port":"%s","iface":"%s","proto":"%s","ipaddr":"%s","netmask":"%s","gateway":"%s","broadcast":"%s","dns1":"%s","dns2":"%s"}\n' \
    "$WAN_PORT" "$iface" "$proto" "$ipaddr" "$netmask" "$gateway" "$broadcast" "$dns1" "$dns2"
