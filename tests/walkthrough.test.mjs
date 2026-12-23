import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { plainPlace } from "../src/studio/place-name.ts";
import { walkthrough } from "../src/studio/walkthrough/index.ts";

test("a customer reads the place of a walkthrough and not how its steps are numbered", () => {
  assert.equal(plainPlace("Our home page · 3f2b8c1a-9d4e-4f6a-8b7c-0123456789ab · 1"), "Our home page");
  for (const place of ["Our home page", "Shop · 2", "Shop · spring · 1"]) assert.equal(plainPlace(place), place);
});

const page = "https://demo.example/share/release_1";
const tour = {
  title: "Dashboard <overview>",
  steps: [
    { media: "/share/release_1/media/0", alt: "Dashboard with two rows", caption: "Open the dashboard." },
    { media: "/share/release_1/media/1", alt: "Settings panel", caption: "" },
    { media: "/share/release_1/media/2", alt: "Export dialog", caption: "</script><img src=https://example.invalid/>" },
  ],
  cta: "Try it",
  href: "/signup",
  frameOrigins: ["https://docs.example", "https://training.example:8443/"],
};

test("a public release carries only gated step paths and the configured frame policy", async () => {
  const response = walkthrough(new Request(page), tour);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("Cache-Control"), /\bno-store\b/);
  assert.match(response.headers.get("Content-Security-Policy"),
    /frame-ancestors https:\/\/docs\.example https:\/\/training\.example:8443$/);
  const html = await response.text();
  assert.match(html, /<h1[^>]*>Dashboard &lt;overview&gt;<\/h1>/);
  assert.match(html, /href="https:\/\/demo\.example\/signup"[^>]*>Try it<\/a>/);
  assert.doesNotMatch(html, /<img src=https:\/\/example\.invalid\//);
  assert.match(html, /release_1\/media\/2/);

  const standalone = walkthrough(new Request(page, { method: "HEAD" }), { ...tour, frameOrigins: [] });
  assert.equal(standalone.status, 200);
  assert.equal(await standalone.text(), "");
  assert.match(standalone.headers.get("Content-Security-Policy"), /frame-ancestors 'none'$/);
});

test("unsafe release configuration fails without returning any step or destination", async () => {
  const badMedia = [
    "https://assets.example/private.png",
    "/private/media/original",
    "/share/another_release/media/0",
    "/share/release_1/media/1",
    "/share/release_1/media/0?key=private",
  ];
  const configurations = [
    ...badMedia.map(media => ({ ...tour, steps: [{ ...tour.steps[0], media }, ...tour.steps.slice(1)] })),
    { ...tour, frameOrigins: ["https://docs.example; frame-ancestors *"] },
    { ...tour, frameOrigins: ["https://*.example"] },
    { ...tour, href: "javascript:alert(1)" },
    { ...tour, href: "/\t/other.example" },
  ];
  for (const configuration of configurations) {
    const response = walkthrough(new Request(page), configuration);
    assert.equal(response.status, 500);
    assert.match(response.headers.get("Cache-Control"), /\bno-store\b/);
    assert.doesNotMatch(await response.text(), /Dashboard|\/media\/|other\.example/);
  }
});

test("offline export preserves step order, text and video audio", () => {
  const directory = mkdtempSync(join(tmpdir(), "walkthrough-test-"));
  const output = join(directory, "export");
  const exporter = fileURLToPath(new URL("../src/studio/walkthrough/offline.mjs", import.meta.url));
  function run(program, args) {
    return execFileSync(program, args, { cwd: directory, timeout: 30_000, killSignal: "SIGKILL" });
  }
  function ffmpeg(...args) {
    return run("ffmpeg", ["-nostdin", "-loglevel", "error", ...args]);
  }
  try {
    for (const color of ["red", "blue"]) {
      ffmpeg("-f", "lavfi", "-i", `color=${color}:s=160x90`,
        "-frames:v", "1", "-update", "1", `${color}.png`);
    }
    ffmpeg("-f", "lavfi", "-i", "color=green:s=160x90:r=30",
      "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000",
      "-t", "1", "-c:v", "libx264", "-c:a", "aac", "green.mp4");
    writeFileSync(join(directory, "tour.json"), JSON.stringify({
      title: tour.title,
      cta: tour.cta,
      href: tour.href,
      steps: tour.steps.map(({ caption, alt }, index) => ({
        file: ["red.png", "green.mp4", "blue.png"][index], caption, alt,
      })),
    }));
    run(process.execPath, [exporter, "tour.json", output]);

    assert.deepEqual(readdirSync(join(output, "steps")).sort(),
      ["step-001.png", "step-002.png", "step-003.png"]);
    const text = readFileSync(join(output, "walkthrough.txt"), "utf8");
    assert.match(text, /Dashboard with two rows[\s\S]+Settings panel[\s\S]+Export dialog[\s\S]+Try it/);

    const movie = join(output, "walkthrough.mp4");
    for (const [channel, time] of ["1", "4.5", "6"].entries()) {
      const rgb = ffmpeg("-ss", time, "-i", movie, "-frames:v", "1",
        "-vf", "scale=1:1", "-pix_fmt", "rgb24", "-f", "rawvideo", "-");
      assert.equal(rgb.length, 3);
      assert.ok(rgb[channel] > 100 && rgb.every((value, index) => index === channel || value < 30));
    }
    const audio = ffmpeg("-ss", "4.4", "-i", movie, "-t", "0.2", "-map", "0:a:0", "-f", "s16le", "-");
    assert.ok(audio.some(value => value !== 0), "the middle clip retains its audio");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
