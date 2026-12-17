#!/bin/sh
#
# Run from cron by the Eco Mode schedule (see cgi-bin/eco_schedule.sh).
#
# The status LED is driven by led_notify (vendor binary, started by led-ctrl
# from /etc/init.d/cls-leds). led_notify only changes the LED when the
# Internet state changes, so forcing the LEDs on and starting led-ctrl again
# left the colour wrong (blue). Instead stop the whole service for eco, and
# start it fresh for normal so led_notify sets the current colour itself.

action="$1"

if [ -z "$action" ]; then
    echo "Usage: $0 {normal|eco}"
    exit 1
fi

leds_stop() {
    /etc/init.d/cls-leds stop 2>/dev/null
    # led-ctrl started outside procd by older versions of this script, and the
    # led_notify it backgrounds, are not stopped by the init script
    killall led-ctrl ctrl-internet-led led_notify 2>/dev/null
    for c in blue red green; do
        echo 0 > /sys/class/leds/$c:status/brightness
    done
}

case "$action" in
    normal)
        leds_stop
        /etc/init.d/cls-leds start
        iw wlan0 set txpower fixed 3000
        iw wlan1 set txpower fixed 3000
        logger -t eco-mode "Switched to Normal Mode"
        echo "{\"status\":\"OK\",\"applied_mode\":\"normal\"}"
        ;;
    eco)
        leds_stop
        iw wlan0 set txpower fixed 1500
        iw wlan1 set txpower fixed 1500
        logger -t eco-mode "Switched to Eco Mode"
        echo "{\"status\":\"OK\",\"applied_mode\":\"eco\"}"
        ;;
    *)
        echo "{\"status\":\"error\",\"error\":\"Invalid mode parameter\"}"
        ;;
esac
