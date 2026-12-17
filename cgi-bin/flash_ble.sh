#!/bin/sh

echo "Content-Type: application/json"
echo ""

img="/tmp/BLE_USB.bin"

if [ ! -f "$img" ]; then
    echo '{"status":"error","message":"No uploaded BLE image found"}'
    exit 1
fi

echo 2 > /sys/class/gpio/export
sleep 1
echo 3 > /sys/class/gpio/export
sleep 3
echo "out" > /sys/class/gpio/gpio2/direction
sleep 3
echo "out" > /sys/class/gpio/gpio3/direction
sleep 3
echo "0" > /sys/class/gpio/gpio2/value
sleep 3
echo "0" > /sys/class/gpio/gpio3/value
sleep 3
echo "1" > /sys/class/gpio/gpio2/value
sleep 3
# NOTE: this line was already gpio2 (not gpio3) before this script had a CGI
# wrapper added around it - kept byte-identical to the original flashing
# sequence since altering GPIO/reset timing without hardware access could
# break the ISP flow. Flagged for the team to confirm whether gpio3 was
# meant to be pulled high here too.
echo "1" > /sys/class/gpio/gpio2/value


# isp55e0 prints its own progress/log text (e.g. "Found device: ...") to
# stdout, which would otherwise land in the middle of this CGI response and
# break the JSON below - redirect it to a log file instead so the HTTP body
# stays pure JSON. The log is still available on-device for debugging.
isp55e0 -u 4d -f "$img" > /tmp/flash_ble.log 2>&1
result=$?
sleep 3

if [ "$result" -eq 0 ]; then
    echo "{\"status\":\"success\",\"message\":\"BLE firmware flashed successfully\"}"
else
    echo "{\"status\":\"error\",\"message\":\"isp55e0 exited with code $result\"}"
fi
