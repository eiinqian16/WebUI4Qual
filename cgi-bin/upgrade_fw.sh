#!/bin/sh
#
# Flash a sysupgrade image. Two callers:
#
#   Manual upload page (CGI, no arguments): flashes /tmp/sysupgrade.bin
#   written by upload_fw.sh, plain-text reply.
#
#   clourney-ota install (upgrade_fw.sh <image>): flashes the downloaded,
#   signature/sha256-verified image it is given. ota.cgi has already sent
#   the JSON headers and streams this script's stdout to the page, so the
#   reply is JSON and is also written to the OTA state file.
#   (REQUEST_METHOD is inherited from ota.cgi, so the argument - not the
#   environment - decides the mode.)
#
# The image is checked (present, sysupgrade --test) before anything is
# changed; the boot-slot variables are only switched once it passes.

OTA_STATE_FILE="/tmp/ota/state"

if [ -n "$1" ]; then
    MODE="ota"
    IMG="$1"
else
    MODE="cgi"
    IMG="/tmp/sysupgrade.bin"
    echo "Content-Type: text/plain"
    echo ""
fi

# reply <phase> <message>
reply() {
    if [ "$MODE" = "ota" ]; then
        printf '{"phase":"%s","%s":"%s"}\n' "$1" "$([ "$1" = "error" ] && echo error || echo message)" "$2" | tee "$OTA_STATE_FILE"
    else
        echo "$2"
    fi
}

fail() {
    logger -t upgrade_fw "$1"
    reply error "$1"
    exit 1
}

[ -f "$IMG" ] || fail "No firmware image found ($IMG)"
sysupgrade --test "$IMG" >/dev/null 2>&1 || fail "Firmware image rejected by sysupgrade --test ($IMG)"

fw_setenv active_fw fw2
fw_setenv backup_fw fw1

logger -t upgrade_fw "flashing $IMG ($MODE)"

if [ "$MODE" = "ota" ]; then
    reply installing "Flashing firmware, the device will reboot"
    # stdout is the page's JSON response - keep sysupgrade's output in the log
    sysupgrade -v "$IMG" 2>&1 | logger -t upgrade_fw
else
    echo "Upgrading with image: $IMG"
    sysupgrade -v "$IMG"
fi
