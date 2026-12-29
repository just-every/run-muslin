# Foundation operations

To keep an installation's work safe, use only the next section. It is complete, and its steps are in order.

## Back up, restore, update and mend

`rer` below is the version this checkout was tested with: `node_modules/.bin/rer`. After changing versions run `rer install` first.
"Local" means the store in this checkout (`.wrangler/state`). "Hosted" means your own Cloudflare account. Never print private files or paste them into a chat.

### Back up

A backup is four private things. Keep them together, away from this computer. Note which shared pages are open and which requests wait, so that you can compare later.

1. **The work.** Local: `rer dev --stop`, then `rer export --output exports/DATE.rer`. Note the tables and rows it prints, then start again if it was running. Hosted: `npx wrangler d1 export NAME --remote --output exports/DATE.sql` with the Cloudflare credentials that deployed it (`npx wrangler d1 list` prints the name).
2. **The settings and keys.** Local: `.dev.vars`. Hosted: the file you pass to `--env-file`, and the whole `.rer/deploy/` folder. No export holds them, and `rer reset` deletes `.dev.vars`. Without the same `SESSION_SECRET` every private link you sent stops working.
3. **The code.** Your own branch with your branding, for example `git bundle create exports/DATE.bundle HEAD`.
4. **The stop list.** While Muslin runs, the owner's agent with `studio:archive` (installer job `muslin-archive`) calls `muslin.archive.export` with `{"stops":true}` and saves the answer's `stops` as a private `.json` file. It says who was erased, what was stopped and which mail left, as IDs, one-way marks, your own sending address and, for a use refused by letter or given an end date, your own terms of that use. If no agent has that access yet, read the list from the copy you prove the backup with. A new `rer agent-grant` for the same agent on the installation itself ends the requests of that agent that wait for a yes.

Save a new stop list also after every erasure, withdrawal, "no", wish for no more mail and earlier end date, after you request or confirm a removal, and after you cancel a request or take a lasting yes back from agents. Use a fresh `idempotency_key` for each new export and check `madeAt`. Reusing the old key can return the old list. Keep all lists for restores from earlier backups. After an erasure make a new full backup too, and ask the owner whether the older ones go.

An export leaves out sign-in sessions and agent access. It holds everything else, waiting requests included.

### Restore, or prove that a backup works

Do this in a new folder. Never reset an installation before its copy is proven.

1. Clone this repository there and switch to the branch from the backup (`git clone ./exports/DATE.bundle` works too). For an update trial or to recover removal requests from 0.1.41 or earlier, use the updated branch. Run `rer install`.
2. Local export: copy it into `exports/` there, then `rer import --input exports/DATE.rer`. A path outside the folder is refused. The tables and rows must equal the ones you noted.
   Hosted export: do step 3 first, then `node scripts/open-export.mjs DATE.sql`. It checks every table and says how many rows it opened.
3. Put only the lines `SESSION_SECRET`, `INSTALLATION_KEY` and `RER_AGENT_INSTALLER_KEYS` from the saved settings into a new `.dev.vars` with mode 0600: private links then open, and nothing can be sent yet. Then run `rer setup --owner-email OWNER`. It keeps the file's values and the restored owner.
4. `rer dev`, beside a running installation with `--port 8788`. The port you start with is written to `AUTH_ORIGIN` in `.dev.vars`. [Connect the owner's agent](src/studio/agent/README.md#connect-an-agent-to-a-local-studio) twice: with `--job muslin-archive --scope studio:archive` under an `--agent-id` of its own, and for step 5 as shown there. No agent access comes back with a backup: the owner makes new keys at `/agents/keys` too. **Before anything else, put every stop list saved since this backup into force, oldest first:** `muslin.archive.restore` with `{"stops": …}`, repeated until `inForce` is true. Then follow `next`, `stillHere` and `pendingRemoval` in the answer. Without a list an older backup brings erased people back and opens stopped pages again. Without any list, ask the owner who was erased or stopped since the backup, and look in the mailbox.
5. Check: `/health` says `"ok": true`. Compare `muslin.asset.search`, `muslin.placement.find` and the open requests with your notes. Open one page that should be open and one that should be closed (`<origin>/share/<id>`). Open one private link from a mail too, in a normal browser: put this copy's address in place of the installation's and keep the rest of the link, also what stands after `#`. Press only **Open private request**. Do not try this on the installation itself, because the request then counts as opened by the customer. A permission that names the studio's own address as publisher opens its page only at that address. On a trial with another address or port that page answers 410 while `muslin.placement.find` still says `available`: go by the list.
6. A trial ends here. For a real restore run `rer dev --stop`, copy the whole saved `.dev.vars` back, and start again. Give the other agents access again and have them ask again for what waited for a yes. A yes to an older waiting call no longer works.
7. Make a new backup and stop list. Ask the owner whether the old backups go: they still hold everybody erased since.

Import the latest backup, alone: it holds everything up to its own date, also what customers took back, what was stopped and who wants no more mail. If it must be an older one, import that alone and use the stop lists as in step 4, not `--journal`. Every import ends with a line from rer: anyone erased after the backup is back, "erase them again, or restore with --journal and a later backup". Do neither here. Go on with step 4, which erases them again and also ends what was taken back or stopped since. `rer import --journal` compares the two backups first. It refuses with `erasure_epoch` when somebody was erased between them. It also refuses, with `later_stops`, when a customer took something back or said no in between, when a permission, a page, a private link or a lasting yes to agents was ended, when a request was cancelled, or when anybody asked for no more mail, here or in another tool of the company. Nothing is changed then, and the message says which backup to import.

**Check removal requests before resuming handoffs.** A later request against a placement in the older backup also triggers `later_stops`. A full installation backup keeps the original request if it was still on record. The [stop list](src/studio/agent/README.md#keep-stops-after-an-older-backup) carries just the event ID, placement ID and time for each request. It cannot recreate the private message or a missing placement.

**Keep and apply stop lists from 0.1.41 and earlier.** They carry other stops and erasures but lack `removalRequests`. Even with `inForce: true`, a file someone asked to remove can still say **Delivered**. Use the updated code to export a fresh stop list from the original installation if it still holds the requests, or from an isolated copy of a later full backup of that installation. Apply it as in step 4. Exporting again from the older restore alone cannot fill the gap.

After restart, compare each placement ID in **Where it went** with the private handoff records. Check gaps, including any counted in `notHere.removalRequests`, with the named custodian. Hold back any copy you cannot account for. **Removal requested** stays open until the custodian confirms removal of that copy. A confirmation restored from a list cites the list date under **Evidence**. Keep the original receipt privately.

A hosted database can go back in place, to a moment in the last 30 days: `npx wrangler d1 time-travel restore NAME --timestamp TIME`. It takes back everything saved since, so save a stop list first and do steps 4 to 7 right after it. The scheduled job runs every 15 minutes and can mail the owner again about an answer or withdrawal until the list is in force. A `.sql` file opens locally as above. `rer import` does not write to a hosted installation.

### Update

1. Ask the owner to answer or decline waiting requests in `/agents`: open each one by its title. Many updates end them.
2. Read `agentUpdateInstructions` of every version you pass, oldest first (`git fetch origin --tags`, `git show vVERSION:RELEASE.json`). A line about going back matters now too.
3. Pause publishing, removals, downloads and file handoffs. Finish open dialogs and note any unanswered operation and its IDs. Back up, as above. A version up to 0.1.25 has no stop list: read it from the updated copy in step 5. Note the current version: `git branch before-update`. Hosted: also note `deployment.versionId` in `/health`.
4. `git merge vVERSION` on your own branch. Your branding stays. Then `rer install`.
5. Restore the backup in a new folder with the new code and only the trial settings. Check it as above. When updating from 0.1.41 or earlier, save a fresh stop list from this copy and compare its `removalRequests` with your records.
6. Switch the Worker and Studio files together on the original store and bindings. Local: `rer dev --stop`, then `rer dev`. Hosted: `rer deploy --env-file FILE`, from the checkout that deployed before or one that holds its `.rer/deploy/`. It publishes committed code only. Migrations run by themselves.
7. `/health` must say `"ok": true`. Reload every Studio tab and discard old **file handoff** lists, including clipboard text. Compare the same pages, stops and placements by ID without repeating any action. Save a fresh stop list from the updated installation and [check each file](#hand-off-approved-downloads) before resuming. If a Business is connected, the owner signs in once more before they answer an agent: by mail link, password or provider, or by opening Muslin from the Business.

If a deploy stops, run the same command from the same commit again. It continues.

When connecting Claude Code, wait for **Paste key (hidden)**. Never paste a key at the shell prompt. [A replacement key is a new agent](src/studio/agent/README.md#set-up-replace-or-remove-a-connection). Rules, waiting requests and approvals stay with the old agent. Apply any required rules to the new Agent ID before use.

**Before going back to 0.1.41 or earlier**, pause publishing, removals, downloads and file handoffs again. Save a fresh stop list. Keep every stop list, cut and placement ID, issued filename, digest and receipt private. Switch Worker and Studio together on the same store and bindings. Preserve migration 0045 and its record, withdrawals, erasures and stopped keys.

**The way back** keeps the database, with everything saved since. Never put an older database under it. Local: `rer dev --stop`, `git switch -c back before-update`, `rer install`, `rer dev`. Hosted: `rer deploy --put-back VERSION_ID` with the ID you noted. Requests that wait for a yes have to be asked again. Version 0.1.28 and earlier refuse every key from `/agents/keys`; the keys work again after the next update. In 0.1.27 to 0.1.32 a lasting yes that the owner took back can stand again when an earlier approval finishes late: there, answer agents only with **Yes to this one only**, and look at `/agents` after every take-back. In 0.1.33 and earlier a yes to a picture, a logo or another file that an agent wrote down counts before a person has read it, and nobody sees the private links of a colleague who left: end those links and read those yeses before you go back. In 0.1.36 and earlier two downloads of the same version for the same person and place can share one record: save the ID and status of every download before you go back, and download nothing there. In 0.1.37 and earlier the studio hides the addresses of walkthroughs, and a retry after a lost answer can publish a second page: save every page address, sequence ID and placement ID before you go back, and publish no walkthrough from the studio there. In 0.1.38 and earlier every new attempt to remove a closed link writes another removal record, and a walkthrough that a visitor has open can keep its old caption: save the placement ID and removal record of every closed link before you go back, and repeat no removal there. In 0.1.40 and earlier the Claude Code command on `/agents/keys` has the key in it, so the key ends up in your terminal and its history: run no such command after you go back. Connections you already have keep working under the names they have. Keep them, their settings and backups private, and set up new ones after the next update. An older version does not know the newer safeguards: until you update again hold back imports, erasures and requests to customers, and do what the release notes you passed say about going back. Work on from the branch `back`, and merge the next release into it.

**While on 0.1.41 or earlier**, keep downloads and file handoffs paused. Check `/health`, reload every tab and compare receipts by ID without replaying any action. Discard copied handoff text. Even though 0.1.41 rechecks the selection, it can build a filename it never recorded, miss removal requests when saving or applying stop lists and label a download or a logged address `live` in an archive. On 0.1.40 **Copy handoff** can copy a stale selection. On 0.1.39 the controls are absent.

On return to the updated code, repeat steps 6 and 7. Check any requests made while you were away and rebuild the selection from current records. Compare a fresh export of current placements with the receipts by ID. Keep older archives and their checksums intact. Re-exporting restored history preserves its earlier labels.

### Hand off approved downloads

Use **Where it went** and open **Everywhere it went** to choose across cuts. For a corrected landscape and an unchanged portrait, match each approved preview and saved crop to its full cut ID. A new download records that ID, a hyphen and the full placement ID before the extension. In **Trace placement**, match **Issued filename** and compare the actual file’s SHA-256 with **File**. Downloads through 0.1.41 have no recorded name. Check the original handoff with the custodian and leave unverifiable files out.

Check the destination, custodian, current permission and status for each placement. Leave out **Removal required**, **Removal requested** and **Removed**. For a download, **Delivered** means Studio issued the file. For a logged copy, it means someone supplied an address. Neither that status nor a [historical `live` label](docs/history.md#keep-a-private-archive) proves approval, receipt or publication. Verify each address in **Where it went**. Placement details in the archive omit logged addresses.

Read the [whole selection](docs/placements.md#hand-off-approved-downloads), including rows hidden by a filter. **Copy handoff** reads Studio again before copying any text. If a placement changed, check **Left out** and its trace. Nothing is copied, even for the remaining downloads. Copy again only if the remaining selection is what you intended. Never substitute another download on the strength of a matching digest.

If the check fails, keep the view open, restore access and try again. If only the clipboard fails, copy the selected text by hand now. Scroll within the field for a long list. Reloading or reopening clears the selection. Discard earlier handoff text, including any still on the clipboard. The timestamp comes from the browser. Studio cannot check files on disk or guarantee permission after the read. Verify both before use. Copying a list approves and sends nothing.

After a lost download reply, retry the same details only in the same open dialog. If the dialog closed or Studio cannot verify the name or digest, check the recorded placement and local files with the custodian. A fresh download issues another copy.

### Mend

Open `/health` first. It names what is missing, and never a value.

| What you see | Cause | What to do |
| --- | --- | --- |
| `Settings missing: …`. Shared pages answer 503, sign-in fails, agents get "credential is missing, expired or revoked" | A deploy or reset lost a setting | Put the **same** value back from the backup. Local: `.dev.vars`, then restart. Hosted: `rer deploy --env-file FILE --set-secret NAME`. A new `SESSION_SECRET` ends every private link, a new `INSTALLATION_KEY` makes connected tools unreadable |
| `An update stopped before its migrations were done` | The connection or the machine stopped | Back up, then run the same deploy from the same commit again. Do not run migrations by hand |
| `The scheduled job last finished at …` | The cron trigger is gone, or one part of the job fails. The other parts still run | Hosted: `rer deploy` puts back the trigger from `wrangler.jsonc`, and the log (`npx wrangler tail WORKER`) names a part that fails. Local: it runs only while `rer dev` runs. The next run tells what ended meanwhile, once |
| A mail, delivery or generation answers 401 or 403, or stays `uncertain` | The provider's key expired | Ask the owner for a new key, set it as above and save it in the settings file. Then read `muslin.proof.request.status`, or the `handoff` of that delivery in `muslin.placement.find` with its `assetId`. `not_sent`: nothing left, send again with a new `key`. `uncertain`: it may have left. Ask the provider and reconcile. **Do not send again before you know** |
| Shared page answers 410 | It was withdrawn, removed, or its permission ended | Not a fault. `muslin.placement.find` gives the reason |
| Shared page answers 503 | A fault here | `/health`, then the log: `npx wrangler tail WORKER` or the `rer dev` window |

Copy the store before you change anything, and compare the lists after.

## Move in and start

For a product that offers data move-in, sign in as the owner and use its import
screen. First step: open this path on the destination app:

```text
/app/import
```

Choose **Import sources** and preview a [supported export](src/studio/move/README.md).
Compare its file count, rejected entries and missing originals with the source before applying it.
Keep the original export and compare the reported outcomes with the private library.
Reusing the same source identity and content is safe. Imported media stays private pending
source and permission evidence. There is no batch Undo. Use a clean destination for a trial.
Restore installation `.rer` archives through the CLI.

Muslin accepts supplied files through the studio and scoped import operations. See [move-in formats](src/studio/move/README.md). Historical records stay private.

Start a fresh copy with one line: `npx -y --cache .rer-home/npm @runeditrun/rer@VERSION dev just-every/run-muslin`
(set up only: `npx -y --cache .rer-home/npm @runeditrun/rer@VERSION setup just-every/run-muslin`; without
Node, `curl -fsSL https://runeditrun.com/install.sh | sh -s -- dev just-every/run-muslin`).
It clones, installs, sets up a local owner and starts the app; to start it again
later, run `cd run-muslin && npx -y --cache .rer-home/npm @runeditrun/rer@VERSION dev`. Run all other
first-party operations from the composed, runnable edition checkout the same way
(`rer VERB` below is `npx -y --cache .rer-home/npm @runeditrun/rer@VERSION VERB`; a person may install a bare
`rer` with `npx -y @runeditrun/rer cli install`). `VERSION` is one rer version for the whole session: the newest npm has listed for at least 10 minutes, which the first command in `RUN-LOCALLY.md` prints (`@latest` can name a version npm cannot install yet for minutes after each publish). The detailed flags and
effects are in `RUN-LOCALLY.md` and `SEED-COMMAND-CONTRACT.md`.

To install for a real owner instead, run the verbs yourself inside the checkout:

```sh
rer install
rer setup --owner-email you@example.com
rer dev
```

Supply the designated mailbox from company records through a private answers file or `--owner-email`. Open the printed `RER_OPEN` link to sign in as the owner. Development
and demo mail is silently suppressed. Stop `dev` with
`rer dev --stop` or Ctrl-C, and stop `preview` with
`rer preview --stop` before build or verification.

In dev and demo, invite a person and choose **Sign in as <name>** in operator
access or at `/signin`. The same one-click entry opens `/app` with their assigned
role. Each local browser profile first opens `RER_OPEN` for the checkout key
cookie. Mail is silently suppressed; there is no email-reading step.

```sh
rer build
rer reset --yes
rer deploy
rer describe
```

Before a deploy, run the tests of the files you touched and `rer build`; use
`rer deploy --dry-run --json` to check the local plan. `rer verify` is the whole
suite and runs in CI, so do not run it locally before a deploy.

`rer export` and `rer import` save and restore an installation archive, as
[described above](#back-up-restore-update-and-mend). They do not
use the studio import screen or provide its per-file reconciliation.
Archive restore requires an empty destination. Use
the signed-in import door when bringing records in.

Use `rer describe` to inspect the checkout's actual
capabilities. `rer check --profile first-party` validates the
declared command contract; it does not run application journeys or contact a
provider.

## Local data and recovery

Setup and development use explicit owner identity and real local migrations.
Dev and preview use the same owner and canonical `.wrangler/state`. Local dev
sign-in uses the checkout’s private key; keep `RER_OPEN` private. Private
settings are kept in `.dev.vars` with mode 0600 and are not copied into build output.

Local export creates a private archive with an integrity receipt and explicit
exclusions. The local archive includes the domain tables declared in the installer, the owner and the team. Sign-in sessions, agent access, bookkeeping, private settings and
transient runtime state are excluded. Archive restore validates and restores atomically
into an empty destination; confirmed reset preserves export archives and deletes `.dev.vars`. Run setup
after restore: it keeps the restored owner. Each first-party seed verifies local
export/import/export equivalence across its supported resources. Remote transfer
is available only when the adapter declares complete resource coverage.

Preserve ambiguous state and applied migration history. Never place a remote
credential, owner secret or local resource ID in source. A schema change needs
a forward migration and verified transition/recovery.

## Deployment

`rer deploy --dry-run` validates the real owner-account
deployment declaration and builds locally without provider requests. Real
deployment requires privately supplied `CLOUDFLARE_ACCOUNT_ID` and
`CLOUDFLARE_API_TOKEN` and the declared owner/session/setup secrets.
Choose outbound mail explicitly in an owned mode-0600 `--env-file`:
`MAIL_PROVIDER=none` needs neither `MAIL_FROM` nor `MAIL_API_KEY`. The deploy
reports mail off and names `rer signin`, the existing owner sign-in command
which requires the deploying account's credentials and owned deployment record.
Email sign-in and invitations remain unavailable; nothing is sent. The owner
then learns of a customer's answer or withdrawal, or of a use that is about to
end, only in the studio or from an agent. For enabled
mail, set `MAIL_PROVIDER=resend` (or `sendgrid` or `cloudflare`), a real verified
`MAIL_FROM`, and `MAIL_API_KEY`. Cloudflare additionally needs a declared
`MAIL_ACCOUNT_ID` binding. Missing enabled-provider inputs still refuse. Do not
combine `none` with sending credentials. A missing provider never means off.
See the [owner-account deployment guide](https://github.com/runeditrun/base/blob/9d158243b65811492f92c61b02d3f5bd30fe456c/modules/deploy-kit/README.md)
for account scope, resource ownership, migrations, receipts and health checks.
The application plan reports `providerChecked: false`. Only the separate
lower-level kit dry run checks provider bindings.
`AGENT_NOTICE_EMAIL` is optional and empty by default: the agent's own mailbox.
With a mail provider set, Muslin writes there that something changed after each
customer answer or withdrawal, with no name and no words. Empty it to stop.
Local validation does not prove hosted acceptance, provider delivery or remote
health.

### Where mail settings go

Never edit `deploy.json` or Wrangler vars for mail. From a computer connected to
the Business, a plain `rer deploy` asks the Business for this tool's sender
itself. For managed setup, run
`rer business call mail.sender --tool NAME --address URL --env-file FILE`.
rer installs the settings and key in the private file (0600). Pass the same
file to `rer deploy --env-file FILE`. The company's own provider
settings go in the same file the same way. rer binds each of these names as
given, over the defaults the checkout ships, whether or not `deploy.json` lists
them. A Worker already deployed keeps the mail settings it holds: change them
with `rer deploy --env-file FILE --set-secret` and the names that change.

### Requests through the company's mail relay

With `MAIL_PROVIDER=rer` a request to a customer goes out as mail to a person
outside the company. The owner turns that on once in Run Edit Run: Business >
Settings > Domain, "Mail to customers and prospects". Until then a request ends
as `not_sent` and says so. The relay adds its footer with an unsubscribe link
and sends nothing to somebody who told any tool of the company to stop. Sign-in
mail and the notice to the owner need no switch. The job that runs every 15
minutes tells the relay who said stop in Muslin.

## Studio integrations

The studio stores originals, chunks, cuts, placement observations and restrictions in its own D1 database. Protect database exports as private originals. Run the studio under an owner or administrator. Credentials, session cookies and upload links must stay out of logs.

Provider operations are optional. An installation may bind an existing server-side delivery configuration as `MUSLIN_DELIVERY`, a JSON array of provider destinations with `id`, `baseUrl`, `controllerId`, `mode` set to `provider`, and `bearerToken`. Keep it in secret storage. Only configured HTTPS origins are used. Do not enable a provider until the controller contract, allowed audience and retention policy have been checked.

Generation uses the existing `AI_ENABLED`, `AI_BASE_URL` and `AI_API_KEY` settings. A trusted `MUSLIN_GENERATION` object must supply the stable credential identity, declared external processing, paid-project eligibility, use terms and a ceiling in USD micros as specified in [the configuration](src/studio/generation/types.ts). Verify rates and provider terms before enabling. This adapter submits text to Google Gemini and stores provider receipts. Only company-owned caption revisions explicitly covering stored processing may supply text. Use channel `generation`, publisher `google-gemini`, territory `global`, audience `processor` and edit `stored-processing` in the actual grant. Reconcile a pending job by its original request key. Never use a generated layer to substantiate a claim.
