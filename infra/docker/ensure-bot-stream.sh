#!/usr/bin/env bash
set -euo pipefail

bot_id="${1:-}"
if [[ ! "$bot_id" =~ ^[0-9a-fA-F-]{36}$ ]]; then
  echo "invalid bot id" >&2
  exit 2
fi

state_dir="$HOME/.agentos/browsers"
mkdir -p "$state_dir"
exec 9>"$state_dir/$bot_id.stream.lock"
flock 9
mapping="$state_dir/$bot_id"
if [[ ! -r "$mapping" ]]; then
  echo "browser display is not running" >&2
  exit 1
fi
read -r _ display < "$mapping"
if [[ ! "$display" =~ ^[0-9]+$ ]]; then
  echo "browser display is not running" >&2
  exit 1
fi

stream_port=$((7900 + display))
port_open() {
  (exec 3<>"/dev/tcp/127.0.0.1/$1") >/dev/null 2>&1
}

if ! port_open "$stream_port"; then
  nohup node /usr/local/bin/agentos-stream.mjs "$display" "$stream_port" "$bot_id" \
    >"$state_dir/stream-$bot_id.log" 2>&1 9>&- &
fi

for _ in $(seq 1 40); do
  if port_open "$stream_port"; then
    flock -u 9
    exec 9>&-
    echo "$stream_port"
    exit 0
  fi
  sleep 0.1
done
echo "stream sidecar did not start" >&2
exit 1
