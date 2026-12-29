# Muslin

Turn a product capture or a customer contribution into channel-specific creative. Inspect the exact file, its permission and every known placement. A change of terms takes effect on the next request for a managed link.

[Product contract](CONTRACT.md) · [Acceptance journeys](ACCEPTANCE.md) · [Claim coverage](docs/CLAIMS.md)

## Let the agent on your computer in

You need no Business account, no mail set-up and no settings file for this.

1. **Start Muslin.** Install Node 22.20.0, get this repository, and in its folder run `npx -y --cache .rer-home/npm @runeditrun/rer@0.2.282 dev`. The first start downloads what it needs. Open the `RER_OPEN` link it prints: you are signed in as the owner. Keep that link private. Already have a hosted Muslin? Sign in there and go on with step 2.
2. **Make a key.** Choose the plug, **Connect an agent**, on the left. That is `/agents/keys`, by default `http://127.0.0.1:8787/agents/keys`. Name the agent, choose **Look only** or **Look and work**, and choose **Make key**. The key is shown once.
3. **Connect.** For Claude Code run the whole block from that page in Bash or zsh. Wait for **Paste key (hidden)**, then copy the key and paste it there. For Codex copy the lines into its settings file, as the page says. For another agent copy the address and the key. Start a new session of your agent and ask it what is in Muslin. [Cancel, replace or remove a connection](src/studio/agent/README.md#set-up-replace-or-remove-a-connection).

A local copy works only for agents on the same computer, and only while it runs.

| | Look only | Look and work |
| --- | --- | --- |
| Reads originals, versions, placements, permissions and what customers wrote | yes | yes |
| Adds originals, makes versions, publishes links, prepares customer requests | no | yes, as your agent policy allows |
| Records a permission, erases, exports or imports | no | no |

At `/agents` you see what each agent did, answer what waits for your yes, set the policy and **Pause** every agent. **Stop** at `/agents/keys` ends one key at once; the others go on. You record permissions yourself, because no key can: open the original in the studio, then **Rights → ⋯ → Record permission**. [What the agent does next](src/studio/agent/README.md).

## Preview the public site

Open the address printed as `RER_SITE` by `rer dev`. The homepage shows which version the Fernway record names and who looks after that copy. Trace placement quotes the Studio label. Use **Run Muslin** to open the choices at `/run`. The installed Lobby has its own address, printed as `RER_READY`.

Build the static pages with `pnpm run build --site`. The Run site workflow targets `run-muslin.com` on pushes to main when `RUN_SITE_DEPLOY` is enabled. It uses the `run-site` environment described in the [command contract](SEED-COMMAND-CONTRACT.md#installed-homepage-and-run-site).

## Open a private studio

Use Node 22.20.0 and pnpm 10.12.4. From a clean checkout, run

```sh
npx -y --cache .rer-home/npm @runeditrun/rer@0.2.282 dev
```

Use the local address reported by `RER_READY`. Keep the owner-only credential private. Complete setup and open `/app` as the owner. See [local operation](RUN-LOCALLY.md) and [deployment](OPERATIONS.md) for configuration, migration and recovery. Use an isolated installation for an evaluation. No mail or generation provider is needed for the following workflow.

## Make and restrict two versions

1. Choose **Add source** and upload an authorized PNG or JPEG under 8 MiB. Record its real origin, an exact source reference and the permission document. For the two-image exercise choose a company asset you can use under documented terms. An uploaded product, customer or generated label alone cannot establish its origin.
2. Open **Rights** and choose **⋯ → Record permission**. Copy the holder, exact terms, evidence, publisher, purpose, territory, audience, dates, attribution and required disclosure. Only when supported by those terms, enter `website, organic` for channels and `crop, text` for edits.
   For a managed link, the publisher must match the installation’s display name or exact origin. Only use `Public` and `Worldwide` when the evidence expressly permits both. `Studio editors` requires a signed-in owner or administrator. Two-letter country codes require a matching Worker location. A missing location denies access. Other audiences and regions stay private. A placement label never grants viewer access.

3. Choose **Create version**. Set the product, brand, message, call to action, claim source and accessible description. All three shapes are ticked and come from one review. For this exercise leave only the landscape and make a website image. Select its version and use **Share link** to name the placement and custodian. Open the link in a separate browser. Each distinct destination gets its own trace.
4. Make an organic square from the same original. Change the headline and publish a second managed link. **Walkthrough** combines permitted versions for one use. A download or an external copy also needs a destination and custodian.
5. In a private exercise, end the website use with **Restrict use** and record why. Inspect **Known placements**. Open the previous website links again and check for HTTP 410. Compare the organic file with the original download by SHA-256. Files held elsewhere need a controller receipt before removal can be recorded.

An exercise limits use within this installation. It does not change the source licence. The author of a contribution supplies their own statement. A rights holder supplies actual permission. A studio editor or a workflow policy cannot provide either on their behalf.

## Use a participant contribution

Open **Collect a story** to prepare the request. It can ask for up to eight uses, each with its own terms and an optional last day, and the participant answers each on its own. A use can also name who else may get the file, which a download needs. With a [mail service](OPERATIONS.md), read the mail and choose **Send this mail**. Otherwise **Copy the link** and send it yourself. The [same stops](docs/sources.md#send-the-request) hold for you and your agent. For a returned contribution, use **Inspect request** to prepare the permitted text or recording for its named channel, or [make a quote card](docs/variants.md#make-a-quote-card) from their exact words. The participant provides their own words and permission through a scoped link with a self-attested name. A claim requiring stronger identity evidence stays private until that evidence is available.

For automation use the [participant actions](src/studio/proof/README.md). Attach an original with `proof.source.attach`, pass its request, receipt and source IDs to `asset.ingest`, then use `variant.make` with `format` set to `contribution` and the permitted use. Copy permissions require the exact pairs in the participant's `scope.handoffs`. For erasure supply the original request ID to `proof.erase`. Follow the returned external removals to confirmation. **Search history** finds receipts in private restores without reactivating old links.

## Erase an asset or participant

Withdraw permission first when use must stop. Before permanent erasure, check the original ID and every known outside copy. Reconcile external asset placements first. Only the installation owner can erase participant evidence, using the original request ID. Follow [the worked calls and recovery checks](src/studio/agent/README.md#erase-a-busy-source) and keep unconfirmed removals open. Restoring older software cannot recover erased material. Restoring an older backup does, so [keep a stop list](OPERATIONS.md#back-up-restore-update-and-mend).

## Production

- **Record a demo** records one tab or window for up to two minutes and 8 MB, with your voice if you tick the microphone. Watch it for anything private before saving, and say whose recording it is. One your own company made can carry a permission and be [published as a page that plays it](docs/variants.md#publish-a-recording). For timed steps, retakes and a scoped Mac window use the [capture runner](scripts/capture/README.md). If the OS requires Screen Recording access, give the person the runner identity and selected window. Retry that exact take only after observing permission, then compare the recorded file digest and step map.
- See [supervised execution](scripts/SUPERVISION.md) for verified capture and render attachments. Use the [offline timeline renderer](scripts/render/README.md) for video, crops, redaction, overlays, captions and previews. FFmpeg needs libx264, drawtext and ffprobe. Keep originals, intermediate media and output directories outside the checkout.
- For migration, use [these reader formats](src/studio/move/README.md). Compare the preview with the source export. A private restore preserves historical information without switching links, issuing authority or reopening a withdrawn use.
- [Delivery](src/studio/delivery/PROTOCOL.md) uses a preconfigured HTTPS controller. A missing receipt leaves the handoff uncertain. Reconcile the original delivery ID before any retry. An acknowledgement and a confirmed placement are distinct states.
- [Refresh one controller placement](src/studio/agent/README.md#refresh-one-controller-placement) by linking a new delivery to the exact old copy. Verify the new placement before explicitly retiring the old one. Keep both receipts for rollback.

## Operate by agent

New here? [Connect an agent and take one capture to two live versions](src/studio/agent/README.md#first-creative-start-to-finish). Coming from a shared folder, Canva, Senja or Testimonial.to? [Move in](docs/moving-in.md) says what to hand over, which scopes the agent needs and when to cancel the old tool.

Use [the MCP door](src/studio/agent/README.md) at `/mcp` with a [key the owner made](#let-the-agent-on-your-computer-in), or through a paired Business with an existing sponsor and the narrow scopes in [agent-surface.json](agent-surface.json). Set policy and Pause in `/agents`. Before distribution, research the destination’s current rules, check the exact use and skip prohibited promotion. Verify the returned file, link and receipt, then follow up on outstanding external copies. A missing integration never grants permission. Use another permitted route where one exists. If a service reserves a permitted act for a person, give them its specific reason, target and prepared material. Resume from observed evidence and check the outcome.

[Review your generation costs and outstanding reservations](src/studio/agent/README.md#review-generation-costs) by UTC day with `studio:read`.

Use the sponsored `muslin.generation.start` operation for paid submissions under the company policy. `muslin.job.status` reads local state only. `muslin.generation.reconcile` performs authorized provider readback and imports a completed result without resubmitting.

Optional generation is restricted to decorative assets with a configured eligible company provider, an explicit cost ceiling and a stored-processing grant for each input. Generated material cannot establish product behaviour or testimony. See [operations](OPERATIONS.md) and the contract status for limitations.

## Verify and recover

Run `pnpm install --frozen-lockfile`, `pnpm run build`, `pnpm run typecheck` and the affected commands in [verification.json](verification.json). The browser checks use Chromium and FFmpeg. Tests use private temporary databases and synthetic records.

Follow [Back up, restore, update and mend](OPERATIONS.md#back-up-restore-update-and-mend) in order. Before upgrading, retain the deployed revision and take a private database backup. Exercise the restore in isolation, compare the source and cut digests, and check the withdrawn links. Keep live distribution off until the existing permissions, restrictions and external receipts have been reconciled. Treat a portable historical export as sensitive data.

## Scope and follow-up

A managed placement is a link on this installation. Its placement name and custodian describe where it is used. List exact permitted names in `placements` when the evidence limits locations. For downloads and connected handoffs, include each exact `destination/recipient` pair in `handoffs` on the grant. Missing pairs deny release, and the refusal names the permission, the field and the pair to add. Logging an existing external copy records its whereabouts without sending it or granting rights. **Where it went** says [which product version each place shows](docs/placements.md#find-places-that-show-an-old-product-version) and which are out of date.

`muslin.rights.record_withdrawal` returns the `affected` placements, the `queued` deliveries it closed before they left and the `pending` outside copies. Remove a delivery by `deliveryId`; only its controller's readback confirms removal. For a copy only its custodian controls, ask them, pass what you asked as `request` to `muslin.placement.remove`, then use `muslin.placement.reconcile` with their confirmation. A refused call carries the studio's `reason`. When a customer withdraws on their own page, the owner is mailed once and agents [read it first](src/studio/agent/README.md#when-a-customer-withdraws) until every recorded copy is down.

Use `muslin.proof.request.reconcile` with the original request and attempt IDs after a lost acknowledgement. Attach a confirmed observation with a fresh evidence key, provider reference and the actual sender for a confirmed send. An unanswered readback leaves the original attempt unresolved. Never resend to obtain a receipt.

Job keys and capture and render handles belong to the sponsor. Spend reservations count across the company. Generation reserves against matching Muslin and agent limits together for the UTC day, including uncertain submissions. A shared cross-seed cap blocks new submissions because the installation cannot reserve against other products. Base rejects standalone cap settings. Scoped limits require a signed company policy. An existing reservation remains available for readback.
