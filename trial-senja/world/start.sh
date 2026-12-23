#!/bin/bash
# start.sh FOLDER PORT: starts the world of that folder in the background, or starts it again where it was. start.sh stop FOLDER ends it.
if [ "$1" = stop ]; then kill "$(cat "$2/pid")" 2>/dev/null; sleep 1; exit 0; fi
export PATH="$HOME/.toolchain/node_modules/.bin:$PATH"
cd "$(dirname "$0")/../.." || exit 1
WORLD_PORT=$2 setsid "$HOME/reap" node trial-senja/world/server.mjs "$1" >> "$1/world.log" 2>&1 < /dev/null &
for _ in $(seq 40); do sleep .5; curl -s -m 2 -H 'X-Desk: gm' -d '["time"]' "http://127.0.0.1:$2/" && echo && exit 0; done
tail -5 "$1/world.log"; exit 1
