#!/bin/sh
#
# Start WPS push-button pairing for EZMesh.
#   agent:      the backhaul STA (mode sta + multi_ap 1) runs WPS as enrollee
#               with multi_ap=1, so it receives the controller's backhaul
#               credentials
#   controller: the fronthaul AP (mode ap + multi_ap 2/3 + wps_pushbutton)
#               opens the WPS window
#
# Interfaces are resolved from UCI + ubus instead of hard-coding wlan1-1 /
# wlan1: the agent's STA came up as wlan1-2 (no wlan1-1 exists), so the old
# wpa_cli call went nowhere. The role is the one the router is running
# (cls-mesh), not the switch position on the page. Success is only reported
# when wpa_cli / hostapd_cli answer OK - both exit 0 even on FAIL.

echo "Content-Type: application/json"
echo ""

read INPUT

reply() {
    # reply <status> <message>; strip characters that would break the JSON
    printf '{"status":"%s","message":"%s"}\n' "$1" "$(echo "$2" | tr -d '"\\\r' | tr '\n' ' ' | sed 's/ *$//')"
    exit 0
}

role=$(uci -q get cls-mesh.default.mode)
posted=$(echo "$INPUT" | grep -o "role=[^&]*" | cut -d= -f2 | tr -d '\r\n ')

case "$role" in
    agent|controller) ;;
    *) reply error "EZMesh is not running as controller or agent (current mode: ${role:-none}). Start EZMesh first." ;;
esac
if [ -n "$posted" ] && [ "$posted" != "$role" ]; then
    reply error "This router is running as $role, not $posted. Apply the EZMesh role first, then start WPS."
fi

# led_notify (vendor binary) turns the status LED blue on a WPS event, but only
# changes it again when the Internet state changes - after WPS the state is
# still the same, so the LED stays blue. Wait for the WPS window to close
# (success, or the 120s walk time), then restart cls-leds so the LED shows the
# Internet state again.
led_reset_after_wps() {
    local mode="$1" ifname="$2" pidfile=/tmp/wps-led-reset.pid
    [ -f "$pidfile" ] && kill "$(cat "$pidfile")" 2>/dev/null
    (
        waited=0
        while [ "$waited" -lt 125 ]; do
            sleep 5
            waited=$((waited + 5))
            if [ "$mode" = "ap" ]; then
                hostapd_cli -i "$ifname" wps_get_status 2>/dev/null | grep -q '^PBC Status: Active' || break
            else
                wpa_cli -i "$ifname" status 2>/dev/null | grep -q '^wpa_state=COMPLETED' && break
            fi
        done
        sleep 3
        rm -f "$pidfile"
        # Eco Mode has the LED service stopped - leave the LEDs off
        pgrep -x led-ctrl >/dev/null || exit 0
        logger -t ezmesh-wps "WPS window closed on $ifname, restoring status LED"
        /etc/init.d/cls-leds stop
        killall led-ctrl led_notify 2>/dev/null
        /etc/init.d/cls-leds start
    ) </dev/null >/dev/null 2>&1 &
    echo $! > "$pidfile"
}

# kernel ifname of a wifi-iface section, from netifd
section_ifname() {
    ubus call network.wireless status 2>/dev/null \
        | jsonfilter -e "@.*.interfaces[@.section=\"$1\"].ifname" 2>/dev/null \
        | head -n1
}

# find_section <mode> <multi_ap values...> - prefer the 5G radio (radio1),
# which is the one the mesh backhaul uses
find_section() {
    local want_mode="$1" s dev mode map v found=""
    shift
    for s in $(uci -q show wireless | sed -n 's/^wireless\.\([^.=]*\)=wifi-iface$/\1/p'); do
        mode=$(uci -q get wireless.$s.mode)
        map=$(uci -q get wireless.$s.multi_ap)
        [ "$mode" = "$want_mode" ] || continue
        [ "$(uci -q get wireless.$s.disabled)" = "1" ] && continue
        for v in "$@"; do
            [ "$map" = "$v" ] || continue
            dev=$(uci -q get wireless.$s.device)
            if [ "$dev" = "radio1" ]; then
                echo "$s"
                return
            fi
            [ -z "$found" ] && found="$s"
        done
    done
    [ -n "$found" ] && echo "$found"
}

if [ "$role" = "agent" ]; then
    section=$(find_section sta 1)
    [ -n "$section" ] || reply error "No backhaul station (mode sta, multi_ap 1) in the wireless config"
    ifname=$(section_ifname "$section")
    # fallback: the managed (station) interface on that radio's phy
    if [ -z "$ifname" ]; then
        phy_idx=$(uci -q get wireless.$section.device | sed 's/^radio//')
        ifname=$(iw dev | awk -v p="$phy_idx" '
            /phy#/ {phy=$1; sub("phy#","",phy)}
            /Interface/ {i=$2}
            /type managed/ {if (phy==p) {print i; exit}}')
    fi
    [ -n "$ifname" ] || reply error "Backhaul station interface ($section) is not up"
    out=$(wpa_cli -i "$ifname" wps_pbc multi_ap=1 2>&1)
    logger -t ezmesh-wps "agent: wpa_cli -i $ifname wps_pbc multi_ap=1 -> $out"
    if echo "$out" | grep -qx "OK"; then
        led_reset_after_wps sta "$ifname"
        reply success "WPS started on the agent backhaul ($ifname)"
    fi
    reply error "WPS could not start on $ifname: $out"
else
    section=$(find_section ap 2 3)
    [ -n "$section" ] || reply error "No fronthaul access point (mode ap, multi_ap 2) in the wireless config"
    ifname=$(section_ifname "$section")
    [ -n "$ifname" ] || reply error "Fronthaul access point ($section) is not up"
    out=$(hostapd_cli -i "$ifname" wps_pbc 2>&1)
    logger -t ezmesh-wps "controller: hostapd_cli -i $ifname wps_pbc -> $out"
    if echo "$out" | grep -qx "OK"; then
        led_reset_after_wps ap "$ifname"
        reply success "WPS started on the controller fronthaul ($ifname)"
    fi
    reply error "WPS could not start on $ifname: $out"
fi
