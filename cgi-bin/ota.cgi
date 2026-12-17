#!/bin/sh
#
# Thin, auth-gated dispatcher in front of /usr/sbin/clourney-ota. All the
# actual OTA logic (signature verification, locking, download/validate,
# handoff to the flash step) lives in that one script - this file's only
# job is: is the caller logged in, is the action one of the four allowed
# values, and is download/install actually a POST.

echo "Content-Type: application/json"
echo ""

SESSION_DIR="/tmp/sessions"
OTA_BIN="/usr/sbin/clourney-ota"

action=""
session_id=""

if [ -n "$QUERY_STRING" ]; then
    action=$(echo "$QUERY_STRING" | tr '&' '\n' | sed -n 's/^action=//p' | head -n1)
    session_id=$(echo "$QUERY_STRING" | tr '&' '\n' | sed -n 's/^session_id=//p' | head -n1)
fi

if [ "$REQUEST_METHOD" = "POST" ]; then
    INPUT=$(cat)
    post_action=$(echo "$INPUT" | sed -n 's/^.*action=\([^&]*\).*$/\1/p')
    post_session=$(echo "$INPUT" | sed -n 's/^.*session_id=\([^&]*\).*$/\1/p')
    [ -n "$post_action" ] && action="$post_action"
    [ -n "$post_session" ] && session_id="$post_session"
fi

if [ -z "$session_id" ] || [ ! -f "$SESSION_DIR/$session_id" ]; then
    echo '{"error":"not authenticated"}'
    exit 1
fi

case "$action" in
    check|status)
        ;;
    download|install)
        if [ "$REQUEST_METHOD" != "POST" ]; then
            echo '{"error":"POST required for this action"}'
            exit 1
        fi
        ;;
    *)
        echo '{"error":"invalid action"}'
        exit 1
        ;;
esac

if [ ! -x "$OTA_BIN" ]; then
    echo '{"phase":"error","error":"OTA helper /usr/sbin/clourney-ota is missing or not executable"}'
    exit 0
fi

case "$action" in
    check|status)
        # Never hand the browser an empty body - if the helper fails to start
        # (e.g. CRLF line endings: "#!/bin/sh\r: not found") or dies without
        # output, say so instead of letting res.json() throw "Unexpected end
        # of JSON input".
        out=$("$OTA_BIN" "$action" 2>/dev/null)
        if [ -n "$out" ]; then
            echo "$out"
        else
            echo '{"phase":"error","error":"OTA helper returned no output - check /usr/sbin/clourney-ota on the router (line endings, permissions, logread -e clourney-ota)"}'
        fi
        ;;
    *)
        # download backgrounds the fetch and install execs the flash step, so
        # their output must stream straight through rather than be captured.
        "$OTA_BIN" "$action"
        ;;
esac
