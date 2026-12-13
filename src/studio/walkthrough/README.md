# Controlled walkthrough

Call `walkthrough(request, tour)` after the Worker has resolved a placement and authorized its current release. The request path starts with `/share/<id>`, where the placement ID uses ASCII letters, digits, underscores or hyphens. The renderer supports GET and HEAD. Supply only publishable copy in `Tour`, preserve the user-approved step order and set each zero-based media path to `/share/<id>/media/<index>`. Provide a meaningful text alternative describing each capture. Use an empty caption string to omit the visible step caption. For clips with speech, provide a rendition with synchronized open captions and include any additional information needed for a text equivalent in the step copy.

The CTA accepts an approved root-relative destination or absolute HTTPS URL. Set `frameOrigins` to exact HTTP(S) origins, with explicit ports when applicable. An empty list blocks framing. Preserve the response's CSP and avoid a conflicting frame policy at the proxy.

Media starts after the visitor activates **Start walkthrough**. The browser makes a same-origin GET with `Range: bytes=0-0` to learn the media type, then loads the active step through the same URL. Return a supported raster image (PNG, JPEG, WebP, AVIF) or browser-playable MP4/WebM with its actual `Content-Type`. The probe accepts a normal 200 or a 206. Support byte ranges for video seeking. Rendered markup carries only placement-scoped paths and release-facing text.

The host owns D1, placement/revision resolution, permissions, expiry, withdrawal, and denials. Recheck them independently on every page and media GET, including byte ranges, and return `Cache-Control: private, no-store` across media, redirects and errors. Serve authorized derivatives through the application origin without redirects to storage. Bind the media ID to the exact release so an old page cannot retrieve a new release's media. For a stable managed embed, the host can redirect its stable location to the current authorized versioned location. When replacing or withdrawing a release, enforce the current decision on prior paths immediately. The player can clear media on page exit and revalidate restored pages. Bytes and text already delivered to a visitor can be retained by that visitor.

## Offline export

Use only local, delivery-authorized derivatives from the same revision. The host applies the existing company policy and Pause to agent-initiated exports and delivery. Prepare a JSON manifest with `title`, `cta`, `href`, and `steps` in tour order. Each step contains `file` (a path relative to the manifest), `alt`, and `caption`. PNG, JPEG, WebP, MP4, and WebM inputs are supported. Run the exporter with Node 22 and FFmpeg/ffprobe on PATH, including libx264 and AAC encoding support.

```sh
node src/studio/walkthrough/offline.mjs ./approved/manifest.json ./walkthrough-export
```

The new directory contains `walkthrough.mp4` in tour order (four seconds per still, clips with their audio), individual PNGs in `steps/` (the first frame for video), and `walkthrough.txt` with step alternatives, captions and CTA. The command reads local files and exits with an error if it cannot complete the export. Authorization and delivery of the resulting files belong to the host or operator. Keep the exporter outside the Worker entry point.
