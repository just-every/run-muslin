# Muslin MCP integration

## Let the owner's own agent in

An owner lets the agent on their own computer in without a Business account, a mail provider or a settings file. It is the same for a hosted studio and a [local copy](../../../README.md#let-the-agent-on-your-computer-in).

1. The owner signs in, opens `/agents/keys` (**Connect an agent** in the studio), names the agent and makes a key: **Look only** or **Look and work**, for up to 90 days.
2. The page shows the key once, with a [set-up block for Claude Code and the settings for Codex](#set-up-replace-or-remove-a-connection). Any other MCP client sends `Authorization: Bearer <key>` to `<origin>/mcp`.
3. Call `tools/list`. It holds only what this key opens. Start with `muslin.asset.search`, `muslin.proof.request.status` and `muslin.outside.list`.

| Key | Opens |
| --- | --- |
| Look only | Every read of the studio, with briefs, versions, placements, permissions, what customers wrote and who [wants no more mail](#when-somebody-wants-no-more-mail). Nothing that writes. |
| Look and work | The same, and originals, briefs, versions, captures, generation, publishing, removals, customer requests and stops from other tools. The owner's policy says which calls wait for a yes. |
| Neither | `studio:rights`, `studio:erasure`, `studio:archive` and `studio:transfer`. The owner records a permission in the studio under **Rights → ⋯ → Record permission**, and an ended one with **Restrict use**. For an agent that moves, saves or erases records, use [an installer grant](#connect-an-agent-to-a-local-studio). |

The key is the owner's agent, not the owner: it never answers an approval. A refused write says which scope is missing; ask the owner for a **Look and work** key rather than trying again. A call that waits answers with a link for the owner. When they said yes, send the same call again with the same `idempotency_key`.

**Stop** on the same page ends one key at once, with everything it still had waiting. The others go on. **Pause** at `/agents` holds every agent until the owner resumes. A stopped, ended or made-up key gets HTTP 401. Keys do not come back with a backup, and a version before 0.1.29 does not know them. A key keeps the scopes it was made with: one made on 0.1.29 opens no stops, so the owner makes a new one for that.

### Set up, replace or remove a connection

Run the whole **Claude Code** block in interactive Bash or zsh with `stty`. The key is not in it. Wait for **Paste key (hidden)**, then copy **Key** from the page, paste it there and press Enter. Nothing shows as you paste. Ctrl+C cancels and gives the terminal back as it was. If you ever see the key in the terminal, stop that key on the page and make another.

Claude Code keeps the key in plain text in its user settings, and the Codex lines contain it. Keep those settings, their backups and your clipboard private. Run `claude mcp list` to check the connection, then start a new session and make one read.

Every key is a new agent with its own connection name, such as `muslin-1a2b3c`, even when you give it the name of an earlier one. To replace a key:

1. If the old key was seen by anybody, **Stop** it first. Otherwise **Pause** agents at `/agents` while you change over.
2. Make the new key. Rules, waiting requests and yeses stay with the old agent. If your policy has a rule for that agent, add one for the new **Agent ID** before you connect.
3. Set up the new connection and find its name under **Keys**. **Stop** the old key: its next call gets HTTP 401 and what it still had waiting cannot run.
4. Resume, and check one read with the new connection in a new session.
5. Remove the old entry from your client. Stop does not do that. Check its name, address and profile, then run `claude mcp remove --scope user NAME`, or delete its lines in `~/.codex/config.toml`. An entry made on 0.1.40 or earlier may be called just `muslin`.

## Serve the door

Call `agentResponse(request, env, execute)` before ordinary app authentication or redirects. Return its response when it handles the path. Use the same canonical runtime bindings as the app and pass the dispatcher shared with the native studio routes. Base owns `/mcp`, protected-resource metadata, `/agents` and its person API, and the signed policy, grant, access-revocation and decision-relay routes. The specialist-event key challenge is served at `/api/rer/specialist-event-key`.

## First creative, start to finish

### Connect an agent to a local studio

With [a key from `/agents/keys`](#let-the-owners-own-agent-in) you are connected already: record the permission below in the studio yourself, and give your agent the rest. The commands here are for an agent that also needs a scope no such key opens, such as `studio:rights`.

`rer dev` starts without an installer key. Make one, give the public half to the app and restart:

```sh
rer agent-grant key --out ../muslin-key.json > ../muslin-ring.json
printf "RER_AGENT_INSTALLER_KEYS='%s'\n" "$(cat ../muslin-ring.json)" >> .dev.vars
rer dev --stop && rer dev
rer agent-grant issue --origin http://127.0.0.1:8787 --key ../muslin-key.json --job muslin-studio \
  --agent-id media-agent --agent-name "Media agent" --out ../muslin-grant.json \
  --scope "studio:read studio:edit studio:rights studio:delivery studio:removal studio:evidence:cut studio:evidence:grant studio:resource:placement"
```

Use the address `rer dev` printed as `RER_READY`. Keep the key and grant files outside the checkout. Send the grant's `token` as `Authorization: Bearer` to `/mcp`. The owner sees the grant in `/agents` and can revoke it, change policy or Pause there.

For a hosted studio, put these lines in the private file you pass to `rer deploy --env-file FILE`. Then issue the grant as above with the studio's https address as `--origin`. Leave the mail lines out only if you will never write to a customer.

```sh
RER_AGENT_INSTALLER_KEYS='<the contents of muslin-ring.json>'
MAIL_PROVIDER=resend
MAIL_FROM=hello@your-verified-domain
MAIL_API_KEY=<the provider's key>
```

[OPERATIONS.md](../../../OPERATIONS.md#deployment) has the other providers and the rest of the deployment.

### Publish a finished company picture

A **Look and work** agent can bring in a local file and ask the owner for permission. It cannot record that permission. Check the whole picture, including embedded metadata, before sharing. Muslin serves every byte. It cannot tell from the pixels who made them or whether a quote belongs to a customer. For customer material use [the participant’s own answer](#ask-a-customer-for-a-story). Permission for an organic post does not cover an ad.

1. In the directory with the file, run `sha256sum planner.png` and `wc -c < planner.png`. Send the lowercase digest and integer size with the file facts. Replace the digest and size below with the actual values.

   ```json
   {"name":"muslin.asset.ingest","arguments":{"payload":{"name":"planner.png","mime":"image/png","origin":"company","source":"Planner launch board","rightsRef":"Launch artwork memo","sha256":"<64 lowercase hex digits>","bytes":86060},"idempotency_key":"planner-name"}}
   ```

2. If the reply has `upload_url`, check the address belongs to this installation and run the returned `upload` command from the file’s directory. It uses curl to PUT only those bytes. Keep the address private. An interrupted or mismatched PUT can be retried at the same address for 24 hours. If the file changed, start again with its new facts. After `ready`, repeat the **identical payload** as the same agent with a **fresh** `idempotency_key`. The old key replays the first reply. Only the authenticated call validates and stores the original. Check its `id`, `digest` and `byteLength`. An approval wait still requires replaying that operation with its own unchanged key.
3. Save the brief as below. Call `rights.check` for the asset with `format: "finished"`, the brief’s audience, channel, publisher, purpose and territory. Use the installation origin for the publisher. If permission is missing, `askOwner` supplies that publisher and a private Review link. In the fragment after `#`, replace `HOLDER` and `TERMS` with the URL-encoded holder and exact proposed terms. Keep them out of the query string and reports. Never infer consent from an email address.
4. The signed-in owner opens the link in a browser. Opening it saves nothing. The owner checks the original, evidence, terms, scope, expiry and credit, edits any field, and confirms only what the rights holder actually allowed. If evidence is missing, stop. An unchanged picture cannot add required credit or disclosure. Choose a format that carries those obligations.
5. Check again with the installation publisher. Proceed only on `allowed: true` and `managedIssue: null`. Send `variant.make` as below with `format: "finished"`, the same publisher and no crop. Compare the digest with the file. Use `placement.publish` and `placement.find` with `serves: true` as below. The owner can restrict use under Rights. Check that the managed link returns 410. Copies already downloaded are outside that control.

PNG and JPEG originals are limited to 8 MiB, 8.5 megapixels and 8192 pixels per side for this format. A program can still supply `bytesBase64` or [send parts](#send-a-large-file). Never transcribe base64 by hand.

### Make two versions and compare them

`tools/list` describes the payload fields of every tool. Replace `<origin>` with the studio's address and use a fresh `idempotency_key` for each write. Every field of the action goes inside `payload`. A new write with a field beside it is refused with `undeclared_arguments` and nothing runs. A read answers and names what it left out in `_notice`.

```jsonl
{"name":"muslin.asset.ingest","arguments":{"payload":{"name":"planner.png","mime":"image/png","origin":"company","source":"Planner crew board, build 42","rightsRef":"Brand permission memo 12","bytesBase64":"<base64>"},"idempotency_key":"planner-source"}}
{"name":"muslin.brief.save","arguments":{"payload":{"brand":"Tidewater","product":"Planner","colour":"#14342b","hook":"Every crew covered","cta":"See the planner","audience":"Public","channel":"website","purpose":"Launch","claimEvidence":"Planner page: shows open shifts by crew"},"idempotency_key":"planner-brief"}}
{"name":"muslin.rights.record_evidence","arguments":{"payload":{"assetId":"<asset>","holder":"Tidewater","terms":"<exact terms>","evidence":"Brand permission memo 12","channels":["website"],"publishers":["<origin>"],"purposes":["Launch"],"audiences":["Public"],"territories":["Worldwide"],"edits":["crop","text"]},"idempotency_key":"planner-permission"}}
{"name":"muslin.rights.check","arguments":{"payload":{"assetId":"<asset>","channel":"website","publisher":"<origin>","purpose":"Launch","audience":"Public","territory":"Worldwide"}}}
{"name":"muslin.variant.make","arguments":{"payload":{"assetId":"<asset>","briefId":"<brief>","channel":"website","publisher":"<origin>","purpose":"Launch","territory":"Worldwide","format":"landscape","alt":"Planner crew board"},"idempotency_key":"planner-a"}}
{"name":"muslin.variant.make","arguments":{"payload":{"assetId":"<asset>","briefId":"<brief>","channel":"website","publisher":"<origin>","purpose":"Launch","territory":"Worldwide","format":"landscape","alt":"Planner crew board","hook":"Swap a shift in seconds"},"idempotency_key":"planner-b"}}
{"name":"muslin.job.status","arguments":{"payload":{"jobId":"<cut a>","look":true}}}
{"name":"muslin.job.status","arguments":{"payload":{"jobId":"<cut b>","look":true}}}
{"name":"muslin.placement.publish","arguments":{"payload":{"cutId":"<cut a>","destination":"Homepage hero","controller":"Web desk","href":"https://tidewater.com/planner"},"idempotency_key":"planner-place-a"}}
{"name":"muslin.placement.publish","arguments":{"payload":{"cutId":"<cut b>","destination":"Homepage hero","controller":"Web desk","href":"https://tidewater.com/planner"},"idempotency_key":"planner-place-b"}}
{"name":"muslin.placement.find","arguments":{"payload":{"assetId":"<asset>","serves":true}}}
```

- Record only permission you were given. `rights.check` should return `allowed: true` and `managedIssue: null` before you make a version. Otherwise it names the term or the publisher, audience or territory to fix.
- `origin: "product"` is for a take from the [capture runner](#make-a-film-or-capture). An agent upload with that label is refused before it is stored.
- An original can hold 8,388,608 bytes. One call holds about 6 MB of files, or about 1.3 MB if a person has to approve it. [Send a larger one in parts](#send-a-large-file).
- One `muslin.variant.make` makes one shape. For landscape, square and portrait send the same payload three times with another `format` and another `idempotency_key`. `text_overflow` names the shape and `field`. If it suggests spaces for a headline, replace the line breaks and keep every word. Otherwise follow the length guidance. Retry only the refused shape with a fresh key for the changed input. Keep the finished shapes.
- [Look at each version](#look-at-a-version) before you publish it, and publish only those that pass. To fix one, call `muslin.project.edit` with its `cutId` and the new `hook` or `crop`, then look again.
- The managed link is `<origin>` plus the returned `url` (`/share/<placement id>`). Check the version’s audience and territory. Only Public, Worldwide opens everywhere without signing in. A viewer outside those terms also gets the 410 for an ended or removed link. A page that shows it as a picture then gets an empty one with that 410, so visitors see a gap and no broken picture with its description. It answers 503 when the installation has a fault. It is listed nowhere.
- `originDelivery` counts loads of each picture by revision and day. With `href`, `visits` counts how often its link was followed. Your own looks at a picture count as loads. Neither tells people apart, so give both versions the same exposure.
- To drop a version call `muslin.placement.remove` with its `placementId`. The link closes for good.

### See what each picture or post brought

Give each place its own placement with `href`, the page people should land on. The answer has `visitUrl`. Put `<origin>` in front: that link counts the visit and sends the visitor on to `href`. No script or tracking service is needed.

**On your own website**, use `muslin.placement.publish` and show the picture from its managed link. If permission ends, the picture and the link close by themselves:

```html
<a href="<origin>/share/<id>/go"><img src="<origin>/share/<id>" alt="<what the picture shows>"></a>
```

The `alt` is text in the page, and it stays when the picture closes. For a customer's piece do not put their words or name in it: write for example `A customer on what changed for them`, and have this code removed [after a withdrawal](#when-a-customer-withdraws).

If you host a copy of the file instead, it stays up until a person takes it down. Record that copy as an outside one.

**In a newsletter**, use the same picture link, from a placement of its own. `channel` is your own name for the kind of place, for example `newsletter`; use the same one in the request, the version and every later one. After a withdrawal the link closes for mail opened from then on. A copy that a mail program kept is out of Muslin's reach, so tell the customer that a newsletter already sent stays with the people who got it.

**In a post elsewhere**, call `muslin.placement.record` with `href` before you post, and use `<origin>` plus `visitUrl` as the link in the text. The link opens at once, so a policy that asks for a yes before anything goes live asks here too. Add the post's address afterwards. If a post also shows a customer's piece, use the `visitUrl` of your own picture, so that a withdrawal does not close the link you still need.

Then read `muslin.placement.find` with `serves: true`:

- `visits.total` is how often the link was followed. `null` is unknown, never zero. `coverage: "fromPublication"` means it was counted from the start, so 0 means nobody came.
- It counts visits, not people. The same person twice is 2, and link previews and robots count too. It does not say who signed up.
- A `HEAD` request (`curl -I`) and a signed-in editor are not counted, so check a link that way. If you open one otherwise, take that visit off.
- A closed link answers 410 and stops counting. Earlier counts stay.

### Find places that show an old product version

Send `productVersion` with `muslin.asset.ingest`, such as `"4.2"`: the version or build the screenshot shows. For an original that is already here, send the same file and `source` again with it. When a new version is out, send `currentVersion` with the next `muslin.brief.save`. The owner can note both in the studio.

`muslin.placement.find` then gives each place `shows`, for example `{"versions":["4.1"],"current":"4.2","state":"out of date","says":"shows 4.1, current is 4.2"}`.

- `state` is `current`, `out of date`, `not noted`, `no current version`, `no product` or `removed`. `not noted` is unknown: do not report it as current. `no product` is a piece made only from written words, such as a quote card, so there is nothing to note. A customer's recording can show the product and stays `not noted` until the owner notes it. A list by `horizon` has no `shows`.
- Versions are compared as they are written, so `4.2` and `v4.2` differ. A place is out of date if any part of it shows another version.
- There is one current version for the studio, whichever product a brief names.
- To renew a managed link, make the new version and send `muslin.placement.publish` with its `cutId`, the `placementId` and `expectedRevision`.

### Start every session with what customers said

Customers answer and withdraw while you are away. Before anything else in a session, look for new answers and withdrawals:

- If `tools/list` has `muslin.outside.list`, call it: it is the cheapest way to see both.
- Otherwise call `muslin.placement.find` with an empty `payload` for `openWithdrawals`, and `muslin.proof.request.status` with any `requestId` for `latestAnswers`.

Deal with a withdrawal first, then read each new answer. Do this even if you were told that nothing happened.

If you work for the owner, `leftOpen` in `muslin.placement.find` and `muslin.proof.request.status` names each private link that somebody who was removed left open: who made it, for whom, whether its page was opened and until when it takes an answer. It needs `studio:evidence:status`. The owner ends all of them with one button at the top of `/app`. When they tell you to, end one with `muslin.proof.request.cancel`, which needs `studio:proof`. Its `outcome` is `cancelled` if the customer had not opened the page, and `ends_soon` with `until`, at most 24 hours away, if they had and may be writing. You can also read what these customers answered, with `muslin.proof.request.status` and `muslin.proof.response.read`. To use it in something new, ask that customer in a request of your owner's.

The owner can also have you woken. They put your own mailbox in the setup as `AGENT_NOTICE_EMAIL`, for example in the private file for `rer deploy --env-file FILE`. It is off while it is empty and needs a mail provider. Muslin then writes to it once for each answer, no and withdrawal on a customer's page, or once for several together. The mail says only that something changed, with no name and none of the customer's words. Pause and Stop hold it until agents may work again. What is older than seven days is not mailed. `agentMail` in `muslin.proof.request.status` says whether it is on.

### Answer “What may we show, what is new, and what must come down?”

One call answers it for the whole studio:

```json
{"name":"muslin.placement.find","arguments":{"payload":{"overview":true,"since":"2027-01-08","days":30}}}
```

`since` is the day from which something counts as new, seven days ago if you leave it out. `days` says how far `endsSoon` looks ahead, 30 if you leave it out. It reads and changes nothing.

- `mustComeDown`: places needing follow-up, including open removal requests. `why` says whether permission ended or removal is awaiting confirmation. For a place that was moved in, a no this person gave here counts too. “Still up” means removal is outstanding. It cannot establish that someone published the copy. Keep following up until removal is confirmed. `next` is the step to take and `looksAfter` whom to ask.
- `looksAfter` on a place that was moved in: an import has no field for this. It is a name only if the old export had a column that says so, such as `Looks after`, `Looked after by` or `Page custodian`. `looksAfterFrom` then names the column, the tool and the day of that export. The column belongs to the record, so with several places on it ask whether each is theirs. Otherwise it is `not known`: ask the person you work for who runs that place. Never take `who`, a rights holder, a column such as `Owner` or the old tool in `from` for them.
- `endsSoon`: places and unused permissions whose last day comes within `days`, soonest first. A place that is up stands under `shown` or `unclear` as well. `allowedForLonger` under `mayShow` says that the same use was given for longer since: make a new version, and do not ask again.
- `unclear`: places moved in from another tool with no yes on record, with an old yes that does not say everything it covers, with several of which one is over, or of somebody who asked here to allow less. `oldPermission` holds the old words, and `overSince` the last day of one that is over. Ask that person or take it down. Never report one as allowed. A copy outside Muslin stands here too when its permission runs but lists other `placements` than the place or address recorded for the copy: see [below](#compare-a-copy-with-the-places-its-permission-names).
- `shown`: every other place, with `use`, `who` and `lastDay`. A copy outside Muslin with a `check` has a permission for its use, and nobody has compared its place with that permission. Say so when you report it. A place that was moved in has `oldPermission`, the words and use on record there. Compare them with the place: nobody has checked that they fit. `seen` says when somebody last looked.
- `mayShow`: every use a customer or rights holder allows today, each with its `lastDay`. An empty `shownAt` means no current place is recorded for that use. It covers that use alone, so a yes for `website` is none for an ad, and only for its `purpose`, `territory`, `audience` and `publisher`. `except` names channels that were taken out of a permission for all. With `onlyAfterTheySawIt` the customer has to confirm the finished piece first, and `onlyThisPiece` is a yes to one piece they saw. How somebody wants to be named and which edits they allow is in `muslin.proof.response.read`.
- `allowNothing`: people who answered, here or by mail or in a call, and allow no use today. They said no, chose no use, took it back, or its last day is over.
- `new`: `answers`, `permissions`, `places`, `takenBack` and `ended` since that day. `takenBack` also holds each no by mail or in a call, and with `asked` a wish to allow less. `stillUp` counts the copies outside Muslin that somebody has to take down.
- `waitsForOwner`: a yes by mail or in a call that no person has read yet, with its uses and the day it was written down. It opens nothing until then. Under somebody who has no access any more nobody can confirm it: `next` says to ask that person again.
- `movedInAndShownNowhere`: how many people from another tool have an old yes, a no or no answer on record, and stand at no place.

`shown`, `mayShow` and `allowNothing` hold 100 entries each. Send `nextOffset` as `offset` for more. Customers' names need `studio:evidence:response` or `studio:evidence:source`, names of photographers and other rights holders `studio:evidence:grant` or `studio:evidence:rights`, and moved-in customer records need `studio:evidence:source`: `withheld` counts what was left out. You read who allowed what for customers your owner asked. `askedByColleagues` and `permissionsOfColleagues` count the others. Muslin knows only the places somebody recorded, so ask whether anybody remembers another one.

#### Compare a copy with the places its permission names

For each copy outside Muslin that a permission still covers, the overview compares the recorded `destination`, `url` and `controller` with the `placements` and `handoffs` of that permission, as they are written. Only campaign tags in an address are ignored. It never reads a place out of `terms`.

| What the permission lists | Where the copy stands | What to do |
| --- | --- | --- |
| Its address, or its place when no address is recorded | `shown`, without `check` | Nothing about the place. |
| Its place, and not the address recorded for it | `shown`, with `check` | Open the address and see whether it is that place. |
| `placements`, and neither its place nor its address | `unclear`, with `why`, `check` and `next` | Read the exact terms with `muslin.grant.find`. If they leave this place open, ask the rights holder or have the copy taken down. |
| Only `handoffs`, for others than this place and whoever looks after it | `shown`, with `check` | Find out whether the file was handed over. A picture the company put up itself needs no such entry. |
| No place | `shown`, with `check` | Compare the place with the exact terms. Muslin cannot tell. |

`permissionNames` has each `grantId` with its `places` and `recipients`, and the `assetId` for `muslin.grant.find`. Without `studio:evidence:grant` it is left out and `permissionNamesNeed` names that scope. For a permission a colleague keeps you get neither.

`placements` limits Muslin's own links. Check the exact terms for a copy elsewhere. `shown` and `shownAt` include places on record, even an issued download or a logged address. Neither list proves permission for that place or publication. A copy whose permission was taken back or is over stands under `mustComeDown` alone. The list by [`horizon`](#find-outside-copies-before-rights-lapse) compares uses and dates and no places.

### Ask a customer for a story

Asking, sending and reading an answer need more scopes than the grant above. Add `studio:proof studio:contact studio:evidence:status studio:evidence:response studio:evidence:source studio:evidence:rights`. Sending also needs a [mail sender](../../../OPERATIONS.md) and policy that allows contacting people.

1. `muslin.proof.request.prepare` saves the request privately. `letter` in the answer is the mail as the customer will read it, without their private link. Read it as they would, and prepare the request again with a fresh `key` to change your part of it. Offer each use as its own choice, up to eight, because the customer accepts or declines them one by one. Leave their name out of `language`: they can ask for another one on the page, and it changes only what stands under **Named as**. If a use is meant to run until a day, set `scope.endsAt` to the first moment of the next day in UTC: `2027-04-01T00:00:00.000Z` for a last day of 31 March. [It then closes by itself](#when-a-use-passes-its-last-day). Leave `endsAt` out for no end date. If the file itself will be downloaded or delivered, for example for a paid ad, list each `destination/recipient` in `scope.handoffs`: the customer reads them, and only their yes can allow them. Read `managedIssues` before you send: it names each choice that a managed link could not carry, usually because of the publisher or an audience other than `Public`. Prepare it again with a fresh `key` to correct it. An answer to the wrong terms cannot be edited, so you would have to ask the customer twice. Keep the `requestId`, because no tool lists requests. An address that said no in an imported record is refused, here and at the send, and the refusal names the records. If they said yes since, import that as a later version of the same evidence. `possibleNo` means somebody of the same name said no: check that this is another person.
2. `muslin.proof.request.send` with `intent: "initial"`. The first one [waits for the owner](#the-first-message-to-customers) unless their policy names `external`. A request whose uses have all passed their last day is refused: prepare a new one. Only `state: "sent"` means the provider accepted it. `not_sent` means nothing left, and its evidence says why. Mend that, then send with a new `key`: the old one returns the failed attempt. `uncertain` means the answer was lost: ask the mail provider, then record what you find with `muslin.proof.request.reconcile`. It is never sent again by itself. If you lost the reply to the send itself, read `sends` in `muslin.proof.request.status`: the request's own `state` stays `prepared` until a send is confirmed. Reconcile an attempt that is still `pending` after 10 minutes the same way. The customer reads the company's name. Before a person saved one under **Stories**, they read the operator's name or, for an account nobody named, the studio's address: ask for the company's name before you prepare the first request. The owner can also send the mail themselves there. Yours and theirs count as one, so nothing goes out twice. Their link takes an answer for seven days unless you set `ttlSeconds`, up to 30 days. Once they have answered, the same link stays open for as long as they can withdraw, even past the `expires_at` in its status. From then on it shows their answer and takes a withdrawal, but no longer plays their recording. The page names that day beforehand and says so afterwards. If they lose it, a person in the studio can find it under **Inspect request**. If they tell you instead, record it with `muslin.rights.record_withdrawal`.
   While the mail waits for the owner, `state` is still `prepared` and `waitsForOwner` has the page where they answer and until when. If the owner says no to the mail, `state` is `refused`, and `refused` holds when and, if they wrote it, why. Do not send the same request again. Mend what they named and prepare it with a fresh `key`, or leave it. An owner's no stays in `refused` after you cancel the request; do not ask that person again while its reason holds.
   `muslin.proof.request.cancel` calls a request off for good [until the customer answers](#cancel-a-request).
3. Read `muslin.proof.request.status` until `state` is `returned` or `declined`. When one answers, the person who asked gets one mail. It says that an answer is there and links to it, and leaves out who answered, what about and what they said. `ownerMail` beside each of `latestAnswers` says whether it left: with `not_sent` or `unknown`, tell that person yourself. `whenAnswered` says beforehand whether this Muslin has mail at all. No mail tells you what they answered, so [look at the start of every session](#start-every-session-with-what-customers-said). When one withdraws on their page, [the owner gets a mail and you read it first](#when-a-customer-withdraws). Silence is no permission. `intent: "follow_up"` sends one more message on the same link.
4. `muslin.proof.response.read`, `muslin.proof.source.attach`, then `muslin.asset.ingest` with `requestId`, `sourceId` and `receiptId`. `nameAs` in the answer is how the customer wants to be named, if they said so on their page. Every use they gave then has it as its `attribution`, and the card carries it by itself. Use only that name wherever you write about them, in a post, a caption or a later request. Without `nameAs` it is the name you offered. Make a quote card with `muslin.variant.make`, `format: "contribution"` and a `cardFormat`. Look at it and publish it as above. For a copy someone else runs, see [Post a permitted piece with another tool](#post-a-permitted-piece-with-another-tool).
5. While a customer's piece is up anywhere, call `muslin.placement.find` each day, with an empty `payload` if you need nothing else. Withdrawals somebody still has to act on come first in the answer.

### Cancel a request

`muslin.proof.request.cancel` with the `requestId` works until the customer has answered, whether or not the mail left. It needs `studio:proof` and works for requests of the person you act for. It cannot be undone. Read `outcome`:

- `cancelled`: it is called off now. `already_cancelled`: it was before, and nothing changed. `cancelledAt` says when.
- `already_answered`: the customer was first, on the first page or on one that had them check a piece. Nothing was cancelled. Their answer stands in `state`, and their page stays open for them to take back what they allowed. Read it with `muslin.proof.response.read`.

A request that holds a [yes by mail](#when-a-customer-says-yes-by-mail) is refused and stays open, because its page is where the customer can end that yes.

`mail` says whether a mail left: `sent`, `unknown` or `not_sent`. Nobody can take back a mail that left. `means` says what the customer now finds: until the day the link would have run out, it opens a page that says the question was called off and that they need not do anything. An answer they were still writing is not taken, and the page tells them so. Pass that on to the person you work for.

Afterwards the first mail, a reminder and a new link are all refused, for you and for a person, and a [stop list](#keep-stops-after-an-older-backup) keeps it so when an older backup comes back. A mail that waited for the owner's yes sends nothing any more, so tell them it is no longer needed. `state` in `muslin.proof.request.status` stays `cancelled`, and `cancellation` repeats the rest. To ask after all, prepare a new request with a fresh `key`. If a mail had left or the customer had opened the page, `earlierRequests` says so with `mail` or `opened`: they then hear from the company twice.

### When a customer says yes by mail

A yes in a mail, a letter or a call counts as much as one on the customer's page, for exactly the uses, the name and the time it states. You write it down. It opens a use only when a person has read it: the owner approves your call, or, where your policy let the call run by itself, opens `<origin>/app?view=stories&request=<requestId>` and presses **This is their yes**. Give the owner that address. Both show the words, the yes, your evidence, the name, the uses, the end date and anything the customer took back before. The same holds for a yes recorded for `supporting` or `logo` material. Attach a customer's picture as a source first all the same and record their yes for that. The yes of a photographer, or of anybody but the customer, goes under `supporting` with an `id` of its own. Recorded for the customer's own source it opens nothing and can end what the customer allowed. Never write down a yes you only expect, and never fill in a use, a name or an end date they did not state: ask them. A yes to "my full name" is no yes to the job or the town that an old form holds. The record also needs a purpose, an audience and a territory. Take the narrowest that their words need ("on your website" is `Public` and `Worldwide`; a card with their words unchanged is the edit `technical`), and tell the owner which of them you filled in. `print` covers everything from a leaflet to the wall of a fair, and `purpose` keeps it to what they named: write "Spring leaflet", not "Customer stories", because a check for another purpose is then refused. What they ruled out ("not on social media") belongs in `language`, as they wrote it, and no channel is open that you do not record.

Recording the yes needs `studio:rights`. No key from `/agents/keys` opens it, and the studio has no form for a mailed yes. If you work with such a key, keep the words with steps 1 and 2 and ask the owner for [a grant with `studio:rights`](#connect-an-agent-to-a-local-studio) for step 3.

1. You need a request to keep it under. Use the one they answered by mail. For somebody you never asked here, prepare one with `muslin.proof.request.prepare` and do not send it. It is only the folder for their words: nobody reads its question, and it does not matter that its link expires. Do not cancel it: a cancelled request takes no yes.
2. `muslin.proof.source.attach` holds the words you will show. Put nothing else of the mail into `text`: once the owner confirms the yes, a card can show whatever stands there. If the yes is for a picture alone, leave `text` out and name the picture in `sourceRef`, such as "Mail of 9 December, the oven in oven.jpg": a line of your own in `text` could go out as the customer's words. Stop after step 3 then, because no card can be made from it. Leave out `receiptId`. Send `kind: "business_evidence"` with `text` (their words, unedited), `speaker` (their name exactly as in the request), `sourceRef` (where the mail is kept), `custodian` (who keeps it), `capturedAt` and `identityEvidence` (how you know that it was them). If they answered on their page and only the yes came by mail, attach that answer with its `receiptId` alone.
3. `muslin.rights.record_evidence` holds the yes, one call for each use:

```json
{"name":"muslin.rights.record_evidence","arguments":{"payload":{"requestId":"<requestId>","subject":{"kind":"source","id":"<sourceId>"},"key":"mail-yes-website","expectedVersion":0,"outcome":"granted","authority":{"holder":"<their name as in the request>","capacity":"Wrote the words","evidence":"Mail of 9 December 2026, kept in the stories mailbox"},"language":"<what they wrote about the use>","scope":{"channel":"website","publisher":"<origin>","purpose":"Launch","audience":"Public","territory":"Worldwide","edits":["verbatim","technical"],"attribution":"<the name they want>","endsAt":"2027-04-01T00:00:00.000Z"}},"idempotency_key":"mail-yes-website"}}
```

`confirmed` in the answer says whether a person stands behind it. `expectedVersion` is the number of records on these words so far. A picture needs the edits `verbatim` and `technical`. The use stops at the moment in `endsAt`, so "until the end of March" is the first moment of 1 April, as above. Leave `endsAt` out if they named no end. If you know only the day of their mail, use its midnight as `capturedAt` and say so in `evidence`.

4. `muslin.asset.ingest` with `requestId` and `sourceId`, and no `receiptId`. The refusal names whatever is missing. Then make, look at and publish the card like any other.

From then on `writtenAnswer` in `muslin.proof.request.status` says `waits` (the yes still waits for a person), `confirmed`, `ended` or `no`. `state` stays `sent` or `opened`, because their page has no answer. Send no reminder then. Muslin sends the customer no confirmation of a mailed answer: if they ask for one, a person writes it, or lets you write it.

To see when a card will close, call `muslin.placement.find` with `horizon` set to a time after that date. Without it, `authorization.until` is `null` as long as the card is still allowed, also when an end date is on record.

An end date the customer gives later is a further record for the same use, with the same name and edits and the earlier date in `endsAt`. Cards already up stay up until that day and close then. No person has to confirm a no or a shorter time. A record never makes the use on their page wider: a longer time or another name is a new yes, with a new card.

**A no by mail** is written down the same way. Keep their words with step 2, then call `muslin.rights.record_evidence` with `outcome: "declined"` once for each use you had offered. It counts at once and no person has to confirm it. From then on a lasting yes to first requests no longer covers that address: another request to it is a [way of its own](#the-first-message-to-customers). If they ask to be left alone, send nothing more, not even a thank you. If a letter comes back undelivered, Muslin does not learn of it: look in the mailbox of the sender. Cancel that request, and ask the owner for another address before you prepare a new one. Without one the customer has not been asked, so show nothing new of them.

If they take a mailed yes back by mail or in a call, call `muslin.rights.record_withdrawal` with the `grantId` from `muslin.grant.find` (scope `studio:evidence:grant`). The `id` that `muslin.rights.record_evidence` answers with is not a `grantId`. A yes that was never brought in with step 4, such as one for a picture alone, has none: record `outcome: "declined"` for each of its uses instead, as for a no. If they do it on their page, it ends the mailed yes for that use too. Either way it ends every yes to that use they gave before under this request, on their page, in any mail and to a picture or logo, and every card that stands on one closes. A yes to a picture that a photographer or somebody else gave stays. Only a yes given after that opens it again. Looking over a finished piece is no such yes. Taking everything back on the page is final for these words.

### When a customer withdraws

The managed link closes at once. The code around it on a website stays, with its `alt` and any caption, and so does every copy elsewhere. People still have to take those down.

**The owner gets one mail**, right after the customer withdraws on their private page. It says which words or picture it is about, what is still up and where, what Muslin closed, what the customer still allows, and links to Muslin. It never holds the customer's address. If the customer changes a narrower use they already asked for, one more mail a day later says how often they asked and when they last did. A mail the provider refuses is tried again for seven days. One with an unclear answer is not sent twice. The mail also goes out during Pause and Stop, because it writes to the owner and not to customers. It stays in the owner's mailbox if you erase the customer later.

**You read it first.** `muslin.placement.find`, `muslin.asset.search` and `muslin.proof.request.status` start with `openWithdrawals` until every copy on record is down, also one that came in with an import. `muslin.proof.request.status` also names the ten newest answers to any of your requests in `latestAnswers`, so you need not ask for each request to find a new one. It says who answered only if you may read the answers or their originals. A withdrawal that nothing on record shows is listed for seven days. Each entry has:

- `ownerMail.state`: `sent` means the owner has the mail. With `not_sent` or `unknown`, tell the owner yourself, unless `why` says that it goes into a later mail. `whenWithdrawn` in the request's status says beforehand whether this Muslin has mail at all. Without it the owner sees an open withdrawal only at the top of the studio, so check each day and tell them.
- `left`: every copy still to deal with, with its place, who looks after it and the `next` step.
  - For `kind: "managed"`, have the code taken out of the page and look at the page yourself. Then call `muslin.placement.remove` with the `placementId`. Until then the entry stays, though the picture is gone.
  - For an outside copy, [get it taken down](#when-permission-ends).
- `movedIn`: places that came in with an import and can show something of this person. They are found by the address the person has there, whatever use was taken back. The entry stays while one of them is not noted as down, also when `left` is empty and after the seven days. An old record says where something was, not what is there now, so open each place and look. When it is down, import the same record again with this use as `removed` and a later `observedAt` giving the moment you looked. In the first seven days an entry can stay without `movedIn`, as news.
- `stillAllowed`: placements the customer did not take back. They are still allowed, so leave them up, and ask about them. Somebody who takes back one use often means all of them. Ask once: write to the customer if you may, otherwise ask the person you work for to do it. Name what they took back and each place that is left, for example: "We took your words off our website. They are still in our post of 3 December. May they stay there?" Muslin sends no such question itself. If they say no, call `muslin.rights.record_withdrawal` with the grant of each one, or have them take it back on their own page. No answer changes nothing: what they allowed stays allowed.
- `type: "narrow"` means the customer asked for a narrower use. The old use has ended all the same. Offer new terms in a new request.
- `requestId`, with `studio:evidence:status` or `studio:evidence:rights`, except in a list by `horizon`. Without either scope you see only withdrawals with a copy in `left`, and `muslin.proof.request.status` gives just the state and a count. `muslin.placement.find` with the `requestId` gives the time the customer withdrew, and in `history[].authorization` the time the piece was shown with permission.

Even when `left` is empty and `movedIn` is gone, Muslin only knows what somebody recorded or imported. Confirm removal where each copy stood. A shared email address can match other work. For an imported record with a different or missing address use `muslin.asset.search` with the person's name as `query`, `imported: true` and `inUse: true`.

**The customer sees it too.** Once they have answered, their private page lists every place on record for their words: the `destination` you wrote, its channel, since when, the address if there is one, and whether it is open, closed, still to be taken down or gone. So write a `destination` that a customer understands, such as "Our home page", and record each copy when it goes up. The page never names the `controller`, and it says that a copy nobody recorded is not on the list.

A withdrawal the customer told you, and you recorded with `muslin.rights.record_withdrawal`, is not mailed and not in `openWithdrawals`. Its answer has the `affected` placements. Tell the owner yourself.

### When a use passes its last day

A customer can give a use until a day, on their page or [by mail](#when-a-customer-says-yes-by-mail). When that day is over, the use closes by itself: managed links, walkthroughs, counted links, downloads, deliveries and new versions. Other uses in the same answer go on. A copy elsewhere stays up until somebody takes it down.

**The owner gets one mail** about 14 days before, or, for a use given with less than that left, at once after an answer on the customer's page and within about 15 minutes after a yes by mail. It names the use, its last day, where it is still up and who looks after each copy, and never the customer's address. It is sent again only if the provider refused it, not if the answer was unclear, and also leaves during Pause. When many uses end together, five leave about every 15 minutes, soonest end first. If the last day moves after the mail left, the owner gets one more.

**You read it too.** `muslin.placement.find`, `muslin.asset.search` and `muslin.proof.request.status` carry `endingUses`, after `openWithdrawals`, from 14 days before the end, and after it for as long as a copy outside Muslin is up. Each entry has:

- `state`: `ends_soon` or `ended`. `lastDay` is the last day in UTC and `endsAt` the moment it stops.
- `ownerMail.state`, as for a withdrawal. With `not_sent` or `unknown`, tell the owner yourself. `otherDay` says that a mail left before the last day moved and named another one.
- `left`: each copy, who looks after it and the `next` step. Plan the removal of an outside copy for the day after `lastDay`. If you schedule a post, take it down in time, or do not post it.
- `stillAllowed`: what else the customer allows, each with its `lastDay` or `no end date`. `but` says that it is for other words of theirs, or on other terms. It then does not stand in for the use that ends.
- `requestId`, with the same scopes as above. A permission the company recorded for its own material has `grantId` and `assetId` instead, and is listed only while something that is up ends with it.

To go on after the last day, ask the customer in a new request before it comes, then make and publish a new version. A longer yes never opens an old link again. A use the customer took back is not listed. One they allowed for longer since, for the same words and on the same terms, is listed with `allowedForLonger` while a copy still ends with the earlier yes: do not ask again, make and publish a new version under the newer one. A longer permission recorded for the company's own material works the same way. `horizon` lists every link and outside copy that ends before a date of your choice.

Run `node tests/creative-week.mjs` after a build to play [a full week](../../../tests/creative-week.mjs) of this for an invented company, with the trace and the report to its owner.

### Publish a company video

A WebM or MP4 of up to 8 MiB that the company made can go out as a plain page that plays it. Add it with `muslin.asset.ingest` and `origin: "company"`, or use a tab or window a person recorded in the studio and said was the company's own. Record the permission as for a picture. The edit `text` is enough, because the video is shown whole. Then make the page:

```json
{"name":"muslin.variant.make","arguments":{"payload":{"assetId":"<video>","briefId":"<brief>","channel":"website","publisher":"<origin>","purpose":"Launch","territory":"Worldwide","format":"recording","alt":"A planner moves a shift from Dana to Omar and the crew sees it.","href":"https://www.tidewater.com/planner"},"idempotency_key":"planner-film"}}
```

- The page shows the brief's `brand`, the `hook` as its title, the player, `alt` as text below it, and the credit and disclosure of the permission. With `href` it has a button with the brief's `cta`. Without it there is no button. That button is part of the page and is not counted.
- `alt` is what people read who cannot see or hear the recording. Write what happens and what is said.
- Where and with what the video was made is taken out of the published copy. Picture and sound stay as they are.
- `muslin.placement.publish`, `project.edit`, a download, an end date, a withdrawal and removal work as for a picture. Give people the link to the page. It is no picture, so an `<img>` cannot show it.
- A video whose origin is `unverified` is refused. Only the person who saved a recording could say whose it is.
- `look:true` cannot show a page. Ask a person to watch it before it goes live.

### Look at a version

`muslin.job.status` with a version's ID as `jobId` and `look:true` returns the rendered image as an MCP `image` block (base64 with its `mimeType`) beside the usual text. Open the block. Check that the subject is inside the frame, that no text covers what matters, and that the headline, credit and disclosure read correctly.

- It creates no link, changes no record and counts no load.
- `structuredContent.look` gives `mimeType`, `bytes` and `exact`. A file up to 1 MiB arrives exactly, and its SHA-256 equals `digest`. A larger one arrives as a full-size JPEG copy with `exact: false`. Published bytes are always the original. A film still over both 1 MiB and 1920×1080 pixels is refused with its size, so render a smaller one to look at.
- The authority is the one that reads the version: `studio:read`, and `studio:evidence:cut` until it is published, for your own sponsor's versions. A version made from a participant's answer shows their words, so it also needs `studio:evidence:source`.
- A version whose permission was withdrawn or has ended, or whose source was erased, returns `studio_refused`. Pause and Stop close looking with every other call.
- Only still images can be looked at. A film, a contribution page or the page of a recording is refused.
- The door limits requests, not replies. Some clients cap what a tool may return, so raise that limit if the image is missing.
- Under company approval the image comes with the approved call when you repeat it with `requestState`. The saved approval never holds it.

## Send a large file

`muslin.asset.ingest`, `muslin.import.apply` and `muslin.import.reconcile` take an original up to 8,388,608 bytes (text and captions 1,048,576). Send one of up to about 6 MB whole. Cut a larger one, or one over 1.3 MB when a person approves each call.

1. Take the SHA-256 and the size of the whole file. Cut its bytes every 3,000,000, or every 1,200,000 under approval, and encode each part as base64. Every part but the last must hold a multiple of 3 bytes.
2. Send each part in its own call with its own `idempotency_key`. Every call repeats the same `sha256`, `bytes` and `parts`:

```json
{"name":"muslin.import.apply","arguments":{"payload":{"product":"media-library","sourceSet":"drive","asOf":"2026-12-01T00:00:00Z","items":[{"sourceId":"films/tour.mp4","media":{"path":"films/tour.mp4"}}],"files":[{"path":"films/tour.mp4","mimeType":"video/mp4","sha256":"<of the whole file>","bytes":7340032,"part":1,"parts":3,"base64":"<part 1>"}]},"idempotency_key":"tour-1-of-3"}}
```

3. `waiting` names the parts still missing. The last to arrive checks the whole file and stores it. `asset.ingest` then returns the original as usual. An import returns it under `attached`.
4. After a lost answer send the same part again. Once the file is stored any part of it returns the stored original. If the whole does not match its `sha256`, every part is dropped and you start again.

A file above the limit is refused at its first part, with its size and the limit, and nothing is stored. Parts nobody finishes are dropped after a day. A call refused or left without an answer by the approver keeps nothing of the file.

Measured on a local Worker and database, with an original of 8,388,608 bytes: 40 MB of memory over idle for a part of 3,000,000 bytes, and 49 to 76 MB for the last one. One file of 6,000,000 bytes sent whole took 82 to 91 MB. A folder of 40 originals, one call after the other, peaked at 112 MB, database included. A Worker has 128 MB, so do not send several large calls at once.

## Wait for a person

A call that needs a yes waits as long as the company's rule says, up to 30 days. It does not end with a paired agent's key. If a grant from `rer agent-grant` asked, it ends when that grant expires or a new one replaces it, although `/agents` may still list it: ask again. Read `expires_at` from the held reply, and later repeat the same call with the same `idempotency_key` under any live key of the same agent. That returns the same request and, once it has run, its receipt, which stays with the key for 30 days after completion. A No, Stop, unpairing and a revoked key, agent or consent end the request at once. So does removing a colleague, for what their agent asked and for what company policy lets only them approve by name. Giving them access again brings no request back: ask again. A policy that now forbids the act stops it at the yes.

The person reads the record the call acts on, each value behind the name of its field, who a customer request goes to, and the headline, button and description of a version that goes live or out. A walkthrough shows the headline of each step. A customer's own words are named as such and not repeated. A field the action does not list is shown as such, so send only the fields that `tools/list` gives. Text a capture types is not shown.

Other work in the studio leaves a waiting request alone. The yes stands on what the call names: if that record, its delivery, or a permission, withdrawal, removal, link change, capture or erasure that concerns it is recorded while the request waits, the request ends with `revision_conflict` and `changed` says in words what it was, such as `the permissions`. It ends at the yes, or as soon as you repeat the call. Ask again under a new `idempotency_key`. So two calls that record permissions on one original are best answered one at a time. A withdrawal or a link removal stands on the record it names alone. An `import.undo` stands on the records it would remove when it was asked. A waiting mail to a customer ends when they answer it, when they take anything back, when they say no to another request here, or when its private link is revoked. After they took back everything, no mail about that request goes to them. Opening the page does not end it. `expected_revision` is compared once, when you send the call.

- What the request acts on keeps its own lifetime. A customer link lasts 7 days unless `proof.request.prepare` sets `ttlSeconds`, up to 30 days, and nothing is sent on an expired link.
- Unfinished parts of a large file are still dropped after a day. Under approval, ask the person to answer the parts of one file together.
- A request made under an installer grant, not a Business key, still ends when that grant expires or is replaced.

One agent can leave 200 calls waiting, with 36 MB of arguments between them. The
next one answers `too_many_waiting` and names the request that ends first.

The door and revocation copies are Base's at `rer-v0.2.282`
(`a4492b07312521036c1ae6f57fa4bc959d7721fc`); `base-copies.json` records each
file. The pinned CLI is 0.2.282. Apply migration `0035` before this Worker runs:
without its table, sends, `tools/list` and `/agents` fail. Apply `0036` too:
without it, visits read `unavailable`. And `0037`: without it a withdrawal is
kept and shown, but the owner gets no mail about it. `0038`: without it a
second customer who gives the same words or file as another cannot be published.
`0039`: without it no yes given by mail can carry a card. `0040`: without it
nothing is mailed to the agent's mailbox. `0041`: without it an owner cannot
sign in by opening Muslin from their Business. `0042`: without it
`muslin.outside.list` fails, and an import that holds a new no is refused.
`0043`: without it a request that only a removed colleague could answer waits
until it expires. `0044`: without it the owner gets no mail before a use ends,
and the stop list cannot be saved. And `0045`: without it nobody is mailed that
a customer answered, and the stop list cannot be saved either.

### What `muslin.outside.list` says

Call it with `since`, a UTC time. It answers by id and time only, never with a word or a name.

| `kind` | What happened | `open` needs |
| --- | --- | --- |
| `wrote`, `confirmed`, `asked_for_changes`, `declined` | A customer answered on their page | `studio:evidence:response` |
| `asked_to_stop` | They took back a use or everything, or asked for a narrower use | `studio:evidence:response` |
| `asked_to_stop`, with `muslin.stops.read` in `open` | They [want no more mail](#when-somebody-wants-no-more-mail), said on their page. Add your last mark as `since` | `stops:read` |
| `asked_to_stop`, with `muslin.proof.request.status` in `open` | The same, from somebody whose address was erased while this request to them stayed. No agent can read the address. The person you work for finds it on that request in the studio, for you to take the stop to the other tools | `studio:read` |
| `no_by_letter` | Somebody recorded a no that came by mail, letter or call | `studio:evidence:rights`, or `studio:evidence:status` where a stop list brought the no back without its letter |
| `no_in_import` | An imported record says no for the first time. Imports from before `0042` are not listed | `studio:read` |
| `yes_by_mail` | Somebody recorded a yes that did not come from the page | `studio:evidence:rights` |
| `use_ended` | A permission ended here, by a recorded withdrawal or on the end date of a yes that came by mail or was shortened later | `studio:evidence:rights` or `studio:evidence:grant` |

`waits` is true while something is left to do: words to read, a copy still up, or a mailed yes that no person has confirmed. A mailed yes waits for the owner, not for you. What nobody has to act on is listed for seven days. An end date that stood in the terms on the customer's page, or in a permission for the company's own picture, is not listed: `endingUses` in `muslin.placement.find` names it [14 days before](#when-a-use-passes-its-last-day), and `horizon` shows more. Call `open` as it stands to read more. A **Look only** key opens all of them. One made before 0.1.30 cannot read stops: the owner makes a new one.

A key from `/agents/keys` cannot record [a yes or a no that came by mail](#when-a-customer-says-yes-by-mail). That takes `studio:rights`, which no key opens.

### The first message to customers

Only `muslin.proof.request.send` writes to customers, in four ways. The owner says yes to each way once, on the exact mail.

| Name | What goes out |
| --- | --- |
| `muslin.request.first` | A first request for a story |
| `muslin.request.follow-up` | Another message about a request already sent |
| `muslin.request.review` | A request to check an exact quote, clip or story and how it may be used |
| `muslin.request.after-no` | A request to somebody who declined the last one they answered here, took back everything they gave for it, or refused by letter whatever they still allowed. Also another message about it |

**For the owner.** The first message of each kind waits for you, even where your policy lets agents act freely, unless a rule names **Sending outside the company**: then that rule decides. You read whom it is for and the whole mail. The customer's private link is left out, because it opens their page. Say yes to this one only, or say that later ones of this kind may go out without asking. When several wait, open one and tick the others: each stands there with its whole mail, and one press answers those you ticked. Your lasting yeses are listed on the page **Agents** (`/agents`, also in the studio's menu), where you take one back at any time. The next one of that kind asks you again, unless company policy or a newer lasting yes decides it. A mail you had already approved still goes out once, and nobody can take back a mail that left. Pause and Stop still end everything agents do. The notices Muslin itself writes to you and to whoever asked a customer are not agents' work: neither a lasting yes nor Pause decides them. A lasting yes is for every agent of the company, with any text, and names no customer, so erasing a customer leaves it in place.

**Before you press "Save policy".** On the page **Agents**, "Sending outside the company" starts at "Allow". Saving it like that is your yes to all four ways at once, also to people who said no, and the page does not say so. Choose "Ask first" there to read every mail. Each card that opens a public link then waits for you too, and the button for a lasting yes is gone. If this Muslin is connected to your Business, what waits for you also shows on Today there, with a link back here. You always answer in Muslin.

**For an agent.** `tools/list` says under `_meta["com.runeditrun/standing"]` whether each kind still needs that first yes. A held send answers `approval_required` with status `pending`. That is a wait, not a failure. Where the answer has `business_request`, pass its `arguments` unchanged to `native_approval.reference` at the Business once, then the need it returns to `session.report`. Then wait and repeat the same call with the same `idempotency_key`.

**What a policy changes.** A rule that names `external` and lets it go (`autonomous` or `review`) is the owner's yes already, and nothing is asked. A `*` rule names no customers, so the first message still waits. An `external` rule with `approval` that the owner wrote asks every time. The rule `ask-customer-send` in an answer is not from the policy: it is this first asking, and a lasting yes ends it for that way of writing. It lets go only the mail it was given on, so another one that already waits still needs its own answer. An `external` rule with `blocked` refuses every message, and nobody is asked. A rule for one agent wins over a general one. Where a rule that names `external` decides, a lasting yes rests: it is kept, and counts again when the rule goes, unless the owner took it back. Read the company's `external` rules before you promise when a mail will go out.

A backup of the installation carries the lasting yeses. When an older one is put back, a yes taken back since then would stand again: the [stop list](#keep-stops-after-an-older-backup) ends it. Look at `/agents` all the same.

### When somebody wants no more mail

A person who tells any tool of the company not to write to them gets no request from Muslin: no first message, no follow-up and no review, whether an agent or a signed-in person sends it. That also holds for a mail that is prepared, waits for the owner or already has their yes. The refusal names the request, the day and where they said it. Sign-in mail and the notice to the owner still go.

`muslin.stops.read` (`stops:read`) lists who said stop, and `muslin.stops.take` (`stops:write`) takes stops from the other tools. Both take their fields at the top level, without a `payload`:

```json
{"name":"muslin.stops.read","arguments":{}}
{"name":"muslin.stops.take","arguments":{"stops":[{"email":"ada@customer.example","at":"2026-03-31","said_to":"The shop, order 12"}],"since":"41.9f…","idempotency_key":"stops-2026-12-23"}}
```

- **What Muslin hears itself.** The private page of each request ends with **Do not write to me again**, and the mail says so. Declining a request, or withdrawing or narrowing a permission, is about that one thing. It is never handed on as a stop.
- **What it is not.** A no in an imported record, in a letter or on the page of a request is about that permission. If a letter, a mail or a list of an old product also says that somebody wants no more mail, take that over with `muslin.stops.take`. A permission or an answer never ends a stop, and a signed-in person cannot send against one.
- **What it takes.** A stop is only ever added. The same one again, or one from an earlier day, changes nothing. One said on a later day takes the place of the one kept, and `muslin.stops.read` lists it again: the person can have said yes to another tool in between. Muslin takes no yes to letters, so `newer_yes` is always empty.
- **With the company's mail relay** (`MAIL_PROVIDER=rer`), Muslin tells it each stop, asks it before each send and keeps what it answers. While the relay does not answer, asks to wait or refuses the key, nothing is sent and the refusal says so. The relay hears of a stop from the private page or from an agent at once, and otherwise within 15 minutes.
- **Without it**, stops travel with the agent. Do the round before requests go out and once a day. `muslin.outside.list` names a stop said on a private page here.
- **After an erasure** only a one-way mark is left. It still stops every request, and `address_unknown` counts it. The address is not written down again. If that person says stop once more, the relay hears of it in the same moment. Without a relay, take it to the other tools yourself: `muslin.stops.read` cannot name them, and `muslin.outside.list` names the request on whose page they said it, while it is here. The relay needs the address. So for as long as it cannot be reached, a stop from somebody erased is refused, and so is erasing somebody whose stop it does not know. Do the same again a few minutes later. The [stop list](#keep-stops-after-an-older-backup) carries the same marks over an older backup, and takes the address of whoever was erased since out of it.

Muslin also writes to nobody who was erased here, whether they said stop or not. A signed-in person can still prepare a link and hand it over themselves. The studio tells them why Muslin sends nothing.

## Save exact policy limits

Worker adoption, 2026-12-21T09:24:32Z UTC. From Muslin 0.1.19
(`6ed60f4ff110553916138c069d7d31dced8d962b`), rebuild the Worker with
[Base #986](https://github.com/runeditrun/base/commit/a4296239a5b7a8d19e17061349beafafc770cedb).
The recorded `modules/agent-door` comparison from #984 changes the editor
(`page-style.ts`) and intake (`policy-input.ts` and `policy-store.ts`) together.
Keep Muslin's event filtering and the [pairing and read checks](#pairing-and-returning-a-delegated-read).
No migration or CLI change is needed.

**Reload every open /agents editor before saving.** Older tabs, custom clients
and signers can round a number or discard an earlier member before submission.
Check the original JSON before display, digesting or signing. Neither an integer
in storage nor a matching receipt proves which digits or units the author intended.

### Worked calls on disposable storage

As the standalone owner, use **Edit policy document** with the inner document,
or send the following same-origin JSON to `PUT /agents/api/policy`. A save
replaces the complete policy immediately. This example blocks matching money
calls up to the threshold, selects review for standard actions and requires
approval for other classes. The strictest applicable outcome wins.

```json
{"document":{"schema":"rer-agent-policy/1","catalogue":"rer-agent-classes/1","rules":[{"id":"limit","class":"money","seed":"muslin","do":"blocked","max":{"amount":250e-1,"currency":"USD"}},{"id":"all","class":"*","do":"approval","approver":["sponsor"],"wait":"P30D"},{"id":"standard","class":"standard","do":"review"}],"reviewers":["sponsor"],"spend":{"none":true}}}
```

Expect HTTP 200 and read back `25` at `GET /agents/api/policy`. Use
`max_per_day` in place of `max` for the daily check and keep the seed.
Muslin's generation money classifier still uses USD cents, with its existing
ceiling on the estimate. Native reservations, spend reports and provider
budgets retain their own millionths of USD. A rule threshold selects a
disposition. It does not set a provider budget. Never convert or round a
submitted limit, infer units from magnitude or rewrite historical measures.

For a paired installation, deliver matching signed settings first. Local
PUT returns 409 `policy_managed_by_business`. The trusted sender posts
`{"policy":"<original compact policy JWS>"}` to `/api/rer/agent-policy`.
The revision signature binds the canonical document. On HTTP 200 compare
the returned sequence and revision and `Rer-Adopted-Policy-Sha256` with the
SHA-256 of the complete original compact string. The owner can confirm
`head.policy_sha256` at `GET /agents/api/policy/head`. Keep signed material
private. A delegated agent cannot replace a policy or approve its own work.

| Input in either amount field | Parent readback | Rebuilt Worker |
| --- | --- | --- |
| `1e-400` | 0 | 400 |
| `1.0000000000000000001` | 1 | 400 |
| `8589934591.9999999` | 8589934592 | 400 |
| `"amount":7,"amou\u006et":25` | 25 | 400 |
| `0`, `1.0`, `250e-1`, `8589934592` | 0, 1, 25, 8589934592 | 200 with the same integers |

On both paths a refused example returns `policy_document_invalid` with
`$.rules[0].max.amount` or `$.rules[0].max_per_day.amount` and no adoption
receipt. The parent accepted all 16 signed examples, including the ambiguous
ones with a revision digest for the parsed integer. The [rebuilt Worker
journeys](../../../tests/policy-input.test.mjs) compare stored policy, settings,
approvals, activity, usage, studio history and call receipts across each refusal.
Local Chromium compared the submitted bytes with the original textarea inside
the document wrapper and confirmed the exact control after reload. The
focused regressions included held reads, Stop, paid reservations and
withdrawal. Busy erasure used 426 of 1,000 D1 statements.

### Hold, isolated undo and return

If provenance is uncertain, hold affected approvals, actions and paid reads.
Pause agents, drain in-flight work and block ingress and background execution
externally, including policy submissions and decision routes. Pause alone
leaves policy intake open. Compare original documents, units, signed settings,
sequences and receipts with current authority and native records. Leave
uncertain effects unresolved. Never reissue authority, widen limits or replay
work to recover evidence.

For undo keep that isolation in place before starting the parent Worker with
its matching copy record and source lock. It accepts ambiguous input. Retain
the same D1, media, keys, migrations, Stop state, erasures, withdrawals,
approvals, histories, usage and receipts. Never rewind storage. Restore the
rebuilt Worker and editor together, reload and check the head, current scopes,
native restrictions and outstanding decisions before authorized resumption.
Keep unresolved work on hold.

After building, run `node --test tests/policy-input.test.mjs` with local
Chromium (`CHROMIUM_PATH` for a system binary). Set `MUSLIN_POLICY_PARENT`
to the saved parent `dist/server` directory to include the isolated switch.
In the local trial the paused store survived both switches with matching
rows and receipt, without requests on the old build. This exercise cannot
establish hosted isolation, upstream input fidelity or provider outcomes.

## Pairing and returning a delegated read

Worker integration note, 2026-12-21T07:11:09Z UTC. Start from signed Muslin
0.1.18 (`29dccdd723514158ed2604865136b1b85dc24609`). The door moves from
`8f6d62fa569828ad87d1a920e490cfd1cd3a4f39` to
[Base #984](https://github.com/runeditrun/base/commit/1435e2eb2884e97153e736e4d038c153f3d0a8d8).
The intervening [receipt accounting change](https://github.com/runeditrun/base/commit/24e6ce5140a323c5caf5308c82c0aac4ebe01c6d)
requires both pipeline and audit. A matching completed effect counts once
against daily limits. Keep its usage row. Keep Muslin's event projection,
the settings theme import, the revocation ledger and the existing CLI.

### Worked calls

The installation receives signed settings at `POST /api/rer/business-settings`
before signed policy at `POST /api/rer/agent-policy`. Match issuer, canonical
application origin, installation subject and Business in both. The MCP
audience includes `/mcp`. Delivery expiry does not erase applied settings.
A wrong first Business or a later subject mismatch can produce HTTP 409
`policy_stale`. Compare the retained identities with the owner in isolation.
A higher policy sequence alone cannot repair the mismatch.

With delegated `studio:read`, send this JSON to `POST /mcp` under the agent's
own authorization. Keep credentials out of examples, storage and logs.

```json
{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"muslin.brand.get","arguments":{"payload":{}}}}
```

In the synthetic journey, an authorized studio administrator can see the shared
brief in `structuredContent.items`, including brand and hook. Claim evidence
is omitted. With separate approval to read the sponsor's own evidence and
`studio:evidence:claim`, substitute the brief ID in this request.

```json
{"jsonrpc":"2.0","id":2,"method":"resources/read","params":{"uri":"muslin://claim/<briefId>"}}
```

On a held tool call, leave the decision to the designated person. Poll with
the exact returned state beside the original arguments after approval.

```json
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"muslin.brand.get","arguments":{"payload":{}},"requestState":"<returned state>"}}
```

The Worker reads again with the original scope ceiling. The saved key may have
expired but must not be withdrawn, and the polling credential must authorize
the call with its own consent. A narrower poll can give
`insufficient_scope` even if it retains the tool scope. A retired poll can
give `unauthenticated` while another authorized poll succeeds. A retired
original closes that approval with `approval_authority_lost`. A fresh consent
can authorize a new read. Neither consent replacement nor Resume supplies a
missing approval. For a completed write follow the receipt procedure below.

### Limits and isolated software return

- Business checks surround execution and run again after MCP audit. A late
  refusal withholds content, links and receipt. Decision IDs, rule names,
  disposition, error codes and required scopes can still be visible. Private
  D1 can retain a successful approved read result, approval arguments and
  audit evidence even when a later poll fails. Protect the store and backups.
  Native visibility is evaluated when selecting the record. These checks
  cannot recall delivered bytes, cancel an outside request, detect an
  undelivered withdrawal or close the interval after the last check.
  Independent installer grants have their own checks. Isolate all ingress.
- Before switching, block external access and scheduled dispatch, Pause and
  drain reads, approvals, writes, retries and runners. Reconcile uncertain
  effects against original IDs and receipts. Retain the current store, media,
  usage, queues, erasure fences, aliases, exclusions, Stop and retirement
  history. Verify 0033 and 0034 including their triggers. This topic adds no
  schema step. Never backfill authority, widen scope or rewind data.
- For undo, drain again. Keep signed 0.1.18 isolated on the retained store
  with traffic and background work blocked outside the Worker. Its read
  checks predate this protection. Never replay work there. Return to the
  rebuilt matched Worker and verify settings, policy, sponsor, consent,
  scopes, pending decisions and ledger before authorizing any reopening.
  Keep Stop intact and accept matching signed controls. Leave unresolved
  pairings closed. Recheck concurrent changes to these files and regenerate
  the edition lock last on the integrated tree.
- Build both revisions separately. Run
  `MUSLIN_READ_PARENT=/absolute/path/to/0.1.18/dist/server node --test tests/agent-read.test.mjs`
  from the candidate. The disposable local Worker uses signed synthetic
  deliveries and delays real D1 HTTP requests or responses. The old build
  receives no traffic during undo. No live grant or provider is involved.

## Recover an approved operation in 0.1.18

On a lost reply, use the same agent, sponsor, client, arguments and original
idempotency key. For an approved read retain `requestState` and the original
consent and scopes. The read runs again against current visibility. It leaves out
records added since the approval, a later withdrawal among them, and its
`_notice` says so: call again without `requestState` to see them. `endedUses` in
`muslin.proof.response.read` and `muslin.proof.rights.inspect` is always as of now. A mutation
returns its saved result only after current admission and the native evidence
checks. Do not issue a fresh key, reconstruct a missing receipt or infer delivery.

On success compare `_meta["com.runeditrun/receipt"].decision` with the original
decision ID, revision, classes and disposition. The separate
`_meta["com.runeditrun/decision"]` describes admission now. Pending and refused
calls disclose no class facts or receipt. Use the authorized person view for
evidence. Event classes carry names only, including older approvals and flags.
A refusal after approval does not undo the effect. Reconcile using the original
native job or placement ID before considering any new work.

### Historical upgrade from 0.1.17 to signed 0.1.18

The installed rer 0.2.262 verifier dispatches through `cli/agent-door.mjs` to
its packaged conformance suite. The built Worker enters through
`src/studio/agent/index.ts` and the local door and revocation copies at Base
`8f6d62fa569828ad87d1a920e490cfd1cd3a4f39`. The previous door at `3964f76`
and revocation copy at `95ba3ad` already had installer grants and the retirement
ledger in 0019. Base now contains the .17 batched erasure implementation.
Muslin projects class names in `events.ts` at storage and delivery. Keep
authority bindings out of audit, events, logs and portable exports.

1. Isolate ingress, Pause and drain MCP, approvals, review marks, native
   writers, scheduled work and runners. Reconcile executing and uncertain
   effects by original decision, operation, grant and native receipt. Keep
   unknown results closed. Capture an installation-private backup.
2. Verify the ledger and `PRAGMA table_info(agent_door_reviews)`. On .17
   apply 0033 (Base 0051) once for the missing version, then 0034 (0052)
   with Business Stop triggers. Existing marks start at zero. Discard old
   snapshots. Never backfill bindings. Unbound pending Business holds close
   and interrupted executions remain uncertain. Resume cannot revive them.
3. Switch the Worker, erasure inventory and CLI together. Check current roles,
   grants, signed policy, retirement ledger, queues, private evidence, usage,
   provider reservations, closed links and placement counts. Expire overdue
   holds and remove completed read bindings after their deadline during
   maintenance. Keep executing rows for reconciliation.
4. For a return, drain again. Block the old door **outside** the Worker even
   under Stop, including installer access, decisions, reads, retries and all
   writes. Keep .17 offline on unchanged bindings and stores. Preserve migration
   ledgers, versions, holds, withdrawals, revocations, erasure checkpoints,
   replay aliases, media, jobs and counts. Never rewind schema or data, replay
   effects or restore old authority. If incompatible, keep traffic isolated
   and correct forward. Reopen only after verified enforcement on every writer.

After building both editions, run `MUSLIN_RECEIPT_PARENT=/absolute/path/to/0.1.17/dist/server node --test tests/agent-receipts.test.mjs`
to exercise retained local D1 and the isolated return with a synthetic paid edge.

## Discover the sponsor’s tools

Call `tools/list` again after a grant, role or policy change. The list is private and has zero cache lifetime. The door checks effective exact scopes and answered policy classes. Muslin uses the current native operator’s role and the studio pause check to narrow those candidates. Only active owners and administrators can operate the studio. Discovery performs no studio action, creates no decision and changes no grant. Base still accounts for the request against the agent’s rate limit.

| Delegation | What to expect |
| --- | --- |
| `studio:proof` | Prepare a request, attach a source or edit a story. The attachment and edit receipts carry references. |
| `studio:read` | Includes request status, placement lookup, job status, generation spend and rights checks. An unpublished cut needs `studio:evidence:cut` as well. A request-specific rights check can need `studio:evidence:rights`. |
| [Explicit evidence scopes](#evidence-reads) | The response, source, revision, rights, grant and cut tools each require their own scope. Grant scope also covers the grant resource. Status and claim scopes serve resources and do not add tools. Older proof, read and wildcard grants confer no additional evidence access. |
| `studio:delivery` | Includes publication. `studio:edit` saves the ordered walkthrough and `studio:read` recovers its placements. A listed publish operation can still fail on destination, policy or current rights for any step. |
| `events:read` | Every agent can ask `muslin.outside.list` what customers did. Business agents can poll `muslin.events.list`. The door checks each referenced resource separately. A member can still poll while studio records are inaccessible. |

A direct call missing its primary scope returns HTTP 403 with `insufficient_scope`. Report the exact scope once. A scoped studio call from a member returns `forbidden`. More scopes cannot repair that role. Two eligible sponsors with the same scopes can see the same names and receive different results for a particular record. Ownership, evidence, approval, revision, erasure and live rights checks still apply to the arguments and effect. Withdrawal can block a page and all its media while the publisher can still publish other eligible work.

Muslin advertises `tools.listChanged: false` and refuses `subscriptions/listen` with `capability_not_declared`. The copied door uses the same filter for listing and subscription polling where enabled. The [isolated transport test](../../../tests/agent.test.mjs) enables subscriptions only in its fixture, observes a list change on promotion and demotion, and checks closure on Business Stop.

### Local discovery check, 2026-12-20 10:39 UTC

The starting Worker at `e72e007fc61a4d4901f77048f3bac3e91d64a986` already included #964 scope filtering and #965 queue paging. The recorded door moves from `270c0a32603162ce6a0ac1c945230a0d3fe2e419` to Base #967 `3964f76b29405d0099b0c2f28637044201cf0b04`. To compare built Workers, save the starting `dist/server` outside the checkout, build the new Worker and run the following with the saved directory’s absolute path. Leave `MUSLIN_PREVIOUS_WORKER` unset. That variable tests the earlier pre-pagination build.

```sh
MUSLIN_DISCOVERY_BASE=/absolute/path/to/saved/server node --test tests/studio-discovery.test.mjs tests/studio-evidence.test.mjs tests/agent-queues.test.mjs
```

On the same synthetic D1, demoting the native administrator under one Business token previously left all 15 names visible and `brand.get` returned HTTP 500. Now only event polling remains, the placement event disappears and restoring the role restores both views. The held cut read was refused on approval after restart. Base reports that early execution refusal as `execution_failed`. A held read under a superseded installer grant instead returned `insufficient_scope`. Renewing a grant never adds evidence automatically. Business Stop rejects Business credentials with HTTP 401. A valid installer grant previously listed studio operations during Stop despite `agents_paused` on calls. Its list now empties.

Both queue cursors crossed two empty windows independently over the update. The synthetic private receipt stayed sealed with one attachment. Withdrawal still blocked the walkthrough after restart. For atomic publication and lost replies, run `node --test tests/managed-origin.test.mjs` and follow [the recovery steps](#if-a-reply-is-missing-or-says-output_invalid) using the ordered placement IDs.

**Reversal.** Pause agents, keep D1 and media, and restore the starting Worker with its matching source and copy record. This restores the older role and Stop listing limits. The paused reversal kept the narrowed grant, brief, approval and review. Verify current authority and withdrawals before resuming. Preserve completed operations and their keys. No grant, schema or package migration is involved.

## Erase a busy source

Confirm authority for permanent deletion. To stop a use, record the withdrawal and verify closed links. Check `muslin.placement.find` with `studio:read` and reconcile outside copies before asset erasure. A proof-bound asset requires its participant request ID and the installation owner. Hold related work while checking the record.

To erase everything imported about one person, send their address alone first. It erases nothing. `records` lists every imported record of that address. `possible` lists records with only the same name, or in which this address answered for somebody else: they stay unless you know better. `requests` need their own call with `requestId`, and so do `requestsOfColleagues`, which only the installation owner can erase. The answer to the erasure names them again while they are still here. A grant for the job `muslin-erasure` holds `studio:erasure` alone, so it shows which records they are and not whose names or words, nor the state of a request. For those call `asset.search` with the address or the name, or `proof.request.status`, using a grant for `muslin-studio` with `studio:evidence:source` and `studio:evidence:status`. `saidStop` says that they told the company not to write to them. Then send the address again with every `recordId`, or with an empty `recordIds` when only the stop holds it:

```json
{"name":"muslin.proof.erase","arguments":{"payload":{"email":"ada@customer.example"},"idempotency_key":"erase-list-1"}}
{"name":"muslin.proof.erase","arguments":{"payload":{"email":"ada@customer.example","recordIds":["move_1","move_2","move_3"]},"idempotency_key":"erase-all-1"}}
```

Never put a name into an `idempotency_key` or `key`: the activity log keeps them. Backups made before still hold the person, so [save a new stop list](#keep-stops-after-an-older-backup) right away.

They go together or not at all, up to 25 at once. If the list has changed, the call says so and erases nothing. An approval shows the record IDs without the address, so tell the person who approves it whose they are. A waiting call that names the address is closed. That also closes one naming a longer address that contains it, such as `joann@` for `ann@`: send that one again. Muslin keeps a one-way mark of the address, so no later import from that address brings the person back and Muslin sends them no mail again. Erasing a request keeps such a mark for mail alone, from version 0.1.30 on. A signed-in person can still prepare a link and hand it over.

For anything else choose **one** of these `tools/call` examples. Replace the synthetic ID and keep the same operation key for that call. MCP requires `studio:erasure` (installer job `muslin-erasure`), the current sponsor and policy approval where required. Pause and Stop still apply. A signed-in studio operator can submit the same payload alone to `POST /api/studio/proof.erase` as same-origin JSON.

```json
{"name":"muslin.proof.erase","arguments":{"payload":{"assetId":"asset-17"},"idempotency_key":"erase-asset-17"}}
{"name":"muslin.proof.erase","arguments":{"payload":{"requestId":"request-42"},"idempotency_key":"erase-request-42"}}
```

Check `erased`. For a participant, follow every `pendingRemoval` and report `unconfirmedCopies` separately. `companyFiles` lists files the company had stored with its own permission before the participant sent the same one. They stay. Local erasure cannot recall downloads. The visit counts of the erased placements go too, so write down first any number you will report later. A changed selection or storage error requires a fresh check of the subject and receipts. Never split the operation, discard history or change keys to retry. An erased write returns `subject_erased` during its remaining replay window. Keep polling `muslin.events.list` with `after` set to the last cursor, including on empty pages, until an empty page repeats the cursor.

### Local check, 2026-12-20 22:43 UTC

[The Worker journey](../../../tests/erasure.test.mjs) used five 101-step walkthroughs, two large withdrawal receipts, a pending publication, an earlier erasure and an active export. After building, run `MUSLIN_ERASURE_BASE=/absolute/path/to/0.1.16/dist/server node --test tests/erasure.test.mjs` with the saved parent build. The test counts D1 statements at the network boundary and enforces the 1,000-statement request budget locally. Miniflare alone accepts larger batches.

| Same synthetic D1 snapshot | Request statements | Native batch | Event updates | Result |
|---|---:|---:|---:|---|
| 0.1.16 | 1,436 attempted | 1,258 | 509 | HTTP 422 `storage_error` |
| 0.1.17 | 426 | 248 | 11 | HTTP 200 `{"erased":true}` |

Only [Base #978’s erasure helper](https://github.com/runeditrun/base/blob/084b12f6d00b93d525392edbd24aae677ccdd04a/modules/agent-door/erasure.ts) changed in the copied door. Groups hold at most 100 bindings and 2,000,000 estimated value bytes (UTF-8 strings, eight bytes otherwise). That allows up to 20 event snapshots or 50 replacements per statement. One oversized row refuses the operation. The new batch measured 4,467,244 UTF-8 bytes on the wire, with peaks of 100 bindings, 1,760,219 estimated value bytes and 2,600 SQL bytes per statement. Count all tables, checks and transfer cleanup. D1 row, 100,000-byte SQL, transport and Worker limits still apply. There is no guaranteed event capacity.

**Software reversal.** Pause agents, decisions and runners and drain calls. Restore 0.1.16 on the same stores and bindings. Retain the original keys, ledgers, checkpoints, queues and withdrawal history. Hold large erasures until returning to 0.1.17. Verify closed links, current authority, pending removals and replay receipts before resuming. Never restore pre-erasure data.

## Review generation costs

With `studio:read`, send these `tools/call` parameters over the paired door. The first call selects December, from midnight UTC on December 1 up to midnight on January 1. Use the next call only if `nextCursor` is non-null. Replace the example key with the item's original `key`.

```json
{"name":"muslin.generation.spend","arguments":{"payload":{"from":"2026-12-01","until":"2027-01-01","limit":10}}}
{"name":"muslin.generation.spend","arguments":{"payload":{"from":"2026-12-01","until":"2027-01-01","limit":10,"cursor":"<nextCursor>"}}}
{"name":"muslin.job.status","arguments":{"payload":{"key":"winter-background"}}}
```

Count `totals` once. Every page covers the same sponsor's entire period across agents. Follow pages of 1–50 jobs (default 20), pending first. Restart without a cursor if stale. The original reservation day controls inclusion even after later readback. `excludedUndatedJobs` counts this sponsor's undated records across all time. Quotes without a reservation are absent.

Amounts are millionths of a USD. For example, a 40,000 estimate and 170,000 original reserve with 30,000 still encumbered mean 140,000 released. A meter of 30,000 means $0.03 calculated at the saved tariff. Never add these figures. For each job the positive decrease is released and any increase above the original reserve is `aboveReserveMicros`. Pending (uncertain, running or importing) and unmetered amounts overlap within current encumbrance. A failed or completed job may still count against limits. Check `meteredJobs` and `unmeteredJobs`. Usage prices can be provisional, a missing meter is unknown and a measured zero is zero. Neither actual billing nor remaining company budget can be inferred.

For an ambiguous job, retain `jobId` and `key`. Check local status by key. If `hasReference` is false, authorized reconciliation may need a verified matching reference. Never guess one or submit again. Only a separately authorized `muslin.generation.reconcile` with `studio:render` can request readback. Refresh the original period afterwards.

To repeat the [synthetic Worker journey](../../../tests/generation-spend.test.mjs), save 0.1.15’s built `dist/server` outside the checkout, build 0.1.16 and run `MUSLIN_SPEND_PARENT=/absolute/path/to/saved/server node --test tests/generation-spend.test.mjs`. See [reversal instructions](../../../CHANGELOG.md).

## Find older approvals and reviews

Sign in at `/agents`. Follow **Older approvals** or **Older reviews** even on an empty page. **Newest** returns just that queue to the start. Each link keeps the other queue’s position in `approvalsAfter` or `reviewsAfter`. The dashboard shows pending approvals and open or flagged reviews. Open the exact approval to check its sponsor, action and evidence before deciding. Mark the intended review directly on the dashboard.

The person APIs at `/agents/api/approvals` and `/agents/api/reviews` include visible history. Keep the native session and follow each same-origin `Link` with `rel="next"` until absent, including on an empty array. Each request checks up to 200 stored rows, newest first, plus one lookahead for continuation. The exclusive `after` cursor tracks rows scanned. New arrivals appear at the head. Visibility and decisions use current authority. An invalid cursor or two values for the same cursor parameter return 400. Muslin passes the original request and response through `studioResponse` and `agentResponse` without rebuilding the query or list headers.

### Local Worker check, 2026-12-20 10:14 UTC

This delta starts at Muslin `b6da2ff3b635749686e34d1a84ffb0e1cfe70147` after 0.1.11. The recorded Agent Door range is Base `95f0b7ac84f91a45dacc883f738802c5ac16696c..270c0a32603162ce6a0ac1c945230a0d3fe2e419`. Keep #965’s `queue.ts`, `approvals.ts`, `reviews.ts` and `pages.ts` with #964’s `transport.ts`, `principal.ts`, `pipeline.ts` and the copy record. With only `studio:resource:placement`, `tools/list` previously advertised brief edits. It now returns an empty tool list. Wildcards still cannot substitute for explicit evidence scopes. The existing session, Business roster, Stop and studio checks remain in force. No package, grant, policy or schema change is required.

After building, run `node --test tests/agent-queues.test.mjs`. Set `MUSLIN_PREVIOUS_WORKER` to the absolute path of the starting commit’s built `dist/server` to repeat the [upgrade and reversal](../../../tests/agent-queues.test.mjs) on one disposable D1. With 400 newer rows for other people in each queue, the starting dashboard had neither Older link. The approvals API stopped empty while reviews reached page three. After refresh both lists and both dashboard controls crossed two empty windows (202, then 2) and returned each authorized item once. New arrivals and restart preserved the positions. A roster conflict or Business Stop hid the older rows from the named reviewer and refused both actions. Stale revisions and mismatched summaries failed. The exact decision saved one brief and the review retained its reviewer.

**Software reversal.** Pause agents, retain D1 and media, restore the starting Worker and its matching copy record, and reopen `/agents` without cursors. The old dashboard loses both Older links, the approval list stops after its first window and discovery can again advertise tools outside the current scopes. The paused reversal retained the executed approval, review and single brief. Check current access and decisions before resuming. Never replay work to undo a software update or roll back stored decisions.

## Native dispatcher

The MCP arguments for an edit, for example, use this shape.

```json
{
  "name": "muslin.brief.save",
  "arguments": {
    "payload": { "product": "Exhibition", "brand": "Gallery", "colour": "#691948", "hook": "Spring collection", "cta": "Visit", "audience": "Public", "channel": "website", "purpose": "Preview", "claimEvidence": "Exhibit catalogue" },
    "idempotency_key": "sample-edit-4"
  }
}
```

Save with `studio:edit` before gathering media. Include a stable `idempotency_key` on mutations and supply `expected_revision` only when you know the current revision. Keep the returned `structuredContent.id`. To verify the brief independently, use `resources/read` with `studio:resource:brief` and URI `muslin://brief/<id>`. Compare the saved fields, including `destination`, which defaults to `channel` when omitted.

## Resume an authorized production

Use `tools/list` to find tools that match your current scopes and have policy decisions for all their classes. Check the [studio surface](../../../agent-surface.json) for a missing tool’s required scope. Discovery alone grants no access. The company decides which kinds of work may proceed and whether to require approval, review after execution or denial. Keep the same operation key on a retry. On a pending approval, retain its ID, continue independent permitted work and verify the decision and actual effect before proceeding. Respect Stop, expiry and revocation. Never change policy, sponsor or scope to finish a blocked call.

1. With `studio:read`, call `muslin.asset.search` and `muslin.brand.get` with empty payloads. Match the source digest, origin, rights reference and brief. Read `muslin://claim/<briefId>` with `studio:evidence:claim` for the saved claim source. For new company media use `muslin.asset.ingest` with `studio:edit` and `name, mime, origin, source, rightsRef, bytesBase64`. Only ingest authorized originals.
2. With `studio:evidence:grant`, call `muslin.grant.find` with `assetId`. Compare exact versions, dates, channels, placements, attribution, disclosure and withdrawals. If documented terms are missing, use `muslin.rights.record_evidence` under `studio:rights` only from supplied authority. Preserve every named location and recipient. Never shorten a list by substituting a wildcard. An evidence reference alone cannot authorize publication.
3. With `studio:read`, call `muslin.rights.check` for the proposed use. With `studio:edit`, make a variant from a saved brief. Use the same audience as the brief. With `studio:evidence:cut`, recover unpublished output using `muslin.cut.find` with `assetId` for your sponsor's revision IDs. Reopen with `muslin.job.status`, adding `look:true` to [see it](#look-at-a-version), and check rights again with `cutId`.
4. With `studio:delivery`, publish the permitted placement. Verify the URL and digest. Read [origin counts](#compare-origin-delivery-across-revisions) with `studio:resource:placement`, then [check upcoming losses](#check-managed-links-before-a-campaign-ends). Refresh or undo while both cuts are authorized. On withdrawal stop use, record the actual restriction and verify each affected placement. A new permission needs a new cut and a fresh link if the old link closed.

Example `tools/call` parameters for an already authorized source and a public website brief follow. Substitute the recorded publisher, purpose, territory, audience and placement.

```jsonl
{"name":"muslin.grant.find","arguments":{"payload":{"assetId":"<asset>"}}}
{"name":"muslin.rights.check","arguments":{"payload":{"assetId":"<asset>","channel":"website","publisher":"<publisher>","purpose":"Launch","audience":"Public","territory":"Worldwide"}}}
{"name":"muslin.variant.make","arguments":{"payload":{"assetId":"<asset>","briefId":"<brief>","channel":"website","publisher":"<publisher>","purpose":"Launch","territory":"Worldwide","format":"square","alt":"White paper"},"idempotency_key":"paper-square-1"}}
{"name":"muslin.cut.find","arguments":{"payload":{"assetId":"<asset>"}}}
{"name":"muslin.rights.check","arguments":{"payload":{"cutId":"<cut>"}}}
{"name":"muslin.placement.publish","arguments":{"payload":{"cutId":"<cut>","destination":"Page 60","controller":"Desk"},"idempotency_key":"paper-page60-1"}}
```

### Evidence reads

Use only the exact scopes the sponsor approved. Keep the original sponsor and company policy. Earlier read, proof, resource and wildcard grants do not confer these scopes. On `insufficient_scope`, report the missing scope and continue independent permitted work. Issuers must preserve the original scope list when renewing old consent. The Worker can check only the scopes the issuer actually signs.

| Explicit scope | Authorized evidence |
| --- | --- |
| `studio:evidence:status` | Read `muslin://proof-request/<requestId>` for link history, sends, decisions, receipts and withdrawals. With `studio:read` alone, `muslin.proof.request.status` returns the ID, state and withdrawal count. |
| `studio:evidence:response` | Call `muslin.proof.response.read` with `requestId` and the applicable `reviewId` and `receiptId`. Match the decision, exact terms, attribution and disclosure. |
| `studio:evidence:source` | Call `muslin.proof.source.describe` with `requestId, sourceId`. Participant manifests also need this scope on asset search and source resources. |
| `studio:evidence:revision` | Call `muslin.proof.revision.read` with `requestId, id, version`. Check the saved words, ranges and omissions. |
| `studio:evidence:rights` | Call `muslin.proof.rights.inspect` with `requestId` and `subject: {kind: "source", id: "<sourceId>"}`. Pass each returned `beforeVersion` until null. Add this scope for request-specific rights checks and participant references in jobs, placements and rights results. |
| `studio:evidence:grant` | Use `muslin.grant.find` by `assetId` or read `muslin://grant/<id>` to verify a grant and its restrictions. |
| `studio:evidence:claim` | Read `muslin://claim/<briefId>` for the sponsor’s claim source. This scope also includes the claim when reading that brief with `studio:resource:brief`. |
| `studio:evidence:cut` | Use `muslin.cut.find` by `assetId`. Unpublished cuts also require this scope on `muslin.job.status`, `muslin.rights.check` and `muslin://job/<cutId>` in addition to their usual scopes. |

A missing answer, decline or unverified source supplies no permission. With `studio:proof`, attach the actual returned receipt using `muslin.proof.source.attach`. Attachment and story edits return references. Verify the [exact use and revision](../proof/README.md) with `muslin.rights.check`. With a `requestId` it needs `use`, and `subjects` or a `revision`. An answer that names one of them as missing checked nothing, so never report it as the customer's no: read what they said with `muslin.proof.request.status` and `muslin.proof.response.read`. A use that was checked and is not allowed has the item under `subjects`, with `grantId: null` and the reason in its `issues`: they allowed something else, took it back, or no yes is on record. Keep private intake, participant confirmation and release permission separate. Private comments and notes stay in the native studio. Quote-card and delivery receipts omit participant alt text. Follow the grant reference for exact terms. Agent archive search matches visible metadata only.

### Evidence access check, 2026-12-20 09:15 UTC

On the same synthetic storage and autonomous grant, v0.1.11 returned `tool_not_found` for response, revision and rights reads. At `93f84e7` they exposed the comment, exact edit and withdrawal note. Status included the note on both builds. The updated Worker refused all three reads and the request resource under the old grant. New individual scopes returned the requested evidence without private comments or notes. A pending old approval failed its scope check.

The shared door replays completed writes from stored JSON. On `private_receipt`, leave the old operation intact and verify its references through an authorized read or the sponsor. Never repeat the write. Historical receipts remain private stored data. Run `node --test tests/studio-evidence.test.mjs tests/managed-origin.test.mjs` after building.

To remove access, revoke or supersede the grant. To undo the software change, pause agents before restoring the prior Worker and retain the database, withdrawals and counters. Keep agents paused while the older build can expose evidence. In the local rollback trial the old build returned `agents_paused`. After restoring this build and resuming, the old grant again returned `insufficient_scope`.

### Disposable Worker check, 2026-12-20 07:32 UTC

At `8873dcb` the two existing managed-origin journeys passed. A synthetic `muslin.rights.record_evidence` call with `placements` set to Page 0 through Page 60 failed with `studio_refused` and `Check placements`. The updated Worker retained all 61 names, refused an unlisted page and served Page 60 after company approval. The same publication under a live block returned `policy_blocked`. An agent attempting the approval received HTTP 403. Company review allowed revision 2 and recorded it for review. Pause held the undo. Autonomous undo after resume appended revision 3 with the original digest. After revocation and restart the attempted removal returned HTTP 401.

[The Worker tests](../../../tests/managed-origin.test.mjs) contain the exact synthetic calls, including a 21-step walkthrough edit, a 33-citation story, missing evidence, the old counter schema, inclusive horizon pages, expiry and withdrawal. Rebuild before running `node --test tests/managed-origin.test.mjs`. These changes need no migration. To roll back the software, restore the prior build and keep the data. Older editors may refuse new drafts beyond their previous limits. Preserve recorded versions and restrictions.

The shared agent door takes 8 MiB of JSON in one request and 600 requests per minute. A call held for a person's approval carries at most 1,800,000 bytes of arguments. Base installer grants accept one hour through 90 days. The issuer chooses the actual lifetime. No action extends a grant. Worker memory, D1 row and query limits, source file validation and delivery constraints still apply. A successful walkthrough edit does not establish that a large release fits one Worker invocation. Only the participant or rights holder can supply their evidence, and only the external controller can confirm removal of its copy.

## Make a film or capture

Keep the sponsor, decision ID, exact arguments and a stable operation key for each mutation. Stop on denial, cancellation, lost authority or changed approval evidence. Verify current state before requesting a new decision. After a lost reply, reconcile the operation first. Only replay identical arguments under the original key if still authorized. Missing events alone never justify a retry. On `private_receipt`, `call_in_progress` or `output_invalid`, hold the write and reconcile with an authorized read or the sponsor. A historical receipt never authorizes use.

1. With `studio:capture`, send `runner` and the complete [plan](../../../scripts/capture/README.md) to `muslin.capture.prepare`. Use 1–24 unique ordered steps. Budget 900 seconds for the entire take. Call `capture.start` with the returned `captureId` (the prepare result's `id`). Preserve `startId` and `planSha256`. With `studio:read`, check `job.status` against both IDs. Without `studio:capture` it leaves out what a `fill` step types and says `valueNeeds`. Use the authorized supervisor for recording. Keep redaction regions, caption terms and all stopped or missing steps. Never claim a partial take is complete. Cancellation via `job.cancel` requires `studio:render`.
2. Call `capture.attach` per completed file with both IDs, `stepId`, `file`, the ordered `manifest`, `bytesBase64` and the supervisor's `observation`. Verify each asset ID and digest. Supplied files without that observation stay private and unverified. Never infer completion from a single attachment.
3. With `studio:edit`, call `project.edit` with `briefId`, the [timeline](../../../scripts/render/README.md) object and its exact JSON string as `document`. Keep whitespace and the returned digest. Use 1–128 source entries, 1–24 scenes and at most 120 seconds. Count every distinct revision once toward 160 MiB for saving and every selected revision once toward 24 MiB for verified rendering. Two IDs with identical bytes count twice. Keep every use and restriction on repeated references.
4. With `studio:render`, request a plan from `render.start` with the saved `editId`, variant, file, publisher, territory, purpose and alt text. Verify `job.status` by `planId`, including exact originals, grants and disclosures. Run the trusted supervisor and attach the observed output through `render.start` with a separate operation key. Verify the cut ID, output digest and current use. Unpublished cut lookup by `jobId` needs both `studio:read` and `studio:evidence:cut`.
5. Limit the document to 250,000 UTF-16 code units and 512 KiB UTF-8. Originals and attachments each allow 8 MiB. MCP caps the **whole JSON request** at 8,388,608 bytes, or its arguments at 1,800,000 when a person has to approve the call. That includes both timeline representations, base64 and receipts, so a take or render over about 6 MB is for a person to add. Measure before sending. If over budget, stop and report which limit was exceeded. Never truncate, substitute a different revision, omit a restriction or split an authorized operation into additional writes.

### Local Worker measurements and reversal, 2026-12-20 12:31 UTC

The [film tests](../../../tests/film-worker.test.mjs) used a separately built 0.1.13 (`59e10fb1845cfeeeba7f88d8d19552c7da4ac2ea`) and the update on retained synthetic D1. Set `MUSLIN_SEED_WORKER` to the absolute path of that build’s `dist/server` and run `node --experimental-strip-types --test tests/film-worker.test.mjs` after building the update.

- The earlier Worker refused a 21-revision edit and a 21-step plan. The update rendered 21 originals in 22 scenes with one repeat and a late redaction. The supervised MP4 had 220 frames and 7,888 bytes. Withdrawing the last grant closed the preview and blocked a fresh plan and attachment.
- All 24 supplied frames remained private and unverified. The native owner could read the exact bytes. Anonymous requests failed. This trial used synthetic receipts without recording a browser or a Mac.
- A 24-scene, 120-second plan accepted exactly 24 MiB and rejected one additional byte. A private edit accepted 160 MiB and rejected another original. The 128-revision edit indexed every ingredient but exceeded the render budget. The Worker preflights metadata and reads groups of up to 8 MiB of original data. Local measurements do not establish hosted capacity.

**Return to 0.1.13.** Pause agents and decision submissions, stop runners, drain active calls and reconcile uncertain effects. Keep the same bindings, database, media, migration 0032 and ledger entry, permissions, withdrawals, retirements, receipts, queue positions and counters. Restore the matching Worker and source lock. The old reader can show a saved 24-step plan even though it cannot prepare one. Hold longer captures and edits above 20 revisions. Never shorten a project to make it reopen or restore a pre-withdrawal snapshot.

**Re-upgrade.** Keep agents paused while switching back. Compare the exact document, ordered steps, invocation IDs, digests, permissions and closed links before resuming. In the trial the earlier Worker kept the withdrawn preview closed. The film records, capture attachments and 128-revision document survived both switches. For deeper returns follow the [0.1.12 queue and 0.1.11 evidence precautions](../../../CHANGELOG.md). Keep agents paused on 0.1.11.

## Publish and recover a walkthrough

Save the ordered still cut IDs with `studio:edit`. Keep the returned sequence `id`, the cut digests and the operation key for each write. Check current rights for every step, including the named destination. Publish only with `studio:delivery` under the sponsor's policy.

```jsonl
{"name":"muslin.walkthrough.edit","arguments":{"payload":{"title":"Colours","cuts":["<first-cut>","<next-cut>"],"cta":"More","href":"/more"},"idempotency_key":"colours-edit-1"}}
{"name":"muslin.placement.publish","arguments":{"payload":{"sequenceId":"<sequence>","destination":"Page","controller":"Desk"},"idempotency_key":"colours-page-1"}}
{"name":"muslin.placement.find","arguments":{"payload":{"sequenceId":"<sequence>"}}}
```

A successful publish returns `sequenceId`, the page `url`, ordered `parts` and `created`. Each part is a real managed placement ID, even when two steps use the same cut. A new release produces a `placement.changed` event per step. With `studio:resource:placement`, open each returned `muslin://placement/<id>` link. The page has no separate placement ID. A single-cut publication still returns its own `id` and `url`.

### If a reply is missing or says output_invalid

1. Keep the original arguments, key, decision ID and error. A retained `output_invalid` on older builds can mean the whole tour is already live. A replay can return that same error. A dropped call can leave `call_in_progress` before or after the publication commits. Do not issue another publish to discover what happened.
2. With `studio:read`, call `placement.find` with `sequenceId` alone on the updated Worker. Match exactly one entry in `tours` by destination and controller. Compare its actor and time to the operation. Join its ordered `parts` to `items` by `id`. Check the count, cut IDs, digests, grant versions, campaign tags and current status. The order of `items` can differ from the step order.
3. For authorized available copies, check the page, disclosure and attribution. Compare each `<page-url>/media/<zero-based-index>` and each direct placement URL to the intended cut digest. Anonymous direct GETs count toward origin delivery. Walkthrough routes do not. Report the verified release with the original error. A missing event or counter cannot establish that nothing ran.
4. If a match is missing, partial or ambiguous, check `placement.find` by each `assetId` for independent links left by earlier interrupted releases. Preserve the placement IDs and report the unresolved operation. Never infer a page from a label or automatically republish. Respect Stop and pending reviews. For authorized cleanup, remove each unwanted managed placement by its own ID and verify all affected paths. Removing one step closes the walkthrough while other direct placements can remain available.

For an ordinary timeout, replay only the identical call and key when permitted. The saved receipt describes the original effect. A separately admitted call for the same sequence, destination and controller verifies the current records and returns `created: false` for an intact matching release, without a second change event. Conflicting campaign tags or closed links require inspection. A changed step needs a new sequence. Never refresh a walkthrough part in place.

### Retire one picture after a correction

Verify the correction separately by its sequence and ordered placement IDs. In the original release, match the step number to its own `parts` entry even if a picture appears twice. With authority to close it permanently, call `placement.remove` with that `placementId`. If the reply is lost, read that ID first. A status of `removed` confirms closure. A 410 alone can also mean the viewer is outside the permitted audience or territory. Keep the original operation key and receipt.

When another operator closes that picture while approval waits, an installer call can return the first closure receipt. A paired Business approval can end in `conflict`. In either case check the original placement and its `removedAt` before taking any further action.

The page and all its media paths close together. Check the other direct URLs individually. In `placement.find` with `overview:true`, a managed row describes the direct link, its audience and territory. Its optional `walkthrough` gives the page URL, sequence ID, step number and whether all steps still have status `available` (`allStepsAvailable`). Verify access as the intended viewer. Closing a link cannot recall an already loaded page, picture or download. Check [outside copies](#find-outside-copies-before-rights-lapse) separately and keep each request open until its custodian or controller confirms removal.

### Local Worker evidence, 2026-12-20 09:09 UTC

At `93f84e7`, one and 21 steps returned `output_invalid` even on replay. All 22 direct placements and media paths served the expected bytes. Only the regular placement emitted a visible MCP change. The [updated journey](../../../tests/managed-origin.test.mjs) checks 23 placement events for the same three cases, replay, refusal, restart and withdrawal. Interrupted local requests left zero or all 21 placements. Three competing keys produced one release. The native batch commits before MCP saves the reply and events, so a hard interruption can leave a release without a complete event history. Reconciliation does not manufacture missing events.

A separate review-policy run used 21 distinct cuts and verified both paths against every digest. A 469-character destination overflowed the generated step label at step 10. The original Worker refused after writing nine placements. The updated Worker refused without creating any, and the old links were found by asset and individually removed.

### Combined Worker check and reversal, 2026-12-20 09:51 UTC

Run `node tests/studio-upgrade.mjs /absolute/path/to/0.1.11/dist/server` after building both Workers. The [retained-store journey](../../../tests/studio-upgrade.mjs) starts at `8873dcb` on synthetic D1. It recovers a one-step publication with no MCP change event, checks a 21-step publication and verifies that replay of an unsafe source attachment returns `private_receipt` with the original decision and source count intact. Renewing the original installer grant for the same agent with `studio:read studio:proof` still refuses response reads. Never translate a retired scope into an evidence scope on renewal.

The [participant journey](../../../tests/studio-evidence.test.mjs) checks sequence lookup with a quote card. Only the sponsor with explicit rights access receives the custody reference. The studio keeps its proof index and original participant record. In a separate local interruption, stopping the Worker after commit lost the reply and all 21 change events. After restart, sequence lookup recovered every step and both media paths per step matched the intended digest.

**Safe reversal.** Pause agents and stop publication first. Retain the current database, media, withdrawal history, counters and original decision IDs. Save the verified page URLs and ordered placement IDs before switching Workers. No migration is needed for this change. Keep agents paused throughout .11 operation. It lacks sequence lookup, can report `output_invalid` after publication and can return private evidence through older grants and receipts. Never restore a pre-withdrawal snapshot. Resume only on the protected Worker after checking current grants and restrictions.

On the retained store, the paused .11 Worker refused the agent with `agents_paused`. It served two pages, 22 media paths and 22 direct links before withdrawal. Every path returned 410 after withdrawal on both builds. A software reversal alone leaves published links live. To retire a release, use the authorized removal procedure for every part and verify the page and all individual URLs.

## Reopen a campaign placement

For each authorized cut, call `muslin.delivery.prepare` with its own delivery ID and the exact permitted destination and recipient. If the permission lacks that pair, `delivery_rights` has `field: "handoffs"`, and its `reason` names the permission ID and the exact `destination/recipient` to add. For example, the following payload identifies a paid portrait.

```json
{
  "cutId": "<cut id>", "deliveryId": "ad02", "provider": true,
  "destination": "ads", "recipientId": "addesk",
  "ctaUrl": "https://shop.example.com/visit?utm_campaign=spring-paid&utm_content=portrait",
  "campaignId": "spring-paid",
  "utm": {"utm_source":"network","utm_medium":"cpc","utm_campaign":"spring-paid","utm_content":"portrait"}
}
```

Use only public campaign references. The optional `campaignId` and `utm` go to the controller. They do not rewrite the CTA or establish performance or permission. See [allowed tags](../delivery/PROTOCOL.md#campaign-references). Use the same fields with `muslin.placement.publish` for a managed cut or `muslin.placement.record` with the exact public `url` of an existing external copy. Supply `cutId`, `destination` and `controller` for either. Repeat with the same fields to recover the same placement.

Call `muslin.delivery.send` with `deliveryId`. A replay of its operation key returns the original receipt. After an uncertain result, keep the original delivery ID. Find the recorded attempt first and reconcile separately under current authority before considering any retry. Use `muslin.placement.find` with `assetId` or read `muslin://placement/<id>` with `studio:resource:placement`. Match `cutId`, `digest`, `grantIds` (immutable versions), `campaignId` and `utm`. For a connected delivery, `url` is the controller-confirmed placement and `ctaUrl` is the click destination. A null URL means no public location was established.

After `muslin.rights.record_withdrawal` for the grant and channel, use `affected` to identify copies. Pass an affected controller's `deliveryId` to `muslin.placement.remove` and check `muslin.placement.reconcile` for confirmation. Check the other channel separately.

## Post a permitted piece with another tool

Any tool that can post a file will do. Your agent carries the file, the address and the counts between the two. Use `studio:read`, `studio:delivery`, `studio:removal` and `studio:evidence:cut`. A customer's piece also needs `studio:evidence:source`.

1. Call `muslin.rights.check` with the `cutId`. Post only when `allowed` is true, and only on the channel, for the publisher and with the edits the permission names. Keep its attribution and disclosure.
2. Get the exact file with `muslin.job.status` and `look: true`. When `look.exact` is true, its SHA-256 equals the cut's `digest`. Give the other tool that file.
3. Record **each piece** as soon as you hand the file over, also when a person will place it. A withdrawal can only name the copies on record. Leave out `url` until there is one. The status is `recorded`, which means nobody has given an address yet. Put the piece's name in `utm_content` when a link carries it.
4. Verify publication with the publisher. Add a missing address once by passing the returned `id` as `placementId` with `url`. The resulting `delivered` status records the address. It supplies no publication receipt. A second post needs its own record. Until it has an address, give it its own `destination` or `campaignId`, because the same piece, place and campaign return the first record.
5. Add what the other tool counted, with who counted and when. Send `null` for a number it does not know. A count for a whole post covers every piece in it, so say that in `source` and do not add the pieces together.

```jsonl
{"name":"muslin.placement.record","arguments":{"payload":{"cutId":"<cut>","destination":"Bluesky","controller":"Social desk","campaignId":"spring-story","utm":{"utm_content":"quote-card"}},"idempotency_key":"record-card"}}
{"name":"muslin.placement.record","arguments":{"payload":{"placementId":"<id>","url":"https://bsky.app/profile/company/post/abc"},"idempotency_key":"card-live"}}
{"name":"muslin.placement.record","arguments":{"payload":{"placementId":"<id>","result":{"source":"Public counts, whole post","observedAt":"2026-12-01T09:00:00Z","counts":{"likes":7,"reposts":1,"clicks":null}}},"idempotency_key":"card-day-1"}}
{"name":"muslin.placement.find","arguments":{"payload":{"url":"https://bsky.app/profile/company/post/abc"}}}
```

A search by `url` or `campaignId` returns every matching piece. Each `results` list there has the newest reading from each source. A search by `placementId` has all of them. A missing `results` means none was recorded, not zero.

On return, read `muslin.placement.find` by ID. An address already set cannot be corrected in place. A new log with a different or omitted `url` can create another ID even for the same cut and desk. If this happened in error, keep both IDs and check each with the custodian. Never claim removal to correct a typo.

### Log the same cut again at the same address

Repeating the original fields still finds the original copy, even after removal. If the cut really appeared there again, find its last **removed** placement with `muslin.placement.find`. Match the cut, address, destination, controller and campaign, including any UTM tags. If another cut ran in between, use the removed ID of the cut that returned. A removal request alone is insufficient.

For a logged outside copy without a counted link, repeat those fields with `repostOf` set to that removed ID and a fresh operation key. Leave out `placementId`. Here is a sample return of cut B to the same feed address.

```json
{"name":"muslin.placement.record","arguments":{"payload":{"cutId":"<cut B>","destination":"Feed","controller":"Editor","campaignId":"launch","utm":{"utm_source":"desk","utm_content":"card"},"url":"https://feed.example.com/17","repostOf":"<removed B placement id>"},"idempotency_key":"record-b-again"}}
```

Check for a distinct `id` and the expected `repostOf`. Keep the **same payload and operation key** on a retry. A replay may return the saved receipt, so read `placement.find` by ID for current status. Each removal and result belongs to its own ID. If this repost is removed and appears again, use its ID as the next `repostOf`.

### When permission ends

Managed links stop serving by themselves. The page around one still has its description or a caption, so have that code taken out too. Then work through the outside copies:

1. On return, call `muslin.placement.find` with `overview: true`. Check `mustComeDown` and `looksAfter` across the studio. For your sponsor’s customer, use their `requestId` to check `openWithdrawals`, `left` and `stillAllowed`. Follow up both `removal required` and `removal requested`. Leave the still-permitted uses in place.
2. Read `placement.find` by `placementId` before acting. Match the issued `filename` when recorded. Two files can have the same cut, digest, destination and recipient. If somebody else holds the file, ask them to remove it and log that with `muslin.placement.remove`, `placementId` and `request`. This sends nothing. Keep a pending request open.
3. Cancel or delete each post with the tool that posted it. A post that also shows other pieces has to go as a whole, though those pieces still read as allowed. Call `muslin.placement.reconcile` only for the IDs covered by actual confirmation. For a custodian supply `placementId` and `custodianReceipt`. For a controller use the original `deliveryId`. Read back the status and evidence for each. Without confirmation, report removal as pending and keep following up. A download may never have been published.

For your sponsor’s own cuts, follow every page of [`copies: "external"` with a UTC `horizon`](#find-outside-copies-before-rights-lapse). Start with `withdrawn` and `expired`. Check `unverified` entries by `requestId` when authorized because the forecast cannot read a customer’s private terms.

If you find a post nobody recorded, record it now with its `url`. That is accepted after withdrawal, shows `removal required` and permits no new use. Each source has its own permission, so a photo with a separate release is not withdrawn when a quote is. After a person's record is erased, only `muslin.placement.reconcile` still works on its copies.

Downloads on 0.1.36 could share a placement. Compare the custodian’s records with each handoff. Log a missing file with `muslin.placement.record`, its `cutId`, `destination`, `controller` and a distinct `campaignId` for the piece. Keep the returned ID and the original history. Never issue a new file to reconstruct a past handoff.

The signed-in studio sends one `key` per Download dialog to `POST /api/studio/download`. Retrying that key with identical details as the same operator returns the same `X-Muslin-Placement-Id` and attachment filename while verifiable, permitted and before any removal request or confirmation. A new key or a request without one records a separate file. A download alone proves neither receipt nor publication.

Placements through 0.1.41 did not store the issued filename. Some older names lacked a placement ID and any browser can rename a file. Leave the name unknown until the custodian can identify the copy from the original handoff. Studio omits these records from file lists and refuses a retry whose original name or digest cannot be verified.

## Find outside copies before rights lapse

With `studio:read`, send these `tools/call` parameters to `/mcp`. Use a current or future UTC deadline ending in Z.

```jsonl
{"name":"muslin.placement.find","arguments":{"payload":{"copies":"external","horizon":"2030-07-01T00:00:00Z","limit":10}}}
{"name":"muslin.placement.find","arguments":{"payload":{"copies":"external","horizon":"2030-07-01T00:00:00Z","limit":10,"cursor":"<nextCursor>"}}}
```

Follow `nextCursor` until null. Restart on a stale cursor. Keep the same sponsor, horizon and mode. Each page checks all recorded outside uses against the current storage snapshot. The limit of 1–50 (default 20) bounds the response only. Omit `copies` for managed links. Use asset, request or sequence lookups separately.

- Handle `withdrawn` and `expired` first. Then check `unresolved` handoffs, issues and removal work, including rows with a `later` end. Review `upcoming` losses through the inclusive horizon. Match `cutId`, `digest`, `grantIds`, channel, destination and size for **each** use.
- Coverage runs from the recorded use through the instant **before** `until`. A controller packet also stops at its prepared permission deadline. New terms cannot extend a previously issued revision. With `unknown` there is no recorded end. With `unverified`, `allowedNow` is null. This includes participant coverage requiring private review. A direct withdrawal can block use without establishing an earlier window. A forecast never grants permission or verifies live bytes.
- For `controller` rows, retain the original `deliveryId` and `manifestSha256`. A lost response can leave `handoff` unknown. Only placed readback establishes `controllerPlacement` and any reported URL. An acknowledgement alone leaves placement unconfirmed. `predecessor` and `replacements` link attempts. `replacementDeliveryId` identifies the proposed successor for retirement. Only confirmed retirement establishes `supersedes`. Keep each unresolved copy open. Preparation alone is excluded. Clean absent readbacks count separately in `absent`.
- For `custodian` and `download` rows, keep `id` as `placementId`. A recorded URL or download cannot prove publication. A logged request stays open until the custodian's actual confirmation is recorded. Confirmed retirements count in `retired`. Disappearance alone proves nothing.

This read contacts nobody and retrieves no private documents, original bytes, request text or receipt bodies. It covers uses recorded by the sponsor for their own cuts. It cannot detect untracked copies. If separately authorized, `muslin.placement.reconcile` takes `{"deliveryId":"<original>"}` for a controller and can continue removal. For a custodian it takes `{"placementId":"<id>","custodianReceipt":"<actual confirmation>"}`. Never infer a receipt, repeat a `private_receipt` write or resend after a lost reply. Preserve original decisions and keys. See [controller refresh](#refresh-one-controller-placement) for readback and verification.

**Local reversal check.** Save the built `dist/server` from `4264117c61facad9635d70c02568be3a56ab0e47` outside the checkout, build this candidate and run `MUSLIN_COPIES_PARENT=/absolute/path/to/saved/server node --test tests/external-copies.test.mjs`. The journey reuses one synthetic database across upgrade, paused reversal and return. Keep all stores and bindings intact. Disable external queries on 0.1.14, which refuses this mode. Follow the pause and return steps in [CHANGELOG.md](../../../CHANGELOG.md).

## Check managed links before a campaign ends

With `studio:read`, POST these JSON-RPC requests to `/mcp`. Start with only a current or future UTC horizon. Use your own date ending in Z. The example pages one link at a time for inspection.

```jsonl
{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"muslin.placement.find","arguments":{"payload":{"horizon":"2030-07-01T00:00:00Z","limit":1}}}}
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"muslin.placement.find","arguments":{"payload":{"horizon":"2030-07-01T00:00:00Z","limit":1,"cursor":"<nextCursor>"}}}}
```

Read `result.structuredContent.items`. Repeat with the same horizon and returned `nextCursor` until null. The default limit is 20, with integers 1–50 accepted. Each page recomputes current rights across the studio at `asOf`. Restart from page one on a stale cursor or after making changes. Omit horizon, cursor and limit for the ordinary history search. Do not mix the studio-wide query with asset or request filters.

1. Escalate `withdrawn`, `expired` and other `unavailable` links first. Check `reasons` and stop using blocked material. A later grant cannot reopen the old cut. Permanently removed links contribute only to `retired` and stay closed. Managed removal is immediate with no pending phase.
2. Refresh `upcoming` links in order of earliest loss. The selected revision's coverage starts at `from` inclusive and ends at `until` exclusive. A loss exactly at the horizon is included. For these rows `reasons` explains what fails **at that future boundary**. Check `allowedNow` separately. All ingredients must remain covered by the cut's bound grant versions. Known later losses are omitted.
3. Review `unknown` rows last. A missing start or no known end cannot establish a guaranteed window. Equal deadlines sort by placement ID. `total` includes unknowns.

For an authorized [refresh or undo](#refresh-or-undo-a-managed-link), use the selected link ID and its current revision as `expectedRevision`. To verify a replacement, rerun the query with a later horizon if necessary. Disappearance alone cannot verify success. Use the returned asset ID for the full placement history, then reopen your own authorized job. Compare the placement ID, URL, campaign, revision, current cut ID, digest, grant IDs, format and dimensions. An undo creates another revision. The separate placement resource below needs `studio:resource:placement` and includes recorded response counts.

```jsonl
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"muslin.placement.find","arguments":{"payload":{"assetId":"<assetIds[0]>"}}}}
{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"muslin.job.status","arguments":{"payload":{"jobId":"<cutId>"}}}}
{"jsonrpc":"2.0","id":5,"method":"resources/read","params":{"uri":"muslin://placement/<id>"}}
```

This forecasts recorded rights only. It cannot predict new restrictions, establish audience access, verify stored bytes, or inspect external copies. Walkthrough steps (`walkthroughStep`) require a new walkthrough. The limit bounds only the returned rows. Every page reads the studio’s managed links and grants, evaluates the recorded boundaries and sorts the matches. Large studios can hit database or Worker limits even with a small page. Concurrent changes can require another read.

## Refresh or undo a managed link

Use `studio:read`, `studio:edit` and `studio:delivery`. A managed placement keeps its URL, destination, controller, campaign and UTM tags. Choose the same source assets, use, format and dimensions. Walkthrough steps belong to their release. For a controller delivery use the [controller workflow](#refresh-one-controller-placement).

Send these `tools/call` params to `/mcp`, substituting the IDs from each result and using fresh operation keys for a new exercise. Select an available `kind: "managed"` item from `structuredContent.items`. Save its URL, cut ID, digest and numeric `revision`. Existing links start at 1. GET that URL and compare the SHA-256 of the response body to the saved digest.

```jsonl
{"name":"muslin.placement.find","arguments":{"payload":{"assetId":"<asset>"}}}
{"name":"muslin.project.edit","arguments":{"payload":{"cutId":"<original>","hook":"Revised"},"idempotency_key":"edit-home"}}
{"name":"muslin.placement.publish","arguments":{"payload":{"placementId":"<link>","expectedRevision":1,"cutId":"<edited>"},"idempotency_key":"publish-revised"}}
```

Check the returned `id`, `url`, `revision`, `digest` and `grantIds`. GET the same URL with the old ETag in `If-None-Match`. Changed bytes return 200 and a new quoted digest. A matching validator returns 304 only while access is allowed. Responses retain `no-store`. Check the other size independently.

On timeout, repeat the exact call and operation key to retrieve its receipt. Read `placement.find` again for live state. On `revision_conflict`, inspect the winning cut before deciding whether to make a new change. The required `payload.expectedRevision` guards the link even if its original bytes have since been restored.

**Undo** by selecting the original `cutId` from `history` and using the current revision (2 here) with a fresh key. Verify the original digest on GET. This appends revision 3. Both cuts and earlier receipts remain intact.

```json
{"name":"muslin.placement.publish","arguments":{"payload":{"placementId":"<link>","expectedRevision":2,"cutId":"<original>"},"idempotency_key":"undo-home"}}
```

Both cuts must still be authorized. Removal permanently closes the URL. A withdrawn cut stays blocked without automatic rollback. To exercise withdrawal only in an isolated trial with `studio:rights`, call `muslin.rights.record_withdrawal` with `{"grantId":"<grant>","channel":"website","reason":"Exercise ended"}` and a fresh key. Verify the affected link returns 410 even with its last ETag.

### Compare origin delivery across revisions

After finding the link, use `studio:resource:placement` to send this request to `/mcp`. To compare several links at once, call `muslin.placement.find` with `assetId` and `serves: true` under the same scope. Without `serves` the search returns no counts.

```json
{"jsonrpc":"2.0","id":1,"method":"resources/read","params":{"uri":"muslin://placement/<link>"}}
```

Parse `result.contents[0].text` as JSON. For this placement only, join `originDelivery.revisions` to `history` by `revision`. Compare the same UTC days and account for differing time on the link. An undo starts a separate revision even when it restores identical bytes.

Each `days` entry gives `utcDay` (YYYY-MM-DD), `get200` (asset responses) and `get304` (conditional responses without bytes). Keep the two measures separate. Only direct GETs to the managed URL count. HEAD, signed-in editor checks, private previews, walkthrough routes and refusals are excluded. Retries, automated requests and your own anonymous checks can count. These numbers establish neither humans, impressions, unique viewers nor external cache hits. They cannot show whether a client finished downloading.

- `coverage: "unknown"` with `days: null` means there is no record. Never substitute zero.
- `partial` means recording began after publication. Earlier traffic is unknown.
- `fromPublication` means the publishing Worker recorded a starting zero. Days are sparse. Only the publication day and days with recorded responses appear.
- `status: "recordedOnly"` applies even with a starting zero. Old Workers and failed counter writes can leave gaps. If the counter cannot be read, `status: "unavailable"` replaces the series.

Apply additive migration `0032_managed_origin.sql` before upgrading Workers. The previous Worker can run with the table in place. Leave it intact on rollback to preserve recorded counts. Traffic served during rollback cannot be reconstructed.

### Identify a cut from a campaign time

Read `muslin.placement.find` again or call `resources/read` on `muslin://placement/<link>` with `studio:resource:placement`. Match the managed URL, campaign and placement ID. Check `history[].format`, `width` and `height` for the intended size. The brief ID and edit ID are included when recorded. Two cuts can have identical copy, and one cut can appear in several revisions.

For a past UTC instant, choose the row whose `authorization.from` is at or before that instant and whose `authorization.until` is later or null. Compare instants in the same time zone. If the campaign spans a change, keep every overlapping interval. Use revision order to distinguish changes recorded in the same millisecond.

- `createdAt` and `selectedUntil` bound the selection at that URL. The next revision or first permanent removal (`removedAt`) closes it.
- `authorization` narrows that interval to recorded permission. Its `endedBy` is `superseded`, `removed`, `rights` or null. Coverage can end while a cut is still selected. A null end means no end observed yet. A null authorization means the available records cannot establish coverage at publication.
- `grantIds` preserves the cut's original binding. `authorization.grantIdsAtStart` identifies the versions covering publication. `rightsNow` checks those bound grants for the cut's use at read time, independently of removal. A later unrelated grant cannot extend an old cut.

These records show the studio's selection and permission history. They cannot establish requests, views, campaign performance or availability to a particular viewer.

For example, to undo revision 3 with the cut selected during revision 2, take its `cutId` from the matching row. With `studio:read`, reopen your own still-authorized job and compare its ID, digest, format and crop. The equivalent `muslin://job/<cutId>` read needs `studio:resource:job`. The job remains subject to the original operator and current rights checks. Stop if the link is no longer available or the intended cut is blocked.

```jsonl
{"name":"muslin.job.status","arguments":{"payload":{"jobId":"<revision-2-cutId>"}}}
{"name":"muslin.rights.check","arguments":{"payload":{"cutId":"<revision-2-cutId>"}}}
{"name":"muslin.placement.publish","arguments":{"payload":{"placementId":"<link>","expectedRevision":3,"cutId":"<revision-2-cutId>"},"idempotency_key":"undo-2"}}
```

Use the latest link revision for `expectedRevision`. Check revision 4 and hash a fresh GET against revision 2. A replayed publication receipt describes the earlier operation. It cannot confirm current access.

### Local Worker evidence, 2026-12-20 UTC

The base Worker at `a99b4e5` issued two links for a synthetic PNG. Publishing an edited cut there created a third placement. In a separate run the updated Worker opened the original two links on the same local database. Refresh, replay after restart and undo kept two placements. Two edits against revision 3 produced one revision 4 and one conflict. Website withdrawal affected one placement, with zero pending removals. The organic square still served its original bytes. Refreshing it with hook `Revised square` and undoing advanced it from revision 1 to 3. Removing it permanently closed that URL. A fresh website grant could not reopen the withdrawn URL.

| GET body | SHA-256 |
| --- | --- |
| Website 1920×1080, original and undo | `a7010ee62e7eb7f3618d8b3b36b14d3af92573046f31e0681207c3ce69abc090` |
| Website 1920×1080, revised | `ba2265442707724a3d3cc1252042ebb54c4d4b35565e9c898fe48526c4fd48db` |
| Organic 1080×1080, original and undo | `ebb72fc57589ad417e1aea8fded363365668024494ef669189bfcb9b1e6bce8b` |
| Organic 1080×1080, revised | `4580e1e43cadc508aaaecd01fb9afd1d1f4a2d9304ed818f4ff099f6a0e76bcd` |

### Campaign history check, 2026-12-20 UTC

On the disposable built Worker at `c38aaa7`, `placement.find` and the placement resource returned the same history before and after the oldest grant expired. The trace lacked size, permission end times and per-cut current rights. The job read and authorized undo already worked.

With the updated Worker, the same synthetic copy and campaign on two sizes produced separate histories. On the 1920×1080 link, revision 2 covered 01:20:25.719Z up to 01:20:25.942Z. Replaying its publish after restart left revision 3 selected. The first grant expired at 01:20:33.596Z. Revision 1 could no longer be used. Revision 2 still had a second covering grant. Undoing to its left crop produced revision 4 with the same 48,750 bytes and SHA-256 `d2144edf8dc99821d5ea22e6fbb7ddd3fdf00cee60360759bda668acf310dfab`.

Its authorization ended at 01:20:40.596Z, before retirement at 01:20:42.156Z. GET with the last ETag returned 410 even after replay. The 1080×1080 square retained its own bytes until removal. Repeating removal preserved its first end time. Both URLs returned 410 after restart.

## Refresh one controller placement

Use the existing `muslin.*` tools with `studio:read`, `studio:edit`, `studio:delivery` and `studio:removal`. Check [controller support](../delivery/PROTOCOL.md#linked-replacements) first. Both copies can serve during the change.

1. Call `placement.find` with `assetId`. Select the exact controller copy by delivery ID, placement ID, version, campaign and cut. Save the original cut ID and digest. Call `project.edit` with that `cutId` and just the changed fields, such as `hook`.
2. Call `delivery.prepare` with the payload below. Keep the destination and recipient. Omitted campaign, UTM and CTA URL fields carry over. Check the new manifest, digest and grants.
3. Call `delivery.send` with `{"deliveryId":"summer"}`. Wait for `handoff.status` of `placed` with no issue or removal. Match the receipt and check the live version and bytes at the controller. An acknowledgement alone leaves the original in service.
4. To retire only the old copy, call `placement.remove` with `{"deliveryId":"spring","replacementDeliveryId":"summer"}`. If removal is pending, call `placement.reconcile` with `{"deliveryId":"spring"}`. Verify `provider_confirmed`, the old placement's `supersededBy` and the unaffected sizes in `placement.find`.

```json
{
  "cutId": "<edited portrait cut id>", "deliveryId": "summer",
  "predecessorDeliveryId": "spring", "provider": true,
  "destination": "ads", "recipientId": "addesk"
}
```

**After interruption**, find the original's `replacements` and match the candidate's `predecessor`. These are also in the scoped placement and delivery resources. A replay with the same operation key returns the saved answer. Use a fresh key to reconcile the attempted delivery ID. Only retry an upload after bound `absent` readback, using the same packet and ID. A `delivery_conflict` means the ID already binds another packet or recipient. Use the original fields for recovery and a fresh ID for a changed packet.

**To reverse**, before requesting retirement, keep the verified original and remove only the candidate by its own delivery ID. Once retirement starts, reconcile it first. After confirmation, repeat steps 2–4 with the original authorized cut, a fresh ID and `summer` as predecessor. Compare the restored digest to the original. A retired ID stays closed. A withdrawal still requires separate follow-up on every affected copy.

## Import scopes

The top-level `importScopes` array in [seed.json](../../../seed.json) lists the two scopes that can bring in history. The [agent surface](../../../agent-surface.json) maps each tool to its required scope.

- `studio:transfer` covers `muslin.import.preview`, `muslin.import.apply`, `muslin.import.reconcile` and `muslin.import.undo`. Preview reports on a supplied batch. Apply and reconcile can both write sources and evidence. Undo removes the records of one `sourceSet`, or of the `sourceIds` you name, with their library originals. It keeps and names a record that a permission or version here uses, or in which somebody ever said no, in the evidence or in the collector's own consent column. Files stay unverified until a person signed in to the studio says the company made them. Write that person a `.json` file with `product`, `sourceSet`, `rightsRef` and `sourceIds` to confirm under **Import sources**. It is no erasure: earlier door receipts keep what they held.
- `studio:archive` (installer job `muslin-archive`) covers `muslin.archive.export`, `muslin.archive.restore` and `muslin.archive.search`. Restore accepts an actor’s export ID or an inline `muslin-move/v1` archive with its expected SHA-256. It stores private history without granting publication rights. Export and search share restore’s scope even when the caller only needs historical lookup. This archive is history to read. It is no backup of the installation. For that see [Operations](../../../OPERATIONS.md#back-up-restore-update-and-mend).

For [private history](../move/README.md#portable-archive-and-restore), search by full placement ID and read the state on the matching row. In a fresh export of current records, logged copies and downloads stay `unconfirmed` until confirmed removal. In an otherwise empty studio, export can return the sole restored history. Its old labels, including `live`, are preserved. Placement details omit the logged address. Keep the original checksum and verify the copy, permission and removal history in Studio. Only the restoring operator can read that history here.

### Keep stops after an older backup

An installation backup knows nothing of what was erased, withdrawn or sent after it. The owner's agent saves that apart, as one-way marks and IDs, and puts it into force after a restore:

```json
{"name":"muslin.archive.export","arguments":{"payload":{"stops":true},"idempotency_key":"stops-2026-12-23"}}
{"name":"muslin.archive.restore","arguments":{"payload":{"stops":{"schema":"muslin-stops/1","madeAt":"…"}},"idempotency_key":"stops-back-1"}}
```

Save the whole `stops` object from the first answer as a private file and pass it back unchanged. Each call erases up to two participants, or 20 imported records and the addresses of 50 people who said stop. Repeat it, each time with a new `idempotency_key`, until `inForce` is true. Then work through `pendingRemoval` and `stillHere`, the requests to an address that was erased. `notHere` counts what this backup does not hold: right for things made after it, wrong if it is everything. Mail that already left is recorded, so it does not go twice, and a lasting yes the owner took back ends again. A no you recorded from a letter holds again for its source, and so does a use you closed with `rights.record_withdrawal`. If the backup knows the answer and not yet the source, or not yet the card, attach or ingest it and send the list once more. A list made by 0.1.26 knows no lasting yes, so look at `/agents` after using one. Somebody who answered no, or stopped through their own link, is refused to every agent, also when the backup never knew them. A withdrawal you recorded for one channel closes that channel only. Keep every list: the next one holds the older marks, but only the IDs that are here.

Save a list after each removal request and confirmation. Use a fresh `idempotency_key` for each new export to avoid replaying an old list. `removalRequests` carries just `id`, `placementId` and `at`. Read `added.removalRequests` separately from `added.removals`. Check `notHere.removalRequests` for missing events, for example when the placement is newer than the backup.

After restart, use `studio:read` to call `muslin.placement.find` by `placementId`. For a request restored without its private wording, `request.at` gives the request time and `request.restoredFrom` gives the list’s `madeAt`. Only a separate confirmation closes it.

Lists through 0.1.41 lack `removalRequests`. Even with `inForce` true, they cannot recover those events. [Get a list from a store that holds the later requests](../../../OPERATIONS.md#restore-or-prove-that-a-backup-works). Hold back any unresolved copy, even if it reads `delivered` or an [older archive](../move/README.md#portable-archive-and-restore) says `live`.

Read imports back with `muslin.asset.search` and at least one field, such as `{"imported": true, "inUse": true, "permission": "uncovered"}`. The permission under `imported` is historical. Read `muslin.proof.request.status` and the weekly overview for decisions made here since. Each imported fact sits under `imported`, with the supplied evidence, what it amounts to today, its known uses and any request already made to the same address. `saidNo` names the records in which that address said no. Customer records need `studio:evidence:source`. Without it the supplied evidence is left out, and `withheld` counts every customer record held back, whatever you searched for. `{}` lists originals as before, without those a customer gave.

In a Muslin linked to a Business the owner can close **Records coming in** on `/agents`. Then `import.preview`, `import.apply`, `import.reconcile` and `archive.restore` answer `imports_closed`, and `next` says who opens them again. `import.undo`, a `stops` list, single uploads with `asset.ingest` and everything else keep working, and so does the owner's own **+ → Import sources**. When the link to the Business ends, imports close until the owner opens them for the app's own agents. A deployment that sets `RER_IMPORT_DOOR=off` keeps them closed whatever the owner chose. Without a Business link nothing changes: the `studio:transfer` grant decides.

To move a whole company, follow [Move in from other tools](../../../docs/moving-in.md). A played move is in [tests/move-in](../../../tests/move-in/README.md).

Use `studio:read` for `muslin.brand.get` and `muslin.asset.search`. These reads, private briefs and individual asset uploads require no import grant. For installation backups see [Operations](../../../OPERATIONS.md).

## Dispatch and admission

Call `agentAdmission(input)` at dispatcher entry. It reads immutable, in-process metadata carried on a symbol. The payload contains application data and cannot supply that metadata through JSON. Preserve the original input reference until the dispatcher reads it. Use the admission's current sponsor, agent, scopes, client and consent for authorization and attribution. Persist its operation ID, idempotency key and named approvers where the native workflow needs them.

Three internal dispatcher actions use the same metadata. Keep them inside the server dispatcher and require genuine admission for them.

- `agent.inspect` receives `{ action, payload, replay }` and returns an `Inspection`. It is a read-only preflight over current native records. Validate actor access and action arguments. Resolve the audit-safe native target, numeric revision, bounded opaque guard and, for a mutation, `reads`: what is recorded about the things the call names, under plain names without personal details. Compute Base classes from actual destinations, amounts, rights, disclosure, provider eligibility and other effect facts. For an access change, identify the actual subject and direction so Base can refuse self-escalation. For a mutation, supply an audit-safe summary of the planned effect. For `proof.request.send` also supply `sends`, the kind of customer message or `null` when the call can send nothing, and a summary with the recipient and the whole mail without its private link. For a completed replay, recheck the current actor's access to the retained receipt without depending on an unconsumed preparation record. Base retains the original effect facts on replay.
- `agent.resource.read` receives `{ kind, id }` and returns the current permitted read projection or `null`. Apply current role, client, consent, source rights and erasure checks to every read, including event visibility. Serialize projections without private object keys, credentials or raw media URLs.
- `agent.erasure.fenced` receives `{ action, payload }` and returns whether the authorized native target is under an active subject erasure fence. Consult the same native fence used by the mutation transaction. The erasure operation itself follows the native erasure service's own admission.

For effects, compare the admitted revision and guard with the current native state at the effect boundary. Include the relevant rights and authority revisions in the guard even when they update separately from the edited record. A request that waits for a person is bound to `reads`, not to the studio-wide guard: they may answer weeks later, so work on other records must leave it unchanged. Each effect rechecks what could forbid it when it runs. Record actual attempted effects and provider receipts using the original operation identity. An uncertain delivery must reconcile its original delivery ID before any retry. Keep Pause, current permissions, spend and duration limits, and rights effective when queued work runs. A request for prohibited promotion is a native refusal. Authentic contributor testimony, rights-holder evidence and OS capture permission come through their native flows.

Return `NativeReceipt` with `result` as the native JSON object, and optional `resources` and `events` from observed native state. Put stable IDs, limits, actual effects and unresolved destination state in `result`. Use the released `ToolRefusal` for typed refusals where execution made no effect. An ambiguous or partial effect needs a durable native receipt. Never return credentials, contribution-link tokens, private originals or authority-bearing URLs in retained tool results, summaries or events.

## Released Base setup

Use the recorded `agent-door` with [batched erasure](#erase-a-busy-source) and the Muslin event projection, `agent-access-revocation`, `operator-auth`, `specialist-events`, `owner-claim` and their transitive imports in `src/modules`. Use Foundation's `Bindings`, `authConfig(env)` and `operatorAuth(env).getSession(request)`. The same operator allow list and native session rules apply here. Business subjects resolve through the durable owner and team mappings.

- Use the numbered Muslin migrations, including 0019, 0024 and 0033 to 0045. Never layer the fresh Base schema over them. Use the Base adoption guide for existing schemas and native erasure. Integrate `agentErasureStatements` into the existing erasure transaction using Muslin's artifact map, checkpoint and `SESSION_SECRET`. Exclude installation-only authority, outbox and replay-alias rows from portable archives.
- Apply operator-auth's native schemas, Business settings migrations `0001` through `0003`, and the import door's revoked key ledger. Adopt signed Business settings through the existing settings handler before admitting Business tokens.
- Supply the canonical `AUTH_ORIGIN`, `DB`, `OWNER_EMAIL` and the existing `SESSION_SECRET` used by Foundation. Paired installs use `RER_OWNER_CLAIM_ISSUER`, `RER_OWNER_CLAIM_INSTALLATION_ID`, `RER_OWNER_CLAIM_PUBLIC_KEYS` and optional matching `RER_OWNER_CLAIM_APP_ORIGIN`.
- Supply `RER_AGENT_INSTALLER_KEYS` only where the deployer issues installer grants. For a Business-managed installer, use `muslin-studio` as the studio job in deployment configuration. Archive and erasure have separate jobs and scopes. Request the subset needed for the job. In this Base release, retained event polling uses a Business token with `events:read` and the relevant resource scopes because installer job validation covers native tool and resource scopes.
- Apply `specialist-events/schema.sql`. Set `MUSLIN_IMPORT_DOOR_KEY` to the native import door's permanent revoked-key namespace. Include `studioEventStatement` in the same D1 batch as each native transition using a stable event ID, then call `sendDueStudioEvent` from existing scheduled work. An unpaired installation skips the signed outbox. Agent receipts can also retain the scoped MCP event. Use `emitStudioEvent` for a committed transition attributable to an actual native person.
- Base enforces class rules and their per-call and daily limits. Enforce configured provider spend caps at the native provider boundary, including ambiguous-result reconciliation.

The surface declares runtime capabilities and actions. The public-route tests exercise the wire and policy with synthetic native records. Complete the Base conformance journey with the integrated action payloads, resource projections and classification fixtures, and exercise the real capture and contributor flows against the shared native services.
