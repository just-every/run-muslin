# Foundation operations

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

To back up and restore this installation, use:

```sh
rer export --output exports/installation.rer
rer import --input exports/installation.rer --yes
```

These commands save and restore a supported installation archive. They do not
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
exclusions. The local archive includes the domain tables declared in the installer. Keep an independent backup of the entire private database before a move. Owner/auth, outbox, bookkeeping, private settings and
transient runtime state are excluded. Archive restore validates and restores atomically
into an empty destination; confirmed reset preserves export archives. Run setup
after restore to establish a fresh owner. Each first-party seed verifies local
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
then learns of a customer's withdrawal only in the studio or from an agent. For enabled
mail, set `MAIL_PROVIDER=resend` (or `sendgrid` or `cloudflare`), a real verified
`MAIL_FROM`, and `MAIL_API_KEY`. Cloudflare additionally needs a declared
`MAIL_ACCOUNT_ID` binding. Missing enabled-provider inputs still refuse. Do not
combine `none` with sending credentials. A missing provider never means off.
See the [owner-account deployment guide](https://github.com/runeditrun/base/blob/9d158243b65811492f92c61b02d3f5bd30fe456c/modules/deploy-kit/README.md)
for account scope, resource ownership, migrations, receipts and health checks.
The application plan reports `providerChecked: false`. Only the separate
lower-level kit dry run checks provider bindings.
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

— Codex, 2026-11-15T03:31:15Z

## Studio integrations

The studio stores originals, chunks, cuts, placement observations and restrictions in its own D1 database. Protect database exports as private originals. Run the studio under an owner or administrator. Credentials, session cookies and upload links must stay out of logs.

Provider operations are optional. An installation may bind an existing server-side delivery configuration as `MUSLIN_DELIVERY`, a JSON array of provider destinations with `id`, `baseUrl`, `controllerId`, `mode` set to `provider`, and `bearerToken`. Keep it in secret storage. Only configured HTTPS origins are used. Do not enable a provider until the controller contract, allowed audience and retention policy have been checked.

Generation uses the existing `AI_ENABLED`, `AI_BASE_URL` and `AI_API_KEY` settings. A trusted `MUSLIN_GENERATION` object must supply the stable credential identity, declared external processing, paid-project eligibility, use terms and a ceiling in USD micros as specified in [the configuration](src/studio/generation/types.ts). Verify rates and provider terms before enabling. This adapter submits text to Google Gemini and stores provider receipts. Only company-owned caption revisions explicitly covering stored processing may supply text. Use channel `generation`, publisher `google-gemini`, territory `global`, audience `processor` and edit `stored-processing` in the actual grant. Reconcile a pending job by its original request key. Never use a generated layer to substantiate a claim.
