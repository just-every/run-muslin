# Offline Muslin renderer

Keep one JSON edit for the project, with a variant for each shape. Inspect the family together and render each variant into a new folder. Keep the edit and its originals with each revision so someone else can reopen the same cut. For a complete local example, start with [One edit in three shapes](#one-edit-in-three-shapes).

## Run

Use Node 22.20 and an FFmpeg installation on `PATH` with `ffprobe`, `libx264`, AAC, PNG, and `drawtext` with FreeType and Fontconfig. The renderer uses the local default sans-serif face unless the edit supplies a font. Keep the same FFmpeg build and fonts for reproducible bytes.

```sh
node --experimental-strip-types scripts/render/cli.ts inspect edit.json
node --experimental-strip-types scripts/render/cli.ts inspect edit.json web
node --experimental-strip-types scripts/render/cli.ts preview edit.json web ./preview-r1
node --experimental-strip-types scripts/render/cli.ts render edit.json web ./web-r1 --source-root ./originals
node --experimental-strip-types --test scripts/render/render.test.mjs
node --experimental-strip-types --test scripts/render/layouts.test.mjs
```

A source path is relative to the timeline's directory by default. Use `--source-root DIR` as the final argument to select the host's scoped directory of originals. The renderer snapshots and hashes the files it uses. Provide the expected SHA-256 for a source revision to catch a replaced original.

`inspect` returns JSON. Omit the variant ID to read the whole `variants` list in edit order. A planning error such as an oversized crop appears under that variant’s `error` and the command exits 1 after reporting the others. For each successful plan, check `placement.issues` even on exit 0. Look under `selections` for each file’s time, source revisions and indexes into `uses`. That list gives the effective crop and target in pixels. `sourceSizes` gives the original display dimensions.

Use the selections to trace a source replacement. If you also changed the wording, timing, styling, framing or destination, check those edits separately. For example, changing a cue changes the VTT even when its list of source files is empty.

`preview` writes a private PNG. Cyan outlines the safe area, green marks content and red calls for review. A red mark at an edge can mean a subject fell entirely outside the crop. By default, captions move to a clear band if they would cover other marked content or text. If none fits, shorten the copy, adjust the framing or set `captionStyle.box`.

Explicit boxes stay where you put them. Check `placement.overlaps` for text boxes overlapping other text or marked content. Each advisory lists the two elements and their shared time range. For example, if the button hides a marked subject in the first shot, both boxes appear red during that shot. Adjust the variant’s `cta.box` or `framing` and preview again. Intentional overlaps can still export.

When reopening an older edit, check any automatic captions that used to cover another element. To keep their former position, use the old manifest’s caption box in `placement.regions`. Divide its left and width by the output width and its top and height by the output height. Put those fractions in `captionStyle.box` as `x`, `width`, `y` and `height`, with `background` set to `"#111111"` on `captionStyle`.

`render` refuses unresolved `placement.issues` and writes the selected files and a preview together after digest checks. Choose a new output directory with an existing parent. Single-variant failures exit nonzero with a JSON error on stderr. The CLI handles SIGINT and SIGTERM and has a ten-minute deadline.

## Input

[types.ts](../../src/studio/media/types.ts) defines `Timeline`, `Variant`, and their nested records. All times are milliseconds. Ranges are half-open, with an inclusive start and exclusive end.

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

## One edit in three shapes

From the checkout, make a geometric still and a silent pattern in a fresh folder. Keep this shell open for the exercise.

```sh
work=$(mktemp -d "$HOME/fold.XXXXXX")
ffmpeg -loglevel error -f lavfi -i 'color=0x143052:s=1280x720,drawbox=x=224:y=304:w=112:h=112:c=0xff6038:t=fill' -frames:v 1 "$work/fold.png"
ffmpeg -loglevel error -f lavfi -i "color=0x143052:s=1280x720:r=25:d=1,drawbox=x=584:y=304:w=112:h=112:c=0x12d699:t=fill,drawbox=x=604:y=324:w=72:h=72:c=white:t=fill:enable='gte(t,0.6)'" -an -c:v libx264 "$work/pulse.mp4"
```

Save the following as `edit.json` in that folder. The first shot holds for 600 ms. Its `important` rectangle marks the orange square in source pixels. The tall version has its own headline and frames the square using the **scene** ID `open`. Other shapes keep the shot’s `contain` setting. The square PNG comes from the next shot.

```json
{
  "version": 1, "project": "paper-fold", "revision": "edit-1",
  "sources": {
    "paper": {"file":"fold.png","kind":"image","revision":"fold-1","origin":"company"},
    "light": {"file":"pulse.mp4","kind":"video","revision":"pulse-1","origin":"company"}
  },
  "scenes": [
    {"id":"open","durationMs":600,"shot":{"source":"paper","fit":"contain",
      "important":[{"x":224,"y":304,"width":112,"height":112}]}},
    {"id":"blink","durationMs":800,"shot":{"source":"light","startMs":120,
      "important":[{"x":584,"y":304,"width":112,"height":112}]}}
  ],
  "captions": [
    {"range":{"startMs":120,"endMs":600},"text":"Follow the fold"},
    {"range":{"startMs":640,"endMs":1320},"text":"Watch it light up"}
  ],
  "destinations": {
    "desk":{"channel":"Desk display","sizes":[{"width":1920,"height":1080}],"formats":["mp4","png","vtt"],
      "safeArea":{"left":0.05,"top":0.05,"right":0.05,"bottom":0.05}},
    "tile":{"channel":"Square panel","sizes":[{"width":1080,"height":1080}],"formats":["png"],
      "safeArea":{"left":0.05,"top":0.05,"right":0.05,"bottom":0.05}},
    "board":{"channel":"Upright display","sizes":[{"width":1080,"height":1920}],"formats":["mp4","png"],
      "safeArea":{"left":0.05,"top":0.05,"right":0.05,"bottom":0.05}}
  },
  "variants": [
    {"id":"web","destination":"desk","width":1920,"height":1080,"outputs":["mp4","png","vtt"],
      "stillMs":240,"hook":{"text":"Paper Fold","box":{"x":0.1,"y":0.08,"width":0.8,"height":0.14}},
      "cta":{"text":"See the pattern","url":"https://example.invalid/fold",
        "box":{"x":0.1,"y":0.76,"width":0.8,"height":0.14},"background":"#812942"}},
    {"id":"square","destination":"tile","width":1080,"height":1080,"outputs":["png"],
      "stillMs":1120,"altText":"A white square lights up inside a green one.",
      "hook":{"text":"Paper Fold","box":{"x":0.1,"y":0.08,"width":0.8,"height":0.14}},
      "cta":{"text":"See the pattern","url":"https://example.invalid/fold",
        "box":{"x":0.1,"y":0.76,"width":0.8,"height":0.14},"background":"#812942"}},
    {"id":"tall","destination":"board","width":1080,"height":1920,"outputs":["mp4","png"],"stillMs":240,
      "framing":{"open":{"crop":{"x":78,"y":0,"width":405,"height":720},"fit":"cover"}},
      "hook":{"text":"One bright fold","box":{"x":0.1,"y":0.08,"width":0.8,"height":0.14}},
      "cta":{"text":"Try the pattern","url":"https://example.invalid/fold",
        "box":{"x":0.1,"y":0.76,"width":0.8,"height":0.14},"background":"#812942"}}
  ]
}
```

```sh
node --experimental-strip-types scripts/render/cli.ts inspect "$work/edit.json" > "$work/inspection.json"
node -e 'for(const v of require(process.argv[1]).variants) {
  console.log(v.variant, v.error || v.placement.issues, v.placement?.overlaps || [])
  for(const u of v.uses || []) if(u.framing) console.log(" ", u.element, u.framing)
  for(const s of v.selections || []) console.log(" ", s.file, s.atMs ?? "timeline", s.sources)
}' "$work/inspection.json"
node --experimental-strip-types scripts/render/cli.ts preview "$work/edit.json" tall "$work/look-1" > "$work/look-1.json"
for shape in web square tall; do
  node --experimental-strip-types scripts/render/cli.ts render "$work/edit.json" "$shape" "$work/$shape-1" > "$work/$shape-1.json"
done
```

Check the PNGs at full size. The tall still shows the orange square with its caption and button. The square still shows a white center on green. The light switches on at 600 ms in the source. Its shot starts 600 ms into the edit and trims the first 120 ms, so the first lit frame is at 600 + 600 − 120 = 1080 ms in the edit.

By default the preview follows `stillMs`. To inspect another frame, set only the tall variant’s `previewMs` to `1120` in a copy and preview into a new folder. You should see the white center there while the tall still remains at 240 ms. Before trusting an older preview, match its manifest’s `timelineSha256`, variant, source hashes and `atMs` to the current inspection. A changed edit hash alone cannot tell you which files need replacing.

### Replace one source

```sh
ffmpeg -loglevel error -f lavfi -i 'color=0x143052:s=960x640,drawbox=x=714:y=264:w=112:h=112:c=yellow:t=fill' -frames:v 1 "$work/fold-2.png"
```

Copy the edit to `edit-2.json`. Set `revision` to `edit-2`. In `sources.paper`, change the file to `fold-2.png` and revision to `fold-2`. Update the first shot’s important rectangle to `{"x":714,"y":264,"width":112,"height":112}`. Reinspect the family. The old tall crop is 720 pixels high on a 640-pixel original. Change just `tall`’s `framing.open.crop` to `{"x":590,"y":0,"width":360,"height":640}` and inspect again. Check the yellow square and the tall headline. Render `web` and `tall` to new folders.

The square still and its preview use only `pulse-1`. Keep them with their **original** manifest. Tell your colleague which files you carried forward from `edit-1`, including the source revision and file digest. If they need a preview with the current edit hash, run `preview` for `square` into a fresh folder using `edit-2.json`. A square video would include both shots and need a new render. To try that case, add `"mp4"` to both `tile.formats` and the square variant’s `outputs`. To reverse the change, reopen the earlier JSON with its original files.

## Receipts and host responsibilities

The [shared types](../../src/studio/media/types.ts) define the base `Inspection` and `Manifest`. The [offline bundle](bundle.ts) adds file selections and original sizes to inspections. A render bundle contains `manifest.json`, `preview.png`, and the selected `video.mp4` (H.264 with AAC when mixed audio is present), `still.png`, and `captions.vtt`. The receipt includes the edit digest, variant, destination and channel, hook and CTA, safe area, dimensions and timing, and SHA-256 and byte counts for each artifact. Source receipts include the original digest, revision, origin, and supplied use terms. `uses` records exact original and edit-time intervals and the effective crop and target rectangles for visual assets. Each artifact's `uses` contains indexes into that array. For a still or placement preview, the indexes identify the ingredients active at its selected frame. Source paths and the private original caption wording stay in the editable document.

The host selects the permitted project and originals and applies current policy, Pause, and source rights before launching a job or distributing its files. The renderer carries `use.rightsRefs`, `use.restrictions`, and `use.disclosures` in the source receipts. If a source declares `use.destinations`, the selected destination must be in that list. Every required disclosure needs a matching full-length variant disclosure overlay. The host owns project storage, current rights evaluation, and delivery. Use a private output parent for both previews and render bundles.

## Attaching an offline render to Studio

Send `briefId`, `timeline` and the exact JSON string `document` via `project.edit`. Studio verifies every declared revision, including unused entries. The private edit allows 160 MiB across distinct revisions. Keep the document within both 250,000 UTF-16 code units and 512 KiB of UTF-8. The whole MCP request, including the second timeline representation, must fit 1 MiB. To authorize an output, call `render.start` with `editId`, `variant`, `file` (`still.png` or `video.mp4`), and the proposed publisher, territory and purpose. Provide alt text if the variant has none. Required disclosures and attribution must run throughout the edit as contrasting text on an opaque background. Set `redactCaptions: true` on a shot redaction to suppress affected caption cues in the visual and WebVTT outputs.

Use the [trusted supervisor](../supervise.mjs) to replay the saved plan against the exact originals. Submit its `observation` and `manifest` with `planId`, `editId`, `file` and `bytesBase64`. The Worker verifies the invocation, originals, rights and output digest. Use the same FFmpeg build and fonts for local rendering and replay. An upload with no plan ID remains private and is available from the library. When delivering companion files from the offline bundle, use the verified artifact digest to check each file actually delivered.

Verified attachments are capped at 8 MiB each and 24 MiB of exact originals per plan. The local renderer can use its existing larger limits for private work.
