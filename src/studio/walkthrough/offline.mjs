import { spawnSync } from "node:child_process";
import {
  mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync,
} from "node:fs";
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";

const stills = new Set([".png", ".jpg", ".jpeg", ".webp"]);
const videos = new Map([[".mp4", "mov"], [".webm", "matroska"]]);
const layout = "scale=1280:720:force_original_aspect_ratio=decrease:force_divisible_by=2," +
  "pad=1280:720:(ow-iw)/2:(oh-ih)/2:color=0xfffaf7,setsar=1";

function run(program, args, cwd) {
  const result = spawnSync(program, args, {
    cwd, timeout: 120_000, killSignal: "SIGKILL", encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (result.error) throw new Error(`${program}: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`${program}: ${result.stderr.trim() || result.signal}`);
  return result.stdout.trim();
}

function ffmpeg(args, cwd) {
  run("ffmpeg", ["-nostdin", "-hide_banner", "-loglevel", "error", "-xerror", ...args], cwd);
}

function inputFor(step, index, root) {
  if (!step || typeof step.file !== "string" || isAbsolute(step.file) ||
      typeof step.caption !== "string" || typeof step.alt !== "string" || !step.alt.trim()) {
    throw new Error(`Step ${index + 1} requires a relative file, caption, and alt text.`);
  }
  const file = realpathSync(resolve(root, step.file));
  const within = relative(root, file);
  if (within === ".." || within.startsWith(".." + sep) || isAbsolute(within) ||
      !statSync(file).isFile()) {
    throw new Error(`Step ${index + 1} requires a file within the manifest directory.`);
  }

  const extension = extname(file).toLowerCase();
  if (stills.has(extension)) {
    return {
      ...step, still: true,
      input: ["-f", "image2", "-pattern_type", "none", "-protocol_whitelist", "file", "-i", file],
    };
  }
  const format = videos.get(extension);
  if (!format) throw new Error(`Step ${index + 1} requires PNG, JPEG, WebP, MP4, or WebM.`);
  return { ...step, still: false, input: ["-f", format, "-protocol_whitelist", "file", "-i", file] };
}

function renderStep(step, clip, image, work) {
  const audio = !step.still && run("ffprobe", [
    "-v", "error", "-select_streams", "a:0", "-show_entries", "stream=index",
    "-of", "csv=p=0", ...step.input,
  ], work);
  const source = step.still ? ["-loop", "1", "-framerate", "30", ...step.input] : step.input;
  const silent = ["-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=48000"];

  ffmpeg([
    ...source, ...(audio ? [] : silent),
    "-map", "0:v:0", "-map", audio ? "0:a:0" : "1:a:0",
    "-map_metadata", "-1", "-map_chapters", "-1",
    "-vf", layout, "-r", "30", "-pix_fmt", "yuv420p", "-c:v", "libx264",
    "-af", "apad", "-ac", "2", "-ar", "48000", "-c:a", "aac", "-shortest",
    ...(step.still ? ["-t", "4"] : []), clip,
  ], work);
  ffmpeg(["-i", clip, "-map", "0:v:0", "-frames:v", "1", "-update", "1", image], work);
}

function exportTour(manifest, output) {
  const manifestFile = realpathSync(manifest);
  const tour = JSON.parse(readFileSync(manifestFile, "utf8"));
  if (!tour || typeof tour.title !== "string" || !tour.title.trim() ||
      typeof tour.cta !== "string" || !tour.cta.trim() ||
      typeof tour.href !== "string" || !tour.href.trim() ||
      !Array.isArray(tour.steps) || !tour.steps.length) {
    throw new Error("The manifest requires a title, CTA, href, and at least one step.");
  }
  const steps = tour.steps.map((step, index) => inputFor(step, index, dirname(manifestFile)));
  mkdirSync(output);
  try {
    const work = mkdtempSync(join(output, ".work-"));
    const images = join(output, "steps");
    mkdirSync(images);
    const concat = [];
    const text = [tour.title];
    for (const [index, step] of steps.entries()) {
      const number = String(index + 1).padStart(3, "0");
      const clip = `step-${number}.mp4`;
      const image = `step-${number}.png`;
      renderStep(step, clip, join(images, image), work);
      concat.push(`file ${clip}`);
      text.push(`Step ${index + 1} — steps/${image}\n${step.alt}${step.caption ? "\n" + step.caption : ""}`);
    }

    writeFileSync(join(work, "steps.txt"), concat.join("\n") + "\n");
    ffmpeg([
      "-f", "concat", "-safe", "1", "-i", "steps.txt", "-c:v", "copy",
      "-c:a", "aac", "-movflags", "+faststart", join(output, "walkthrough.mp4"),
    ], work);
    text.push(`${tour.cta}\n${tour.href}`);
    writeFileSync(join(output, "walkthrough.txt"), text.join("\n\n") + "\n");
    rmSync(work, { recursive: true, force: true });
  } catch (error) {
    rmSync(output, { recursive: true, force: true });
    throw error;
  }
}

try {
  const [manifest, output] = process.argv.slice(2);
  if (!manifest || !output || process.argv.length !== 4) {
    throw new Error("Usage: node offline.mjs <manifest.json> <new-output-directory>");
  }
  exportTour(manifest, resolve(output));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
