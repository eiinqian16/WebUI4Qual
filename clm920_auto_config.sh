#!/bin/sh

MODEM_DEV="${1:-/dev/ttyUSB2}"
SUFFIX="$2"
LOG_FILE="/tmp/auto_config${SUFFIX}.log"

# Modem 0 (usb0) is the OpenWrt "wan" interface, exactly as on every
# single-modem unit. Modem 1 (usb1) is the second WAN brought up as "wanb"
# by bootup_ini_v2.sh when it finds ttyUSB4 present.
if [ "$SUFFIX" = "_1" ]; then
    WAN_SECTION="wanb"
    DEFAULT_IFACE="usb1"
else
    WAN_SECTION="wan"
    DEFAULT_IFACE="usb0"
fi

log() {
    echo "[$(date '+%Y-%m-%d %H:%M:%S')] $1" | tee -a "$LOG_FILE" >&2
}

# Clean AT command
at_cmd() {
    local cmd="$1"
    local timeout="${2:-5}"
    local response=""

    [ -c "$MODEM_DEV" ] || return 1

    exec 3<> "$MODEM_DEV" 2>/dev/null || return 1
    printf "%s\r\n" "$cmd" >&3
    response=$(timeout "$timeout" cat <&3 2>/dev/null | tr -d '\r')
    exec 3>&-

    echo "$response"
    return 0
}

# Wait for SIM to be ready
wait_for_sim_ready() {
    local max_wait=30
    local elapsed=0

    while [ $elapsed -lt $max_wait ]; do
        local cpin=$(at_cmd "AT+CPIN?" 3)

        if echo "$cpin" | grep -q "READY"; then
            return 0
        fi

        sleep 2
        elapsed=$((elapsed + 2))
    done

    return 1
}

get_iface() {
    # Interface enumeration can lag well behind AT+AUTOAPN by more than the
    # fixed `sleep 5` in enable_autoapn() - poll instead of sampling sysfs
    # once, so a slow-to-appear interface doesn't get treated as "not
    # found" (see setup_iface()'s guard against writing an empty value).
    local max_wait=20
    local elapsed=0

    # On the dual-modem variant, a broad usb/cdc/qmi/mbim/rndis scan can't
    # tell the two modems' interfaces apart (both usb0 and usb1 match), so
    # trust the expected device node for modem 1 directly. Modem 0 keeps
    # the original broad scan, but now stops at the first match - without
    # this it echoed every matching interface, producing a two-line
    # "usb0\nusb1" value on dual-modem hardware that got written straight
    # into network.wan.device and broke routing.
    if [ "$SUFFIX" = "_1" ]; then
        while [ $elapsed -lt $max_wait ]; do
            if [ -d "/sys/class/net/$DEFAULT_IFACE" ]; then
                echo "$DEFAULT_IFACE"
                return
            fi
            sleep 1
            elapsed=$((elapsed + 1))
        done
        return
    fi

    while [ $elapsed -lt $max_wait ]; do
        for i in /sys/class/net/*; do
            dev=$(basename "$i")
            path=$(readlink -f "$i/device" 2>/dev/null)
            if echo "$path" | grep -qE "usb|cdc|qmi|mbim|rndis"; then
                echo "$dev"
                return
            fi
        done
        sleep 1
        elapsed=$((elapsed + 1))
    done
}

setup_iface() {
    iface=$(get_iface)

    # Never write an empty device value - if it couldn't be resolved even
    # after get_iface()'s poll, leave whatever uci already has alone
    # instead of blanking out a (possibly already-correct) prior value.
    if [ -z "$iface" ]; then
        log "ERROR: Could not resolve a network interface for $WAN_SECTION after waiting ${max_wait:-20}s - leaving existing uci config untouched."
        echo '{"error":"Network interface not found"}'
        return 1
    fi

    # network/firewall commit+restart touches the whole system, not just
    # this modem's section. Modem 0 and modem 1 now run their boot
    # sequences concurrently (bootup_ini_v2.sh), so serialize this part
    # against the other modem's simultaneous setup_iface() call rather
    # than racing two concurrent `uci commit` + `network restart` calls.
    touch /tmp/network_setup.lock
    exec 9>/tmp/network_setup.lock
    flock -x 9

    if [ -z "$(uci get network.$WAN_SECTION 2>/dev/null)" ]; then
        uci set network.$WAN_SECTION=interface
    fi

    uci set network.$WAN_SECTION.device="$iface"
    uci set network.$WAN_SECTION.proto="dhcp"
    uci set firewall.@zone[1].input=ACCEPT
    uci set firewall.@zone[1].forward=ACCEPT
    uci commit network
    uci commit firewall
    /etc/init.d/firewall restart
    /etc/init.d/network restart

    flock -u 9
    exec 9>&-

    ifconfig "$iface" up

    echo '{"status":"success","iface":"'$iface'"}'
}

check_internet() {
    log "Checking internet connectivity..."
    if ping -c 1 -W 5 8.8.8.8 >/dev/null 2>&1; then
        log "Internet connection: OK"
        return 0
    fi
    log "Internet connection: FAILED"
    return 1
}

wait_for_modem_reboot() {
    log "Waiting for modem to reboot and re-enumerate..."
    # Give the kernel time to disconnect the device node
    sleep 5

    local timeout=60
    local elapsed=0
    while [ ! -c "$MODEM_DEV" ] && [ $elapsed -lt $timeout ]; do
        sleep 2
        elapsed=$((elapsed + 2))
    done

    if [ -c "$MODEM_DEV" ]; then
        log "Modem device detected. Waiting for internal firmware boot..."
        sleep 10
        return 0
    fi

    log "ERROR: Modem device $MODEM_DEV did not reappear after ${timeout}s"
    return 1
}

# Enable the module's native auto-APN feature and bring up the OpenWrt
# interface. USB composite mode (ECM) is already guaranteed correct at this
# point - clm920_check_usbcfg.sh runs before this script, as the very first
# step in the boot sequence, and reboots the board if it isn't - so there is
# no USB-mode toggling to do here.
enable_autoapn() {
    log "Enabling native auto-APN (AT+AUTOAPN=1)..."
    at_cmd "AT+AUTOAPN=1" 3 > /dev/null

    sleep 5
    setup_iface
    get_ip
}

get_ip() {
    log "Retrieving IP address for $WAN_SECTION..."
    at_cmd "AT+CGPADDR" 3 | grep -oE '[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+' | head -n 1
    sleep 2
}

log "Starting CLM920 Auto Configuration..."
wait_for_sim_ready
enable_autoapn
check_internet
