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
echo "1" > /sys/class/gpio/gpio2/value
isp55e0 -u 4d -f /tmp/BLE_USB.bin
sleep 3
