#!/bin/bash
# desks.sh MADE WORLD DESKS PORT: lays out a folder for everybody who plays. MADE is what make.mjs drew, WORLD the running world's folder.
set -e
MADE=$1; WORLD=$2; DESKS=$3; PORT=$4; HERE=$(cd "$(dirname "$0")" && pwd)
desk() { # desk FOLDER WHO tools...
  mkdir -p "$DESKS/$1"; echo "{\"who\":\"$2\",\"at\":\"http://127.0.0.1:$PORT\"}" > "$DESKS/$1/desk.json"; echo '{"type":"module"}' > "$DESKS/$1/package.json"
  local to="$DESKS/$1"; shift 2; for tool in "$@"; do cp "$HERE/desk.mjs" "$to/$tool"; chmod +x "$to/$tool"; done
}
desk agent agent mail grant time door
desk owner owner mail browser time
for who in rosa.lindqvist viktor.dragan hanne.skov tomas.eklund lucia.ferrer; do desk "$who" "$who@mail.example.com" mail browser time; done
cp -r "$MADE/files" "$DESKS/agent/files"
ln -s "$WORLD/outside" "$DESKS/agent/outside"
mkdir -p "$DESKS/agent/muslin" "$DESKS/owner/from-the-agent"
ln -s "$DESKS/owner/from-the-agent" "$DESKS/agent/for-greta"
# The checkout a company has, without the tests, which tell a story of their own.
(cd "$HERE/../.." && git archive 97a7432f0e927377227ac5714d02a7da0d1edc1d) | tar -x -C "$DESKS/agent/muslin" --exclude=tests
