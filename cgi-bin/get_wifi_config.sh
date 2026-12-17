#!/bin/sh
echo "Content-Type: application/json"
echo ""

get_channel_number() {
    local freq=$1
    if [ "$freq" -ge 2412 ] && [ "$freq" -le 2484 ]; then
        echo $(( (freq - 2407) / 5 ))
        return
    fi
    if [ "$freq" -ge 5180 ] && [ "$freq" -le 5885 ]; then
        echo $(( (freq - 5000) / 5 ))
        return
    fi
    if [ "$freq" -ge 5955 ] && [ "$freq" -le 7115 ]; then
        echo $(( (freq - 5950) / 5 ))
        return
    fi
    echo "?"
}

get_current_channel(){
    local device=$1
    dev=$(get_iface_for_radio $device)
    iw dev "$dev" info 2>/dev/null | awk '/channel/ {print $2; exit}'
}

get_current_freq() {
    local device=$1
    dev=$(get_iface_for_radio $device)
    iw dev "$dev" info 2>/dev/null | awk '/channel/ {print $3; exit}' | awk -F '(' '{print $2; exit}'
}


get_current_band() {
    local freq_mhz=$(get_current_freq $1)
    if [ -z "$freq_mhz" ]; then
        case "$(uci -q get wireless.$1.band)" in
            2g) echo "2.4GHz" ;;
            5g) echo "5GHz" ;;
            6g) echo "6GHz" ;;
            *) echo "Unknown" ;;
        esac
        return
    fi
    if [ "$freq_mhz" -ge 2412 ] && [ "$freq_mhz" -le 2484 ]; then
        echo "2.4GHz"
    elif [ "$freq_mhz" -ge 5180 ] && [ "$freq_mhz" -le 5885 ]; then
        echo "5GHz"
    elif [ "$freq_mhz" -ge 5955 ] && [ "$freq_mhz" -le 7115 ]; then
        echo "6GHz"
    else
        echo "Unknown"
    fi
}

get_bitrate_from_iwinfo() {
    local device=$1
    local iface=$(get_iface_for_radio $device)

    if [ -z "$iface" ]; then
        echo "Unknown"
        return
    fi

    iwinfo "$iface" info 2>/dev/null | grep "Bit Rate" | awk -F ':' '{print $2, $3}'
}

get_iface_ssid_map() {
    # NOTE: $2 only captures the first whitespace-delimited word of the ssid
    # line, so multi-word SSIDs (e.g. "Compex Office") were silently
    # truncated to "Compex" here. Two interfaces on the same radio whose
    # SSIDs share a first word (e.g. an original AP "Compex Office" and a
    # virtual AP "Compex Guest") would both map to the same truncated key,
    # so a lookup by ssid text could return either interface's data -
    # exactly the kind of "which is which" ambiguity that produces a swap.
    # Keep the whole ssid string (fields 2..NF) instead.
    iw dev | awk '
    /Interface/ { iface=$2 }
    /ssid/ { ssid=$2; for (i=3;i<=NF;i++) ssid = ssid " " $i; print iface, ssid }
    ' > /tmp/iface_ssid_map.txt
}

# Resolve a UCI wifi-iface section (e.g. "default_radio0", "wifinet1") to
# its actual kernel interface name (e.g. "wlan0", "wlan0-1") via ubus, which
# tracks this mapping directly - no ssid text matching involved, so it can't
# be confused by two interfaces sharing part of their SSID.
get_ifname_for_section() {
    local section="$1"
    ubus call network.wireless status 2>/dev/null \
        | jsonfilter -e "@.*.interfaces[@.section=\"$section\"].ifname" 2>/dev/null \
        | head -n1
}

get_bssid_by_ssid() {
    local target_ssid="$1"
    local mode="$2"
    local iface
    local bssid="Unknown"

    while read iface ssid; do
        if [ "$ssid" = "$target_ssid" ]; then
            if [ "$mode" = "ap" ]; then
                bssid=$(cat /sys/class/net/$iface/address 2>/dev/null)
            elif [ "$mode" = "sta" ]; then
                bssid=$(iw dev "$iface" link | awk '/Connected to/ {print $3}')
            fi
            break
        fi
    done < /tmp/iface_ssid_map.txt

    echo "$bssid"
}

# Primary lookup: resolve the actual ifname for this UCI section via ubus
# (unambiguous - keyed by section, not by broadcast SSID text) and read its
# BSSID directly. Falls back to the legacy SSID-text-matching lookup only if
# ubus/jsonfilter can't resolve an ifname for some reason, so behavior never
# regresses below what it was before.
get_iface_bssid() {
    local section="$1"
    local target_ssid="$2"
    local mode="$3"
    local ifname
    local bssid

    ifname=$(get_ifname_for_section "$section")

    if [ -n "$ifname" ]; then
        if [ "$mode" = "ap" ]; then
            bssid=$(cat /sys/class/net/$ifname/address 2>/dev/null)
        elif [ "$mode" = "sta" ]; then
            bssid=$(iw dev "$ifname" link 2>/dev/null | awk '/Connected to/ {print $3}')
        fi
    fi

    if [ -z "$bssid" ]; then
        bssid=$(get_bssid_by_ssid "$target_ssid" "$mode")
    fi

    echo "$bssid"
}

get_cur_txpower() {
    local device=$1
    dev=$(get_iface_for_radio $device)
    iwinfo "$dev" info 2>/dev/null | grep -i "tx-power" | awk -F ':' '{print $2; exit}' | awk '{print $1}'
}

# An unset "disabled" means the radio is enabled. This used to echo a status
# message here, which was captured into the JSON value and made the whole
# response invalid (no interfaces shown) whenever the option was missing.
get_cur_enabled() {
    uci -q get wireless.$1.disabled || echo "0"
}

# Escape a value for a JSON string - SSIDs and keys can contain " or \
json_esc() {
    printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' | tr -d '\r\n\t'
}

# All interfaces iw lists on radioN's phy (phy#N)
radio_ifaces() {
    local phy_index=${1#radio}
    iw dev | awk -v p="$phy_index" '
        /phy#/ {phy=$1; sub("phy#","",phy)}
        /Interface/ {if (phy==p) print $2}
    '
}

# The interface that represents radioN: an AP that is on a channel, else any
# interface on a channel, else the first one. In EZMesh agent mode the radio
# also carries the backhaul STA, which can be listed first and has no channel
# until it associates - picking it made the band "Unknown" (edit window broke).
get_iface_for_radio() {
    local ifc info first="" any=""
    for ifc in $(radio_ifaces "$1"); do
        [ -z "$first" ] && first="$ifc"
        info=$(iw dev "$ifc" info 2>/dev/null)
        echo "$info" | grep -q "channel" || continue
        if echo "$info" | grep -q "type AP"; then
            echo "$ifc"
            return
        fi
        [ -z "$any" ] && any="$ifc"
    done
    echo "${any:-$first}"
}

# supported_freq_list for radioN from any of its interfaces
get_freq_list_file() {
    local ifc
    for ifc in $(get_iface_for_radio "$1") $(radio_ifaces "$1"); do
        if [ -f "/tmp/sysnet/$ifc/supported_freq_list" ]; then
            echo "/tmp/sysnet/$ifc/supported_freq_list"
            return
        fi
    done
}

get_phy_from_radio() {
    local radio=$1
    local index=${radio#radio}  # extract numeric part
    echo "phy$index"
}

get_hwmode() {
    local htmode=$1

    case "$htmode" in 
        *EHT*)
            hwmode="11be"
            ;;
        *HE*)
            hwmode="11ax"
            ;;
        *HT*)
            hwmode="11n"
            ;;
        *VHT*)
            hwmode="11ac"
            ;;
        *)
            hwmode="legacy"
            ;;
    esac

    echo "$hwmode"
}

#if [ -f "$MLO_STATUS_FILE" ]; then
#    MLO_INFO=$(cat "$MLO_STATUS_FILE")
#else
#    MLO_INFO="0,-"
#fi

#MLO_STATUS_FILE="/www/compex-web-ui/cgi-bin/mlo-status"

#if [ -f "$MLO_STATUS_FILE" ]; then
#    MLO_INFO=$(cat "$MLO_STATUS_FILE" | tr -d '\r') 
#else
#    MLO_INFO="0,-"
#fi

#MLO_STATUS=$(echo "$MLO_INFO" | cut -d',' -f1)
#MLO_BANDS=$(echo "$MLO_INFO" | cut -d',' -f2)

#echo "{"
#echo "  \"mlo_status\": \"$MLO_STATUS\","
#echo "  \"mlo_bands\": \"$MLO_BANDS\","

echo "{"
wifi_devices=$(uci show wireless | grep "=wifi-device" | cut -d. -f2 | cut -d= -f1)
total_devices=$(echo "$wifi_devices" | wc -l)
count=0

for device in $wifi_devices; do
    type=$(uci get wireless.$device.type 2>/dev/null)
    channel=$(uci get wireless.$device.channel 2>/dev/null)
    current_channel=$(get_current_channel $device)
    current_freq=$(get_current_freq "$device")
    current_band=$(get_current_band "$device")
    bitrate=$(get_bitrate_from_iwinfo $device)
    band=$(uci get wireless.$device.band 2>/dev/null)
    htmode=$(uci get wireless.$device.htmode 2>/dev/null)
    hwmode=$(get_hwmode "$htmode")
    disabled=$(get_cur_enabled "$device")
    txpower=$(get_cur_txpower $device)                       # live, from iwinfo
    txpower_set=$(uci -q get wireless.$device.txpower)        # saved; empty = MAX
    country=$(uci get wireless.$device.country 2>/dev/null)
    # Auto (GeoIP at boot, wifi-country-auto) unless a country was picked by hand
    if [ "$(uci -q get system.@system[0].wifi_country_manual)" = "1" ]; then
        country_auto=0
    else
        country_auto=1
    fi

    echo "  \"$device\": {"
    echo "    \"device\": \"$device\","
    echo "    \"type\": \"$type\","
    echo "    \"channel\": \"$channel\","
    echo "    \"current_channel\": \"$current_channel\","
    echo "    \"current_band\": \"$current_band\","
    echo "    \"bitrate\": \"$bitrate\","
    echo "    \"hwmode\": \"$hwmode\","

    if [ -n "$htmode" ]; then
        echo "    \"htmode\": \"$htmode\","
    fi

    echo "    \"disabled\": \"$disabled\","
    echo "    \"txpower\": \"$txpower\","
    echo "    \"txpower_set\": \"$txpower_set\","
    echo "    \"country\": \"$country\","
    echo "    \"country_auto\": \"$country_auto\","

    freq_list_file=$(get_freq_list_file $device)
    if [ -n "$freq_list_file" ]; then
        freq_list=$(cat "$freq_list_file")

        echo "    \"channel_options\": {"
        first_band=1

        channels_24=""
        for freq in $freq_list; do
            if [ "$freq" -ge 2412 ] && [ "$freq" -le 2484 ]; then
                channel_num=$(get_channel_number $freq)
                channels_24="$channels_24 \"$channel_num ($freq MHz)\","
            fi
        done
        if [ -n "$channels_24" ]; then
            if [ "$first_band" -eq 0 ]; then echo ","; fi
            first_band=0
            echo "      \"2.4GHz\": [\"auto (2.4GHz)\",${channels_24%?}]"
        fi

        channels_5=""
        for freq in $freq_list; do
            if [ "$freq" -ge 5180 ] && [ "$freq" -le 5885 ]; then
                channel_num=$(get_channel_number $freq)
                channels_5="$channels_5 \"$channel_num ($freq MHz)\","
            fi
        done
        if [ -n "$channels_5" ]; then
            if [ "$first_band" -eq 0 ]; then echo ","; fi
            first_band=0
            echo "      \"5GHz\": [\"auto (5GHz)\",${channels_5%?}]"
        fi

        channels_6=""
        for freq in $freq_list; do
            if [ "$freq" -ge 5955 ] && [ "$freq" -le 7115 ]; then
                channel_num=$(get_channel_number $freq)
                channels_6="$channels_6 \"$channel_num ($freq MHz)\","
            fi
        done
        if [ -n "$channels_6" ]; then
            if [ "$first_band" -eq 0 ]; then echo ","; fi
            echo "      \"6GHz\": [\"auto (6GHz)\",${channels_6%?}]"
        fi

        echo "    },"
    fi

    #supported_bands_file="/tmp/sysnet/$device/supported_bands"
    phy=$(get_phy_from_radio $device)
    get_supported_bands="$current_band"
    if [ -n "$get_supported_bands" ]; then
        #supported_bands=$(tr '\n' '/' < "$get_supported_bands" | sed 's:/$::')
        supported_bands="$get_supported_bands"
    else
        supported_bands="unknown"
    fi

    echo "    \"supported_bands\": \"$supported_bands\","

    echo "    \"interfaces\": ["

    wifi_ifaces=$(uci show wireless | grep "=wifi-iface" | cut -d. -f2 | cut -d=                                                                                                                             -f1)
    first_iface=1

    get_iface_ssid_map

    for iface in $wifi_ifaces; do
        iface_device=$(uci get wireless.$iface.device 2>/dev/null)
        if [ "$iface_device" = "$device" ]; then
            network=$(uci get wireless.$iface.network 2>/dev/null)
            mode=$(uci get wireless.$iface.mode 2>/dev/null)
            ssid=$(uci get wireless.$iface.ssid 2>/dev/null)
            full_encryption=$(uci get wireless.$iface.encryption 2>/dev/null)
            sae_enabled=$(uci get wireless.$iface.sae 2>/dev/null)

            encryption=""
            cipher="auto"

            if [ "$sae_enabled" = "1" ]; then
                encryption="sae"
                cipher="CCMP"
                key=$(uci get wireless.$iface.sae_password 2>/dev/null)
            else
                if echo "$full_encryption" | grep -q '+'; then
                    encryption="${full_encryption%%+*}"
                    cipher="${full_encryption##*+}"
                else
                    encryption="$full_encryption"
                    case "$full_encryption" in
                        *tkip*) cipher="TKIP" ;;
                        *ccmp*) cipher="CCMP" ;;
                        *gcmp*) cipher="GCMP" ;;
                        *) cipher="auto" ;;
                    esac
                fi
                key=$(uci get wireless.$iface.key 2>/dev/null)
            fi
            bssid=$(get_iface_bssid "$iface" "$ssid" "$mode")

            if [ "$first_iface" -eq 0 ]; then
                echo ","
            fi

            first_iface=0

            echo "      {"
            echo "        \"iface\": \"$iface\","
            echo "        \"network\": \"$network\","
            echo "        \"mode\": \"$mode\","
            echo "        \"ssid\": \"$(json_esc "$ssid")\","
            echo "        \"bssid\": \"$bssid\","
            echo "        \"encryption\": \"$encryption\","
            echo "        \"cipher\": \"$cipher\""

            if [ -n "$key" ]; then
                echo "        ,\"key\": \"$(json_esc "$key")\""
            fi

            echo "      }"
        fi
    done

    echo ""
    echo "    ]"
    count=$((count + 1))
    if [ $count -lt $total_devices ]; then
        echo "  },"
    else
        echo "  }"
    fi
done

echo "}"

