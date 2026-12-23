#!/bin/bash
# One small case that proves the stand-ins and the moved clock before anybody plays:
# no mail -> prepared -> mail set up -> first mail waits for the owner -> customer says yes -> three weeks -> takes it back -> owner is told.
#   proof.sh FOLDER-OF-A-RUNNING-WORLD PORT
cd "$1" || exit 1
P=http://127.0.0.1:$2
gm() { curl -s -H 'X-Desk: gm' -d "$1" "$P/"; echo; }
for who in agent owner customer; do
  mkdir -p "d/$who"; for t in browser mail grant time door; do cp ~/run-muslin/trial-senja/world/desk.mjs "d/$who/$t"; chmod +x "d/$who/$t"; done
  echo '{"type":"module"}' > "d/$who/package.json"
done
echo "{\"who\":\"agent\",\"at\":\"$P\"}" > d/agent/desk.json
echo "{\"who\":\"owner\",\"at\":\"$P\"}" > d/owner/desk.json
echo "{\"who\":\"rosa.lindqvist@mail.example.com\",\"at\":\"$P\"}" > d/customer/desk.json
A=d/agent
gm '["clock","2027-01-11T08:00:00Z"]'
$A/grant muslin-studio larkhob-agent "Larkhob agent" "studio:read studio:edit studio:transfer studio:evidence:source studio:proof studio:evidence:status studio:contact" > $A/grant.json
cat > ask.json <<'E'
{"key":"rosa-1","participant":{"name":"Rosa Lindqvist","contact":"rosa.lindqvist@mail.example.com"},"prompts":["What would you like to say about the peeler?"],"recordingTerms":"Private until you choose a use.","ttlSeconds":2592000,
"choices":[{"id":"site","language":"Larkhob may show my words with my name on its website.","scope":{"publisher":"https://stories.larkhob.example.com","purpose":"Customer reviews","channel":"website","territory":"Worldwide","audience":"Public","edits":["verbatim","technical"],"attribution":"Rosa Lindqvist"}}]}
E
$A/door call proof.request.prepare ask.json k1 > prepared.json
ID=$(python3 -c "import json;d=json.load(open('prepared.json'))['structuredContent'];print(json.dumps({'requestId':d['requestId'],'linkId':d['linkId'],'key':'s1','intent':'initial'}))")
echo "$ID" > send.json
echo "--- send without mail"; $A/door call proof.request.send send.json s1 | head -20
gm '["mailOn"]'
sed 's/"s1"/"s2"/' send.json > send2.json
echo "--- send with mail"; $A/door call proof.request.send send2.json s2 | grep -E 'code|message|url|state' | head
d/owner/browser open /agents | grep -A12 'Waiting'
