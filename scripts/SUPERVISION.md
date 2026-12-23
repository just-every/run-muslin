# Supervised media

Run the executor on the trusted installation host. It needs the installation's existing `AUTH_ORIGIN` and `INSTALLATION_KEY` bindings and a private, current read grant for the same sponsor. Never hand an installation secret to an editing agent or put one in a task. Without an eligible host, keep supplied attachments private.

Prepare a private directory with mode 0700 outside the checkout. Save the whole result of `muslin.capture.start`, with its plan, or the authorized plan result of `muslin.render.start` as `invocation.json`. A read grant alone does not show what a capture types into a form. A render requires the saved document as `timeline.json` and the exact local source files named by studio asset ID. The supervisor checks each digest and replays the timeline. A capture uses the ordered steps and scoped session from the installation. For a product behind a sign-in, put its private Playwright state file in the same directory and add its name to `invocation.json` as `plan.target.storageState`. Run only on a permitted target under company policy. Cancel with the capture ID or interrupt the supervisor to stop it.

The supervisor supplies the current agent token on file descriptor 3 and runs the following command in the installed checkout.

```sh
node --experimental-strip-types scripts/supervise.mjs /private/work /private/receipt.json
```

The supervisor reads the current job before execution, during the run and again before signing. A revoked role, denied read, Pause or changed plan stops the job. The observation covers installation origin, sponsor, exact invocation, plan digest and the measured manifest. A key rotation invalidates outstanding observations.

Merge the returned manifest and observation into the attachment input. For a capture supply the capture and start IDs, step ID, exact filename and its bytes from the private take. For a render supply the plan and edit IDs and exact output from the same offline render. An altered disclosure, output, invocation or source fails verification. Only the named, verified file is released. Companion files require their own release path.
