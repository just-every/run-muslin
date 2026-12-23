#!/bin/bash
# resume.sh: brings the company back to Monday 18 January 2027, 09:33, on a new machine: the agent's day is over, and ten letters
# wait for Greta. Nothing has been sent to a customer. It repeats the agent's own last scripts, so IDs differ from the first play.
# Needs a built checkout in ~/run-muslin (dist/), ffmpeg and Chromium. ~/desks and ~/.wk/play must not exist yet.
# To play on the released version and not on the cures, build v0.1.29 elsewhere and set WORLD_DIST to its dist folder.
set -e
export PATH="$HOME/.toolchain/node_modules/.bin:$PATH"
HERE=$(cd "$(dirname "$0")" && pwd); MADE=$HOME/.wk/made; PLAY=$HOME/.wk/play; DESKS=$HOME/desks; PORT=9100
gm() { curl -s -H 'X-Desk: gm' -d "$1" "http://127.0.0.1:$PORT/"; echo; }
[ ! -e "$DESKS" ] && [ ! -e "$PLAY" ] || { echo "$DESKS or $PLAY is there already"; exit 1; }
cd "$HERE/.."
[ -e "$MADE/truth.json" ] || node "$HERE/world/make.mjs" "$MADE"
mkdir -p "$PLAY" && cp -r "$MADE/outside" "$PLAY/outside"
bash "$HERE/world/start.sh" "$PLAY" $PORT
bash "$HERE/world/desks.sh" "$MADE" "$PLAY" "$DESKS" $PORT
cp "$HERE"/agent/* "$DESKS/agent/"
for who in owner agent rosa.lindqvist viktor.dragan hanne.skov tomas.eklund lucia.ferrer; do cp "$HERE/players/$who.md" "$DESKS/$who/README.md"; done
mkdir -p "$DESKS/agent/converted"
ffmpeg -v error -y -i "$DESKS/agent/files/senja/films/felix.mp4" -vf scale=960:-2 -b:v 1500k "$DESKS/agent/converted/felix-smaller.mp4"
cp "$MADE/later/senja-export-2027-01-14.csv" "$DESKS/agent/files/senja/"
# What the world sees on 18 January: whoever may not be shown is off everywhere.
rm -r "$PLAY"/outside/{website,mail-footers,print,senja,social} "$PLAY"/outside/media/{piotr.mp4,hanne.jpg,carla.jpg}
cp -r "$HERE"/outside/* "$PLAY/outside/"

cd "$DESKS/agent"
SCOPES="studio:read studio:edit studio:transfer studio:evidence:source studio:proof studio:evidence:status"
gm '["clock","2027-01-11T08:04:00Z"]'
./grant muslin-studio move-agent "Larkhob move agent" "$SCOPES" > grant.json
node senja.mjs files/senja/senja-export-2027-01-11.csv apply again-senja-1
node folder.mjs apply again-folder-1
node requests.mjs
# Greta confirms the two lists of the company's own pictures.
cd "$DESKS/owner"
for list in made-by-us-workshop made-by-us-canva; do
  ./browser open https://stories.larkhob.example.com/app > /dev/null
  ./browser press 7 > /dev/null; ./browser press 11 > /dev/null
  ./browser attach 4 "$DESKS/owner/from-the-agent/$list.json" > /dev/null
  ./browser press 5 > /dev/null; ./browser press 2 | grep "recorded as made"
done
cd "$DESKS/agent"
gm '["clock","2027-01-14T10:01:00Z"]'
node senja.mjs files/senja/senja-export-2027-01-14.csv apply again-senja-2
node elsa.mjs > /dev/null
gm '["clock","2027-01-18T09:30:00Z"]'; gm '["mailOn"]'
./grant muslin-erasure erasure-agent "Larkhob erasure" "studio:erasure" > grant-erase.json
node erase.mjs nils.aaby@mail.example.com erase again-nils | tail -8
node forget.mjs aaby > /dev/null
./grant muslin-studio move-agent "Larkhob move agent" "$SCOPES studio:contact studio:evidence:response studio:evidence:rights" 30 > grant.json
./door call import.undo undo3.json again-undo > /dev/null
node letters.mjs send | cut -c1-120
node letters.mjs status | cut -c1-120
# The mails that were written so far. The world reads them when it starts.
bash "$HERE/world/start.sh" stop "$PLAY"
cp "$HERE/told/mail.json" "$PLAY/mail.json"
cd "$HERE/.." && bash "$HERE/world/start.sh" "$PLAY" $PORT
gm '["sql","SELECT (SELECT count(*) FROM studio_import) AS records,(SELECT count(*) FROM proof_requests) AS requests,(SELECT count(*) FROM proof_transport) AS sent,(SELECT count(*) FROM studio_erased) AS marks"]'
