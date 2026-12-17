#!/bin/sh

echo "Content-Type: text/plain"
echo ""
echo "Reset script triggered."

# bootup_ini_v2.sh writes "dual"/"single"/"mesh" to /tmp/modem_variant
# based on whether a modem is present at all, and whether a second one
# (ttyUSB4) is - reuse that same source of truth here instead of
# re-detecting it. "mesh" means no modem was detected on this unit.
MODEM_VARIANT=$(cat /tmp/modem_variant 2>/dev/null)
[ -z "$MODEM_VARIANT" ] && MODEM_VARIANT="single"

echo "Modem variant: $MODEM_VARIANT"

if [ "$MODEM_VARIANT" = "mesh" ]; then
    echo "No modem detected - skipping modem reset."
else
    MODEM_MODEL=$(cat /tmp/modem_model 2>/dev/null)

    case "$MODEM_MODEL" in
        "SRM810")
            RESET_CMD="AT+RESTORE=0"
            ;;
        "RG255"*)
            RESET_CMD='AT+QCFG="ResetFactory"'
            ;;
        "RM500U"|"RM500U-"*)
            RESET_CMD='AT+QCFG="ResetFactory"'
            ;;
        "Asrmicro"|"A7908E")
            RESET_CMD="AT&F"
            ;;
        "CLM920"*)
            RESET_CMD="AT+RSTSET"
            ;;
        *)
            RESET_CMD="AT+CFUN=1,1"
            ;;
    esac

    if [ "$MODEM_VARIANT" = "dual" ]; then
        MODEM_DEVS="/dev/ttyUSB2 /dev/ttyUSB4"
    else
        MODEM_DEVS="/dev/ttyUSB2"
    fi

    ANY_RESET_OK=0
    for MODEM_DEV in $MODEM_DEVS; do
        echo "Resetting modem on $MODEM_DEV ..."
        resp=$(echo -e "$RESET_CMD\r" | microcom -t 3000 "$MODEM_DEV" 2>/dev/null)

        if echo "$resp" | grep -q "OK"; then
            echo "Modem reset command ($RESET_CMD) on $MODEM_DEV: OK"

            echo "Executing modem reboot on $MODEM_DEV ..."
            echo "AT+CFUN=1,1" | microcom -t 500 "$MODEM_DEV"
            sleep 10
            ANY_RESET_OK=1
        else
            echo "Error: Modem on $MODEM_DEV did not respond with OK. Modem not reset."
            echo "Response received: $resp"
        fi
    done
fi

# The modem reset above is best-effort: a modem that is busy or slow to answer
# must not block the router's own factory restore (EZMesh disable relies on it).
echo "Restoring factory settings ..."
clsapi restore factory

echo "System rebooting now ..."
clsapi trigger system_reboot