#!/bin/sh

echo "Content-Type: application/json"
echo ""

echo "QUERY_STRING: $QUERY_STRING" >&2
action="${1:-$(printf '%s' "$QUERY_STRING" | awk -F'=' '/action=/{print $2}')}"

case "$action" in
    normal|eco)
        # same switch the Eco Mode schedule runs from cron
        /usr/bin/eco_mode_control.sh "$action"
        ;;
    status)
        if pgrep -x led-ctrl >/dev/null; then
            echo "{\"status\":\"OK\",\"applied_mode\":\"normal\"}"
        else
            echo "{\"status\":\"OK\",\"applied_mode\":\"eco\"}"
        fi
        ;;
    *)
        echo "{\"status\":\"error\",\"error\":\"Invalid mode parameter\"}"
        ;;
esac