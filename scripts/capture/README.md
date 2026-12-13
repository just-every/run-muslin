# Muslin capture runners

These local MEDIA-003 tools record authorized product sessions into a private ingest package. Use Node 22.20, pnpm 10.12.4, and FFmpeg with `libx264` and `ffprobe` on PATH. Run the tools under a process supervisor with a finite deadline.

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
node scripts/capture/capture.mjs browser ./capture-plan.json ./private-takes
```

Set `MUSLIN_CHROMIUM` to use an installed compatible Chromium. The runner uses a fresh sandboxed browser context. The output root must be owned by the runner and private (0700); the CLI creates it if its parent exists. Keep the plan and output on private local storage.

## Browser plan

```json
{
  "workspaceId": "workspace-demo",
  "projectId": "project-demo",
  "sessionId": "demo-session",
  "rightsRef": "product-recording-grant",
  "environment": { "name": "Staged product", "demo": true, "build": "2026.12.13", "ref": "release-demo" },
  "target": {
    "origin": "http://127.0.0.1:4100",
    "url": "http://127.0.0.1:4100/demo",
    "sessionCheckURL": "http://127.0.0.1:4100/capture-session",
    "viewport": { "width": 1280, "height": 720 }
  },
  "steps": [
    {
      "id": "open-catalog",
      "action": { "type": "click", "selector": "[data-demo=open-catalog]" },
      "expect": "[data-demo=catalog-ready]",
      "settleMs": 600,
      "caption": "Open the catalog for Example Team.",
      "redact": {
        "regions": [{ "x": 20, "y": 40, "width": 300, "height": 70 }],
        "captionTerms": ["Example Team"]
      }
    }
  ]
}
```

Supply absolute same-origin target and session-check URLs. The origin can be HTTPS or loopback HTTP, with HTTP/1.1 support. The browser uses an origin-bound proxy for page traffic, including redirect hops. Service workers are blocked. A popup or out-of-scope document navigation stops the take. The target app owns the session check. Its uncached GET response must be HTTP 200 with JSON containing the current request session's non-secret `workspaceId` and `sessionId`. Return a non-200 response when the scoped session is absent, expired or revoked. The endpoint must check the active workspace for the same capture context. The runner checks before navigation, at step boundaries and during capture. When the app requires an existing authorized browser session, the optional `target.storageState` points to a private Playwright state file relative to the plan or at an absolute path. The file must contain only the target origin's state and host cookies.

A plan contains 1–20 ordered steps. Browser actions are `observe`, `click` with a Playwright `selector`, `clickAt` with viewport `x` and `y`, and `fill` or `press` with `selector` and `value`. Each step verifies its `expect` locator is visible and records the action and verification times relative to that step. Coordinate clicks get a brief cursor box at the recorded point. Steps settle for 400 ms by default. Use a visible expectation that demonstrates the intended result.

Each step can declare an optional source-pixel `crop` rectangle and `trim` with `startMs` or `endMs` or both. Omitted trim bounds use the corresponding source boundary. Rectangles use top-left coordinates and are relative to the full viewport or Mac window before cropping. Use opaque `redact.regions` that cover the sensitive pixels throughout the step, including during scrolling and animation. Masks are applied before the video, still and thumbnail are produced. Caption terms are matched literally and case-insensitively. A visual redaction with no terms replaces the entire provided caption. Review the masked renditions before attaching them. Carry example-data status explicitly in `environment.demo`. Build and ref marks are supplied by the caller.

## macOS window plan

On macOS 15 or later, build with the macOS 15+ SDK from Xcode Command Line Tools. Use a private build directory.

```sh
xcrun --sdk macosx swiftc -swift-version 5 -parse-as-library -O \
  scripts/capture/mac-window.swift -o "$build_dir/mac-window"
export MUSLIN_MAC_RECORDER="$build_dir/mac-window"
node scripts/capture/capture.mjs macos-list com.example.Product
node scripts/capture/capture.mjs macos ./mac-plan.json ./private-takes
```

Use the common plan fields above. Replace `target` with the app `bundleId` and the exact numeric `processId` and `windowId` returned for the selected on-screen window. Each step supplies `id` and `durationMs` (500–20000), with optional `caption`, `crop`, `trim` and `redact`. A `recording_step` receipt on stderr marks when the selected window is recording. The macOS timing describes the actual recording interval for that step. ScreenCaptureKit captures only that window, including its cursor, and checks that the selection stays available. Focusing another window does not change the filter. Both runners produce silent clips.

The helper checks existing Screen Recording access. On `mac_screen_recording_permission_required`, the logged-in Mac operator grants Screen Recording to the process macOS identifies for this invocation in Privacy & Security. The scoped request identifies the app, process and selected window in the plan. Once `macos-list` succeeds with those window identifiers, the caller resumes with the same selection. If a restart changed the identifiers, select the intended window again. A recorded window still needs the caller's project and rights checks for ingest.

## Ingest, loss and retakes

The final stdout receipt names `manifest.json` in a new private take directory. The v1 manifest records workspace, project, session and rights references, runner and real product-capture source type, target, supplied environment/build/ref, capture timestamps, and ordered step outcomes. Each verified step lists its directory, source timing, viewport, trim and crop, and file names, media types, byte sizes and SHA-256 digests. Import those files into private storage under the manifest workspace and project after verifying scope and digests. The output includes an H.264 MP4, PNG still and thumbnail, and WebVTT if a caption was supplied. Clips use a 20 fps playback timeline. `event` is relative to the source timing, and `media.sourceRange` identifies the frames retained by the trim.

A take checkpoints each verified step. A loss or cancellation gives a stopped receipt and the missing step IDs. Import only `verified` steps, including ones checkpointed before a stop. Raw intermediates stay private and are removed at step cleanup. Send SIGINT or SIGTERM for cancellation. After an abrupt process kill, use the last checkpoint and remove the abandoned take's unlisted files when no runner holds it.

To continue or retake, supply `previousTakeId` in a new plan for the same workspace, project and runner. Supply an active session and the current build marks. Keep the same step ID when replacing a step. The new plan explicitly lists what to record in order and starts a fresh capture session. Earlier takes keep their original media and timestamps.

Dispatch only within existing company policy, Pause and source rights. Forward Pause, revocation or cancellation to the supervised process. Attach the verified files through the authorized project ingest path.

## Loopback exercise

```sh
node --test scripts/capture/tests/capture.test.mjs
```

The flow test runs Chromium against disposable loopback fixtures and checks encoded pixels and captions, retained sources across loss and a newer-build retake, cross-origin redirect containment and cancellation. The Mac window journey requires a macOS host and an existing screen capture grant.
