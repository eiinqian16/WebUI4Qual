#!/bin/sh

# CGI needs a header before any body, otherwise uhttpd returns an error and
# the page reported "failed" even though the reboot went ahead.
echo "Content-Type: application/json"
echo ""
echo '{"status":"rebooting"}'

# Reboot in the background after a short delay so this response reaches the
# browser before networking goes down.
( sleep 1; clsapi trigger system_reboot ) >/dev/null 2>&1 &
