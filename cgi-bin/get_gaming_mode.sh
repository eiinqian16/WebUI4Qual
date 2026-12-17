#!/bin/sh
# Gaming Mode status (SQM - Smart Queue Management, sqm-scripts).
#   available: /etc/init.d/sqm exists (sqm-scripts installed)
#   enabled:   sqm starts at boot / WAN up (/etc/init.d/sqm enabled)
#   running:   a shaper is active now (sqm-scripts keeps one
#              /var/run/sqm/<iface>.state file per running instance)
echo "Content-Type: application/json"
echo ""

available=false
enabled=false
running=false

if [ -x /etc/init.d/sqm ]; then
    available=true
    /etc/init.d/sqm enabled && enabled=true
    ls /var/run/sqm/*.state >/dev/null 2>&1 && running=true
fi

echo "{\"available\":$available,\"enabled\":$enabled,\"running\":$running}"
