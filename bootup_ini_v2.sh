#! /bin/sh

DEVICE="/dev/ttyUSB2"
DEVICE2="/dev/ttyUSB4"
max_wait=120
count=0
TEST_TARGET="8.8.8.8"

get_modem() {
    local usb_file="/sys/kernel/debug/usb/devices"

    if [ ! -f "$usb_file" ]; then
        mount -t debugfs none /sys/kernel/debug 2>/dev/null
        [ ! -f "$usb_file" ] && return 1
    fi

    awk '
    /^T:/ {
        is_modem = 0
        current_product = ""
    }

    /^S:[[:space:]]+Product=/ {
        # Strip the label to get just the model name
        p = $0
        sub(/^S:[[:space:]]+Product=/, "", p)
        # Clean up carriage returns
        gsub(/\r/, "", p)
        current_product = p
    }

    /Driver=(option|qmi_wwan|cdc_ether|cdc_mbim|qmi)/ {
        is_modem = 1
    }

    {
        if (is_modem && current_product != "" && current_product !~ /HUB/ && current_product !~ /Controller/) {
            gsub(/^[[:space:]]+|[[:space:]]+$/, "", current_product)
            if (current_product == "5G Module") current_product = "SRM810"
            if (current_product == "Mobile Composite Device Bus") current_product = "CLM920"
            if (current_product == "CLM920_HV9") current_product = "CLM920"
            print current_product
            exit 0
        }
    }
    ' "$usb_file"
}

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

get_sim_det_script() {
    local model="$1"
    case "$model" in
        "RG255AA-CN" | "RG255AA-EU")
            echo "/usr/bin/rg255a_sim_det.sh"
            logger -t "rc.local" "Selected SIM detection script for $model"
            ;;
        "Asrmicro")
            echo "/usr/bin/a7908e_sim_det.sh"
            logger -t "rc.local" "Selected SIM detection script for $model"
            ;;
        "CLM920")
            echo "/usr/bin/clm920_sim_det.sh"
            logger -t "rc.local" "Selected SIM detection script for $model"
            ;;
        "SRM810")
            echo "/usr/bin/srm810_sim_det.sh"
            logger -t "rc.local" "Selected SIM detection script for $model"
            ;;
        "RM500U" | "RM500U-"*)
            echo "/usr/bin/rm500u_sim_det.sh"
            logger -t "rc.local" "Selected SIM detection script for $model"
            ;;
        *)
            echo "Unknown modem model: $model. No SIM detection script available." >&2
            return 1
            ;;
    esac
}

get_script() {
    local dev="$1"
    local model="$2"
    if [ -c "$dev" ]; then
        logger -t "rc.local" "Modem device $dev is present."
        case "$model" in
        "RG255AA-CN" | "RG255AA-EU")
            logger -t "rc.local" "Using RG255AA auto config script"
            script="/usr/bin/rg255a_auto_config.sh"
            ;;
        "Asrmicro")
            logger -t "rc.local" "Using A7908E auto config script"
            script="/usr/bin/a7908e_auto_config.sh"
            ;;
        "CLM920")
            logger -t "rc.local" "Using CLM920 auto config script"
            script="/usr/bin/clm920_auto_config.sh"
            ;;
        "SRM810")
            logger -t "rc.local" "Using SRM810 auto config script"
            script="/usr/bin/srm810_auto_config.sh"
            ;;
        "RM500U" | "RM500U-"*)
            logger -t "rc.local" "Using RM500U auto config script"
            script="/usr/bin/rm500u_auto_config.sh"
            ;;
        *)
            logger -t "rc.local" "Unknown modem model: $model. Skipping auto configuration."
            exit
            ;;
        esac
    else
        logger -t "rc.local" "Error: Modem device $dev not found. Exiting auto configuration."
        exit 1
    fi
}

get_stats_script() {
    case "$MODEL" in
        "RG255AA-CN" | "RG255AA-EU")
            echo "/www/webUI/cgi-bin/rg255a_get_lte_stats.sh"
            ;;
        "Asrmicro")
            echo "/www/webUI/cgi-bin/a7908e_get_lte_stats.sh"
            ;;
        "CLM920")
            echo "/www/webUI/cgi-bin/clm920_get_lte_stats.sh"
            ;;
        "SRM810")
            echo "/www/webUI/cgi-bin/srm810_get_lte_stats.sh"
            ;;
        "RM500U" | "RM500U-"*)
            echo "/www/webUI/cgi-bin/rm500u_get_lte_stats.sh"
            ;;
        *)
            echo "Unknown modem model: $MODEL. No stats script available." >&2
            return 1
            ;;
    esac
}

check_internet() {
    local iface="${1:-usb0}"
    local max_attempts=5
    local attempt=0

    while [ $attempt -lt $max_attempts ]; do
        if ping -I "$iface" -c 1 -W 2 $TEST_TARGET >/dev/null 2>&1; then
            return 0
        fi
        attempt=$((attempt + 1))
        [ $attempt -lt $max_attempts ] && sleep 2
    done

    return 1
}

get_preboot_check_script() {
    local model="$1"
    case "$model" in
        "CLM920")
            echo "/usr/bin/clm920_check_usbcfg.sh"
            ;;
        *)
            return 1
            ;;
    esac
}

#ble script start
/usr/bin/get_ble_mac.sh > /tmp/get_ble_mac.log 2>&1
/usr/bin/ble_bridge.sh &

setup_modem_ipv6() {
    uci set network.$1=interface
    uci set network.$1.device="$2"
    uci set network.$1.proto='dhcpv6'
    uci set network.$1.reqaddress='try'
    uci set network.$1.reqprefix='auto'
    wan_zone_net add "$1"
    logger -t "rc.local" "IPv6 ($1) enabled on $2 via DHCPv6"
}

# remove_modem_ipv6 <interface> - drop it when its modem is not fitted
remove_modem_ipv6() {
    uci -q delete network.$1
    wan_zone_net del "$1"
}

FW_CHANGED=0
wan_zone_net() {
    local z
    for z in $(uci -q show firewall | sed -n 's/^firewall\.\([^.=]*\)=zone$/\1/p'); do
        [ "$(uci -q get firewall.$z.name)" = "wan" ] || continue
        if [ "$1" = "add" ]; then
            uci -q get firewall.$z.network | grep -qw "$2" || { uci add_list firewall.$z.network="$2" && FW_CHANGED=1; }
        else
            uci -q get firewall.$z.network | grep -qw "$2" && { uci del_list firewall.$z.network="$2" && FW_CHANGED=1; }
        fi
        return 0
    done
}

ETH1_IFACE=""
for s in wan wanb wanc; do
    if [ "$(uci -q get network.$s.device)" = "eth1" ]; then
        ETH1_IFACE="$s"
        break
    fi
done
ETH1_PROTO="dhcp"; ETH1_IPADDR=""; ETH1_NETMASK=""; ETH1_GATEWAY=""; ETH1_BCAST=""; ETH1_DNS=""
if [ -n "$ETH1_IFACE" ]; then
    case "$(uci -q get network.$ETH1_IFACE.proto)" in
        static) ETH1_PROTO="static" ;;
        none)   ETH1_PROTO="none" ;;
    esac
    ETH1_IPADDR=$(uci -q get network.$ETH1_IFACE.ipaddr)
    ETH1_NETMASK=$(uci -q get network.$ETH1_IFACE.netmask)
    ETH1_GATEWAY=$(uci -q get network.$ETH1_IFACE.gateway)
    ETH1_BCAST=$(uci -q get network.$ETH1_IFACE.broadcast)
    ETH1_DNS=$(uci -q get network.$ETH1_IFACE.dns)
    # static without an address would leave the WAN unusable
    [ "$ETH1_PROTO" = "static" ] && [ -z "$ETH1_IPADDR" ] && ETH1_PROTO="dhcp"
fi

# clear_wan_static <interface> - drop eth1's static/None leftovers from an
# interface that is being given to a modem (e.g. wan: eth1 -> usb0)
clear_wan_static() {
    uci -q delete network.$1.ipaddr
    uci -q delete network.$1.netmask
    uci -q delete network.$1.gateway
    uci -q delete network.$1.broadcast
    uci -q delete network.$1.dns
    uci -q delete network.$1.auto
}

# eth1_lan_bridge <add|del> - eth1 in br-lan only when its WAN is set to None
eth1_lan_bridge() {
    local ports
    ports=$(uci -q get network.@device[0].ports)
    if [ "$1" = "add" ]; then
        echo "$ports" | grep -qw eth1 || uci add_list network.@device[0].ports='eth1'
    else
        echo "$ports" | grep -qw eth1 && uci del_list network.@device[0].ports='eth1'
    fi
    return 0
}

# apply_eth1_wan <interface> - eth1 as the wired WAN on <interface> with the
# saved settings (DHCP when nothing was saved)
apply_eth1_wan() {
    local i="$1" d
    uci set network.$i=interface
    uci set network.$i.device='eth1'
    clear_wan_static "$i"
    uci set network.$i.proto="$ETH1_PROTO"
    case "$ETH1_PROTO" in
        static)
            uci set network.$i.ipaddr="$ETH1_IPADDR"
            [ -n "$ETH1_NETMASK" ] && uci set network.$i.netmask="$ETH1_NETMASK"
            [ -n "$ETH1_GATEWAY" ] && uci set network.$i.gateway="$ETH1_GATEWAY"
            [ -n "$ETH1_BCAST" ] && uci set network.$i.broadcast="$ETH1_BCAST"
            for d in $ETH1_DNS; do uci add_list network.$i.dns="$d"; done
            eth1_lan_bridge del
            ;;
        none)
            uci set network.$i.auto='0'
            eth1_lan_bridge add
            ;;
        *)
            eth1_lan_bridge del
            ;;
    esac
    wan_zone_net add "$i"
    logger -t "rc.local" "Wired WAN: eth1 on $i ($ETH1_PROTO)"
}

run_modem_boot_sequence() {
    local dev="$1"
    local iface="$2"
    local suffix="$3"
    local model="$4"

    PREBOOT_SCRIPT=$(get_preboot_check_script "$model" 2>/dev/null)
    if [ -n "$PREBOOT_SCRIPT" ] && [ -x "$PREBOOT_SCRIPT" ]; then
        logger -t "rc.local" "Running preboot check script: $PREBOOT_SCRIPT ($dev)"
        $PREBOOT_SCRIPT "$dev" "$suffix" > "/tmp/preboot_check${suffix}.log" 2>&1
        preboot_status=$?
        if [ "$preboot_status" -eq 99 ]; then
            logger -t "rc.local" "Preboot script triggered a board reboot; stopping this boot pass."
            exit 0
        fi
    fi

    logger "rc.local" "Detecting SIM ICCID for $dev ..."

    DET_SCRIPT=$(get_sim_det_script "$model" 2>/dev/null)
    logger -t "rc.local" "Using SIM detection script: ${DET_SCRIPT:-None}"

    if [ -n "$DET_SCRIPT" ] && [ -x "$DET_SCRIPT" ]; then
        $DET_SCRIPT "$dev" "$suffix" > "/tmp/sim_det${suffix}.log" 2>&1
    fi

    case "$model" in
        "RM500U" | "RM500U-"*)
            MODEM_DEV="$dev" at_cmd "AT+QNETDEVCTL=3,1,1" 3 > /dev/null
            ;;
    esac
    sleep 5

    if check_internet "$iface"; then
            logger "rc.local" "Detected $model on $dev"
            logger "rc.local" "Internet is ALREADY READY. No changes needed."
    else
        get_script "$dev" "$model"
        logger -t "rc.local" "Initializing LTE auto configuration ($dev) ..."
        $script "$dev" "$suffix" >> "/tmp/auto_config${suffix}.log"
        sleep 2

        logger -t "rc.local" "Initializing Internet connection ($dev) ..."
        /usr/bin/initialize_int.sh "$dev"
        sleep 10
    fi

    stats_script=$(get_stats_script "$model")
    logger -t "rc.local" "Using LTE data retrieval script: ${stats_script:-None} ($dev)"
    logger -t "rc.local" "Initializing LTE data retrieval ..."
    if [ -n "$stats_script" ] && [ -x "$stats_script" ]; then
        $stats_script "$dev" "$suffix" > "/tmp/stats_retrieve${suffix}.log" 2>&1
    fi
    sleep 2

    if [ -n "$stats_script" ] && [ -x "$stats_script" ]; then
        stats_file="/tmp/lte_stats${suffix}"
        retry_count=0
        max_retries=3

        # Check if file exists and contains the failure string
        while [ $retry_count -lt $max_retries ]; do
            if [ -f "$stats_file" ] && grep -q "No operator detected" "$stats_file"; then
                retry_count=$((retry_count + 1))
                logger -t "rc.local" "Warning: 'No operator detected' found in $stats_file. Retrying stats fetch ($retry_count/$max_retries)..."

                sleep 5
                $stats_script "$dev" "$suffix" > "/tmp/stats_retrieve${suffix}.log" 2>&1
            else
                # Operator detected cleanly, exit validation loop
                break
            fi
        done
    fi
}

#LTE/5G start
MODEL=$(get_modem)
echo "$MODEL" > /tmp/modem_model
# A regular file left at this path (e.g. a dev placeholder copied into /www/webUI)
# would make ln -s fail and the UI would keep reporting a stale modem, so replace it.
if [ ! -L "/www/webUI/modem_model" ]; then
    rm -f /www/webUI/modem_model
    ln -s /tmp/modem_model /www/webUI/modem_model
fi

if [ -z "$MODEL" ]; then
    VARIANT="mesh"
elif [ "$MODEL" = "CLM920" ] && [ -c "$DEVICE2" ]; then
    VARIANT="dual"
else
    VARIANT="single"
fi
echo "$VARIANT" > /tmp/modem_variant
if [ ! -L "/www/webUI/modem_variant" ]; then
    rm -f /www/webUI/modem_variant
    ln -s /tmp/modem_variant /www/webUI/modem_variant
fi
logger -t "rc.local" "Modem variant: $VARIANT"

if [ "$VARIANT" = "mesh" ]; then
    logger -t "rc.local" "No modem detected (mesh variant) - setting wan to eth1"

    # wan = eth1 (no modem, so eth1 is the sole WAN uplink), keeping the
    # settings saved on the WAN Configuration page
    apply_eth1_wan wan
    uci -q delete network.wan.metric

    # Drop failover interfaces left from an earlier boot with a modem fitted
    # (single: wanb=eth1, dual: wanc=eth1) - otherwise eth1 ends up in two
    # interfaces, both running DHCP and adding duplicate default routes.
    uci -q delete network.wanb
    uci -q delete network.wanc

    # no modem: drop the modem IPv6 interfaces (usb0 / usb1 do not exist)
    remove_modem_ipv6 wan6
    remove_modem_ipv6 wanb6

    uci commit network

elif [ "$VARIANT" = "dual" ]; then
    logger -t "rc.local" "Configuring dual modem network/mwan3"

    # wan set to usb0 (clear any eth1 settings left from a no-modem boot)
    uci set network.wan.device='usb0'
    clear_wan_static wan
    uci set network.wan.proto='dhcp'
    uci set network.wan.metric='10'

    # wanb = usb1, wanc = eth1 (lowest priority, saved wired WAN settings)
    uci set network.wanb=interface
    uci set network.wanb.device='usb1'
    clear_wan_static wanb
    uci set network.wanb.proto='dhcp'
    uci set network.wanb.metric='10'

    apply_eth1_wan wanc
    uci set network.wanc.metric='30'

    # IPv6 via both modems
    setup_modem_ipv6 wan6 usb0
    setup_modem_ipv6 wanb6 usb1

    uci commit network

    # Apply dual modem mwan3 config
    cp /etc/config/cwh6-loadbal /etc/config/mwan3
    logger -t "rc.local" "Applied cwh6-loadbal mwan3 config"

    ip route flush table 2
    ip route flush table 3
    ifup wanb
    [ "$ETH1_PROTO" != "none" ] && ifup wanc
    sleep 5
    mwan3 restart

else
    logger -t "rc.local" "Configuring single modem network/mwan3"

    # wan set to usb0 (clear any eth1 settings left from a no-modem boot)
    uci set network.wan.device='usb0'
    clear_wan_static wan
    uci set network.wan.proto='dhcp'
    uci set network.wan.metric='10'

    # wanb = eth1 as failover, with the saved wired WAN settings.
    # apply_eth1_wan creates the section if a previous no-modem boot deleted it.
    apply_eth1_wan wanb
    uci set network.wanb.metric='20'

    # Drop wanc left from an earlier dual-modem boot (wanc=eth1 would
    # duplicate wanb=eth1)
    uci -q delete network.wanc

    # IPv6 via the modem; drop the second modem's IPv6 left from a dual boot
    setup_modem_ipv6 wan6 usb0
    remove_modem_ipv6 wanb6

    uci commit network

    # Apply single modem mwan3 config
    cp /etc/config/cwh6-mwan3 /etc/config/mwan3
    logger -t "rc.local" "Applied cwh6-mwan3 mwan3 config"

    ip route flush table 2
    [ "$ETH1_PROTO" != "none" ] && ifup wanb
    sleep 5
    mwan3 restart
fi

if [ "$FW_CHANGED" = "1" ]; then
    uci commit firewall
    /etc/init.d/firewall reload
    logger -t "rc.local" "Firewall wan zone updated for modem IPv6 interfaces"
fi
/etc/init.d/network restart

if [ "$VARIANT" = "mesh" ]; then
    logger -t "rc.local" "No modem detected (mesh variant) - skipping modem boot sequence"
else
    run_modem_boot_sequence "$DEVICE" "usb0" "" "$MODEL" &
    MODEM0_PID=$!

    if [ "$VARIANT" = "dual" ]; then
        run_modem_boot_sequence "$DEVICE2" "usb1" "_1" "$MODEL" &
        MODEM1_PID=$!
    fi

    wait "$MODEM0_PID"
    [ -n "$MODEM1_PID" ] && wait "$MODEM1_PID"
fi

logger -t "rc.local" "Populating frequency list ..."
/usr/bin/get_supported_freq_list.sh > /tmp/freq_debug.log 2>&1

/etc/init.d/uhttpd restart

wait_for_wlan_mac() {
    local iface="$1"
    local max_wait=20
    local waited=0
    local mac=""

    if [ "$VARIANT" = "mesh" ]; then
        max_wait=60
    fi

    while [ $waited -lt $max_wait ]; do
        mac=$(cat "/sys/class/net/$iface/address" 2>/dev/null)
        if [ -n "$mac" ] && [ "$mac" != "00:00:00:00:00:00" ]; then
            logger -t "rc.local" "$iface MAC ready after ${waited}s: $mac"
            return 0
        fi
        sleep 1
        waited=$((waited + 1))
    done

    logger -t "rc.local" "$iface MAC still not ready (empty or all-zero) after ${max_wait}s; prodinfo.sh will report N/A for it"
    return 1
}

wait_for_wlan_mac "wlan0"
wait_for_wlan_mac "wlan1"

/usr/bin/prodinfo.sh > /tmp/prod_info.log 2>&1


