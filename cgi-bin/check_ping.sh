#!/bin/sh
echo "Content-Type: application/json"
echo ""

case "$QUERY_STRING" in
    *iface=any*) PING_IF="" ;;
    *) PING_IF="-I usb0" ;;
esac

TARGETS="8.8.8.8 1.1.1.1 223.5.5.5 9.9.9.9"

for target in $TARGETS; do
    if out=$(ping $PING_IF -c 1 -W 2 "$target" 2>/dev/null); then
        latency=$(echo "$out" | sed -n 's/.*time=\([0-9.]*\).*/\1/p' | head -n 1)
        echo "{\"ping\":\"ok\",\"target\":\"$target\",\"latency_ms\":\"${latency}\"}"
        exit 0
    fi
done

echo '{"ping":"fail","target":"8.8.8.8"}'
