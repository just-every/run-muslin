# Muslin: agent instructions

Muslin is a Run Edit Run seed at just-every/run-muslin with the run site run-muslin.com: a product its company runs or
changes to fit. `rer VERB` means
`npx -y --cache .rer-home/npm @runeditrun/rer@PIN VERB`, `PIN` being the version in `package.json`.

## Launch for review

`rer dev` gives a local look and sets up a fresh checkout itself: allow ten minutes, rerun if it times out.
Give the owner `RER_READY`'s address; `RER_OPEN` is a credential for the owner alone. Stop it with
`rer dev --stop`.

## Set up for a company

Follow [set-up](https://github.com/runeditrun/agent-harness/blob/main/skills/set-up/SKILL.md) with the
company's records: `rer install`, `rer setup --answers PATH --non-interactive` (private mode-0600 JSON keyed by
`rer-setup.json`), `rer deploy`, `rer smoke`. `rer signin` prints the owner's one-time link, `--as operator` an
agent's own member link, `--mail` sends the owner's sign-in mail. Secrets go in a mode-0600 `--env-file`, never
`deploy.json`, a command line or Git. The owner's alone: a provider sign-in or approval click, a payment, a legal
commitment.

## Change it

Read `CONTRACT.md`, then change anything to fit. Every private route and server function checks the session and role
itself. Applied migrations never change; schema changes go in new numbered files. CI runs `rer verify`. Keep the
[agent door](https://github.com/runeditrun/base/blob/main/modules/agent-door/ADOPTING.md) current.

## Update and data

[take-update](https://github.com/runeditrun/agent-harness/blob/main/skills/take-update/SKILL.md) merges a release;
a pin move is `node /path/to/base/foundation/pin-move.mjs --to VERSION`, then regenerate the source lock last.
Use the studio import operations and [backup-and-restore](https://github.com/runeditrun/agent-harness/blob/main/skills/backup-and-restore/SKILL.md).

<!-- The sections above are Base's, regenerated from Base's foundation/template/AGENTS.md. Everything below is this seed's own and is kept as it is. -->

## Save a first private creative brief

Choose one product feature shown on the company’s own public site. Draft a short `hook` and `cta` for a
specific `channel` and `purpose`. Use the site’s `brand`, `product` and `colour` (`#RRGGBB`).
`audience` says who may open the result: `Public` for a link anyone can open. Put a market segment in `purpose`.
In `claimEvidence`, cite the page URL and the detail that supports the message. Never invent customer
quotes or results.

`muslin.brief.save` needs scope `studio:edit`: request it once, and on `insufficient_scope` report the scope to the person you work for. Call `muslin.brief.save` over [MCP](src/studio/agent/README.md)
with those fields in `payload` and a stable `idempotency_key` alongside it. Return the save receipt with
the brief’s `structuredContent.id`. If access or the save is refused, report the exact code and reason.
If approval is pending, surface the approval request and leave the save unconfirmed.

For a brief-only task, finish with the private receipt. To go from a product capture to live versions
you can compare, follow [the first creative](src/studio/agent/README.md#first-creative-start-to-finish). For an authorized production task, continue
through the [studio workflow](src/studio/agent/README.md#resume-an-authorized-production).
Use the company’s existing delegation for each permitted step. Keep the first permission for each
kind of work, respect company review, denial, Stop and revocation, and never approve your own work.
Production needs authorized source media, customer stories need genuine contributions and consent,
and release needs permission for the specific use.

Use only the [evidence reads](src/studio/agent/README.md#evidence-reads) explicitly delegated by
the sponsor. Report a missing scope once. Keep private comments and notes in the signed-in studio.
On `private_receipt`, verify the existing record with an authorized read and never repeat the write.

Somebody who tells you or the owner not to write to them gets no mail from any tool of the company. Record it
with `muslin.stops.take` and [carry stops between the tools](src/studio/agent/README.md#when-somebody-wants-no-more-mail).
Never work around a refusal that says a person said stop.

For a [film or capture](src/studio/agent/README.md#make-a-film-or-capture), retain the exact document,
ordered steps, source IDs and digests. Check the byte budgets before saving. Keep the decision and
operation key for each write. Never drop a step, restriction or redaction to fit.

For a [walkthrough](src/studio/agent/README.md#publish-and-recover-a-walkthrough), keep the sequence ID
and original operation key. After a lost reply or `output_invalid`, use `muslin.placement.find` with
`sequenceId` and verify the page and every recorded placement before considering another publication.

For [outside copies](src/studio/agent/README.md#find-outside-copies-before-rights-lapse), use
`muslin.placement.find` with `copies:"external"` and a UTC `horizon`. Follow every page. Keep the
original controller delivery ID or recorded custodian placement ID. Reconciliation needs separate
authority. Never infer placement from acknowledgement or retirement from a removal request.

## Work on Muslin

The company setup sequence is available in this checkout. Start with [the studio workflow](README.md)
and [the setup adapter](ONBOARDING.md). Follow [local operation](RUN-LOCALLY.md) for a private trial.
For an authorized installation use [deployment and recovery](OPERATIONS.md), including the
credential-free plan. Stop before remote setup if the company account is unavailable.
Use the signed-in studio for [media imports](src/studio/move/README.md).
For an update, preserve a private installation export and test the release in isolation before switching.

Pinned reference: https://github.com/runeditrun/base/blob/95ba3ad68ef2100d558c61c47c2bfdd699c00327/TANSTACK-START-MIGRATION.md
Native-session/runtime evidence: https://github.com/runeditrun/base/tree/95ba3ad68ef2100d558c61c47c2bfdd699c00327/default-seed
