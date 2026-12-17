#!/bin/sh

# Set content type to json
echo "Content-Type: application/json"
echo ""  # Separate header from body

extract_sys_info() {
    json_data=$(cat /etc/board.json 2>/dev/null)
    openwrt_release=$(cat /etc/openwrt_release 2>/dev/null)
    memory=$(cat /proc/meminfo 2>/dev/null)
    SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
    firmwarePath="/www/webUI/ov/fw_version"
    modelPath="/www/webUI/ov/model"

    [ ! -f "$modelPath" ] && [ -f "$SCRIPT_DIR/../ov/model" ] && modelPath="$SCRIPT_DIR/../ov/model"
    [ ! -f "$modelPath" ] && [ -f "./ov/model" ] && modelPath="./ov/model"
    [ ! -f "$modelPath" ] && [ -f "ov/model" ] && modelPath="ov/model"
    [ ! -f "$modelPath" ] && [ -f "/app/applet/ov/model" ] && modelPath="/app/applet/ov/model"

    [ ! -f "$firmwarePath" ] && [ -f "$SCRIPT_DIR/../ov/fw_version" ] && firmwarePath="$SCRIPT_DIR/../ov/fw_version"
    [ ! -f "$firmwarePath" ] && [ -f "./ov/fw_version" ] && firmwarePath="./ov/fw_version"
    [ ! -f "$firmwarePath" ] && [ -f "ov/fw_version" ] && firmwarePath="ov/fw_version"
    [ ! -f "$firmwarePath" ] && [ -f "/app/applet/ov/fw_version" ] && firmwarePath="/app/applet/ov/fw_version"

    json_output="{"
    model=$(cat "$modelPath" 2>/dev/null | tr -d '\r\n')
    [ -z "$model" ] && model="Unknown"
    # Single firmware version: /etc/clourney_version is what clourney-ota
    # compares against, so show exactly that; ov/fw_version (same value,
    # written from VERSION at build) is the fallback. fw_build is the build ID.
    fw_version=$(cat /etc/clourney_version 2>/dev/null | tr -d '\r\n ')
    [ -z "$fw_version" ] && fw_version=$(cat "$firmwarePath" 2>/dev/null | tr -d '\r\n')
    fw_build=$(cat "$(dirname "$firmwarePath")/fw_build" 2>/dev/null | tr -d '\r\n ')
    host=$(echo "$openwrt_release" | awk -F"='" '/DISTRIB_ID/ {gsub(/'\''/, "", $2); print $2}')
    release=$(echo "$openwrt_release" | awk -F"='" '/DISTRIB_RELEASE/ {gsub(/'\''/, "", $2); print $2}')
    arch=$(echo "$openwrt_release" | awk -F"='" '/DISTRIB_ARCH/ {gsub(/'\''/, "", $2); print $2}')
    target=$(echo "$openwrt_release" | awk -F"='" '/DISTRIB_TARGET/ {gsub(/'\''/, "", $2); print $2}')
    hostname=$(cat /proc/sys/kernel/hostname 2>/dev/null)
    # uname -r: "uname -a | grep OpenWrt" came back empty once the hostname was changed
    kerVer=$(uname -r)
    date=$(date)
    epoch=$(date +%s)
    tz=$(date +%z)
    uptime=$(cut -d. -f1 /proc/uptime 2>/dev/null)
    dns=$(cat /tmp/resolv.conf.d/resolv.conf.auto /tmp/resolv.conf.auto 2>/dev/null | awk '/^nameserver/ && !seen[$2]++ {printf "%s%s", sep, $2; sep=", "}')
    memAvail=$(echo "$memory" | grep "MemAvailable:" | awk '{print $2}')
    memTotal=$(echo "$memory" | grep "MemTotal:" | awk '{print $2}')
    # kB, same unit as memTotal/memAvail (free -m reported MB, which the UI divided by 1024 again)
    memUsed=""
    [ -n "$memTotal" ] && [ -n "$memAvail" ] && memUsed=$((memTotal - memAvail))
    cache=$(echo "$memory" | awk 'NR==5 {print $2}')
    totStorage=$(df | awk 'NR==5 {print $2}')
    usedStorage=$(df | awk 'NR==5 {print $3}')
    perStorage=$(df | awk 'NR==5 {gsub("%", "", $5); print $5}')
    totTmp=$(df | awk 'NR==3 {print $2}')
    usedTmp=$(df | awk 'NR==3 {print $3}')
    perTmp=$(df | awk 'NR==3 {gsub("%", "", $5); print $5}')
    fwBlk=$(df | awk 'NR==7 {print $1}')
    fwDir=$(df | awk 'NR==7 {print $6}')
    fwTotMem=$(df | awk 'NR==7 {print $2}')
    fwUsedMem=$(df | awk 'NR==7 {print $3}')
    perFwMem=$(df | awk 'NR==7 {gsub("%", "", $5); print $5}')

    json_output="${json_output}\"model\":\"${model}\""
    [ -n "$fw_version" ] && json_output="${json_output},\"fw_version\":\"${fw_version}\""
    [ -n "$fw_build" ] && json_output="${json_output},\"fw_build\":\"${fw_build}\""
    [ -n "$host" ] && json_output="${json_output},\"host\":\"${host}\""
    [ -n "$release" ] && json_output="${json_output},\"release\":\"${release}\""
    [ -n "$hostname" ] && json_output="${json_output},\"hostname\":\"${hostname}\""
    [ -n "$arch" ] && json_output="${json_output},\"arch\":\"${arch}\""
    [ -n "$target" ] && json_output="${json_output},\"target\":\"${target}\""
    [ -n "$kerVer" ] && json_output="${json_output},\"kernel\":\"${kerVer}\""
    [ -n "$date" ] && json_output="${json_output},\"date\":\"${date}\""
    [ -n "$epoch" ] && json_output="${json_output},\"epoch\":\"${epoch}\""
    [ -n "$tz" ] && json_output="${json_output},\"tz\":\"${tz}\""
    [ -n "$uptime" ] && json_output="${json_output},\"uptime\":\"${uptime}\""
    [ -n "$dns" ] && json_output="${json_output},\"dns\":\"${dns}\""
    [ -n "$memAvail" ] && json_output="${json_output},\"memAvail\":\"${memAvail}\""
    [ -n "$memTotal" ] && json_output="${json_output},\"memTotal\":\"${memTotal}\""
    [ -n "$memUsed" ] && json_output="${json_output},\"memUsed\":\"${memUsed}\""
    [ -n "$cache" ] && json_output="${json_output},\"cache\":\"${cache}\""
    [ -n "$totStorage" ] && json_output="${json_output},\"totStorage\":\"${totStorage}\""
    [ -n "$usedStorage" ] && json_output="${json_output},\"usedStorage\":\"${usedStorage}\""
    [ -n "$perStorage" ] && json_output="${json_output},\"perStorage\":\"${perStorage}\""
    [ -n "$totTmp" ] && json_output="${json_output},\"totTmp\":\"${totTmp}\""
    [ -n "$usedTmp" ] && json_output="${json_output},\"usedTmp\":\"${usedTmp}\""
    [ -n "$perTmp" ] && json_output="${json_output},\"perTmp\":\"${perTmp}\""
    [ -n "$fwBlk" ] && json_output="${json_output},\"fwBlk\":\"${fwBlk}\""
    [ -n "$fwDir" ] && json_output="${json_output},\"fwDir\":\"${fwDir}\""
    [ -n "$fwTotMem" ] && json_output="${json_output},\"fwTotMem\":\"${fwTotMem}\""
    [ -n "$fwUsedMem" ] && json_output="${json_output},\"fwUsedMem\":\"${fwUsedMem}\""
    [ -n "$perFwMem" ] && json_output="${json_output},\"perFwMem\":\"${perFwMem}\""
    
    json_output="${json_output}}"

    echo "$json_output"
}

extract_sys_info