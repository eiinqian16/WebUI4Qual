#!/bin/sh
# Turns Gaming Mode (SQM) on or off.
# POST body: enable=<0|1>
#
# start/stop act now; enable/disable make it stick. Without disable, sqm's
# hotplug script would start it again on the next WAN/LTE reconnect, and
# its init script on the next boot.
echo "Content-Type: application/json"
echo ""

fail() {
    echo "{\"status\":\"error\",\"error\":\"$1\"}"
    exit 0
}

INPUT=$(cat)
enable=$(echo "$INPUT" | tr '&' '\n' | sed -n 's/^enable=//p' | head -n1)

case "$enable" in
    0|1) ;;
    *) fail "invalid enable value" ;;
esac

[ -x /etc/init.d/sqm ] || fail "SQM (sqm-scripts) is not installed"

if [ "$enable" = 1 ]; then
    /etc/init.d/sqm enable
    /etc/init.d/sqm start >/dev/null 2>&1
    sleep 1
    # start only runs instances with enabled=1 in /etc/config/sqm
    if ! ls /var/run/sqm/*.state >/dev/null 2>&1; then
        /etc/init.d/sqm disable
        fail "SQM did not start - check that an instance is configured and enabled in /etc/config/sqm"
    fi
else
    /etc/init.d/sqm stop >/dev/null 2>&1
    /etc/init.d/sqm disable
fi

logger -t gaming-mode "SQM $( [ "$enable" = 1 ] && echo started || echo stopped )"
echo '{"status":"success"}'
