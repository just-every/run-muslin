export const player = `
const media = document.getElementById("media");
const mediaStatus = document.getElementById("media-status");
const position = document.getElementById("position");
const caption = document.getElementById("caption");
const start = document.getElementById("start");
const navigation = document.getElementById("navigation");
const previous = document.getElementById("previous");
const next = document.getElementById("next");
let current = -1;
let pending;

function clearMedia() {
  pending?.abort();
  const element = media.firstElementChild;
  if (element) {
    element.removeAttribute("src");
    if (element instanceof HTMLVideoElement) element.load();
    element.remove();
  }
}

async function showMedia(step, signal) {
  function unavailable() {
    if (signal.aborted) return;
    media.replaceChildren();
    mediaStatus.textContent = "This step’s media is unavailable.";
  }

  try {
    const response = await fetch(step.media, {
      headers: { Range: "bytes=0-0" },
      cache: "no-store",
      redirect: "error",
      signal,
    });
    const type = response.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase();
    response.body?.cancel().catch(() => {});
    if (signal.aborted) return;
    if (!response.ok) return unavailable();

    let element;
    let ready;
    if (["image/avif", "image/jpeg", "image/png", "image/webp"].includes(type)) {
      element = document.createElement("img");
      element.alt = step.alt;
      ready = "load";
    } else if (["video/mp4", "video/webm"].includes(type)) {
      element = document.createElement("video");
      element.setAttribute("aria-label", step.alt);
      element.controls = true;
      element.playsInline = true;
      element.preload = "metadata";
      element.disableRemotePlayback = true;
      element.disablePictureInPicture = true;
      element.setAttribute("controlslist", "nodownload noremoteplayback");
      ready = "loadedmetadata";
    } else {
      return unavailable();
    }

    element.addEventListener(ready, () => {
      if (!signal.aborted) mediaStatus.textContent = "";
    }, { once: true });
    element.addEventListener("error", unavailable, { once: true });
    media.append(element);
    element.src = step.media;
  } catch {
    unavailable();
  }
}

function showStep(index) {
  if (index < 0 || index >= steps.length) return;

  clearMedia();
  pending = new AbortController();
  current = index;
  const step = steps[index];
  position.textContent = "Step " + (index + 1) + " of " + steps.length;
  caption.textContent = step.caption;
  previous.setAttribute("aria-disabled", String(index === 0));
  next.setAttribute("aria-disabled", String(index === steps.length - 1));
  mediaStatus.textContent = "Loading step…";
  void showMedia(step, pending.signal);
}

start.addEventListener("click", () => {
  showStep(0);
  navigation.hidden = false;
  position.focus({ preventScroll: true });
  start.hidden = true;
});
previous.addEventListener("click", () => showStep(current - 1));
next.addEventListener("click", () => showStep(current + 1));
addEventListener("pagehide", clearMedia);
addEventListener("pageshow", (event) => {
  if (event.persisted) location.reload();
});
start.hidden = false;
`;
