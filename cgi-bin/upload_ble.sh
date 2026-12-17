#!/bin/sh

echo "Content-Type: application/json"
echo ""

file="/tmp/BLE_USB.bin"

cat > "$file"

if [ ! -f "$file" ]; then
    echo '{"error":"upload failed"}'
    exit 1
fi

md5sum=$(md5sum "$file" | awk '{print $1}')
sha256sum=$(sha256sum "$file" | awk '{print $1}')

echo "{\"md5\": \"$md5sum\", \"sha256\": \"$sha256sum\", \"status\": \"Uploaded\"}"
