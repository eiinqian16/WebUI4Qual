#!/bin/sh
echo "Content-Type: text/plain"
echo ""

LOG_FILE="/tmp/wifi_config.log"

echo "---- New Request ----" >> $LOG_FILE
date >> $LOG_FILE

INPUT=$(cat)
echo "Input JSON: $INPUT" >> $LOG_FILE

DEVICE=$(echo "$INPUT" | jsonfilter -e '@.device')
CREATE_NEW=$(echo "$INPUT" | jsonfilter -e '@.create_new')
CHANNEL=$(echo "$INPUT" | jsonfilter -e '@.channel')
HWMODE=$(echo "$INPUT" | jsonfilter -e '@.hwmode')
HTMODE=$(echo "$INPUT" | jsonfilter -e '@.htmode')
DISABLED=$(echo "$INPUT" | jsonfilter -e '@.disabled')
TXPOWER=$(echo "$INPUT" | jsonfilter -e '@.txpower')
COUNTRY=$(echo "$INPUT" | jsonfilter -e '@.country')
BAND=$(echo "$INPUT" | jsonfilter -e '@.band')

IFACE_JSON=$(echo "$INPUT" | jsonfilter -e '@.iface')
IFACE_NAME=$(echo "$IFACE_JSON" | jsonfilter -e '@.iface')
IFACE_SSID=$(echo "$IFACE_JSON" | jsonfilter -e '@.ssid')
IFACE_MODE=$(echo "$IFACE_JSON" | jsonfilter -e '@.mode')
IFACE_ENCRYPTION=$(echo "$IFACE_JSON" | jsonfilter -e '@.encryption')
IFACE_SAE=$(echo "$IFACE_JSON" | jsonfilter -e '@.sae')
IFACE_KEY=$(echo "$IFACE_JSON" | jsonfilter -e '@.key')

echo "Parsed values:" >> $LOG_FILE
echo "DEVICE=$DEVICE" >> $LOG_FILE
echo "BAND=$BAND" >> $LOG_FILE
echo "HWMODE=$HWMODE" >> $LOG_FILE
echo "HTMODE=$HTMODE" >> $LOG_FILE
echo "SSID=$IFACE_SSID" >> $LOG_FILE
echo "MODE=$IFACE_MODE" >> $LOG_FILE
echo "ENCRYPTION=$IFACE_ENCRYPTION" >> $LOG_FILE
echo "KEY=********" >> $LOG_FILE
echo "CREATE_NEW=$CREATE_NEW" >> $LOG_FILE

get_iface_for_radio() {
    local radio=$1
    local phy_index=${radio#radio}
    iw dev | awk -v p="$phy_index" '
        /phy#/ {phy=$1; sub("phy#","",phy)}
        /Interface/ {iface=$2; if(phy==p) {print iface; exit}}
    '
}

get_current_band() {
    local dev=$1
    local device=$(get_iface_for_radio $dev)
    local channel_freq=$(iw dev "$device" info | awk -F'[()]' '/channel/ {print $2+0; exit}')

    if [ -z "$channel_freq" ]; then
        echo "Unknown"
        return
    fi

    if [ "$channel_freq" -ge 2412 ] && [ "$channel_freq" -le 2484 ]; then
        echo "2"
    elif [ "$channel_freq" -ge 5180 ] && [ "$channel_freq" -le 5885 ]; then
        echo "5"
    elif [ "$channel_freq" -ge 5955 ] && [ "$channel_freq" -le 7115 ]; then
        echo "6"
    else
        echo "Unknown"
    fi
}

delete_other_ifaces() {
    local device="$1"
    local current_iface="$2"

    echo "Deleting all ifaces on $device except $current_iface" >> $LOG_FILE

    for iface in $(uci show wireless | grep "wireless.default_radio" | grep "$device" | awk -F'.' '{print $2}'); do
        if [ "$iface" != "$current_iface" ]; then
            echo "Deleting iface: $iface" >> $LOG_FILE
            uci delete wireless.$iface
        fi
    done
    echo "Deleting done" >> $LOG_FILE
}

get_phy_from_radio() {
    local radio=$1
    local index=${radio#radio}  # extract numeric part
    echo "phy$index"
}

CURRENT_BAND=$(get_current_band $DEVICE)
echo "Current Band: $CURRENT_BAND" >> $LOG_FILE

SUPPORTED_BANDS_FILE="$CURRENT_BAND"
if [ -f "$SUPPORTED_BANDS_FILE" ]; then
    SUPPORTED_BANDS=$(cat "$SUPPORTED_BANDS_FILE")
    echo "Supported Bands: $SUPPORTED_BANDS" >> $LOG_FILE
else
    SUPPORTED_BANDS="Unknown"
fi

if echo "$SUPPORTED_BANDS" | grep -q "5GHz/6GHz"; then
    if [ "$CURRENT_BAND" = "5" ] && [ "$BAND" = "3" ]; then
        echo "Switching from 5GHz to 6GHz: Setting channel=1 and band=3" >> $LOG_FILE
        uci set wireless.$DEVICE.channel="1"
        uci set wireless.$DEVICE.band="3"
        uci set wireless.$DEVICE.htmode="EHT320"
        uci set wireless.$IFACE_NAME.en_6g_sec_comp='0'
        uci commit wireless
        uci show wireless >> $LOG_FILE
        wifi
        echo "Switching done" >> $LOG_FILE
        delete_other_ifaces "$DEVICE" "$IFACE_NAME"
        uci commit wireless
        uci show wireless >> $LOG_FILE
        wifi
    elif [ "$CURRENT_BAND" = "6" ] && [ "$BAND" = "2" ]; then
        echo "Switching from 6GHz to 5GHz: Setting channel=1 and band=0" >> $LOG_FILE
        uci set wireless.$DEVICE.channel="1"
        uci set wireless.$DEVICE.htmode="EHT160"
        uci delete wireless.$DEVICE.band="0"
        uci delete wireless.$IFACE_NAME.en_6g_sec_comp
        uci commit wireless
        uci show wireless >> $LOG_FILE
        wifi
        echo "Switching done" >> $LOG_FILE
        delete_other_ifaces "$DEVICE" "$IFACE_NAME"
        uci commit wireless
        uci show wireless >> $LOG_FILE
        wifi
    fi
fi

wifi 

if [ "$CREATE_NEW" = "true" ]; then
    MAX_IFACE_INDEX=$(uci show wireless | sed -n 's/.*wireless\.default_radio\([0-9]\+\).*/\1/p' | sort -nr | head -n 1)
    if [ -z "$MAX_IFACE_INDEX" ]; then
        MAX_IFACE_INDEX=-1
    fi

    NEW_IFACE_INDEX=$((MAX_IFACE_INDEX + 1))
    echo "New iface index: $NEW_IFACE_INDEX" >> $LOG_FILE

    NEW_IFACE=$(uci add wireless default_radio)

    if [ -z "$NEW_IFACE" ]; then
        echo "Error: uci add failed!" >> $LOG_FILE
        exit 1
    fi

    echo "New iface added: $NEW_IFACE" >> $LOG_FILE
    IFACE_NAME="default_radio[$NEW_IFACE_INDEX]"
else
    if [ -z "$IFACE_NAME" ]; then
        echo "Error: No iface provided for modification." >> $LOG_FILE
        exit 1
    fi

    echo "Modifying existing iface: $IFACE_NAME" >> $LOG_FILE
fi

# Normalize encryption value (strip optional +CIPHER suffix if present)
ENCRYPTION_TYPE=$(echo "$IFACE_ENCRYPTION" | cut -d'+' -f1)

# Always clean up stale password/SAE options first
uci -q delete "wireless.$IFACE_NAME.key"
uci -q delete "wireless.$IFACE_NAME.sae_password"
uci -q delete "wireless.$IFACE_NAME.sae"
uci -q delete "wireless.$IFACE_NAME.ieee80211w"

case "$ENCRYPTION_TYPE" in
    none)
        uci set "wireless.$IFACE_NAME.encryption=none"
        uci -q delete "wireless.$IFACE_NAME.ieee80211w"
        echo "Encryption set to none" >> "$LOG_FILE"
        ;;

    owe)
        uci set "wireless.$IFACE_NAME.encryption=owe"
        uci set "wireless.$IFACE_NAME.ieee80211w=2"
        echo "Encryption set to OWE (Enhanced Open)" >> "$LOG_FILE"
        ;;

    psk|psk-mixed)
        if [ -z "$IFACE_KEY" ]; then
            echo "Error: Key is required for encryption $ENCRYPTION_TYPE" >> "$LOG_FILE"
            exit 1
        fi
        uci set "wireless.$IFACE_NAME.encryption=$IFACE_ENCRYPTION"
        uci set "wireless.$IFACE_NAME.key=$IFACE_KEY"
        uci -q delete "wireless.$IFACE_NAME.ieee80211w"
        echo "Encryption set to $IFACE_ENCRYPTION" >> "$LOG_FILE"
        ;;

    psk2)
        if [ -z "$IFACE_KEY" ]; then
            echo "Error: Key is required for encryption $ENCRYPTION_TYPE" >> "$LOG_FILE"
            exit 1
        fi
        uci set "wireless.$IFACE_NAME.encryption=$IFACE_ENCRYPTION"
        uci set "wireless.$IFACE_NAME.key=$IFACE_KEY"
        echo "Encryption set to $IFACE_ENCRYPTION" >> "$LOG_FILE"
        ;;

    sae-mixed)
        if [ -z "$IFACE_KEY" ]; then
            echo "Error: Key is required for encryption $ENCRYPTION_TYPE" >> "$LOG_FILE"
            exit 1
        fi
        uci set "wireless.$IFACE_NAME.encryption=sae-mixed"
        uci set "wireless.$IFACE_NAME.key=$IFACE_KEY"
        uci set "wireless.$IFACE_NAME.ieee80211w=1"
        echo "Encryption set to sae-mixed (WPA2/WPA3)" >> "$LOG_FILE"
        ;;

    sae)
        if [ -z "$IFACE_KEY" ]; then
            echo "Error: Key is required for encryption $ENCRYPTION_TYPE" >> "$LOG_FILE"
            exit 1
        fi
        uci set "wireless.$IFACE_NAME.encryption=sae"
        uci set "wireless.$IFACE_NAME.key=$IFACE_KEY"
        uci set "wireless.$IFACE_NAME.ieee80211w=2"
        echo "Encryption set to sae (WPA3)" >> "$LOG_FILE"
        ;;

    *)
        echo "Error: Unsupported encryption '$IFACE_ENCRYPTION'" >> "$LOG_FILE"
        exit 1
        ;;
esac

CURRENT_CHANNEL_MHZ=$(echo "$INPUT" | jsonfilter -e '@.current_channel')

echo "CHANNEL=$CHANNEL" >> $LOG_FILE
echo "CURRENT_CHANNEL_MHZ=$CURRENT_CHANNEL_MHZ" >> $LOG_FILE

if [ -z "$DEVICE" ]; then
    echo "Error: DEVICE is empty" >> $LOG_FILE
    exit 1
fi

uci set wireless.$IFACE_NAME.device="$DEVICE"
uci set wireless.$IFACE_NAME.network="lan"
uci set wireless.$IFACE_NAME.mode="$IFACE_MODE"
uci set wireless.$IFACE_NAME.ssid="$IFACE_SSID"

if [ "$IFACE_ENCRYPTION" = "none" ]; then
    uci -q delete wireless.$IFACE_NAME.key
    echo "Encryption is none, deleted key" >> $LOG_FILE
fi

uci set wireless.$DEVICE.hwmode="$HWMODE"

if [ "$HWMODE" == "11b" ]; then 
    uci set wireless.$DEVICE.legacy_rates=1
    uci set wireless.$DEVICE.basic_rate='1000 2000 5500 11000'
    uci set wireless.$DEVICE.supported_rates='1000 2000 5500 11000'
else
    uci del wireless.$DEVICE.legacy_rates
    uci del wireless.$DEVICE.basic_rate
    uci del wireless.$DEVICE.supported_rates
fi

if [ -z "$HTMODE" ] || [ "$HTMODE" = "null" ]; then
    uci delete wireless.$DEVICE.htmode
    echo "HTMODE deleted for $DEVICE" >> $LOG_FILE
else
    uci set wireless.$DEVICE.htmode="$HTMODE"
fi

# 2.4GHz (band=1) at 40MHz channel width needs noscan=1, otherwise mac80211
# background scanning can force the radio back down to 20MHz.
if [ "$CURRENT_BAND" = "2" ]; then
    case "$HTMODE" in
        *40*)
            echo "2.4GHz 40MHz width on $DEVICE, setting noscan=1" >> $LOG_FILE
            uci set wireless.$DEVICE.noscan='1'
            ;;
        *)
            uci -q delete wireless.$DEVICE.noscan
            ;;
    esac
fi

uci set wireless.$DEVICE.disabled="$DISABLED"

if [ -z "$CHANNEL" ] || [ "$CHANNEL" = "null" ]; then
    uci set wireless.$DEVICE.channel="auto"
else
    uci set wireless.$DEVICE.channel="$CHANNEL"
fi

if [ -z "$TXPOWER" ] || [ "$TXPOWER" = "null" ]; then
    uci delete wireless.$DEVICE.txpower
else
    uci set wireless.$DEVICE.txpower="$TXPOWER"
fi

COUNTRY_AUTO=0
if [ "$COUNTRY" = "AUTO" ]; then
    # Auto: hand the country back to wifi-country-auto (GeoIP). The current
    # code stays until the lookup, started after the Wi-Fi restart below,
    # replaces it.
    COUNTRY_AUTO=1
    uci set system.@system[0].wifi_country_manual=0
    uci commit system
    rm -f /tmp/wifi-country-done
elif [ -z "$COUNTRY" ] || [ "$COUNTRY" = "null" ]; then
    uci delete wireless.$DEVICE.country 2>/dev/null
else
    # A code picked in the UI is a manual choice; boot-time GeoIP
    # (wifi-country-auto) leaves it alone.
    uci set system.@system[0].wifi_country_manual=1
    uci commit system
    uci set wireless.$DEVICE.country="$COUNTRY"
fi

echo "Checking UCI before commit:" >> $LOG_FILE
uci show wireless | grep "default_radio" >> $LOG_FILE

uci commit wireless
sleep 2

echo "Checking UCI after commit:" >> $LOG_FILE
uci show wireless | grep "default_radio" >> $LOG_FILE

echo "Configuration saved successfully"
echo "Wi-Fi Configuration for $DEVICE saved and applied." >> $LOG_FILE
uci show wireless >> $LOG_FILE

wifi

# Auto selected: look the country up now instead of waiting for the next
# boot. Detached (fds closed) so the CGI response is not held open.
if [ "$COUNTRY_AUTO" = 1 ] && [ -x /usr/sbin/wifi-country-auto ]; then
    ( sleep 10; /usr/sbin/wifi-country-auto ) </dev/null >/dev/null 2>&1 &
fi
