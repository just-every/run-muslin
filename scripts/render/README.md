# Offline Muslin renderer

The Node CLI renders one variant of a versioned JSON edit using local originals. The JSON is the editable project document. Keep it and the referenced originals with each project revision so a reopened editor can render the same cut.

## Run

Use Node 22.20 and an FFmpeg installation on `PATH` with `ffprobe`, `libx264`, AAC, PNG, and `drawtext` with FreeType and Fontconfig. The renderer uses the local default sans-serif face unless the edit supplies a font. Keep the same FFmpeg build and fonts for reproducible bytes.

```sh
node --experimental-strip-types scripts/render/cli.ts inspect edit.json web
node --experimental-strip-types scripts/render/cli.ts preview edit.json web ./preview-r1
node --experimental-strip-types scripts/render/cli.ts render edit.json web ./web-r1 --source-root ./originals
node --experimental-strip-types --test scripts/render/render.test.mjs
```

A source path is relative to the timeline's directory by default. Use `--source-root DIR` as the final argument to select the host's scoped directory of originals. The renderer snapshots and hashes the files it uses. Provide the expected SHA-256 for a source revision to catch a replaced original.

`inspect` returns JSON with placement conflicts and source lineage. `preview` writes a private sample PNG with a cyan safe-area border and green or red content bounds. It can show destination conflicts before the edit is fixed. `render` checks all declared placement bounds and writes the requested deliverables plus a placement preview. Output directories must be new, with an existing parent. Each bundle is published as a unit after composition and digest checks. Failures exit nonzero with a JSON error on stderr. The CLI handles SIGINT and SIGTERM, and a job has a ten-minute deadline.

## Input

[types.ts](types.ts) defines `Timeline`, `Variant`, and their nested records. All times are milliseconds. Ranges are half-open, with an inclusive start and exclusive end.

| Field | Interpretation |
| --- | --- |
| `project`, `revision`, `sources` | Up to 128 source keys identify originals. Each source has a `revision`, `origin`, `kind`, and `file`. Supported video containers are MP4, MOV, M4V, WebM, and MKV. Stills use PNG, JPEG, or WebP. Audio can also use WAV, MP3, AAC, FLAC, Ogg, Opus, or M4A. Font sources use TTF or OTF. Transcript evidence can reference VTT, SRT, or TXT. |
| `scenes` | 1–24 ordered cuts totaling at most 120 seconds. A scene lasts `durationMs` and can show a shot over its background, static graphics, and timed text. A video shot selects `[startMs, startMs + durationMs)` from its source. An image shot holds the first decoded image. `volume: 0` mutes the shot's embedded audio. |
| `shot.crop`, `shot.zoom`, `shot.fit` | Crop, then zoom around the crop's center, then fit the result to the output. The default shot fit is `cover`. `contain` retains the framed view and shows the scene background in the remaining area. `important` marks source rectangles to check after framing. Solid black `redactions` are applied to the source before framing. |
| `text`, `graphics`, `hook`, `cta` | Scene layer ranges are scene-relative. Variant layer ranges are edit-relative. Omitting a range spans the parent. Text uses a destination box, optional font asset, pixel size, colors, and alignment. Text wraps at explicit newlines. Graphics accept alpha and default to `contain`. Mark intentionally decorative graphics with `important: false`. The CTA renders its label and carries the URL in the manifest. |
| `audio` | Each track trims its source at `startMs` for the length of its edit-relative `range`. It mixes with shot audio at the specified `volume` multiplier. Leave headroom when combining tracks. Output audio is stereo at 48 kHz. |
| `captions` | A single, nonoverlapping track of editable cue text and edit-relative ranges. Optional `original` stores the original words, exact source range, and optional transcript asset key. Review edited cue text when applying visual redaction. The renderer draws and exports the edited words. |
| `destinations`, `variants` | Each destination has a channel, supported sizes, file formats, and optional safe-area insets. A variant names a destination and selects size, formats, frame times for still and preview, optional alt text, and its own hook, CTA, caption style, disclosures, and per-shot framing overrides. `captionStyle: false` leaves captions to the selected WebVTT sidecar. |

Shot crop, important, and redaction rectangles use integer pixels in the source's display orientation after sample-aspect normalization. Text and graphic boxes use normalized output coordinates from 0 to 1. Destination safe areas use fractional insets from their corresponding edges. Colors use `#RRGGBB`. Output dimensions are even, from 16 to 4096 pixels per side. The edit lasts up to 120 seconds.

Frame rates are 24, 25, 30, 50, and 60 fps, with 25 as the default. Scene durations and still or preview selections must fall on frame boundaries. Overlay and caption ranges can start or end between frames. A visual effect appears at each frame whose presentation timestamp falls in its range. WebVTT keeps the exact millisecond cue boundaries. Source ranges describe the original selection window on the file clock. FFmpeg samples the decoded pictures at the output cadence and holds the nearest available endpoint within the window when needed. The manifest records a still's exact edit-frame time separately from that source window.

Here is a renderable timeline shape using two local capture files. The first clip needs a video stream through 1.4 seconds, and the second needs video through 0.6 seconds.

```json
{
  "version": 1,
  "project": "sample",
  "revision": "r1",
  "sources": {
    "open": {"file":"open.mp4","kind":"video","revision":"r1","origin":"product-capture"},
    "save": {"file":"save.mp4","kind":"video","revision":"r1","origin":"product-capture"}
  },
  "scenes": [
    {"id":"open","durationMs":1000,"shot":{"source":"open","startMs":400,"zoom":1.1}},
    {"id":"save","durationMs":600,"shot":{"source":"save","fit":"contain"}}
  ],
  "captions": [
    {"range":{"startMs":120,"endMs":940},"text":"Open the workspace."}
  ],
  "destinations": {
    "web": {
      "channel":"Website demo",
      "sizes":[{"width":1280,"height":720}],
      "formats":["mp4","png","vtt"],
      "safeArea":{"left":0.05,"top":0.05,"right":0.05,"bottom":0.05}
    }
  },
  "variants": [
    {
      "id":"web","destination":"web","width":1280,"height":720,
      "outputs":["mp4","png","vtt"],"stillMs":1200,"previewMs":400,
      "altText":"Workspace ready to save",
      "hook":{"text":"Set up your workspace","box":{"x":0.15,"y":0.07,"width":0.7,"height":0.14}},
      "cta":{
        "text":"See the demo","url":"https://example.invalid/demo",
        "box":{"x":0.2,"y":0.76,"width":0.6,"height":0.16},
        "range":{"startMs":1000,"endMs":1600}
      }
    }
  ]
}
```

Add destinations and variants for square and portrait. Give a variant a `framing` map keyed by scene ID to override crop, zoom, or fit. Replace a shot by selecting a new source revision in a new edit revision and rendering into a new output directory.

## Receipts and host responsibilities

`Inspection` and `Manifest` are typed in [types.ts](types.ts). A render bundle contains `manifest.json`, `preview.png`, and the selected `video.mp4` (H.264 with AAC when mixed audio is present), `still.png`, and `captions.vtt`. The receipt includes the edit digest, variant, destination and channel, hook and CTA, safe area, dimensions and timing, and SHA-256 and byte counts for each artifact. Source receipts include the original digest, revision, origin, and supplied use terms. `uses` records exact original and edit-time intervals and the effective crop and target rectangles for visual assets. Each artifact's `uses` contains indexes into that array. For a still or placement preview, the indexes identify the ingredients active at its selected frame. Source paths and the private original caption wording stay in the editable document.

The host selects the permitted project and originals and applies current policy, Pause, and source rights before launching a job or distributing its files. The renderer carries `use.rightsRefs`, `use.restrictions`, and `use.disclosures` in the source receipts. If a source declares `use.destinations`, the selected destination must be in that list. Every required disclosure needs a matching full-length variant disclosure overlay. The host owns project storage, current rights evaluation, and delivery. Use a private output parent for both previews and render bundles.

## Attaching an offline render to Studio

Send `briefId`, `timeline` and the exact JSON string `document` via `project.edit`. Studio verifies every declared revision, including unused entries. The private edit allows 160 MiB across distinct revisions. Keep the document within both 250,000 UTF-16 code units and 512 KiB of UTF-8. The whole MCP request, including the second timeline representation, must fit 1 MiB. To authorize an output, call `render.start` with `editId`, `variant`, `file` (`still.png` or `video.mp4`), and the proposed publisher, territory and purpose. Provide alt text if the variant has none. Required disclosures and attribution must run throughout the edit as contrasting text on an opaque background. Set `redactCaptions: true` on a shot redaction to suppress affected caption cues in the visual and WebVTT outputs.

Use the [trusted supervisor](../supervise.mjs) to replay the saved plan against the exact originals. Submit its `observation` and `manifest` with `planId`, `editId`, `file` and `bytesBase64`. The Worker verifies the invocation, originals, rights and output digest. Use the same FFmpeg build and fonts for local rendering and replay. An upload with no plan ID remains private and is available from the library. When delivering companion files from the offline bundle, use the verified artifact digest to check each file actually delivered.

Verified attachments are capped at 8 MiB each and 24 MiB of exact originals per plan. The local renderer can use its existing larger limits for private work.
