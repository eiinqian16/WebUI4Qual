#!/bin/sh
# /usr/lib/modem-common.sh
#
# Shared helpers for every script that talks AT to a CLM920 modem
# (cdc-ether-defer, modem-band-watchdog.sh, the hotplug scripts, and the
# cellular.js CGI backend). Source this - do not execute it directly.
#
# CLM920's AT port does not tolerate concurrent opens from independent
# processes (interleaved opens steal reads / clobber line settings), so
# every AT transaction to a given tty, from any script, must go through
# send_at_locked() below rather than opening microcom/the tty directly.

# Full hardware-supported LTE bitmask (from AT*BAND=? on this module) - a
# device constant, not a telco/country fact. Confirm against AT*BAND=? on
# the actual unit before trusting this.
FULL_LTEBANDH=416
FULL_LTEBANDL=134742229

MODEM_LOCK_WAIT=5
MODEM_AT_TIMEOUT_MS=2000

# lock_for <tty> -> canonical lock file path for that physical port.
lock_for() {
    echo "/var/lock/at-$(basename "$1").lock"
}

# send_at_locked <tty> <cmd> [timeout_ms]
# Sends <cmd> to <tty> under an exclusive, bounded-wait flock so no two
# scripts can interleave traffic on the same port. Prints the response on
# stdout; returns non-zero (and logs) if the lock could not be acquired
# within MODEM_LOCK_WAIT seconds.
#
# BusyBox's flock (confirmed on real hardware: v1.35.0) has no -w/timeout
# option at all - only -s/-x/-u/-n - so the bounded wait is a flock -n
# retry loop on a held fd.
#
# It used to wrap the whole `flock -c "... | microcom ..."` in `timeout`,
# but BusyBox timeout only signals the process it started (flock): the
# `sh -c` and microcom that flock had spawned survived and kept the $(...)
# pipe open. `microcom -t` only exits after TIMEOUT_MS of *silence*, so on
# a port that streams continuously (e.g. an RM500U's DIAG/log ttyUSB
# ports) it never exited and the caller hung forever - at boot that was
# cdc-ether-defer (START=25), which blocked every later init script
# including rc.local / bootup_ini_v2.sh. timeout now wraps microcom
# itself, so the process reading the tty is the one that gets killed.
send_at_locked() {
    TTY="$1"
    CMD="$2"
    TIMEOUT_MS="${3:-$MODEM_AT_TIMEOUT_MS}"
    LOCKFILE=$(lock_for "$TTY")
    mkdir -p "$(dirname "$LOCKFILE")" 2>/dev/null

    exec 7>"$LOCKFILE" || return 1
    WAITED=0
    while ! flock -n 7; do
        WAITED=$((WAITED + 1))
        if [ "$WAITED" -gt "$MODEM_LOCK_WAIT" ]; then
            exec 7>&-
            logger -t modem-common "Timed out waiting ${MODEM_LOCK_WAIT}s for lock on $LOCKFILE (tty=$TTY cmd='$CMD')"
            return 1
        fi
        sleep 1
    done

    # Hard cap of TIMEOUT_MS rounded up to whole seconds, plus 1s slack.
    AT_SECS=$(( (TIMEOUT_MS + 999) / 1000 + 1 ))
    OUT=$(printf '%s\r\n' "$CMD" | timeout "$AT_SECS" microcom -s 115200 -t "$TIMEOUT_MS" "$TTY" 2>/dev/null)

    flock -u 7
    exec 7>&-

    echo "$OUT"
}

# find_at_port <tty> [<tty> ...] -> first tty that answers "AT" with OK.
find_at_port() {
    for TTY in "$@"; do
        [ -e "$TTY" ] || continue
        RESP=$(send_at_locked "$TTY" "AT" 1000)
        logger -t modem-common "Probe $TTY: $RESP"
        if echo "$RESP" | grep -q "OK"; then
            echo "$TTY"
            return 0
        fi
    done
    return 1
}

# is_clm920 <tty> -> success if ATI identifies the module as CLM920.
is_clm920() {
    TTY="$1"
    RESP=$(send_at_locked "$TTY" "ATI" 2000)
    logger -t modem-common "ATI response on $TTY: $RESP"
    echo "$RESP" | grep -qi "CLM920"
}

# refresh_modem_ttys -> re-probe both modems and rewrite the /tmp tty-role
# files, then restart the band watchdog so it picks up any tty renumbering.
# Meant to be called from hotplug scripts when a modem is replugged.
refresh_modem_ttys() {
    M1=$(find_at_port /dev/ttyUSB0 /dev/ttyUSB1 /dev/ttyUSB2)
    M2=$(find_at_port /dev/ttyUSB3 /dev/ttyUSB4 /dev/ttyUSB5)

    if [ -n "$M1" ] && is_clm920 "$M1"; then
        echo "$M1" > /tmp/modem_primary_tty
    fi
    if [ -n "$M2" ] && is_clm920 "$M2"; then
        echo "$M2" > /tmp/modem_secondary_tty
    fi

    logger -t modem-common "Refreshed modem tty map: primary=$(cat /tmp/modem_primary_tty 2>/dev/null) secondary=$(cat /tmp/modem_secondary_tty 2>/dev/null)"

    [ -x /etc/init.d/modem-band-watchdog ] && /etc/init.d/modem-band-watchdog restart
}

# --- LTE band <-> bitmask helpers -------------------------------------
#
# TDD bands don't follow the "bit = band - 1" rule FDD bands use, so they
# need an explicit table straight from the AT manual:
#   2=B34, 32=B38, 64=B39, 128=B40, 256=B41

# tdd_band_value <band> -> raw LTEbandH bit value, or empty if not TDD.
tdd_band_value() {
    case "$1" in
        34) echo 2 ;;
        38) echo 32 ;;
        39) echo 64 ;;
        40) echo 128 ;;
        41) echo 256 ;;
        *) return 1 ;;
    esac
}

# fdd_band_value <band> -> raw LTEbandL bit value (bit = band - 1).
fdd_band_value() {
    echo $(( 1 << ($1 - 1) ))
}

# compute_secondary_bands <band-to-exclude>
# Prints "<LTEbandH> <LTEbandL>" = FULL_LTEBAND{H,L} with <band> cleared.
compute_secondary_bands() {
    BAND="$1"
    NEWH="$FULL_LTEBANDH"
    NEWL="$FULL_LTEBANDL"

    TDDVAL=$(tdd_band_value "$BAND" 2>/dev/null)
    if [ -n "$TDDVAL" ]; then
        NEWH=$(( FULL_LTEBANDH & ~TDDVAL ))
    else
        FDDVAL=$(fdd_band_value "$BAND")
        NEWL=$(( FULL_LTEBANDL & ~FDDVAL ))
    fi

    echo "$NEWH $NEWL"
}
