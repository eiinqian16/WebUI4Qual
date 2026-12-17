#!/bin/sh

. /usr/lib/modem-common.sh

POLL_SECS=15
DEBOUNCE_SECS=30
STATE_FILE=/tmp/modem_band_watchdog_state

LAST_SEEN_BAND=""
LAST_ACTION_TS=0

write_state() {
    # write_state <primary_band> <excluded_band|-> <newH> <newL> <note>
    PBAND="$1"; EXCL="$2"; H="$3"; L="$4"; NOTE="$5"
    cat > "$STATE_FILE" <<EOF
{"primary_band":"$PBAND","secondary_excluded_band":"$EXCL","secondary_lteh":"$H","secondary_ltel":"$L","note":"$NOTE","updated":$(date +%s)}
EOF
}

apply_secondary_exclusion() {
    BAND="$1"

    read NEWH NEWL <<EOF
$(compute_secondary_bands "$BAND")
EOF

    if [ "$NEWH" -eq 0 ] 2>/dev/null && [ "$NEWL" -eq 0 ] 2>/dev/null; then
        logger -t band-watchdog "WARNING: computed all-zero mask excluding B$BAND - leaving secondary on full capability instead of stranding it"
        NEWH="$FULL_LTEBANDH"
        NEWL="$FULL_LTEBANDL"
        send_at_locked "$SECONDARY_TTY" "AT*BAND=5,0,0,${NEWH},${NEWL},0,2,0" >/dev/null
        write_state "$BAND" "-" "$NEWH" "$NEWL" "all-zero mask guard: full capability restored"
        return
    fi

    logger -t band-watchdog "Primary camped on B$BAND - excluding it on secondary (LTEbandH=$NEWH LTEbandL=$NEWL)"
    send_at_locked "$SECONDARY_TTY" "AT*BAND=5,0,0,${NEWH},${NEWL},0,2,0" >/dev/null
    write_state "$BAND" "$BAND" "$NEWH" "$NEWL" "excluding B$BAND - in use by modem1"
}

while true; do
    PRIMARY_TTY=$(cat /tmp/modem_primary_tty 2>/dev/null)
    SECONDARY_TTY=$(cat /tmp/modem_secondary_tty 2>/dev/null)

    if [ -z "$PRIMARY_TTY" ] || [ -z "$SECONDARY_TTY" ]; then
        sleep "$POLL_SECS"
        continue
    fi

    RESP=$(send_at_locked "$PRIMARY_TTY" "AT*BANDIND?" 2000)
    # Confirmed on real hardware: "*BANDIND: <mode>,<band>,<AcT>" - 3
    # fields, e.g. "*BANDIND: 0, 20, 7" (mode=URC-enable echo, band=20,
    # AcT=7 for EUTRAN/LTE). Field2 is the band, not field1.
    LINE=$(echo "$RESP" | grep '\*BANDIND:')
    BAND=$(echo "$LINE" | awk -F',' '{gsub(/[^0-9]/,"",$2); print $2}')
    ACT=$(echo "$LINE" | awk -F',' '{gsub(/[^0-9]/,"",$3); print $3}')

    if [ -z "$LINE" ]; then
        # Empty/unparseable response - could just be the modem not
        # attached yet, but could also mean send_at_locked itself is
        # failing (e.g. a lock/flock problem). Log it so a persistently
        # empty read is visible in logread instead of looking identical
        # to "not attached yet" forever.
        logger -t band-watchdog "No usable AT*BANDIND? response from $PRIMARY_TTY (raw: '$RESP')"
        sleep "$POLL_SECS"
        continue
    fi

    if [ -z "$BAND" ] || [ "$ACT" != "7" ]; then
        sleep "$POLL_SECS"
        continue
    fi

    if [ "$BAND" = "$LAST_SEEN_BAND" ]; then
        sleep "$POLL_SECS"
        continue
    fi

    NOW=$(date +%s)
    if [ $((NOW - LAST_ACTION_TS)) -lt "$DEBOUNCE_SECS" ]; then
        logger -t band-watchdog "Primary band changed to B$BAND within ${DEBOUNCE_SECS}s of the last reaction - debounced, not re-pushing secondary yet"
        LAST_SEEN_BAND="$BAND"
        sleep "$POLL_SECS"
        continue
    fi

    apply_secondary_exclusion "$BAND"
    LAST_SEEN_BAND="$BAND"
    LAST_ACTION_TS="$NOW"

    sleep "$POLL_SECS"
done
