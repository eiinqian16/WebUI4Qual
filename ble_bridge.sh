#!/bin/sh

UART_DEV="/dev/ttyCH341USB0"
BAUD_RATE="115200"
USER_DB="/etc/init.d/login"
AUTH_VERIFIED=0
LOCK_FILE="/var/lock/LCK..$(basename "$UART_DEV")"

cleanup() {
    rm -f "$LOCK_FILE"
}

trap cleanup EXIT INT TERM

if [ ! -e "$UART_DEV" ]; then
    printf "Error: %s not found.\r\n" "$UART_DEV"
    exit 1
fi

printf "Checking network configuration...\n" >&2
NEEDS_RESTART=0

if ! uci -q get network.wwan > /dev/null; then
    printf "wwan interface not found. Creating...\n" >&2
    uci set network.wwan=interface
    uci set network.wwan.proto='dhcp'
    uci add_list firewall.@zone[1].network='wwan' 2>/dev/null
    
    uci commit network
    uci commit firewall
    NEEDS_RESTART=1
fi

if [ "$NEEDS_RESTART" -eq 1 ]; then
    printf "Restarting network to apply wwan...\n" >&2
    /etc/init.d/network restart
    sleep 2
fi

printf "Starting BLE-UART Bridge V2 (Pro)...\r\n"

###main
microcom -s $BAUD_RATE -X $UART_DEV | while read -r line; do
    
    line=$(echo "$line" | tr -d '\r\n')
    [ -z "$line" ] && continue

    printf "Received: %s\n" "$line"

    if echo "$line" | grep -q "BLE_INFO:"; then
        CLEAN_INFO=$(echo "$line" | grep -o "BLE_INFO:.*" | tr -d '\r')
        echo "$CLEAN_INFO" > /tmp/ble_info
        printf "Received CH592 Hardware Info: %s\n" "$CLEAN_INFO" >&2
        continue
    fi

    if echo "$line" | grep -q "^AUTH:"; then
        MODE_OR_USER=$(echo "$line" | cut -d':' -f2)

        if [ "$MODE_OR_USER" = "RESCUE" ]; then
            IS_RESCUE=1
            AUTH_USER=$(echo "$line" | cut -d':' -f3)
            AUTH_PASS=$(echo "$line" | cut -d':' -f4-)
        else
            IS_RESCUE=0
            AUTH_USER="$MODE_OR_USER"
            AUTH_PASS=$(echo "$line" | cut -d':' -f3-)
        fi

        if [ "$IS_RESCUE" -eq 1 ]; then
            UPTIME=$(awk '{print int($1)}' /proc/uptime 2>/dev/null || echo "9999")
            if [ "$UPTIME" -gt 180 ]; then
                AUTH_VERIFIED=0
                printf "AUTH:RESCUE_EXPIRED\r\n" > $UART_DEV
                printf "Auth rejected: Rescue window expired (%ss > 180s)\n" "$UPTIME" >&2
                continue
            fi
        fi

        if grep -q "^$AUTH_USER:" "$USER_DB" 2>/dev/null; then
            STORED_HASH=$(grep "^$AUTH_USER:" "$USER_DB" | awk -F':' '{print $2}')
            if [ -z "$AUTH_PASS" ]; then
                INPUT_HASH="e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
            else
                INPUT_HASH=$(echo -n "$AUTH_PASS" | sha256sum | awk '{print $1}')
            fi

            if [ "$INPUT_HASH" = "$STORED_HASH" ]; then
                AUTH_VERIFIED=1
                printf "AUTH:OK\r\n" > $UART_DEV
                printf "Auth success for user '%s'\n" "$AUTH_USER" >&2
            else
                AUTH_VERIFIED=0
                printf "AUTH:FAIL\r\n" > $UART_DEV
                printf "Auth failed: wrong password for '%s'\n" "$AUTH_USER" >&2
            fi
        else
            AUTH_VERIFIED=0
            printf "AUTH:FAIL\r\n" > $UART_DEV
            printf "Auth failed: unknown user '%s'\n" "$AUTH_USER" >&2
        fi
        continue
    fi

    # Block all other commands until AUTH is verified
    if [ "$AUTH_VERIFIED" -ne 1 ]; then
        printf "AUTH:REQUIRED\r\n" > $UART_DEV
        printf "Rejected '%s': not authenticated\n" "$line" >&2
        continue
    fi

    if [ "$line" = "GET:ALL" ]; then
        uci commit wireless
        printf "VERSION:clourney_v1\r\n" > $UART_DEV
        usleep 100000 2>/dev/null || sleep 0.1

        LAN_IP=$(uci -q get network.lan.ipaddr)
        [ -n "$LAN_IP" ] && printf "HOST:%s\r\n" "$LAN_IP" > $UART_DEV
        usleep 100000 2>/dev/null || sleep 0.1

        RADIOS=$(uci show wireless | grep '=wifi-device' | cut -d'=' -f1 | cut -d'.' -f2)

        for DEV in $RADIOS; do
            [ -z "$DEV" ] && continue

            BAND=$(uci -q get wireless.$DEV.band || echo "unknown")
            CHAN=$(uci -q get wireless.$DEV.channel || echo "auto")
            COUNTRY=$(uci -q get wireless.$DEV.country || echo "US")
            HTMODE=$(uci -q get wireless.$DEV.htmode || echo "HT20")

            IFACES=$(uci show wireless | grep "\.device='$DEV'" | cut -d'.' -f2)

            if [ -z "$IFACES" ]; then
                printf "DATA:%s_none::1:%s:%s:%s::%s:none:ap\r\n" \
                       "$DEV" "$BAND" "$CHAN" "$COUNTRY" "$HTMODE" > $UART_DEV
                usleep 150000 2>/dev/null || sleep 0.2
            else
                for IFACE_ID in $IFACES; do
                    [ -z "$IFACE_ID" ] && continue
                    SSID=$(uci -q get wireless.$IFACE_ID.ssid)
                    DISABLED=$(uci -q get wireless.$IFACE_ID.disabled || echo "0")
                    KEY=$(uci -q get wireless.$IFACE_ID.key)
                    MODE=$(uci -q get wireless.$IFACE_ID.mode || echo "ap")
                    ENCRYPTION=$(uci -q get wireless.$IFACE_ID.encryption || echo "none")

                    printf "DATA:%s:%s:%s:%s:%s:%s:%s:%s:%s:%s\r\n" \
                           "$IFACE_ID" "$SSID" "$DISABLED" "$BAND" "$CHAN" "$COUNTRY" "$KEY" "$HTMODE" "$ENCRYPTION" "$MODE" > $UART_DEV
                    usleep 150000 2>/dev/null || sleep 0.2
                done
            fi
        done
        continue
    fi

    if [ "$line" = "APPLY" ]; then
        printf "Applying Changes...\n" >&2
        uci commit wireless
        printf "APPLY:OK\r\n" > $UART_DEV
        (wifi) &
        continue
    fi

    if echo "$line" | grep -q "^ADD:"; then
        RADIO_ID=$(echo "$line" | cut -d':' -f2 | tr -d '\r')
        MODE=$(echo "$line" | cut -d':' -f3 | tr -d '\r')
        SSID=$(echo "$line" | cut -d':' -f4 | tr -d '\r')
        ENC=$(echo "$line" | cut -d':' -f5 | tr -d '\r')
        KEY=$(echo "$line" | cut -d':' -f6- | tr -d '\r')

        [ -z "$RADIO_ID" ] && continue

        if [ "$MODE" = "sta" ]; then
            EXISTING_STA=""
            SECTIONS=$(uci show wireless | grep '=wifi-iface' | cut -d'=' -f1 | cut -d'.' -f2)
            for SEC in $SECTIONS; do
                DEV=$(uci -q get wireless.$SEC.device)
                M=$(uci -q get wireless.$SEC.mode)
                if [ "$DEV" = "$RADIO_ID" ] && [ "$M" = "sta" ]; then
                    EXISTING_STA="$SEC"
                    break
                fi
            done

            if [ -n "$EXISTING_STA" ]; then
                NEW_ID="$EXISTING_STA"
            else
                NUM=1
                while uci -q get wireless.${RADIO_ID}_${NUM} > /dev/null; do
                    NUM=$((NUM + 1))
                done
                NEW_ID="${RADIO_ID}_${NUM}"
                uci set wireless.$NEW_ID=wifi-iface
                uci set wireless.$NEW_ID.device="$RADIO_ID"
                uci set wireless.$NEW_ID.mode='sta'
                uci set wireless.$NEW_ID.network='wwan'
            fi

            uci set wireless.$NEW_ID.ssid="$SSID"
            uci set wireless.$NEW_ID.encryption="${ENC:-psk2}"
            [ -n "$KEY" ] && uci set wireless.$NEW_ID.key="$KEY"
            uci set wireless.$NEW_ID.disabled='0'
        else
            NUM=1
            while uci -q get wireless.${RADIO_ID}_${NUM} > /dev/null; do
                NUM=$((NUM + 1))
            done
            NEW_ID="${RADIO_ID}_${NUM}"
            uci set wireless.$NEW_ID=wifi-iface
            uci set wireless.$NEW_ID.device="$RADIO_ID"
            uci set wireless.$NEW_ID.mode='ap'
            uci set wireless.$NEW_ID.network='lan'
            uci set wireless.$NEW_ID.ssid="${SSID:-Compex_$NEW_ID}"
            uci set wireless.$NEW_ID.encryption="${ENC:-none}"
            [ -n "$KEY" ] && uci set wireless.$NEW_ID.key="$KEY"
        fi

        uci commit wireless
        printf "SET:OK:%s\r\n" "$NEW_ID" > $UART_DEV
        (wifi) &
        continue
    fi

    if echo "$line" | grep -q "^CHECK_STA:"; then
        TARGET_ID=$(echo "$line" | cut -d':' -f2 | tr -d '\r')
        RADIO_DEV=$(uci -q get wireless.$TARGET_ID.device)
        IFNAME=$(ubus call network.wireless status | jsonfilter -e "@.$RADIO_DEV.interfaces[@.section='$TARGET_ID'].ifname")

        if [ -z "$IFNAME" ]; then
            printf "STA_RES|%s|FAIL|NO_INTERFACE\r\n" "$TARGET_ID" > $UART_DEV
            continue
        fi

        WPA_STATUS=$(wpa_cli -i "$IFNAME" status)
        WPA_STATE=$(echo "$WPA_STATUS" | grep "wpa_state=" | cut -d'=' -f2)

        if [ "$WPA_STATE" = "COMPLETED" ]; then
            IP_ADDR=$(ifconfig "$IFNAME" | grep 'inet addr' | cut -d: -f2 | awk '{print $1}')
            printf "STA_RES|%s|OK|%s\r\n" "$TARGET_ID" "${IP_ADDR:-GETTING_IP}" > $UART_DEV
            printf "Result: Real Connected!\n" >&2
        else
            RECENT_LOGS=$(logread | grep "$IFNAME" | tail -n 20)
            
            if echo "$RECENT_LOGS" | grep -q "WRONG_KEY"; then
                printf "STA_RES|%s|FAIL|WRONG_KEY\r\n" "$TARGET_ID" > $UART_DEV
                printf "Result: Password Error (Verified by Log)\n" >&2
            elif echo "$RECENT_LOGS" | grep -q "4-Way Handshake failed"; then
                printf "STA_RES|%s|FAIL|HANDSHAKE_ERR\r\n" "$TARGET_ID" > $UART_DEV
            else
                printf "STA_RES|%s|WAIT|%s\r\n" "$TARGET_ID" "$WPA_STATE" > $UART_DEV
                printf "Result: Still trying (%s)...\n" "$WPA_STATE" >&2
            fi
        fi
        continue
    fi

    if echo "$line" | grep -q "^DEL:"; then
        TARGET_ID=$(echo "$line" | cut -d':' -f2 | tr -d '\r')
        TARGET_ID=${TARGET_ID#iface_} 
        if [ -n "$TARGET_ID" ]; then
            uci delete wireless.$TARGET_ID
            uci commit wireless
            printf "DEL:OK\r\n" > $UART_DEV
            (wifi) &
        fi
        continue
    fi

    if echo "$line" | grep -q "^SCAN:"; then
        IFNAME=$(echo "$line" | cut -d':' -f2 | tr -d '\r')
        ifconfig "$IFNAME" up 2>/dev/null
        timeout 5 iwinfo "$IFNAME" scan | awk -v dev="$UART_DEV" '
        /Cell/ { mac=$5 }
        /ESSID:/ { ssid=$0; sub(/.*ESSID: "/, "", ssid); sub(/".*/, "", ssid) }
        /Channel:/ { chan=$4 }
        /Signal:/ { sig=$2 }
        /Encryption:/ {
            enc="OPEN"; if ($0 ~ /SAE|WPA3/) enc="WPA3"; else if ($0 ~ /WPA2/) enc="WPA2";
            if (ssid != "" && ssid != "unknown") {
                printf "SCAN_RES|%s|%s|%s|%s|%s\r\n", sig, enc, chan, mac, ssid > dev
            }
            fflush(); ssid=""; sig=""; mac=""; chan="";
        }'
        printf "SCAN_END\r\n" > $UART_DEV
        continue
    fi

    ACTION=$(echo "$line" | cut -d':' -f1)
    if [ "$ACTION" = "SET" ]; then
        RAW_ID=$(echo "$line" | cut -d':' -f2); KEY=$(echo "$line" | cut -d':' -f3); VAL=$(echo "$line" | cut -d':' -f4-)
        ID=${RAW_ID#iface_}
        [ -z "$ID" ] || [ -z "$KEY" ] && continue

        DEV_TARGET=$(uci -q get wireless.${ID}.device)
        [ -z "$DEV_TARGET" ] && DEV_TARGET="$ID"

        case "$KEY" in
            SSID)       uci set wireless.${ID}.ssid="$VAL" ;;
            KEY)        uci set wireless.${ID}.key="$VAL" ;;
            STATUS)     uci set wireless.${ID}.disabled="$VAL" ;;
            CHAN)       uci set wireless.${DEV_TARGET}.channel="$VAL" ;;
            COUNTRY)
                if [ "$VAL" = "AUTO" ]; then
                    # Back to auto: let wifi-country-auto (GeoIP) set it
                    uci set system.@system[0].wifi_country_manual=0
                    uci commit system
                    rm -f /tmp/wifi-country-done
                    [ -x /usr/sbin/wifi-country-auto ] && \
                        ( sleep 10; /usr/sbin/wifi-country-auto ) </dev/null >/dev/null 2>&1 &
                else
                    # Manual choice: stop boot-time GeoIP from overriding it
                    if [ "$(uci -q get wireless.${DEV_TARGET}.country)" != "$VAL" ]; then
                        uci set system.@system[0].wifi_country_manual=1
                        uci commit system
                    fi
                    uci set wireless.${DEV_TARGET}.country="$VAL"
                fi ;;
            HTMODE)     uci set wireless.${DEV_TARGET}.htmode="$VAL" ;;
            ENCRYPTION) uci set wireless.${ID}.encryption="$VAL" ;;
        esac
        
        uci commit wireless
        printf "SET:OK\r\n" > $UART_DEV

        RELOAD_PID_FILE="/tmp/wifi_reload_timer.pid"
        if [ -f "$RELOAD_PID_FILE" ]; then
            kill -9 $(cat "$RELOAD_PID_FILE") 2>/dev/null
            rm -f "$RELOAD_PID_FILE"
        fi

        (
            echo $$ > "$RELOAD_PID_FILE"
            sleep 1
            rm -f "$RELOAD_PID_FILE"
            printf "Executing wifi reload...\n" >&2
            wifi reload >/dev/null 2>&1
        ) &

        continue
    fi
done

