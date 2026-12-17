#!/bin/sh

UART_DEV="/dev/ttyCH341USB0"
BAUD_RATE="115200"
CACHE_FILE="/tmp/ble_info"
DUMP_FILE="/tmp/uart_dump.log"

generate_web_device_info() {
    INFO_STR="$1"
    MAC_ADDR=$(echo "$INFO_STR" | grep -oE '([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}' | head -n 1)
    if [ -z "$MAC_ADDR" ]; then
        MAC_ADDR=$(uci -q get network.lan.macaddr || ifconfig br-lan 2>/dev/null | grep -i hwaddr | awk '{print $5}')
    fi

    CLEAN_MAC=$(echo "$MAC_ADDR" | tr -d '\r\n' | tr 'a-z' 'A-Z')

    if [ -n "$CLEAN_MAC" ]; then
        mkdir -p /www/webUI
        echo "{\"mac\":\"$CLEAN_MAC\"}" > /www/webUI/device_info.json
        printf "Generated /www/webUI/device_info.json (MAC: %s)\n" "$CLEAN_MAC" >&2
    fi
}

if [ -s "$CACHE_FILE" ]; then
    if [ ! -f "/www/webUI/device_info.json" ]; then
        generate_web_device_info "$(cat "$CACHE_FILE")"
    fi
    exit 0
fi

for wait_i in $(seq 1 15); do
    [ -c "$UART_DEV" ] && break
    sleep 1
done

if [ ! -c "$UART_DEV" ]; then
    printf "Error: %s not found after waiting.\n" "$UART_DEV" >&2
    exit 1
fi

stty -F "$UART_DEV" "$BAUD_RATE" raw -echo cs8 -cstopb -parenb 2>/dev/null

for i in $(seq 1 10); do
    ( sleep 1; printf "GET_INFO\r\n" > "$UART_DEV" 2>/dev/null ) &
    
    timeout 2 cat "$UART_DEV" > "$DUMP_FILE" 2>/dev/null
    
    if grep -q "BLE_INFO:" "$DUMP_FILE" 2>/dev/null; then
        CLEAN_INFO=$(grep -o "BLE_INFO:.*" "$DUMP_FILE" | head -n 1 | tr -d '\r\n')
        echo "$CLEAN_INFO" > "$CACHE_FILE"
        rm -f "$DUMP_FILE"
        
        generate_web_device_info "$CLEAN_INFO"

        printf "Successfully captured: %s\n" "$CLEAN_INFO" >&2
        exit 0
    fi
    
    rm -f "$DUMP_FILE"
    sleep 1
done

printf "Failed to get BLE_INFO after 10 attempts.\n" >&2
exit 1
